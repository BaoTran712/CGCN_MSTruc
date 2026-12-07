import { Router } from 'express';
import { templateController } from '../controllers/templateController.js';
import { requireAuth, requireAdmin } from '../middlewares/authMiddleware.js';
import {
  uploadTemplateDocx,
  uploadTemplateDocxMemory,
  uploadTemplatePairMemory,
  verifyUploadedFiles,
} from '../middlewares/uploadMiddleware.js';

const router = Router();

// GET /api/templates — Đọc danh sách biểu mẫu (Yêu cầu đăng nhập)
router.get('/', requireAuth, templateController.getAll);

// POST /api/templates/extract-variables — Quét biến từ 1 hoặc nhiều file Word đi chung (Chỉ ADMIN)
router.post(
  '/extract-variables',
  requireAuth,
  requireAdmin,
  uploadTemplateDocxMemory.fields([
    { name: 'file', maxCount: 1 },
    { name: 'files', maxCount: 10 },
  ]),
  verifyUploadedFiles,
  templateController.extractVariables
);

// POST /api/templates/auto-diff — So sánh 2 file (Trống + Đã điền) để tự động gắn biến (Chỉ ADMIN)
router.post(
  '/auto-diff',
  requireAuth,
  requireAdmin,
  uploadTemplatePairMemory.fields([
    { name: 'blankFile', maxCount: 1 },
    { name: 'filledFile', maxCount: 1 },
  ]),
  verifyUploadedFiles,
  templateController.autoDiffTemplates
);

// POST /api/templates/preview-docx — Thử nhập form & tải thử file Word trước khi lưu (Chỉ ADMIN)
router.post(
  '/preview-docx',
  requireAuth,
  requireAdmin,
  uploadTemplateDocxMemory.single('file'),
  verifyUploadedFiles,
  templateController.previewDynamicTemplate
);

// POST /api/templates/inject-variables — Xuất file Word (.docx) đã chèn biến {ten_bien} để kiểm tra & tiếp tục (Chỉ ADMIN)
router.post(
  '/inject-variables',
  requireAuth,
  requireAdmin,
  uploadTemplateDocxMemory.single('file'),
  verifyUploadedFiles,
  templateController.injectVariables
);

// POST /api/templates/upload — Upload 1 hoặc nhiều file Word & lưu cấu hình biểu mẫu động (Chỉ ADMIN)
router.post(
  '/upload',
  requireAuth,
  requireAdmin,
  uploadTemplateDocx.fields([
    { name: 'file', maxCount: 1 },
    { name: 'files', maxCount: 10 },
  ]),
  verifyUploadedFiles,
  templateController.uploadDynamicTemplate
);

// GET /api/templates/:id/file — Tải file Word mẫu (.docx) để chỉnh sửa hoặc kết xuất
router.get('/:id/file', requireAuth, templateController.downloadTemplateFile);

// GET /api/templates/:id — Đọc chi tiết biểu mẫu (Yêu cầu đăng nhập)
router.get('/:id', requireAuth, templateController.getById);

// POST /api/templates — Tạo/cập nhật biểu mẫu (Chỉ ADMIN)
router.post('/', requireAuth, requireAdmin, templateController.save);

// DELETE /api/templates/:id — Xóa mềm biểu mẫu động (Chỉ ADMIN)
router.delete('/:id', requireAuth, requireAdmin, templateController.remove);

export default router;
