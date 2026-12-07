import { Router } from 'express';
import { registryController } from '../controllers/registryController.js';
import {
  requireAuth,
  requireAdmin,
  requireClericalOrRector,
} from '../middlewares/authMiddleware.js';
import { requireDossierAccess } from '../middlewares/dossierAccess.js';

const router = Router();

router.use(requireAuth);
router.param('id', requireDossierAccess);

// Danh mục hồ sơ lưu trữ năm (Phụ lục V NĐ 30)
router.get('/catalogs', registryController.listCatalogs);
router.post('/catalogs', requireClericalOrRector, registryController.createCatalog);

// Sổ đăng ký văn bản đi (Điều 15 & 16 NĐ 30)
router.get('/outgoing', requireClericalOrRector, registryController.listOutgoing);
router.post('/outgoing', requireClericalOrRector, registryController.issueOutgoingNumber);

// Nghiệp vụ Sao y điện tử, Kiểm chứng chữ ký số, PDF/A-2b & Đóng gói nộp lưu SIP Phụ lục VI
router.post('/dossiers/:id/sao-y', requireClericalOrRector, registryController.createSaoY);
router.patch('/dossiers/:id/metadata', requireClericalOrRector, registryController.updateMetadata);
router.get('/dossiers/:id/verify-signature', registryController.verifyDossierSignature);
router.post('/dossiers/:id/convert-pdfa', requireClericalOrRector, registryController.convertDossierPdfA);
router.post('/dossiers/:id/sip-package', requireClericalOrRector, registryController.buildSipPackage);

// Quản trị Phân tách nhiệm vụ 6 vai trò (ISO/IEC 27001 A.5.3)
router.patch('/roles/:userId', requireAdmin, registryController.assignUserRole);

export default router;
