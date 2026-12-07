import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scryptCallback);

// Tham số cường độ cao theo khuyến nghị OWASP / ISO 27001: N=32768, r=8, p=1
const SCRYPT_PARAMS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function validateStrongPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
    throw Object.assign(new Error('Mật khẩu cần có độ dài từ 12 đến 256 ký tự.'), { statusCode: 400 });
  }
  const hasLower = /[a-z]/.test(password);
  const hasUpper = /[A-Z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  if (!hasLower || !hasUpper || !hasDigit) {
    throw Object.assign(
      new Error('Mật khẩu mạnh phải bao gồm chữ hoa, chữ thường và chữ số.'),
      { statusCode: 400 }
    );
  }
}

export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
    throw new Error('Mật khẩu cần từ 12 đến 256 ký tự.');
  }
  const salt = randomBytes(16).toString('hex');
  const key = await scryptAsync(password, salt, 64, SCRYPT_PARAMS);
  return `scrypt2$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$${salt}$${key.toString('hex')}`;
}

export async function verifyPassword(password, encoded) {
  if (typeof password !== 'string' || password.length > 256) return false;
  const parts = String(encoded || '').split('$');

  // Định dạng tăng cường scrypt2$N$r$p$salt$hash
  if (parts[0] === 'scrypt2' && parts.length === 6) {
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = parts[4];
    const hash = parts[5];
    if (!Number.isInteger(N) || N < 1024 || !/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(hash)) {
      return false;
    }
    const key = await scryptAsync(password, salt, 64, { N, r, p, maxmem: 128 * 1024 * 1024 });
    return timingSafeEqual(key, Buffer.from(hash, 'hex'));
  }

  // Tương thích ngược định dạng scrypt$salt$hash hiện hữu
  if (parts[0] === 'scrypt' && parts.length === 3) {
    const [, salt, hash] = parts;
    if (!/^[a-f0-9]{32}$/.test(salt || '') || !/^[a-f0-9]{128}$/.test(hash || '')) return false;
    const key = await scryptAsync(password, salt, 64);
    return timingSafeEqual(key, Buffer.from(hash, 'hex'));
  }

  return false;
}
