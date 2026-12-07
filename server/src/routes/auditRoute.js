import { Router } from 'express';
import { auditController } from '../controllers/auditController.js';
import { requireAuth, requireAdmin } from '../middlewares/authMiddleware.js';

const router = Router();

// GET /api/audit-logs — Nhật ký kiểm toán chỉ đọc (đã loại bỏ POST từ client để chống giả mạo log theo ISO 27001 A.8.15)
router.get('/', requireAuth, requireAdmin, auditController.getAll);

export default router;
