import { Router } from 'express';
import { checkDb } from '../utils/db.js';
import { limitLogin, requireAuth } from '../middlewares/authMiddleware.js';
import { createRateLimiter } from '../middlewares/rateLimiter.js';
import userRoute from './userRoute.js';
import templateRoute from './templateRoute.js';
import dossierRoute from './dossierRoute.js';
import auditRoute from './auditRoute.js';
import emailRoute from './emailRoute.js';
import privacyRoute from './privacyRoute.js';
import registryRoute from './registryRoute.js';
import securityRoute from './securityRoute.js';
import { userController } from '../controllers/userController.js';

const router = Router();
router.use((_req,res,next) => { res.setHeader('Cache-Control','no-store'); next(); });

// =========================================================================
// 1. Hệ thống & Giám sát kết nối (Health Check)
// =========================================================================
router.get('/live', (_req,res) => res.json({success:true}));
router.get('/status', async (req, res) => {
  try { await checkDb(); } catch { return res.status(503).json({success:false,databaseConnected:false,message:'Cơ sở dữ liệu hoặc schema chưa sẵn sàng.'}); }
  res.json({
    success: true,
    message: 'CTUMP CGCN Backend API đang hoạt động',
    databaseConnected: true,
    timestamp: new Date().toISOString(),
  });
});

// =========================================================================
// 2. Định tuyến đồng bộ 3-Layer (Route -> Controller -> Service -> Repository)
// =========================================================================
router.use('/users', userRoute);
router.use('/templates', templateRoute);
router.use('/dossiers', dossierRoute);
router.use('/applications', dossierRoute);
router.use('/projects', dossierRoute);
router.use('/audit-logs', auditRoute);
router.use('/email-logs', emailRoute);
router.use('/privacy', privacyRoute);
router.use('/registry', registryRoute);
router.use('/security', securityRoute);

const limitPasswordReset = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: 'Bạn đã gửi quá nhiều yêu cầu đặt lại mật khẩu. Vui lòng thử lại sau 15 phút.',
});

// Alias đăng nhập, khôi phục mật khẩu, gia hạn phiên & đăng xuất
router.post('/auth/login', limitLogin, userController.login);
router.post('/auth/forgot-password', limitPasswordReset, userController.forgotPassword);
router.post('/auth/reset-password', limitPasswordReset, userController.resetPassword);
router.post('/auth/refresh', userController.refresh);
router.post('/auth/logout', requireAuth, userController.logout);

export default router;
