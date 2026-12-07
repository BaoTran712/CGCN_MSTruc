import { Router } from 'express';
import { privacyController } from '../controllers/privacyController.js';
import { requireAuth, requireAdmin } from '../middlewares/authMiddleware.js';

const router = Router();

// Public: Xem Chính sách Bảo vệ Dữ liệu Cá nhân hiện hành trước khi đăng nhập
router.get('/policy', privacyController.getPublicPolicy);

// Authenticated Data Subject Endpoints (Luật 91/2025/QH15 & NĐ 356/2025/NĐ-CP)
router.get('/me', requireAuth, privacyController.getMySummary);
router.post('/consents', requireAuth, privacyController.saveConsents);
router.get('/export', requireAuth, privacyController.exportMyData);
router.post('/requests', requireAuth, privacyController.createRequest);

// Admin / DPO Endpoints (Quản lý SLA DSAR, Ẩn danh hóa tài khoản & Sự cố 72h Mẫu số 08)
router.get('/admin/users/:userId/export', requireAuth, requireAdmin, privacyController.exportUserDataByAdmin);
router.get('/admin/requests', requireAuth, requireAdmin, privacyController.listAdminRequests);
router.patch('/admin/requests/:id', requireAuth, requireAdmin, privacyController.resolveAdminRequest);
router.post('/admin/requests/:id/extend', requireAuth, requireAdmin, privacyController.extendAdminRequest);
router.get('/admin/incidents', requireAuth, requireAdmin, privacyController.listIncidents);
router.post('/admin/incidents', requireAuth, requireAdmin, privacyController.createIncident);
router.patch('/admin/incidents/:id', requireAuth, requireAdmin, privacyController.updateIncident);
router.get('/admin/incidents/:id/mau-08', requireAuth, requireAdmin, privacyController.exportMau08);

export default router;
