import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { query, execute } from '../utils/db.js';
import { hashPassword, validateStrongPassword } from '../utils/passwords.js';
import { emailService } from './emailService.js';
import { sessionService } from './sessionService.js';

const OTP_TTL_MS = 15 * 60 * 1000; // 15 phút
const MAX_OTP_ATTEMPTS = 5;

function hashOtp(email, code) {
  return createHash('sha256')
    .update(`${String(email).trim().toLowerCase()}:${String(code).trim()}`)
    .digest('hex');
}

function toMysqlUtc(ms) {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

async function purgeExpiredOtps() {
  try {
    await execute('DELETE FROM password_reset_otps WHERE expires_at < UTC_TIMESTAMP()');
  } catch {
    // Non-fatal cleanup
  }
}

export const passwordResetService = {
  async requestOtp(rawEmail) {
    await purgeExpiredOtps();
    const cleanEmail = String(rawEmail || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw Object.assign(new Error('Vui lòng nhập địa chỉ email hợp lệ.'), { statusCode: 400 });
    }

    const [user] = await query(
      'SELECT id, email, name, is_active FROM users WHERE LOWER(email) = ? LIMIT 1',
      [cleanEmail]
    );

    if (user && user.is_active) {
      const code = String(randomInt(100000, 1000000));
      const codeHash = hashOtp(cleanEmail, code);
      const expiresAtSql = toMysqlUtc(Date.now() + OTP_TTL_MS);

      await execute(
        `INSERT INTO password_reset_otps (email, user_id, code_hash, attempts, expires_at, created_at)
         VALUES (?, ?, ?, 0, ?, UTC_TIMESTAMP())
         ON DUPLICATE KEY UPDATE
           user_id = VALUES(user_id),
           code_hash = VALUES(code_hash),
           attempts = 0,
           expires_at = VALUES(expires_at),
           created_at = UTC_TIMESTAMP()`,
        [cleanEmail, user.id, codeHash, expiresAtSql]
      );

      await emailService.sendEmail({
        dossierId: null,
        recipientEmail: user.email,
        recipientName: user.name || user.email,
        subject: '[CTUMP DocuGov] Mã xác thực đặt lại mật khẩu (hiệu lực 15 phút)',
        stepName: 'Khôi phục mật khẩu (OTP 6 chữ số)',
        bypassConsent: true,
        content:
          `Mã xác thực đặt lại mật khẩu tài khoản CTUMP DocuGov của bạn là: ${code}\n\n` +
          `• Hiệu lực của mã: 15 phút kể từ thời điểm gửi.\n` +
          `• Tuyệt đối không chia sẻ mã này cho bất kỳ ai.\n` +
          `• Nếu bạn không yêu cầu đặt lại mật khẩu, vui lòng bỏ qua email này.`,
      });
    }

    return {
      sent: true,
      expiresInMinutes: 15,
      message:
        'Nếu địa chỉ email đã được đăng ký, hệ thống đã gửi mã xác thực 6 chữ số về hộp thư của bạn. Vui lòng kiểm tra cả Hộp thư đến và mục Spam/Thư rác.',
    };
  },

  async resetWithOtp({ email, otpCode, newPassword }) {
    await purgeExpiredOtps();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanOtp = String(otpCode || '').replace(/\s+/g, '');

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw Object.assign(new Error('Địa chỉ email không hợp lệ.'), { statusCode: 400 });
    }
    if (!/^\d{6}$/.test(cleanOtp)) {
      throw Object.assign(new Error('Mã xác thực phải gồm đúng 6 chữ số.'), { statusCode: 400 });
    }

    validateStrongPassword(newPassword);

    const [record] = await query(
      'SELECT email, user_id, code_hash, attempts, expires_at FROM password_reset_otps WHERE email = ? LIMIT 1',
      [cleanEmail]
    );
    const expiresAtMs = record?.expires_at ? new Date(record.expires_at).getTime() : 0;
    if (!record || Date.now() > expiresAtMs) {
      await execute('DELETE FROM password_reset_otps WHERE email = ?', [cleanEmail]);
      throw Object.assign(
        new Error('Mã xác thực không tồn tại hoặc đã hết hạn. Vui lòng yêu cầu gửi lại mã mới.'),
        { statusCode: 400 }
      );
    }

    const nextAttempts = Number(record.attempts || 0) + 1;
    if (nextAttempts > MAX_OTP_ATTEMPTS) {
      await execute('DELETE FROM password_reset_otps WHERE email = ?', [cleanEmail]);
      throw Object.assign(
        new Error('Bạn đã nhập sai mã xác thực quá 5 lần. Vui lòng yêu cầu mã mới.'),
        { statusCode: 429 }
      );
    }

    await execute('UPDATE password_reset_otps SET attempts = ? WHERE email = ?', [nextAttempts, cleanEmail]);

    const candidateHash = hashOtp(cleanEmail, cleanOtp);
    const valid = timingSafeEqual(
      Buffer.from(candidateHash, 'hex'),
      Buffer.from(record.code_hash, 'hex')
    );
    if (!valid) {
      throw Object.assign(new Error('Mã xác thực 6 chữ số không chính xác. Vui lòng kiểm tra lại email.'), {
        statusCode: 400,
      });
    }

    const newHash = await hashPassword(newPassword);
    await execute(
      `INSERT INTO auth_credentials (user_id, password_hash, token_version)
       VALUES (?, ?, 1)
       ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), token_version = token_version + 1`,
      [record.user_id, newHash]
    );
    await sessionService.revokeAllForUser(record.user_id);
    await execute('DELETE FROM password_reset_otps WHERE email = ?', [cleanEmail]);

    return {
      userId: record.user_id,
      reset: true,
    };
  },
};
