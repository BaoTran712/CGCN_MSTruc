import { Router } from 'express';
import { dossierController } from '../controllers/dossierController.js';
import { uploadSignedAndEvidence, uploadFinalSignedPdf, uploadRevisionFiles, verifyUploadedFiles, enforceTotalUploadBudget } from '../middlewares/uploadMiddleware.js';
import { sanitizePayloadMiddleware } from '../utils/sanitizer.js';
import {
  requireAuth,
  requireAdmin,
  requireReviewer,
  requireClericalOrRector,
} from '../middlewares/authMiddleware.js';
import { requireDossierAccess } from '../middlewares/dossierAccess.js';

const router = Router();

// Áp dụng middleware làm sạch payload & nhận diện token cho toàn bộ route quản lý đơn
router.use(sanitizePayloadMiddleware);
router.use(requireAuth);
router.param('id', requireDossierAccess);

// Dọn dẹp dữ liệu rác & file mồ côi
router.post('/cleanup-garbage', requireAdmin, dossierController.cleanupGarbage);

// Lấy danh sách & chi tiết đơn
router.get('/', dossierController.getAll);
router.get('/:id', dossierController.getById);

// BƯỚC 1: Thầy/Cô gửi đơn mới (SUBMITTED - v1)
router.post('/', dossierController.create);

// BƯỚC 2A [LUỒNG FALSE]: Chuyên viên KH&CN trả về sửa lỗi (RETURNED_FOR_REVISION)
router.patch('/:id/return-revision', requireReviewer, dossierController.returnForRevision);
router.post('/:id/return-revision', requireReviewer, dossierController.returnForRevision);
router.post('/:id/precheck', requireReviewer, dossierController.adminPrecheck);

// BƯỚC 2B [LUỒNG FALSE]: Thầy/Cô chỉnh sửa & nộp lại (SUBMITTED - v2, v3...)
router.patch('/:id/resubmit-1a', dossierController.resubmit1a);
router.put('/:id/resubmit-1a', dossierController.resubmit1a);
router.post('/:id/resubmit-1a', dossierController.resubmit1a);
router.patch('/:id/resubmit-2a', dossierController.resubmit2a);
router.put('/:id/resubmit-2a', dossierController.resubmit2a);
router.post('/:id/resubmit-2a', dossierController.resubmit2a);
router.put('/:id/resubmit', dossierController.resubmit);
router.post('/:id/resubmit', dossierController.resubmit);
router.patch('/:id/resubmit', dossierController.resubmit);
router.post('/:id/resubmit-file', enforceTotalUploadBudget(), uploadRevisionFiles.array('files', 20), verifyUploadedFiles, dossierController.resubmitWithFiles);
router.put('/:id/resubmit-file', enforceTotalUploadBudget(), uploadRevisionFiles.array('files', 20), verifyUploadedFiles, dossierController.resubmitWithFiles);
router.put('/:id', dossierController.updateFormData);
router.post('/:id/rollback', requireReviewer, dossierController.rollback);

// BƯỚC 3 [LUỒNG TRUE / SAU KHI SỬA XONG]: Chuyên viên KH&CN nhấn Duyệt (VALIDATED + gửi Mail kèm PDF v{current_version})
router.patch('/:id/approve', requireReviewer, dossierController.approve);
router.post('/:id/approve', requireReviewer, dossierController.approve);

// BƯỚC 4: Thầy/Cô upload bản ký phòng ban + minh chứng (PENDING_SIGNED_REVIEW - Chờ duyệt)
router.post('/:id/reupload-signed', enforceTotalUploadBudget(), uploadSignedAndEvidence.array('files', 50), verifyUploadedFiles, dossierController.reuploadSigned);
router.post('/:id/faculty-signed', enforceTotalUploadBudget(), uploadSignedAndEvidence.array('files', 50), verifyUploadedFiles, dossierController.uploadFacultySignature);

// BƯỚC 5: Chuyên viên KH&CN chuyển sang Chờ ký Hiệu trưởng (WAITING_RECTOR_SIGNATURE)
router.patch('/:id/submit-to-rector', requireReviewer, dossierController.submitToRector);
router.post('/:id/submit-to-rector', requireReviewer, dossierController.submitToRector);
router.post('/:id/school-signing', requireReviewer, dossierController.updateSchoolSigning);

// BƯỚC 6: Văn thư / Ban Giám hiệu xác nhận Đã ký & Lưu trữ (SIGNED_ARCHIVED + gửi Mail kèm PDF cuối cùng)
const finalSignedUploadFields = uploadFinalSignedPdf.fields([
  { name: 'file', maxCount: 1 },
  { name: 'file1a', maxCount: 1 },
  { name: 'file2a', maxCount: 1 },
]);
router.patch('/:id/confirm-signed', requireClericalOrRector, enforceTotalUploadBudget(), finalSignedUploadFields, verifyUploadedFiles, dossierController.confirmSigned);
router.post('/:id/confirm-signed', requireClericalOrRector, enforceTotalUploadBudget(), finalSignedUploadFields, verifyUploadedFiles, dossierController.confirmSigned);
router.post('/:id/complete', requireClericalOrRector, enforceTotalUploadBudget(), finalSignedUploadFields, verifyUploadedFiles, dossierController.completeDossier);

// Xuất file PDF chuẩn theo phiên bản mới nhất
router.post('/:id/revision-file-pdf', dossierController.revisionFilePdf);
router.get('/:id/export-pdf', dossierController.exportPdf);
router.post('/:id/export-pdf', dossierController.exportPdf);

export default router;
