import { Router } from 'express';
import { securityController } from '../controllers/securityController.js';
import { requireAuth, requireAdmin } from '../middlewares/authMiddleware.js';

const router = Router();
router.use(requireAuth);

// Xác thực 2 lớp MFA TOTP (RFC 6238)
router.get('/mfa/status', securityController.getMfaStatus);
router.post('/mfa/setup', securityController.setupMfa);
router.post('/mfa/verify', securityController.verifyEnableMfa);
router.post('/mfa/disable', securityController.disableMfa);

// Nhật ký An ninh bất biến & Kiểm tra toàn vẹn Hash-Chain (Luật ANM 116 & ISO 27001 A.8.15)
router.get('/audit-logs', requireAdmin, securityController.listSecurityAuditLogs);
router.get('/audit-logs/verify', requireAdmin, securityController.verifySecurityAuditChain);

export default router;
