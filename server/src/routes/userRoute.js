import { Router } from 'express';
import { userController } from '../controllers/userController.js';
import { requireAuth, requireAdmin, limitLogin } from '../middlewares/authMiddleware.js';

const router = Router();

// GET /api/users — Yêu cầu đăng nhập
router.get('/', requireAuth, userController.getAll);
router.get('/me', requireAuth, (req, res) => res.json({ success: true, data: req.user }));
router.patch('/me/profile', requireAuth, userController.updateMyProfile);
router.post('/me/change-password', requireAuth, userController.changePassword);
router.post('/me/complete-setup', requireAuth, userController.completeSetup);

// GET /api/users/:id — Yêu cầu đăng nhập
router.get('/:id', requireAuth, userController.getById);

// POST /api/users — Chỉ ADMIN mới được tạo/sửa user
router.post('/', requireAuth, requireAdmin, userController.save);

// POST /api/users/login — PUBLIC (endpoint đăng nhập)
router.post('/login', limitLogin, userController.login);

// POST /api/users/logout — Thu hồi phiên đăng nhập hiện tại
router.post('/logout', requireAuth, userController.logout);

export default router;
