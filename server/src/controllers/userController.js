import { userService } from '../services/userService.js';
import { ApiResponse } from '../dtos/apiResponse.js';
import { isEffectiveAdmin, revokeUserTokens } from '../middlewares/authMiddleware.js';
import { totpService } from '../services/totpService.js';
import {
  sessionService,
  setAuthCookies,
  clearAuthCookies,
  parseCookies,
  REFRESH_COOKIE_NAME,
} from '../services/sessionService.js';
import { securityAuditService } from '../services/securityAuditService.js';
import { passwordResetService } from '../services/passwordResetService.js';

export const userController = {
  // GET /api/users
  async getAll(req, res) {
    try {
      const users = isEffectiveAdmin(req.user) ? await userService.getAll() : [req.user];
      return ApiResponse.success(users, 'Lấy danh sách người dùng thành công').send(res);
    } catch (err) {
      console.error('[userController.getAll]', err);
      return ApiResponse.error(err.message, 500).send(res);
    }
  },

  // GET /api/users/:id
  async getById(req, res) {
    try {
      const { id } = req.params;
      if (!isEffectiveAdmin(req.user) && id !== req.user.id) return ApiResponse.error('Bạn không có quyền truy cập tài khoản này.', 403).send(res);
      const user = await userService.getById(id);
      if (!user) {
        return ApiResponse.error('Không tìm thấy người dùng', 404).send(res);
      }
      return ApiResponse.success(user, 'Lấy thông tin người dùng thành công').send(res);
    } catch (err) {
      console.error('[userController.getById]', err);
      return ApiResponse.error(err.message, 500).send(res);
    }
  },

  // POST /api/users
  async save(req, res) {
    try {
      const saved = await userService.save(req.body);
      return ApiResponse.success(saved, 'Lưu thông tin người dùng thành công').send(res);
    } catch (err) {
      console.error('[userController.save]', err);
      return ApiResponse.error(err.message, 500).send(res);
    }
  },

  // POST /api/users/login (hoặc /api/auth/login)
  async login(req, res) {
    try {
      const { email, password, credential, totpCode } = req.body || {};
      const user = await userService.login(email, { password, credential });
      await totpService.checkLoginMfa(user.id, totpCode);
      const session = await sessionService.createSession(user, req);
      setAuthCookies(res, req, {
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
      });
      await securityAuditService.recordEvent({
        req,
        actor: user,
        eventType: 'LOGIN_SUCCESS',
        resourceType: 'auth_session',
        resourceId: session.sessionId,
        outcome: 'SUCCESS',
      });
      return ApiResponse.success({ ...user, token: session.accessToken }, 'Đăng nhập thành công').send(res);
    } catch (err) {
      console.error('[userController.login]', err);
      const unavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'PROTOCOL_CONNECTION_LOST'].includes(err.code);
      const status = unavailable ? 503 : err.code?.startsWith('ER_') ? 500 : err.statusCode || 401;
      await securityAuditService.recordEvent({
        req,
        actor: { email: req.body?.email || null },
        eventType: err.mfaRequired ? 'LOGIN_MFA_REQUIRED' : 'LOGIN_FAILURE',
        resourceType: 'auth_session',
        outcome: 'FAILURE',
        metadata: { status },
      });
      return res.status(status).json({
        success: false,
        message: err.message,
        data: null,
        ...(err.mfaRequired ? { mfaRequired: true } : {}),
        timestamp: new Date().toISOString(),
      });
    }
  },

  // POST /api/auth/refresh — Xoay vòng Refresh Token & phát hiện tái sử dụng
  async refresh(req, res) {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const rawRefresh = cookies[REFRESH_COOKIE_NAME] || req.body?.refreshToken || '';
      const rotated = await sessionService.rotateRefreshToken(rawRefresh, req);
      setAuthCookies(res, req, {
        accessToken: rotated.accessToken,
        refreshToken: rotated.refreshToken,
      });
      return ApiResponse.success(
        { ...rotated.user, token: rotated.accessToken },
        'Đã gia hạn phiên đăng nhập thành công.'
      ).send(res);
    } catch (err) {
      clearAuthCookies(res, req);
      await securityAuditService.recordEvent({
        req,
        actor: err.userId ? { id: err.userId } : null,
        eventType: err.reuseDetected ? 'REFRESH_TOKEN_REUSE_DETECTED' : 'REFRESH_TOKEN_FAILURE',
        resourceType: 'auth_session',
        outcome: 'DENIED',
      });
      return ApiResponse.error(err.message, err.statusCode || 401).send(res);
    }
  },

  // POST /api/users/logout (hoặc /api/auth/logout)
  async logout(req, res) {
    try {
      await sessionService.revokeAllForUser(req.user?.id);
      await revokeUserTokens(req.user?.id);
      clearAuthCookies(res, req);
      await securityAuditService.recordEvent({
        req,
        eventType: 'LOGOUT',
        resourceType: 'auth_session',
        resourceId: req.user?.id,
        outcome: 'SUCCESS',
      });
      return ApiResponse.success(null, 'Đã đăng xuất và thu hồi toàn bộ phiên đăng nhập thành công.').send(res);
    } catch (err) {
      console.error('[userController.logout]', err);
      return ApiResponse.error(err.message, 500).send(res);
    }
  },

  // POST /api/users/me/change-password
  async changePassword(req, res) {
    try {
      const { currentPassword, newPassword } = req.body || {};
      const updatedUser = await userService.changePassword(req.user.id, currentPassword, newPassword);
      await sessionService.revokeAllForUser(req.user.id);
      const nextSession = await sessionService.createSession(updatedUser, req);
      setAuthCookies(res, req, {
        accessToken: nextSession.accessToken,
        refreshToken: nextSession.refreshToken,
      });
      await securityAuditService.recordEvent({
        req,
        eventType: 'PASSWORD_CHANGED',
        resourceType: 'auth_credentials',
        resourceId: req.user.id,
        outcome: 'SUCCESS',
      });
      return ApiResponse.success(
        { ...updatedUser, token: nextSession.accessToken },
        'Đã đổi mật khẩu mạnh và thu hồi các phiên đăng nhập cũ thành công.'
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/auth/forgot-password — Gửi mã OTP 6 chữ số qua Email
  async forgotPassword(req, res) {
    try {
      const result = await passwordResetService.requestOtp(req.body?.email);
      await securityAuditService.recordEvent({
        req,
        actor: { email: req.body?.email || null },
        eventType: 'PASSWORD_RESET_OTP_REQUESTED',
        resourceType: 'auth_credentials',
        outcome: 'SUCCESS',
      });
      return ApiResponse.success(result, result.message).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 400).send(res);
    }
  },

  // POST /api/auth/reset-password — Xác thực mã OTP 6 số & đặt lại mật khẩu mới
  async resetPassword(req, res) {
    try {
      const { email, otpCode, newPassword } = req.body || {};
      const result = await passwordResetService.resetWithOtp({ email, otpCode, newPassword });
      await securityAuditService.recordEvent({
        req,
        actor: { id: result.userId, email },
        eventType: 'PASSWORD_RESET_COMPLETED',
        resourceType: 'auth_credentials',
        resourceId: result.userId,
        outcome: 'SUCCESS',
      });
      return ApiResponse.success(
        { reset: true },
        'Đặt lại mật khẩu thành công! Bạn có thể đăng nhập ngay bằng mật khẩu mới.'
      ).send(res);
    } catch (err) {
      await securityAuditService.recordEvent({
        req,
        actor: { email: req.body?.email || null },
        eventType: 'PASSWORD_RESET_FAILED',
        resourceType: 'auth_credentials',
        outcome: 'FAILURE',
      });
      return ApiResponse.error(err.message, err.statusCode || 400).send(res);
    }
  },

  // POST /api/users/me/complete-setup — Thiết lập tên hiển thị, email nhận thông báo & mật khẩu cho tài khoản mới
  async completeSetup(req, res) {
    try {
      const { name, notificationEmail, newPassword } = req.body || {};
      const updatedUser = await userService.completeAccountSetup(req.user.id, {
        name,
        notificationEmail,
        newPassword,
      });
      await sessionService.revokeAllForUser(req.user.id);
      const nextSession = await sessionService.createSession(updatedUser, req);
      setAuthCookies(res, req, {
        accessToken: nextSession.accessToken,
        refreshToken: nextSession.refreshToken,
      });
      await securityAuditService.recordEvent({
        req,
        actor: updatedUser,
        eventType: 'ACCOUNT_FIRST_LOGIN_SETUP_COMPLETED',
        resourceType: 'auth_credentials',
        resourceId: req.user.id,
        outcome: 'SUCCESS',
      });
      return ApiResponse.success(
        { ...updatedUser, hasPassword: true, token: nextSession.accessToken },
        'Đã hoàn tất thiết lập thông tin và mật khẩu hệ thống thành công!'
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // PATCH /api/users/me/profile — Lưu hồ sơ cá nhân mặc định trên máy chủ (thay vì localStorage)
  async updateMyProfile(req, res) {
    try {
      const updated = await userService.updateProfile(req.user.id, req.body || {});
      return ApiResponse.success(updated, 'Đã cập nhật thông tin cá nhân trên máy chủ.').send(res);
    } catch (err) {
      console.error('[userController.updateMyProfile]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },
};
