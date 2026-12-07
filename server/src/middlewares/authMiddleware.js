import jwt from 'jsonwebtoken';
import { ApiResponse } from '../dtos/apiResponse.js';
import { config } from '../utils/config.js';
import { query, execute } from '../utils/db.js';
import { UserModel } from '../models/userModel.js';
import { ACCESS_COOKIE_NAME, parseCookies } from '../services/sessionService.js';

export async function generateToken(user) {
  const [credential] = await query('SELECT token_version FROM auth_credentials WHERE user_id=?', [user.id]);
  return jwt.sign({ email: user.email, version: credential?.token_version || 0 }, config.jwtSecret, {
    subject: String(user.id), expiresIn: '30m', issuer: 'ctump-docugov', audience: 'ctump-docugov-client', algorithm: 'HS256',
  });
}
export async function requireAuth(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const cookieToken = !bearerToken ? parseCookies(req.headers.cookie)[ACCESS_COOKIE_NAME] || '' : '';
  const rawToken = bearerToken || cookieToken;
  if (!rawToken) return ApiResponse.error('Vui lòng đăng nhập để tiếp tục.', 401).send(res);
  let payload;
  try {
    payload = jwt.verify(rawToken, config.jwtSecret, { algorithms: ['HS256'], issuer: 'ctump-docugov', audience: 'ctump-docugov-client' });
    if (!payload.sub) throw new Error('Missing subject');
  } catch {
    return ApiResponse.error('Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.', 401).send(res);
  }
  try {
    const [row] = await query('SELECT u.*,COALESCE(c.token_version,0) AS token_version,(c.password_hash IS NOT NULL) AS has_password FROM users u LEFT JOIN auth_credentials c ON c.user_id=u.id WHERE u.id=?', [payload.sub]);
    if (!row || !row.is_active || row.token_version !== payload.version) return ApiResponse.error('Phiên đăng nhập đã bị thu hồi.', 401).send(res);
    req.user = UserModel.fromRow(row).toObject();
    next();
  } catch (error) { next(error); }
}
export async function revokeUserTokens(userId) {
  if (!userId) return;
  await execute(
    'INSERT INTO auth_credentials (user_id, password_hash, token_version) VALUES (?, NULL, 1) ON DUPLICATE KEY UPDATE token_version = token_version + 1',
    [userId]
  );
}
export const VALID_USER_ROLES = [
  'USER',
  'DEPT_HEAD',
  'KHCN_REVIEWER',
  'RECTOR',
  'CLERK',
  'SYSTEM_ADMIN',
  'ADMIN',
];

function normalizeRole(user) {
  if (!user) return '';
  return String(user.role || '').trim().toUpperCase();
}

export function isEffectiveAdmin(user) {
  const role = normalizeRole(user);
  return role === 'ADMIN' || role === 'SYSTEM_ADMIN';
}

export function canViewInstitutionalDossiers(user) {
  const role = normalizeRole(user);
  return ['ADMIN', 'KHCN_REVIEWER', 'RECTOR', 'CLERK'].includes(role);
}

export function canReviewDossier(user) {
  const role = normalizeRole(user);
  return ['ADMIN', 'KHCN_REVIEWER'].includes(role);
}

export function canIssueAndArchiveDossier(user) {
  const role = normalizeRole(user);
  return ['ADMIN', 'CLERK', 'RECTOR'].includes(role);
}

export function requireAdmin(req, res, next) {
  if (!req.user) return ApiResponse.error('Vui lòng đăng nhập để tiếp tục.', 401).send(res);
  if (!isEffectiveAdmin(req.user)) return ApiResponse.error('Chỉ quản trị viên hệ thống được phép thực hiện thao tác này.', 403).send(res);
  next();
}

export function requireReviewer(req, res, next) {
  if (!req.user) return ApiResponse.error('Vui lòng đăng nhập để tiếp tục.', 401).send(res);
  if (!canReviewDossier(req.user)) {
    return ApiResponse.error('Chỉ Chuyên viên thẩm định Phòng KH&CN được phép thực hiện thao tác này (Phân tách nhiệm vụ ISO 27001).', 403).send(res);
  }
  next();
}

export function requireClericalOrRector(req, res, next) {
  if (!req.user) return ApiResponse.error('Vui lòng đăng nhập để tiếp tục.', 401).send(res);
  if (!canIssueAndArchiveDossier(req.user)) {
    return ApiResponse.error('Chỉ Văn thư - Lưu trữ hoặc Ban Giám hiệu được phép cấp số, đóng dấu và lưu trữ hồ sơ (Nghị định 30/2020/NĐ-CP).', 403).send(res);
  }
  next();
}
export const optionalAuth = (req, res, next) => req.headers.authorization ? requireAuth(req, res, next) : next();

export { limitLogin } from './loginLimiter.js';
