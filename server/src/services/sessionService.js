import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { query, execute, transaction } from '../utils/db.js';
import { config } from '../utils/config.js';
import { generateToken, revokeUserTokens } from '../middlewares/authMiddleware.js';
import { userRepository } from '../repositories/userRepository.js';

export const ACCESS_COOKIE_NAME = 'ctump_access';
export const REFRESH_COOKIE_NAME = 'ctump_refresh';

const ACCESS_MAX_AGE_SEC = 30 * 60; // 30 phút
const REFRESH_MAX_AGE_SEC = 7 * 24 * 60 * 60; // 7 ngày

export function hashRefreshToken(rawToken) {
  return createHash('sha256').update(String(rawToken || '')).digest('hex');
}

export function parseCookies(cookieHeader) {
  const result = {};
  if (typeof cookieHeader !== 'string' || !cookieHeader.trim()) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function isSecureRequest(req) {
  if (!req) return config.nodeEnv === 'production';
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(req.hostname);
  return !local && (req.secure || req.headers['x-forwarded-proto'] === 'https' || config.nodeEnv === 'production');
}

export function setAuthCookies(res, req, { accessToken, refreshToken }) {
  const secureFlag = isSecureRequest(req) ? '; Secure' : '';
  const cookies = [];
  if (accessToken) {
    cookies.push(
      `${ACCESS_COOKIE_NAME}=${encodeURIComponent(accessToken)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${ACCESS_MAX_AGE_SEC}${secureFlag}`
    );
  }
  if (refreshToken) {
    cookies.push(
      `${REFRESH_COOKIE_NAME}=${encodeURIComponent(refreshToken)}; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=${REFRESH_MAX_AGE_SEC}${secureFlag}`
    );
  }
  if (cookies.length) {
    res.setHeader('Set-Cookie', cookies);
  }
}

export function clearAuthCookies(res, req) {
  const secureFlag = isSecureRequest(req) ? '; Secure' : '';
  res.setHeader('Set-Cookie', [
    `${ACCESS_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureFlag}`,
    `${REFRESH_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=0${secureFlag}`,
  ]);
}

function getClientIp(req) {
  return String(req?.ip || req?.socket?.remoteAddress || '').slice(0, 45) || null;
}

export const sessionService = {
  async createSession(user, req, familyId = null) {
    const id = `ses-${randomUUID().slice(0, 12)}`;
    const activeFamily = familyId || `fam-${randomUUID().slice(0, 12)}`;
    const rawRefreshToken = randomBytes(48).toString('base64url');
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const expiresAt = new Date(Date.now() + REFRESH_MAX_AGE_SEC * 1000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');

    await execute(
      `INSERT INTO auth_sessions
        (id, user_id, family_id, refresh_token_hash, is_revoked, ip_address, user_agent, expires_at)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?)`,
      [
        id,
        user.id,
        activeFamily,
        tokenHash,
        getClientIp(req),
        String(req?.headers?.['user-agent'] || '').slice(0, 500) || null,
        expiresAt,
      ]
    );

    const accessToken = await generateToken(user);
    return { sessionId: id, familyId: activeFamily, accessToken, refreshToken: rawRefreshToken };
  },

  async rotateRefreshToken(rawRefreshToken, req) {
    if (!rawRefreshToken) {
      throw Object.assign(new Error('Thiếu Refresh Token để gia hạn phiên đăng nhập.'), { statusCode: 401 });
    }
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const [existing] = await query('SELECT * FROM auth_sessions WHERE refresh_token_hash = ?', [tokenHash]);
    if (!existing) {
      throw Object.assign(new Error('Phiên làm việc không tồn tại hoặc đã bị thu hồi.'), { statusCode: 401 });
    }

    // Phát hiện dùng lại Refresh Token đã xoay vòng -> Thu hồi toàn bộ chuỗi family_id & token_version!
    if (existing.is_revoked) {
      await execute('UPDATE auth_sessions SET is_revoked = 1 WHERE family_id = ?', [existing.family_id]);
      await revokeUserTokens(existing.user_id);
      const err = new Error(
        'Phát hiện dấu hiệu sử dụng lại phiên đăng nhập đã xoay vòng. Toàn bộ phiên đã bị thu hồi để bảo vệ tài khoản.'
      );
      err.statusCode = 401;
      err.reuseDetected = true;
      err.userId = existing.user_id;
      throw err;
    }

    if (new Date(existing.expires_at).getTime() < Date.now()) {
      await execute('UPDATE auth_sessions SET is_revoked = 1 WHERE id = ?', [existing.id]);
      throw Object.assign(new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'), { statusCode: 401 });
    }

    const user = await userRepository.findById(existing.user_id);
    const [activeRow] = await query('SELECT is_active FROM users WHERE id = ?', [existing.user_id]);
    if (!user || !activeRow?.is_active) {
      await execute('UPDATE auth_sessions SET is_revoked = 1 WHERE family_id = ?', [existing.family_id]);
      throw Object.assign(new Error('Tài khoản đã bị vô hiệu hóa.'), { statusCode: 401 });
    }

    let nextSession;
    await transaction(async () => {
      nextSession = await this.createSession(user, req, existing.family_id);
      await execute('UPDATE auth_sessions SET is_revoked = 1, replaced_by = ? WHERE id = ?', [
        nextSession.sessionId,
        existing.id,
      ]);
    });

    return { user, ...nextSession };
  },

  async revokeAllForUser(userId) {
    if (!userId) return;
    await execute('UPDATE auth_sessions SET is_revoked = 1 WHERE user_id = ?', [userId]);
  },
};
