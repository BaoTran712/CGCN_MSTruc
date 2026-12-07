import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { query, execute } from '../utils/db.js';
import { config } from '../utils/config.js';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(str) {
  const clean = String(str || '')
    .toUpperCase()
    .replace(/=+$/g, '')
    .replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(byteLength = 20) {
  return base32Encode(randomBytes(byteLength));
}

export function buildOtpAuthUri({ secret, email, issuer = 'CTUMP DocuGov' }) {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const iss = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${iss}&algorithm=SHA1&digits=6&period=30`;
}

/**
 * Sinh mã TOTP 6 chữ số chuẩn RFC 6238 (HMAC-SHA1, chu kỳ 30 giây)
 */
export function generateTotpCode(secret, nowMs = Date.now(), periodSec = 30) {
  const key = base32Decode(secret);
  const counter = Math.floor(nowMs / 1000 / periodSec);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function findMatchingTotpStep(secret, code, { nowMs = Date.now(), window = 1, periodSec = 30 } = {}) {
  const cleanCode = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) return null;
  const inputBuf = Buffer.from(cleanCode, 'utf8');
  const currentStep = Math.floor(nowMs / 1000 / periodSec);
  for (let delta = -window; delta <= window; delta += 1) {
    const step = currentStep + delta;
    const candidate = generateTotpCode(secret, step * periodSec * 1000, periodSec);
    const candBuf = Buffer.from(candidate, 'utf8');
    if (timingSafeEqual(inputBuf, candBuf)) return step;
  }
  return null;
}

export function verifyTotpCode(secret, code, options = {}) {
  return findMatchingTotpStep(secret, code, options) !== null;
}

function getMfaKey() {
  const material =
    process.env.MFA_ENCRYPTION_KEY ||
    config.backupEncryptionKey ||
    config.jwtSecret ||
    'ctump-mfa-fallback-key';
  return createHash('sha256').update(String(material)).digest();
}

export function encryptTotpSecret(secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getMfaKey(), iv);
  const enc = Buffer.concat([cipher.update(String(secret), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `gcm$${iv.toString('hex')}$${tag.toString('hex')}$${enc.toString('hex')}`;
}

export function decryptTotpSecret(encoded) {
  const [prefix, ivHex, tagHex, encHex] = String(encoded || '').split('$');
  if (prefix !== 'gcm' || !ivHex || !tagHex || !encHex) {
    throw new Error('Khóa bí mật MFA không hợp lệ.');
  }
  const decipher = createDecipheriv('aes-256-gcm', getMfaKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(encHex, 'hex')),
    decipher.final(),
  ]).toString('utf8');
}

export const totpService = {
  async getStatus(userId) {
    const [row] = await query('SELECT user_id, enabled, verified_at, updated_at FROM user_mfa WHERE user_id = ?', [
      userId,
    ]);
    return {
      enabled: Boolean(row?.enabled),
      verifiedAt: row?.verified_at ? new Date(row.verified_at).toISOString() : null,
    };
  },

  async setup(user) {
    const secret = generateTotpSecret();
    const encSecret = encryptTotpSecret(secret);
    await execute(
      `INSERT INTO user_mfa (user_id, totp_secret_enc, enabled, verified_at)
       VALUES (?, ?, 0, NULL)
       ON DUPLICATE KEY UPDATE totp_secret_enc = VALUES(totp_secret_enc), enabled = 0, verified_at = NULL`,
      [user.id, encSecret]
    );
    return {
      secret,
      otpauthUri: buildOtpAuthUri({ secret, email: user.email }),
      enabled: false,
    };
  },

  async verifyAndEnable(userId, code) {
    const [row] = await query('SELECT totp_secret_enc FROM user_mfa WHERE user_id = ?', [userId]);
    if (!row) {
      throw Object.assign(new Error('Chưa khởi tạo thiết lập MFA cho tài khoản này.'), { statusCode: 400 });
    }
    const secret = decryptTotpSecret(row.totp_secret_enc);
    const matchedStep = findMatchingTotpStep(secret, code);
    if (matchedStep === null) {
      throw Object.assign(new Error('Mã xác thực 6 chữ số (TOTP) không đúng hoặc đã hết hạn.'), {
        statusCode: 400,
      });
    }
    await execute(
      'UPDATE user_mfa SET enabled = 1, verified_at = UTC_TIMESTAMP(), last_used_step = ? WHERE user_id = ?',
      [matchedStep, userId]
    );
    return { enabled: true };
  },

  async disable(userId, code) {
    const [row] = await query('SELECT totp_secret_enc, enabled, last_used_step FROM user_mfa WHERE user_id = ?', [userId]);
    if (!row || !row.enabled) return { enabled: false };
    const secret = decryptTotpSecret(row.totp_secret_enc);
    const matchedStep = findMatchingTotpStep(secret, code);
    if (matchedStep === null || (row.last_used_step !== null && matchedStep <= Number(row.last_used_step))) {
      throw Object.assign(new Error('Vui lòng nhập mã TOTP mới chưa sử dụng để tắt xác thực 2 lớp.'), {
        statusCode: 400,
      });
    }
    await execute('UPDATE user_mfa SET enabled = 0, verified_at = NULL, last_used_step = ? WHERE user_id = ?', [
      matchedStep,
      userId,
    ]);
    return { enabled: false };
  },

  async checkLoginMfa(userId, totpCode) {
    const [row] = await query('SELECT totp_secret_enc, enabled, last_used_step FROM user_mfa WHERE user_id = ?', [userId]);
    if (!row || !row.enabled) return { required: false, verified: true };
    if (!totpCode) {
      const err = new Error('Tài khoản đã bật xác thực 2 lớp (MFA). Vui lòng nhập mã TOTP 6 chữ số.');
      err.statusCode = 403;
      err.mfaRequired = true;
      throw err;
    }
    const secret = decryptTotpSecret(row.totp_secret_enc);
    const matchedStep = findMatchingTotpStep(secret, totpCode);
    if (matchedStep === null || (row.last_used_step !== null && matchedStep <= Number(row.last_used_step))) {
      const err = new Error('Mã xác thực 2 lớp (MFA TOTP) không hợp lệ hoặc đã được sử dụng.');
      err.statusCode = 401;
      err.mfaRequired = true;
      throw err;
    }
    await execute('UPDATE user_mfa SET last_used_step = ? WHERE user_id = ?', [matchedStep, userId]);
    return { required: true, verified: true };
  },
};
