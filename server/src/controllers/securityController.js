import { totpService } from '../services/totpService.js';
import { securityAuditService } from '../services/securityAuditService.js';
import { ApiResponse } from '../dtos/apiResponse.js';

export const securityController = {
  // GET /api/security/mfa/status
  async getMfaStatus(req, res) {
    try {
      const status = await totpService.getStatus(req.user.id);
      return ApiResponse.success(status, 'Lấy trạng thái MFA TOTP thành công.').send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/security/mfa/setup
  async setupMfa(req, res) {
    try {
      const setupData = await totpService.setup(req.user);
      await securityAuditService.recordEvent({
        req,
        eventType: 'MFA_SETUP_INITIATED',
        resourceType: 'user_mfa',
        resourceId: req.user.id,
        outcome: 'SUCCESS',
      });
      return ApiResponse.success(setupData, 'Đã khởi tạo khóa bí mật MFA TOTP. Vui lòng quét và xác nhận mã 6 số.').send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/security/mfa/verify
  async verifyEnableMfa(req, res) {
    try {
      const result = await totpService.verifyAndEnable(req.user.id, req.body?.code);
      await securityAuditService.recordEvent({
        req,
        eventType: 'MFA_ENABLED',
        resourceType: 'user_mfa',
        resourceId: req.user.id,
        outcome: 'SUCCESS',
      });
      return ApiResponse.success(result, 'Đã kích hoạt bảo vệ xác thực 2 lớp (MFA TOTP) thành công!').send(res);
    } catch (err) {
      await securityAuditService.recordEvent({
        req,
        eventType: 'MFA_ENABLE_FAILED',
        resourceType: 'user_mfa',
        resourceId: req.user.id,
        outcome: 'FAILURE',
      });
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/security/mfa/disable
  async disableMfa(req, res) {
    try {
      const result = await totpService.disable(req.user.id, req.body?.code);
      await securityAuditService.recordEvent({
        req,
        eventType: 'MFA_DISABLED',
        resourceType: 'user_mfa',
        resourceId: req.user.id,
        outcome: 'SUCCESS',
      });
      return ApiResponse.success(result, 'Đã tắt xác thực 2 lớp (MFA TOTP).').send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // GET /api/security/audit-logs (Admin / SYSTEM_ADMIN)
  async listSecurityAuditLogs(req, res) {
    try {
      const logs = await securityAuditService.listRecent(req.query.limit || 100);
      return ApiResponse.success(logs, 'Lấy nhật ký an ninh bất biến thành công.').send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // GET /api/security/audit-logs/verify (Admin / SYSTEM_ADMIN)
  async verifySecurityAuditChain(_req, res) {
    try {
      const result = await securityAuditService.verifyStoredChain();
      return ApiResponse.success(
        result,
        result.valid
          ? `Chuỗi băm SHA-256 toàn vẹn (${result.totalChecked} bản ghi hợp lệ).`
          : `CẢNH BÁO: Phát hiện bất thường toàn vẹn nhật ký an ninh (${result.reason}).`
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },
};
