import fs from 'node:fs';
import { dossierService } from '../services/dossierService.js';
import { ApiResponse } from '../dtos/apiResponse.js';
import { cleanupGarbageData } from '../utils/cleanupGarbageData.js';
import { canViewInstitutionalDossiers, canReviewDossier, canIssueAndArchiveDossier } from '../middlewares/authMiddleware.js';
import { ownsDossier, isDepartmentHeadForDossier } from '../middlewares/dossierAccess.js';
import { canAccessUpload } from '../middlewares/fileAccess.js';

export const dossierController = {
  // GET /api/dossiers & GET /api/applications (Hỗ trợ lọc quyền & phân trang trực tiếp tại SQL)
  async getAll(req, res) {
    try {
      const page = req.query.page !== undefined ? Number(req.query.page) : null;
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : null;
      const result = await dossierService.getAccessible({
        user: req.user,
        isInstitutionalStaff: canViewInstitutionalDossiers(req.user),
        status: req.query.status || null,
        search: req.query.search || null,
        page,
        limit,
      });
      return ApiResponse.success(result, 'Lấy danh sách hồ sơ thành công').send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // GET /api/dossiers/:id & GET /api/applications/:id
  async getById(req, res) {
    try {
      const { id } = req.params;
      const dossier = await dossierService.getById(id);
      if (!dossier) {
        return ApiResponse.error('Không tìm thấy hồ sơ', 404).send(res);
      }
      return ApiResponse.success(dossier, 'Lấy chi tiết hồ sơ thành công').send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // BƯỚC 1: POST /api/applications (Thầy/Cô điền Form & Khởi tạo file v1 - SUBMITTED)
  async create(req, res) {
    try {
      const {
        templateId,
        templateTitle,
        templateCode,
        formData,
        form_data,
        formData1a,
        form_data_1a,
        formData2a,
        form_data_2a,
        status_1a,
        status_2a,
        ten_de_tai,
        truong_don_vi,
        signature_config,
        signatureConfig,
        user,
        status,
      } = req.body;
      const payloadForm = formData || form_data;
      if (!templateId || !payloadForm) {
        return ApiResponse.error('Dữ liệu không hợp lệ: thiếu templateId hoặc formData', 400).send(res);
      }

      const created = await dossierService.createDossier(
        {
          templateId,
          templateTitle,
          templateCode,
          formData: payloadForm,
          formData1a: formData1a || form_data_1a,
          formData2a: formData2a || form_data_2a,
          status_1a: canReviewDossier(req.user) ? status_1a : 'PENDING',
          status_2a: canReviewDossier(req.user) ? status_2a : 'PENDING',
          ten_de_tai,
          truong_don_vi,
          signature_config: signature_config || signatureConfig,
          status,
        },
        req.user
      );

      return ApiResponse.success(
        created,
        created.status === 'DRAFT'
          ? 'Đã lưu bản nháp hồ sơ thành công.'
          : 'Gửi đơn thành công (SUBMITTED - Phiên bản v1). Đã sinh đồng bộ bộ file Word và PDF v1.',
        201
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // BƯỚC 2A [LUỒNG FALSE]: PATCH /api/applications/:id/return-revision (Trả về sửa lỗi)
  async returnForRevision(req, res) {
    try {
      const { id } = req.params;
      const {
        revisionNote,
        revision_note,
        reviewNotes,
        rejection_reason,
        comment,
        adminUser,
        status_1a,
        status_2a,
        target_form,
        rejected_target,
        rejectedTarget,
      } = req.body || {};
      const note =
        rejection_reason || revisionNote || revision_note || reviewNotes || comment || '';
      const targetForm = target_form || rejected_target || rejectedTarget || null;

      const updated = await dossierService.returnForRevision(
        id,
        note,
        req.user,
        { status_1a, status_2a, target_form: targetForm, rejected_target: targetForm }
      );

      return ApiResponse.success(
        updated,
        'Đã chuyển trạng thái đơn sang "Trả về sửa lỗi" (RETURNED_FOR_REVISION) và ghi nhận thông báo email kèm gợi ý sửa chữa cho Thầy/Cô.'
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // BƯỚC 2B [LUỒNG FALSE - RIÊNG BIỂU MẪU 1A]: PATCH /api/applications/:id/resubmit-1a
  async resubmit1a(req, res) {
    try {
      const { id } = req.params;
      const {
        formData1a,
        form_data_1a,
        formData,
        form_data,
        ten_de_tai,
        truong_don_vi,
        user,
      } = req.body || {};
      const payload1a = formData1a || form_data_1a || formData || form_data;

      if (!payload1a) {
        return ApiResponse.error('Thiếu dữ liệu biểu mẫu 1a cần nộp lại (formData1a)', 400).send(res);
      }

      const updated = await dossierService.resubmit1a(
        id,
        payload1a,
        req.user,
        { ten_de_tai, truong_don_vi }
      );

      return ApiResponse.success(
        updated,
        `Nộp lại Biểu mẫu 1a thành công (Phiên bản v${updated.current_version}). Biểu mẫu 2a giữ nguyên phiên bản đã nộp.`
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // BƯỚC 2B [LUỒNG FALSE - RIÊNG BIỂU MẪU 2A]: PATCH /api/applications/:id/resubmit-2a
  async resubmit2a(req, res) {
    try {
      const { id } = req.params;
      const {
        formData2a,
        form_data_2a,
        formData,
        form_data,
        user,
      } = req.body || {};
      const payload2a = formData2a || form_data_2a || formData || form_data;

      if (!payload2a) {
        return ApiResponse.error('Thiếu dữ liệu biểu mẫu 2a cần nộp lại (formData2a)', 400).send(res);
      }

      const updated = await dossierService.resubmit2a(
        id,
        payload2a,
        req.user
      );

      return ApiResponse.success(
        updated,
        `Nộp lại Biểu mẫu 2a thành công (Phiên bản v${updated.current_version}). Biểu mẫu 1a giữ nguyên phiên bản đã nộp.`
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // BƯỚC 2B [LUỒNG FALSE]: PUT /api/applications/:id/resubmit (Thầy/Cô sửa lại form & Nộp lại v2, v3...)
  async resubmit(req, res) {
    try {
      const { id } = req.params;
      const {
        formData,
        form_data,
        formData1a,
        form_data_1a,
        formData2a,
        form_data_2a,
        target_form,
        rejected_target,
        ten_de_tai,
        truong_don_vi,
        user,
      } = req.body || {};

      if (target_form === '1a' || rejected_target === '1a') {
        return dossierController.resubmit1a(req, res);
      }
      if (target_form === '2a' || rejected_target === '2a') {
        return dossierController.resubmit2a(req, res);
      }

      const payloadForm = formData || form_data || formData1a || form_data_1a;

      if (!payloadForm) {
        return ApiResponse.error('Thiếu dữ liệu biểu mẫu chỉnh sửa (formData)', 400).send(res);
      }

      const updated = await dossierService.resubmitDossier(
        id,
        payloadForm,
        req.user,
        {
          formData1a: formData1a || form_data_1a,
          formData2a: formData2a || form_data_2a,
          target_form: target_form || rejected_target,
          ten_de_tai,
          truong_don_vi,
        }
      );

      return ApiResponse.success(
        updated,
        `Nộp lại hồ sơ thành công (Phiên bản v${updated.current_version}). Đã dọn file nháp cũ và kết xuất lại bộ file Word + PDF mới nhất.`
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/applications/:id/resubmit-file — Thầy/Cô tải trực tiếp tệp Word/PDF đã tự sửa lên để nộp lại
  async resubmitWithFiles(req, res) {
    const files = Array.isArray(req.files) ? req.files : req.file ? [req.file] : [];
    const cleanupUploadedFiles = () => {
      for (const file of files) {
        if (file?.path) {
          try {
            fs.rmSync(file.path, { force: true });
          } catch {}
        }
      }
    };
    try {
      const { id } = req.params;
      const role = String(req.user?.role || '').trim().toUpperCase();
      const isOwner = req.dossier ? ownsDossier(req.user, req.dossier) : false;
      const isDeptHead = req.dossier ? isDepartmentHeadForDossier(req.user, req.dossier) : false;
      if (!isOwner && !isDeptHead && role !== 'ADMIN') {
        cleanupUploadedFiles();
        return ApiResponse.error('Bạn không có quyền nộp lại tệp chỉnh sửa cho hồ sơ này.', 403).send(res);
      }
      if (files.length === 0) {
        return ApiResponse.error('Vui lòng chọn ít nhất 01 tệp Word (.docx) hoặc PDF (.pdf) đã chỉnh sửa.', 400).send(res);
      }
      const targetForm = req.body?.targetForm || req.body?.target_form || null;
      const note = req.body?.note ? String(req.body.note).trim() : '';
      const updated = await dossierService.resubmitWithFiles(id, files, req.user, {
        targetForm,
        note,
      });
      return ApiResponse.success(
        updated,
        `Đã tải lên tệp chỉnh sửa và nộp lại hồ sơ thành công (Phiên bản v${updated.current_version}).`
      ).send(res);
    } catch (err) {
      cleanupUploadedFiles();
      return ApiResponse.error(err.message, err.statusCode || err.status || 500).send(res);
    }
  },

  // PUT /api/applications/:id (Cập nhật các trường dữ liệu theo phân tách nhiệm vụ SoD)
  async updateFormData(req, res) {
    try {
      const { id } = req.params;
      const body = req.body || {};
      const keys = Object.keys(body);
      const userFields = new Set([
        'formData', 'form_data', 'formData1a', 'form_data_1a', 'formData2a', 'form_data_2a',
        'target_form', 'rejected_target', 'ten_de_tai', 'truong_don_vi', 'user', 'isDraftSave',
      ]);
      const reviewerFields = new Set([
        'status', 'status_1a', 'status_2a', 'signature_config', 'signatureConfig',
        'revision_note', 'revisionNote', 'review_notes', 'reviewNotes', 'note',
        'khcn_signed', 'khtc_signed', 'version_type', 'is_official_locked', 'updatedAt',
      ]);
      const clericalFields = new Set([
        'decision_number', 'decisionNumber', 'decision_date', 'decisionDate',
        'bgh_signed', 'organ_id', 'file_catalog_id', 'file_code', 'retention_period',
        'security_level', 'priority_level', 'autograph_note',
      ]);

      const canReview = canReviewDossier(req.user);
      const canClerical = canIssueAndArchiveDossier(req.user);
      const isOwner = req.dossier ? ownsDossier(req.user, req.dossier) : false;

      if (body.isDraftSave) {
        if (!isOwner && !canReview) {
          return ApiResponse.error('Bạn không có quyền cập nhật bản nháp hồ sơ này.', 403).send(res);
        }
        const updated = await dossierService.saveDraftUpdate(id, body, req.user);
        return ApiResponse.success(updated, 'Đã cập nhật bản nháp hồ sơ thành công.').send(res);
      }

      const { formData, form_data } = body;
      if (formData || form_data) {
        if (!isOwner && !canReview) {
          return ApiResponse.error('Bạn không có quyền chỉnh sửa biểu mẫu của hồ sơ này.', 403).send(res);
        }
        if (keys.some((k) => !userFields.has(k))) {
          return ApiResponse.error('Yêu cầu chỉnh sửa biểu mẫu chứa trường không được phép.', 403).send(res);
        }
        return dossierController.resubmit(req, res);
      }

      const allowedFields = new Set();
      if (canReview) {
        for (const f of reviewerFields) allowedFields.add(f);
      }
      if (canClerical) {
        for (const f of clericalFields) allowedFields.add(f);
      }
      if (allowedFields.size === 0 || keys.some((k) => !allowedFields.has(k))) {
        return ApiResponse.error(
          'Vai trò của bạn không được phép thay đổi một hoặc nhiều trường dữ liệu trong yêu cầu này (Phân tách nhiệm vụ SoD).',
          403
        ).send(res);
      }

      const filteredBody = {};
      for (const k of keys) {
        if (allowedFields.has(k)) filteredBody[k] = body[k];
      }

      const updated = await dossierService.updateFields(id, filteredBody, req.user);
      return ApiResponse.success(updated, 'Cập nhật thông tin hồ sơ thành công').send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/dossiers/:id/precheck (Hỗ trợ cả Duyệt hợp lệ và Trả về sửa lỗi)
  async adminPrecheck(req, res) {
    try {
      const { id } = req.params;
      const {
        isValid,
        reviewNotes,
        revisionNote,
        rejection_reason,
        adminUser,
        status_1a,
        status_2a,
        target_form,
        rejected_target,
        rejectedTarget,
      } = req.body || {};
      const note = rejection_reason || revisionNote || reviewNotes || '';
      const targetForm = target_form || rejected_target || rejectedTarget || null;

      const updated = await dossierService.adminPrecheck(
        id,
        Boolean(isValid),
        note,
        req.user,
        { status_1a, status_2a, target_form: targetForm, rejected_target: targetForm }
      );

      const message = isValid
        ? 'Đã duyệt hồ sơ hợp lệ (VALIDATED) và ghi nhận thông báo email kèm file PDF chuẩn.'
        : 'Đã trả về sửa lỗi (RETURNED_FOR_REVISION) kèm gợi ý chỗ sai cho Thầy/Cô.';

      return ApiResponse.success(updated, message).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // BƯỚC 3 [LUỒNG TRUE / SAU KHI SỬA XONG]: PATCH /api/applications/:id/approve (Admin nhấn Duyệt)
  async approve(req, res) {
    try {
      const { id } = req.params;
      const { reviewNotes, adminUser } = req.body || {};

      const updated = await dossierService.approveApplication(
        id,
        reviewNotes || 'Hồ sơ đã được duyệt hợp lệ.',
        req.user
      );

      return ApiResponse.success(
        updated,
        `Hồ sơ đã hợp lệ (VALIDATED - Phiên bản v${updated.current_version}). Hệ thống đã ghi nhận thông báo email đính kèm trực tiếp file PDF chuẩn mới nhất đến Thầy/Cô.`
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // BƯỚC 4: POST /api/applications/:id/reupload-signed (Thầy/Cô Upload bản ký phòng ban - PENDING_SIGNED_REVIEW)
  async reuploadSigned(req, res) {
    try {
      const { id } = req.params;
      let facultySignedPdfUrl = req.body.facultySignedPdfUrl;
      if (facultySignedPdfUrl && !(await canAccessUpload(req.user, facultySignedPdfUrl))) return ApiResponse.error('Tệp chưa được tải lên hoặc không thuộc quyền truy cập.', 400).send(res);
      let evidenceFiles = [];

      if (req.body.evidenceFiles) {
        try {
          evidenceFiles =
            typeof req.body.evidenceFiles === 'string'
              ? JSON.parse(req.body.evidenceFiles)
              : req.body.evidenceFiles;
        } catch {
          evidenceFiles = [];
        }
      }

      for (const item of evidenceFiles) { if (!item.url || !(await canAccessUpload(req.user, item.url))) return ApiResponse.error('Tệp minh chứng không hợp lệ.', 400).send(res); }
      if (req.files && Array.isArray(req.files) && req.files.length > 0) {
        for (const file of req.files) {
          const isPdf = file.mimetype === 'application/pdf';
          const fileUrl = isPdf
            ? `/uploads/signed/${file.filename}`
            : `/uploads/evidence/${file.filename}`;

          if (isPdf && !facultySignedPdfUrl) {
            facultySignedPdfUrl = fileUrl;
          }
          evidenceFiles.push({
            name: file.originalname,
            url: fileUrl,
            size: `${(file.size / 1024).toFixed(1)} KB`,
          });
        }
      }

      const user = req.user;

      const updated = await dossierService.uploadFacultySignature(
        id,
        facultySignedPdfUrl,
        evidenceFiles,
        user
      );

      return ApiResponse.success(
        updated,
        'Đã tải lên bản ký phòng ban và minh chứng. Trạng thái đơn chuyển sang "Chờ duyệt" (PENDING_SIGNED_REVIEW) và đã ghi nhận thông báo gửi cho Cô Admin.'
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  async uploadFacultySignature(req, res) {
    return dossierController.reuploadSigned(req, res);
  },

  // BƯỚC 5: PATCH /api/applications/:id/submit-to-rector (Admin chuyển sang Chờ ký Hiệu trưởng - WAITING_RECTOR_SIGNATURE)
  async submitToRector(req, res) {
    try {
      const { id } = req.params;
      const { note, adminUser } = req.body || {};

      const updated = await dossierService.submitToRector(
        id,
        note,
        req.user
      );

      return ApiResponse.success(
        updated,
        'Đã chuyển trạng thái đơn sang "Chờ ký Hiệu trưởng" (WAITING_RECTOR_SIGNATURE).'
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  async updateSchoolSigning(req, res) {
    return dossierController.submitToRector(req, res);
  },

  // BƯỚC 6: PATCH /api/applications/:id/confirm-signed (Hiệu trưởng Đã ký & Lưu trữ - SIGNED_ARCHIVED)
  async confirmSigned(req, res) {
    const uploadedAll = [
      ...(req.file ? [req.file] : []),
      ...(Array.isArray(req.files) ? req.files : Object.values(req.files || {}).flat()),
    ];
    const cleanupUploaded = () => {
      for (const f of uploadedAll) {
        if (f?.path) {
          try { fs.rmSync(f.path, { force: true }); } catch {}
        }
      }
    };
    try {
      const { id } = req.params;
      let finalPdfUrl = req.body?.finalPdfUrl;
      let finalPdfPath;
      if (finalPdfUrl && !(await canAccessUpload(req.user, finalPdfUrl))) {
        cleanupUploaded();
        return ApiResponse.error('Tệp không hợp lệ.', 400).send(res);
      }
      const decisionNumber = req.body?.decisionNumber;
      const decisionDate = req.body?.decisionDate;

      const decodeUploadName = (f) => {
        const raw = f?.originalname || f?.filename || 'signed.pdf';
        const decoded = Buffer.from(raw, 'latin1').toString('utf8');
        return /[\uFFFD]/.test(decoded) ? raw : decoded;
      };
      const toFileMeta = (f) =>
        f
          ? {
              url: `/uploads/pdf/${f.filename}`,
              path: f.path,
              name: decodeUploadName(f),
              size: `${((f.size || 0) / 1024).toFixed(1)} KB`,
            }
          : null;

      const filesByField = req.files && !Array.isArray(req.files) ? req.files : {};
      const singleFile = req.file || filesByField.file?.[0] || (Array.isArray(req.files) ? req.files[0] : null);
      const file1aMeta = toFileMeta(filesByField.file1a?.[0] || singleFile);
      const file2aMeta = toFileMeta(filesByField.file2a?.[0] || null);

      if (file1aMeta) {
        finalPdfUrl = file1aMeta.url;
        finalPdfPath = file1aMeta.path;
      } else if (file2aMeta) {
        finalPdfUrl = file2aMeta.url;
        finalPdfPath = file2aMeta.path;
      }

      const adminUser = req.user;

      const updated = await dossierService.completeDossier(
        id,
        {
          decisionNumber,
          decisionDate,
          finalPdfUrl,
          finalPdfPath,
          finalFile1a: file1aMeta,
          finalFile2a: file2aMeta,
        },
        adminUser
      );

      return ApiResponse.success(
        updated,
        'Xác nhận "Đã ký và lưu trữ" (SIGNED_ARCHIVED) thành công. Hệ thống đã khóa hồ sơ lưu trữ và ghi nhận thông báo email kèm file PDF đã ký cuối cùng cho Thầy/Cô.'
      ).send(res);
    } catch (err) {
      cleanupUploaded();
      return ApiResponse.error(err.message, err.statusCode || err.status || 500).send(res);
    }
  },

  async completeDossier(req, res) {
    return dossierController.confirmSigned(req, res);
  },

  // GET & POST /api/applications/:id/export-pdf
  async exportPdf(req, res) {
    try {
      const { id } = req.params;
      const pdfRes = await dossierService.exportPdf(id, req.body || {});
      return res.download(pdfRes.filePath, pdfRes.fileName, error => { if (pdfRes.temporary) fs.rmSync(pdfRes.filePath, { force: true }); if (error && !res.headersSent) res.status(500).end(); });
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/applications/:id/revision-file-pdf — Tải bản PDF của tệp chỉnh sửa Giảng viên đã tải lên
  async revisionFilePdf(req, res) {
    try {
      const fileUrl = String(req.body?.url || req.query?.url || '');
      if (!fileUrl) return ApiResponse.error('Thiếu đường dẫn tệp.', 400).send(res);
      const result = await dossierService.getRevisionFilePdf(req.params.id, fileUrl);
      return res.download(result.filePath, result.fileName, (error) => {
        if (error && !res.headersSent) res.status(500).end();
      });
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  async rollback(req, res) {
    try { return ApiResponse.success(await dossierService.rollbackVersion(req.params.id, Number(req.body.targetVersionNumber), req.user), 'Đã phục hồi dữ liệu từ phiên bản đã chọn.').send(res); }
    catch (error) { return ApiResponse.error(error.message, 400).send(res); }
  },

  // POST /api/applications/cleanup-garbage
  async cleanupGarbage(req, res) {
    try {
      const report = await cleanupGarbageData({ apply: req.body?.apply === true });
      return ApiResponse.success(
        report,
        `Dọn dẹp hoàn tất: Đã xóa ${report.removedDbRecords} bản ghi rác và ${report.removedOrphanFiles} file mồ côi.`
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },
};
