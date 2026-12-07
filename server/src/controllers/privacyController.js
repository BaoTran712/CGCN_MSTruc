import { privacyService } from '../services/privacyService.js';
import { ApiResponse } from '../dtos/apiResponse.js';

function getClientIp(req) {
  return req.ip || req.socket?.remoteAddress || null;
}

export const privacyController = {
  // GET /api/privacy/policy (Public)
  async getPublicPolicy(_req, res) {
    try {
      const policy = await privacyService.getActivePolicy();
      return ApiResponse.success(policy, 'Lấy Chính sách Bảo vệ Dữ liệu Cá nhân thành công.').send(res);
    } catch (err) {
      console.error('[privacyController.getPublicPolicy]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // GET /api/privacy/me
  async getMySummary(req, res) {
    try {
      const summary = await privacyService.getUserPrivacySummary(req.user.id);
      return ApiResponse.success(summary, 'Lấy thông tin quyền riêng tư thành công.').send(res);
    } catch (err) {
      console.error('[privacyController.getMySummary]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/privacy/consents
  async saveConsents(req, res) {
    try {
      const summary = await privacyService.saveUserConsents(req.user.id, {
        policyVersion: req.body?.policyVersion,
        consents: req.body?.consents,
        ipAddress: getClientIp(req),
        userAgent: req.headers['user-agent'] || null,
      });
      return ApiResponse.success(summary, 'Đã ghi nhận lựa chọn đồng ý xử lý dữ liệu cá nhân.').send(res);
    } catch (err) {
      console.error('[privacyController.saveConsents]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // GET /api/privacy/export
  async exportMyData(req, res) {
    try {
      const payload = await privacyService.exportUserPersonalData(req.user);
      return ApiResponse.success(payload, 'Kết xuất dữ liệu cá nhân thành công.').send(res);
    } catch (err) {
      console.error('[privacyController.exportMyData]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // GET /api/privacy/admin/users/:userId/export
  async exportUserDataByAdmin(req, res) {
    try {
      const payload = await privacyService.exportUserPersonalDataByAdmin(req.params.userId);
      return ApiResponse.success(payload, 'Kết xuất dữ liệu cá nhân theo yêu cầu chủ thể dữ liệu thành công.').send(res);
    } catch (err) {
      console.error('[privacyController.exportUserDataByAdmin]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/privacy/requests
  async createRequest(req, res) {
    try {
      const created = await privacyService.createDsarRequest(
        req.user,
        {
          requestType: req.body?.requestType,
          details: req.body?.details,
          hasThirdParty: Boolean(req.body?.hasThirdParty),
        },
        {
          ipAddress: getClientIp(req),
          userAgent: req.headers['user-agent'] || null,
        }
      );
      return ApiResponse.success(
        created,
        'Đã tiếp nhận yêu cầu thực thi quyền chủ thể dữ liệu (SLA phản hồi tiếp nhận: 02 ngày làm việc).',
        201
      ).send(res);
    } catch (err) {
      console.error('[privacyController.createRequest]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // GET /api/privacy/admin/requests
  async listAdminRequests(_req, res) {
    try {
      const items = await privacyService.listAllDsarRequests();
      return ApiResponse.success(items, 'Lấy danh sách yêu cầu DSAR thành công.').send(res);
    } catch (err) {
      console.error('[privacyController.listAdminRequests]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // PATCH /api/privacy/admin/requests/:id
  async resolveAdminRequest(req, res) {
    try {
      const updated = await privacyService.resolveDsarRequest(req.params.id, req.user, {
        status: req.body?.status,
        resolutionNote: req.body?.resolutionNote,
        executeAnonymize: Boolean(req.body?.executeAnonymize),
      });
      return ApiResponse.success(updated, 'Đã cập nhật kết quả xử lý yêu cầu chủ thể dữ liệu.').send(res);
    } catch (err) {
      console.error('[privacyController.resolveAdminRequest]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/privacy/admin/requests/:id/extend
  async extendAdminRequest(req, res) {
    try {
      const updated = await privacyService.extendDsarDeadline(req.params.id, req.user, req.body?.reason);
      return ApiResponse.success(updated, 'Đã gia hạn thời hạn xử lý yêu cầu (01 lần theo Điều 5 NĐ 356/2025/NĐ-CP).').send(res);
    } catch (err) {
      console.error('[privacyController.extendAdminRequest]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // GET /api/privacy/admin/incidents
  async listIncidents(_req, res) {
    try {
      const items = await privacyService.listIncidents();
      return ApiResponse.success(items, 'Lấy danh sách sự cố dữ liệu cá nhân thành công.').send(res);
    } catch (err) {
      console.error('[privacyController.listIncidents]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/privacy/admin/incidents
  async createIncident(req, res) {
    try {
      const created = await privacyService.createIncident(req.user, req.body || {});
      return ApiResponse.success(
        created,
        'Đã ghi nhận sự cố và kích hoạt đồng hồ đếm ngược 72 giờ báo cáo Cục A05.',
        201
      ).send(res);
    } catch (err) {
      console.error('[privacyController.createIncident]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // PATCH /api/privacy/admin/incidents/:id
  async updateIncident(req, res) {
    try {
      const updated = await privacyService.updateIncident(req.params.id, req.body || {});
      return ApiResponse.success(updated, 'Đã cập nhật hồ sơ sự cố bảo vệ dữ liệu cá nhân.').send(res);
    } catch (err) {
      console.error('[privacyController.updateIncident]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // GET /api/privacy/admin/incidents/:id/mau-08 (?format=docx supported)
  async exportMau08(req, res) {
    try {
      if (String(req.query.format || '').toLowerCase() === 'docx') {
        const { incidentId, buffer } = await privacyService.exportIncidentMau08Docx(req.params.id);
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        );
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="Mau-08-ND356-${incidentId}.docx"`
        );
        return res.status(200).send(buffer);
      }
      const report = await privacyService.exportIncidentMau08(req.params.id);
      return ApiResponse.success(report, 'Kết xuất báo cáo Mẫu số 08 (NĐ 356/2025/NĐ-CP) thành công.').send(res);
    } catch (err) {
      console.error('[privacyController.exportMau08]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },
};
