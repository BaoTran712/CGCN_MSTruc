import { officialTemplate, pairedTemplate, templateKey } from '../utils/templateIdentity.js';
import { assertWorkflowTransition } from './workflowPolicy.js';
import { createHash, randomUUID } from 'node:crypto';
import { transaction, withDossierLock, execute } from '../utils/db.js';
import path from 'path';
import fs from 'fs';
import { dossierRepository } from '../repositories/dossierRepository.js';
import { auditRepository } from '../repositories/auditRepository.js';
import { documentGeneratorService } from './documentGeneratorService.js';
import { generateLockedPdf } from '../utils/pdfService.js';
import { emailService, escapeHtml } from './emailService.js';
import { config } from '../utils/config.js';
import { sanitizeFormPayload, sanitizeStringValue } from '../utils/sanitizer.js';
import { resolveUploadAbsolutePath } from '../utils/cleanupGarbageData.js';
import { formatDocumentNumber } from './documentService.js';
import { inspectPdfSignature } from './registryService.js';
import { convertOffice } from './officeConverter.js';

async function convertUploadedDocxToPdf(docxUrl) {
  const docxAbs = resolveUploadAbsolutePath(docxUrl);
  if (!docxAbs || !fs.existsSync(docxAbs)) return null;
  const stem = path.basename(docxAbs, path.extname(docxAbs));
  const pdfFileName = `${stem}.pdf`;
  const pdfAbs = path.join(config.uploadDir, 'pdf', pdfFileName);
  const pdfUrl = `/uploads/pdf/${pdfFileName}`;
  try {
    if (fs.existsSync(pdfAbs) && fs.statSync(pdfAbs).size > 0) {
      return { pdfUrl, pdfAbs };
    }
    fs.mkdirSync(path.dirname(pdfAbs), { recursive: true });
    await convertOffice(docxAbs, pdfAbs, 'pdf');
    if (fs.existsSync(pdfAbs) && fs.statSync(pdfAbs).size > 0) {
      return { pdfUrl, pdfAbs };
    }
  } catch (err) {
    console.warn('[dossierService] Không thể chuyển tệp Word chỉnh sửa sang PDF:', err?.message || err);
  }
  return null;
}

function resolveActiveRevisionSlot(dossier, slot) {
  const formData = dossier?.form_data || dossier?.formData || {};
  const activeMap = formData._activeRevisionFiles;
  if (!activeMap || typeof activeMap !== 'object') return null;
  const entry = activeMap[slot];
  if (!entry || typeof entry !== 'object') return null;
  const pdfAbs = entry.pdfUrl ? resolveUploadAbsolutePath(entry.pdfUrl) : null;
  const docxAbs = entry.docxUrl ? resolveUploadAbsolutePath(entry.docxUrl) : null;
  const hasPdf = Boolean(pdfAbs && fs.existsSync(pdfAbs) && fs.statSync(pdfAbs).size > 0);
  const hasDocx = Boolean(docxAbs && fs.existsSync(docxAbs) && fs.statSync(docxAbs).size > 0);
  if (!hasPdf && !hasDocx) return null;
  return {
    ...entry,
    pdfAbs: hasPdf ? pdfAbs : null,
    pdfUrl: hasPdf ? entry.pdfUrl : null,
    docxAbs: hasDocx ? docxAbs : null,
    docxUrl: hasDocx ? entry.docxUrl : null,
  };
}

function clearActiveRevisionSlots(existingFormData = {}, targetFormData = {}, slotsToClear = ['1a', '2a']) {
  const prevActive = existingFormData?._activeRevisionFiles;
  if (prevActive && typeof prevActive === 'object') {
    const nextActive = { ...prevActive };
    for (const s of slotsToClear) delete nextActive[s];
    if (Object.keys(nextActive).length > 0) {
      targetFormData._activeRevisionFiles = nextActive;
    } else {
      delete targetFormData._activeRevisionFiles;
    }
  } else {
    delete targetFormData._activeRevisionFiles;
  }
  if (Array.isArray(existingFormData?._uploadedRevisionFiles) && existingFormData._uploadedRevisionFiles.length > 0) {
    targetFormData._uploadedRevisionFiles = existingFormData._uploadedRevisionFiles;
  }
  return targetFormData;
}

function computeChangedFields(oldForm = {}, newForm = {}) {
  const keys = new Set([...Object.keys(oldForm || {}), ...Object.keys(newForm || {})]);
  const changed = [];
  for (const key of keys) {
    if (key.startsWith('_')) continue;
    const beforeVal = JSON.stringify(oldForm?.[key] ?? '');
    const afterVal = JSON.stringify(newForm?.[key] ?? '');
    if (beforeVal !== afterVal) {
      changed.push(key);
    }
  }
  return changed;
}

export const dossierService = {
  // Lấy danh sách toàn bộ hồ sơ
  async getAll() {
    return dossierRepository.findAll();
  },

  async getAccessible(options) {
    return dossierRepository.findAccessible(options);
  },

  async getAllDossiers() {
    return this.getAll();
  },

  // Lấy chi tiết hồ sơ kèm nhật ký Audit Trail, Email Logs & Lịch sử Phiên bản (Versions)
  async getById(id) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) return null;

    const [auditLogs, emailLogs, versions] = await Promise.all([
      auditRepository.findByDossierId(dossier.id),
      emailService.getAll(dossier.id),
      dossierRepository.findVersionsByDossierId(dossier.id),
    ]);

    return {
      ...dossier,
      auditLogs,
      emailLogs,
      versions,
    };
  },

  async getDossierById(id) {
    return this.getById(id);
  },

  async create(payload, user) {
    return this.createDossier(payload, user);
  },

  // =========================================================================
  // BƯỚC 1: Thầy/Cô điền Form & Khởi tạo file (SUBMITTED - Đã gửi / Chờ duyệt)
  // =========================================================================
  async createDossier(payload, user) {
    const { templateId, templateTitle, templateCode } = payload;
    const rawFormData = payload.formData || payload.form_data || {};
    const sanitizedFormData = sanitizeFormPayload(rawFormData);

    const selectedOfficial = officialTemplate({ templateId, templateCode });
    const selectedVariant = selectedOfficial && !selectedOfficial.key.endsWith('a') ? selectedOfficial : null;
    const isMau2a = selectedVariant ? selectedVariant.key.startsWith('2') :
      String(templateId).includes('2a') ||
      String(templateCode).includes('2a') ||
      String(templateTitle).toLowerCase().includes('kế hoạch') ||
      String(templateTitle).toLowerCase().includes('ke hoach') ||
      Boolean(sanitizedFormData.plan_code || sanitizedFormData.product_name);

    const effectiveTemplateId = selectedVariant?.id || (isMau2a ? 'tmpl-cgcn-2a' : (templateId || 'tmpl-cgcn-1a'));
    const effectiveTemplateCode = selectedVariant?.code || (isMau2a ? 'Mẫu 2a-KH.CGCN' : (templateCode || 'Mẫu 1a-TT.CGCN'));
    const effectiveTemplateTitle = selectedVariant?.title || (isMau2a
      ? 'Kế hoạch tổ chức chuyển giao công nghệ trong trường'
      : (templateTitle || 'Tờ trình về việc chuyển giao tri thức từ kết quả đề tài nghiên cứu'));

    const isDraftRequested = String(payload.status || '').trim().toUpperCase() === 'DRAFT';
    const dossierStatus = isDraftRequested ? 'DRAFT' : 'SUBMITTED';
    const currentVersion = 1;
    const code = await dossierRepository.getNextCode();
    const id = 'dos-' + randomUUID();
    const applicantEmail =
      user?.email || sanitizedFormData.email || 'thayco.giangvien@ctump.edu.vn';
    const applicantName =
      user?.name || sanitizedFormData.full_name || 'Thầy/Cô Giảng viên';
    const departmentName =
      sanitizedFormData.department || user?.department || 'Khoa Y';
    const title = isMau2a
      ? (sanitizedFormData.product_name
          ? `Kế hoạch tổ chức chuyển giao công nghệ: “${sanitizedFormData.product_name}”`
          : effectiveTemplateTitle)
      : (sanitizedFormData.research_title ||
         sanitizedFormData.transfer_title ||
         effectiveTemplateTitle ||
         `Hồ sơ CGCN - ${code}`);

    // Tự động bơm dữ liệu vào Template gốc sinh ngay bộ file Word (.docx) và PDF (.pdf) phiên bản v1
    const docGen = await documentGeneratorService.generateVersionedDocuments({
      code,
      formData: sanitizedFormData,
      templateId: effectiveTemplateId,
      templateCode: effectiveTemplateCode,
      templateTitle: effectiveTemplateTitle,
      version: currentVersion,
      previousFiles: [],
    });

    const initialTimeline = [
      {
        step: 1,
        status: dossierStatus,
        title: isDraftRequested ? 'Đã lưu bản nháp (Phiên bản v1)' : 'Đã gửi đơn (Phiên bản v1)',
        timestamp: new Date().toISOString(),
        note: isDraftRequested
          ? `Thầy/Cô đã lưu bản nháp hồ sơ (${effectiveTemplateCode})`
          : `Thầy/Cô điền Web Form và khởi tạo bộ file Word/PDF chuẩn v1 (${effectiveTemplateCode})`,
      },
    ];

    const newDossier = {
      id,
      code,
      title,
      user_id: user?.id || 'usr-canbo',
      template_id: effectiveTemplateId,
      templateId: effectiveTemplateId,
      templateTitle: effectiveTemplateTitle,
      templateCode: effectiveTemplateCode,
      department_name: departmentName,
      status: dossierStatus,
      current_version: currentVersion,
      applicant_email: applicantEmail,
      form_data: docGen.sanitizedFormData,
      form_data_1a: payload.formData1a || null,
      form_data_2a: payload.formData2a || null,
      status_1a: payload.status_1a || 'PENDING',
      status_2a: payload.status_2a || 'PENDING',
      ten_de_tai: payload.ten_de_tai || docGen.sanitizedFormData.ten_de_tai || null,
      truong_don_vi: payload.truong_don_vi || docGen.sanitizedFormData.truong_don_vi || null,
      signature_config: payload.signature_config || null,
      generated_docx_path: docGen.generatedDocxUrl,
      generated_pdf_path: docGen.generatedPdfUrl,
      docx_file_url: docGen.generatedDocxUrl,
      has_financial_implication: Boolean(
        sanitizedFormData.funding_source &&
          !String(sanitizedFormData.funding_source).includes('Không thu phí')
      ),
      has_workshop: Boolean(
        sanitizedFormData.has_workshop || sanitizedFormData.co_hoi_thao
      ),
      khcn_signed: false,
      khtc_signed: false,
      bgh_signed: false,
      timeline_logs: initialTimeline,
      drive_folder_url: config.driveFolderUrl,
      submitted_at: isDraftRequested ? null : new Date(),
      created_at: new Date(),
      createdBy: {
        id: user?.id || 'usr-canbo',
        name: applicantName,
        email: applicantEmail,
        department: departmentName,
      },
    };

    const saved = await (async () => {
      if (isDraftRequested) {
        return dossierRepository.create(newDossier);
      }
      const existingUserDossiers = await dossierRepository.findAccessible({
        user: { id: newDossier.user_id, email: applicantEmail },
        isInstitutionalStaff: false,
        status: 'SUBMITTED',
      });
      const nowMs = Date.now();
      const targetTopic = String(newDossier.ten_de_tai || '').trim().toLowerCase();
      const targetTitle = String(newDossier.title || '').trim().toLowerCase();
      const recentDup = (Array.isArray(existingUserDossiers) ? existingUserDossiers : []).find((d) => {
        const previousKey = templateKey(d);
        if ((selectedVariant || (previousKey && !previousKey.endsWith('a'))) && previousKey !== templateKey(effectiveTemplateId)) return false;
        const createdMs = new Date(d.created_at || d.createdAt || 0).getTime();
        if (!createdMs || Math.abs(nowMs - createdMs) > 45000) return false;
        const dTopic = String(d.ten_de_tai || '').trim().toLowerCase();
        const dTitle = String(d.title || '').trim().toLowerCase();
        return (targetTopic && dTopic === targetTopic) || (targetTitle && dTitle === targetTitle);
      });
      if (recentDup) {
        return dossierRepository.update(recentDup.id, {
          title: newDossier.title,
          ten_de_tai: newDossier.ten_de_tai,
          truong_don_vi: newDossier.truong_don_vi,
          form_data: newDossier.form_data,
          form_data_1a: newDossier.form_data_1a,
          form_data_2a: newDossier.form_data_2a,
          generated_docx_path: newDossier.generated_docx_path,
          generated_pdf_path: newDossier.generated_pdf_path,
          docx_file_url: newDossier.docx_file_url,
        });
      }
      return dossierRepository.create(newDossier);
    })();

    if (saved && saved.id !== id) {
      return saved;
    }

    // Lưu phiên bản v1 vào lịch sử phiên bản
    await dossierRepository.saveVersion({
      id: 'ver-' + randomUUID(),
      dossierId: id,
      versionNumber: 1,
      formData: docGen.sanitizedFormData,
      generatedDocxPath: docGen.generatedDocxUrl,
      generatedPdfPath: docGen.generatedPdfUrl,
      editedById: user?.id || 'usr-canbo',
      editedByName: applicantName,
      changeSummary: isDraftRequested ? 'Lưu bản nháp lần đầu (Phiên bản v1)' : 'Khởi tạo hồ sơ lần đầu (Phiên bản v1)',
    });

    // Ghi Audit Trail
    await auditRepository.create({
      dossierId: id,
      actorId: user?.id || 'usr-canbo',
      actorName: applicantName,
      actorRole: user?.role || 'USER',
      action: isDraftRequested ? 'SAVE_DRAFT' : 'SUBMIT',
      fromStatus: null,
      toStatus: dossierStatus,
      notes: isDraftRequested
        ? `Thầy/Cô ${applicantName} lưu bản nháp hồ sơ ${code} (DRAFT).`
        : `Thầy/Cô ${applicantName} nộp hồ sơ ${code} (v1) qua Web Form. Tự động sinh file Word & PDF v1.`,
    });

    if (isDraftRequested) {
      return saved;
    }

    // Gửi Email SMTP báo cho Phòng KH&CN và xác nhận cho Giảng viên
    await emailService.sendEmail({
      dossierId: id,
      recipientEmail: config.smtp.adminNotificationEmail,
      recipientName: 'Phòng KH&CN',
      subject: `[CTUMP DocuGov] Hồ sơ mới vừa nộp (v1): ${code} - ${title}`,
      content: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <h3 style="color: #1e3a8a;">Kính gửi Phòng KH&amp;CN,</h3>
          <p>Hệ thống vừa tiếp nhận hồ sơ chuyển giao công nghệ mới do Thầy/Cô <b>${escapeHtml(applicantName)}</b> (${escapeHtml(departmentName)}) nộp qua Web Form.</p>
          <table style="border-collapse: collapse; width: 100%; margin: 16px 0;">
            <tr><td style="padding: 8px; border: 1px solid #ddd; background: #f8fafc; width: 32%;"><b>Mã hồ sơ:</b></td><td style="padding: 8px; border: 1px solid #ddd;"><b>${escapeHtml(code)}</b> (Phiên bản v1)</td></tr>
            <tr><td style="padding: 8px; border: 1px solid #ddd; background: #f8fafc;"><b>Tên đề tài / nội dung:</b></td><td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(title)}</td></tr>
            <tr><td style="padding: 8px; border: 1px solid #ddd; background: #f8fafc;"><b>Người nộp:</b></td><td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(applicantName)} (${escapeHtml(applicantEmail)})</td></tr>
            <tr><td style="padding: 8px; border: 1px solid #ddd; background: #f8fafc;"><b>Trạng thái:</b></td><td style="padding: 8px; border: 1px solid #ddd; color: #2563eb; font-weight: bold;">SUBMITTED (Đã gửi / Chờ duyệt)</td></tr>
          </table>
          <p>Kính mời Chuyên viên Phòng KH&amp;CN truy cập hệ thống để kiểm tra nội dung, nhấn <b>Duyệt (Hồ sơ hợp lệ)</b> hoặc <b>Yêu cầu trả về (Sửa lỗi)</b>.</p>
        </div>
      `,
      stepName: 'Bước 1 - Gửi đơn mới (v1)',
    });

    await emailService.sendEmail({
      dossierId: id,
      recipientEmail: applicantEmail,
      recipientName: applicantName,
      subject: `[CTUMP DocuGov] Tiếp nhận thành công hồ sơ ${code} (v1)`,
      content: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <h3 style="color: #1e3a8a;">Kính gửi Thầy/Cô ${escapeHtml(applicantName)},</h3>
          <p>Hồ sơ chuyển giao công nghệ mã <b>${escapeHtml(code)}</b> (Phiên bản v1) của Thầy/Cô đã được nộp thành công và đang ở trạng thái <b>Đã gửi / Chờ duyệt</b>.</p>
          <p>Khi hồ sơ được Phòng KH&amp;CN duyệt hợp lệ, hệ thống sẽ gửi email đính kèm trực tiếp bản PDF chuẩn để Thầy/Cô tải về đi trình ký phòng ban.</p>
        </div>
      `,
      stepName: 'Bước 1 - Xác nhận tiếp nhận',
    });

    return saved;
  },

  // Cập nhật bản nháp hồ sơ (không nộp chính thức, không gửi email thông báo)
  async saveDraftUpdate(id, payload = {}, user) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) throw new Error('Không tìm thấy hồ sơ');
    if (dossier.status !== 'DRAFT' && dossier.status !== 'RETURNED_FOR_REVISION') {
      const err = new Error('Chỉ có thể lưu nháp khi hồ sơ đang ở trạng thái Nháp hoặc Cần chỉnh sửa.');
      err.statusCode = 409;
      throw err;
    }

    const rawForm = payload.formData || payload.form_data || {};
    const raw1a = payload.formData1a || payload.form_data_1a || null;
    const raw2a = payload.formData2a || payload.form_data_2a || null;
    const next1a = raw1a ? sanitizeFormPayload(raw1a) : dossier.form_data_1a || null;
    const next2a = raw2a ? sanitizeFormPayload(raw2a) : dossier.form_data_2a || null;
    const mergedForm = sanitizeFormPayload({
      ...(dossier.form_data || dossier.formData || {}),
      ...(next2a || {}),
      ...(next1a || {}),
      ...rawForm,
    });

    const nextTopic = sanitizeStringValue(payload.ten_de_tai || mergedForm.ten_de_tai || dossier.ten_de_tai || '') || dossier.ten_de_tai;
    const nextHead = sanitizeStringValue(payload.truong_don_vi || mergedForm.truong_don_vi || dossier.truong_don_vi || '') || dossier.truong_don_vi;
    const nextDept = sanitizeStringValue(mergedForm.department || dossier.department_name || '') || dossier.department_name;

    return dossierRepository.update(id, {
      ten_de_tai: nextTopic,
      truong_don_vi: nextHead,
      department_name: nextDept,
      form_data: mergedForm,
      form_data_1a: next1a,
      form_data_2a: next2a,
    });
  },

  // =========================================================================
  // BƯỚC 2A [LUỒNG FALSE]: Admin Trả về Sửa lỗi (RETURNED_FOR_REVISION)
  // =========================================================================
  async returnForRevision(id, revisionNote, adminUser, extra = {}) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) throw new Error('Không tìm thấy hồ sơ');
    const proposalKey = pairedTemplate(dossier, '1').key;
    const planKey = pairedTemplate(dossier, '2').key;

    const cleanNote =
      sanitizeStringValue(revisionNote) ||
      'Nội dung hồ sơ có điểm chưa chính xác, đề nghị Thầy/Cô rà soát và chỉnh sửa lại.';
    const applicantEmail =
      dossier.applicant_email || dossier.createdBy?.email || 'thayco.giangvien@ctump.edu.vn';
    const applicantName = dossier.createdBy?.name || 'Thầy/Cô';
    const prevStatus = dossier.status;
    const currentVer = Number(dossier.current_version || 1);

    // Xác định biểu mẫu mục tiêu bị trả về: '1a' | '2a' | 'both'
    let targetForm =
      extra.target_form ||
      extra.rejected_target ||
      (extra.status_1a === 'RETURNED' && extra.status_2a !== 'RETURNED'
        ? '1a'
        : extra.status_2a === 'RETURNED' && extra.status_1a !== 'RETURNED'
        ? '2a'
        : null);

    if (!targetForm) {
      targetForm = '1a';
    }

    const existingS1a = dossier.status_1a === 'APPROVED' ? 'APPROVED' : 'PENDING';
    const existingS2a = dossier.status_2a === 'APPROVED' ? 'APPROVED' : 'PENDING';

    const nextStatus1a =
      targetForm === '1a' || targetForm === 'both'
        ? 'RETURNED'
        : extra.status_1a && extra.status_1a !== 'RETURNED'
        ? extra.status_1a
        : existingS1a;

    // Khi chỉ trả về 1a, 2a giữ nguyên trạng thái hợp lệ (APPROVED hoặc PENDING), không bao giờ chuyển sang RETURNED
    const nextStatus2a =
      targetForm === '2a' || targetForm === 'both'
        ? 'RETURNED'
        : extra.status_2a && extra.status_2a !== 'RETURNED'
        ? extra.status_2a
        : existingS2a;

    const nextReason1a =
      targetForm === '1a' || targetForm === 'both' ? cleanNote : null;
    const nextReason2a =
      targetForm === '2a' || targetForm === 'both' ? cleanNote : null;

    const targetLabel =
      targetForm === '1a'
        ? `Biểu mẫu ${proposalKey} (Tờ trình)`
        : targetForm === '2a'
        ? `Biểu mẫu ${planKey} (Kế hoạch)`
        : `Biểu mẫu ${proposalKey} & ${planKey}`;

    const currentTimeline = Array.isArray(dossier.timeline_logs) ? [...dossier.timeline_logs] : [];
    currentTimeline.push({
      step: 2,
      status: 'RETURNED_FOR_REVISION',
      title: `Trả về chỉnh sửa ${targetLabel} (Phiên bản v${currentVer})`,
      timestamp: new Date().toISOString(),
      note: cleanNote,
    });

    const updated = await dossierRepository.update(id, {
      status: 'RETURNED_FOR_REVISION',
      status_1a: nextStatus1a,
      status_2a: nextStatus2a,
      rejected_target: targetForm,
      rejection_reason_1a: nextReason1a,
      rejection_reason_2a: nextReason2a,
      revision_note: cleanNote,
      review_notes: cleanNote,
      reviewed_at: new Date(),
      timeline_logs: currentTimeline,
    });

    await auditRepository.create({
      dossierId: dossier.id,
      actorId: adminUser?.id || 'usr-admin',
      actorName: adminUser?.name || 'Phòng KH&CN',
      actorRole: adminUser?.role || 'KHCN_REVIEWER',
      action: 'RETURN_FOR_REVISION',
      fromStatus: prevStatus,
      toStatus: 'RETURNED_FOR_REVISION',
      notes: `Phòng KH&CN yêu cầu trả về chỉnh sửa ${targetLabel} (v${currentVer}): "${cleanNote}"`,
    });

    await emailService.sendEmail({
      dossierId: dossier.id,
      recipientEmail: applicantEmail,
      recipientName: applicantName,
      subject: `[CTUMP DocuGov] Hồ sơ ${dossier.code}: Yêu cầu chỉnh sửa ${targetLabel}`,
      content: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <h3 style="color: #b91c1c;">Kính gửi Thầy/Cô ${escapeHtml(applicantName)},</h3>
          <p>Hồ sơ mã <b>${escapeHtml(dossier.code)}</b> (Phiên bản v${currentVer}) có yêu cầu chỉnh sửa đối với <b>${escapeHtml(targetLabel)}</b>.</p>
          <div style="background: #fef2f2; border-left: 4px solid #ef4444; padding: 14px; margin: 16px 0; color: #991b1b;">
            <b>Gợi ý chỉnh sửa từ Phòng KH&amp;CN (${escapeHtml(targetLabel)}):</b><br/>
            <div style="margin-top: 6px; white-space: pre-line;">${escapeHtml(cleanNote)}</div>
          </div>
          <p>Thầy/Cô vui lòng truy cập hệ thống để cập nhật và nộp lại <b>${escapeHtml(targetLabel)}</b>.</p>
        </div>
      `,
      stepName: `Bước 2A [Luồng False] - Trả về ${targetLabel}`,
    });

    return updated;
  },

  // =========================================================================
  // BƯỚC 2B.1 [LUỒNG FALSE - NỘP LẠI ĐỘC LẬP BIỂU MẪU 1A]
  // Chỉ cập nhật dữ liệu/tệp của 1a, bảo toàn nguyên vẹn 100% Biểu mẫu 2a
  // =========================================================================
  async resubmit1a(id, rawFormData1a, user, extra = {}) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) throw new Error('Không tìm thấy hồ sơ');
    const proposalKey = pairedTemplate(dossier, '1').key;
    const planKey = pairedTemplate(dossier, '2').key;

    const prevStatus = dossier.status;
    const prevVersion = Number(dossier.current_version || 1);
    const nextVersion = prevVersion + 1;

    const sanitized1a = sanitizeFormPayload({
      ...(dossier.form_data_1a || dossier.formData1a || {}),
      ...(rawFormData1a || {}),
    });

    // Giữ nguyên hoàn toàn dữ liệu và trạng thái của Biểu mẫu 2a đã nộp
    const preservedFormData2a = dossier.form_data_2a || dossier.formData2a || null;
    const preservedStatus2a =
      dossier.status_2a === 'APPROVED' ? 'APPROVED' : 'PENDING';

    // Trong form_data tổng hợp, giữ nguyên dữ liệu 2a, chỉ cập nhật các trường thuộc 1a
    const mergedFormData = clearActiveRevisionSlots(
      dossier.form_data || dossier.formData || {},
      sanitizeFormPayload({
        ...(dossier.form_data || dossier.formData || {}),
        ...(preservedFormData2a || {}),
        ...sanitized1a,
      }),
      ['1a']
    );

    const oldDraftFiles = [
      dossier.generated_docx_path,
      dossier.docx_file_url,
      dossier.generated_pdf_path,
    ].filter(Boolean);

    const proposalTemplate = pairedTemplate(dossier, '1');
    const effectiveTemplateId = proposalTemplate.id;
    const effectiveTemplateCode = proposalTemplate.code;
    const effectiveTemplateTitle = proposalTemplate.title;

    const docGen = await documentGeneratorService.generateVersionedDocuments({
      code: dossier.code,
      formData: proposalTemplate.key.endsWith('a') ? sanitized1a : { ...preservedFormData2a, ...sanitized1a },
      templateId: effectiveTemplateId,
      templateCode: effectiveTemplateCode,
      templateTitle: effectiveTemplateTitle,
      version: nextVersion,
      previousFiles: oldDraftFiles,
    });

    const topicTitle =
      extra.ten_de_tai ||
      sanitized1a.ten_de_tai ||
      dossier.ten_de_tai ||
      'Hồ sơ chuyển giao tri thức và công nghệ';
    const newTitle = `Bộ hồ sơ kép CGCN: “${topicTitle}” (Mẫu ${pairedTemplate(dossier, '1').key} & ${pairedTemplate(dossier, '2').key})`;

    const currentTimeline = Array.isArray(dossier.timeline_logs) ? [...dossier.timeline_logs] : [];
    currentTimeline.push({
      step: 1,
      status: 'SUBMITTED',
      title: `Đã nộp lại Biểu mẫu ${proposalKey} (Phiên bản v${nextVersion})`,
      timestamp: new Date().toISOString(),
      note: `Thầy/Cô đã cập nhật và nộp lại Biểu mẫu ${proposalKey} (v${nextVersion}). Biểu mẫu ${planKey} giữ nguyên phiên bản đã nộp.`,
    });

    const updated = await dossierRepository.update(id, {
      title: newTitle,
      ten_de_tai: extra.ten_de_tai || sanitized1a.ten_de_tai || dossier.ten_de_tai,
      truong_don_vi: extra.truong_don_vi || sanitized1a.truong_don_vi || dossier.truong_don_vi,
      department_name: sanitized1a.department || dossier.department_name,
      form_data: mergedFormData,
      form_data_1a: sanitized1a,
      form_data_2a: preservedFormData2a,
      status_1a: 'PENDING',
      status_2a: preservedStatus2a,
      rejected_target: null,
      rejection_reason_1a: null,
      status: 'SUBMITTED',
      current_version: nextVersion,
      generated_docx_path: docGen.generatedDocxUrl,
      generated_pdf_path: docGen.generatedPdfUrl,
      docx_file_url: docGen.generatedDocxUrl,
      to_trinh_docx_url: docGen.generatedDocxUrl,
      submitted_at: new Date(),
      timeline_logs: currentTimeline,
    });

    const actorName = user?.name || dossier.createdBy?.name || 'Thầy/Cô Giảng viên';
    const changed1aKeys = computeChangedFields(dossier.form_data_1a || dossier.formData1a || {}, sanitized1a);
    const diffLabel1a = changed1aKeys.length > 0 ? ` (Đã sửa: ${changed1aKeys.join(', ')})` : '';

    await dossierRepository.saveVersion({
      id: 'ver-' + randomUUID(),
      dossierId: dossier.id,
      versionNumber: nextVersion,
      formData: mergedFormData,
      generatedDocxPath: docGen.generatedDocxUrl,
      generatedPdfPath: docGen.generatedPdfUrl,
      editedById: user?.id || dossier.user_id,
      editedByName: actorName,
      changeSummary: `Chỉnh sửa và nộp lại độc lập Biểu mẫu ${proposalKey} (Phiên bản v${nextVersion})${diffLabel1a}`,
    });

    await auditRepository.create({
      dossierId: dossier.id,
      actorId: user?.id || dossier.user_id,
      actorName,
      actorRole: user?.role || 'USER',
      action: 'RESUBMIT',
      fromStatus: prevStatus,
      toStatus: 'SUBMITTED',
      notes: `Thầy/Cô nộp lại độc lập Biểu mẫu ${proposalKey} (v${nextVersion})${diffLabel1a}. Biểu mẫu ${planKey} giữ nguyên phiên bản đã nộp.`,
    });

    await emailService.sendEmail({
      dossierId: dossier.id,
      recipientEmail: config.smtp.adminNotificationEmail,
      recipientName: 'Phòng KH&CN',
      subject: `[CTUMP DocuGov] Hồ sơ ${dossier.code}: Đã nộp lại Biểu mẫu ${proposalKey} (Phiên bản v${nextVersion})`,
      content: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <h3 style="color: #1e3a8a;">Kính gửi Phòng KH&amp;CN,</h3>
          <p>Thầy/Cô <b>${escapeHtml(actorName)}</b> vừa hoàn tất chỉnh sửa và <b>Nộp lại Biểu mẫu ${escapeHtml(proposalKey)} (Tờ trình)</b> cho hồ sơ mã <b>${escapeHtml(dossier.code)}</b> (<b>Phiên bản v${nextVersion}</b>).</p>
          <p>Biểu mẫu ${escapeHtml(planKey)} được giữ nguyên phiên bản đã nộp trước đó. Kính mời Chuyên viên vào kiểm tra và xét duyệt.</p>
        </div>
      `,
      stepName: `Bước 2B - Nộp lại Biểu mẫu ${proposalKey} (v${nextVersion})`,
    });

    return updated;
  },

  // =========================================================================
  // BƯỚC 2B.2 [LUỒNG FALSE - NỘP LẠI ĐỘC LẬP BIỂU MẪU 2A]
  // =========================================================================
  async resubmit2a(id, rawFormData2a, user) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) throw new Error('Không tìm thấy hồ sơ');
    const proposalKey = pairedTemplate(dossier, '1').key;
    const planTemplate = pairedTemplate(dossier, '2');
    const planKey = planTemplate.key;

    const prevStatus = dossier.status;
    const prevVersion = Number(dossier.current_version || 1);
    const nextVersion = prevVersion + 1;

    const sanitized2a = sanitizeFormPayload({
      ...(dossier.form_data_2a || dossier.formData2a || {}),
      ...(rawFormData2a || {}),
    });

    const preservedFormData1a = dossier.form_data_1a || dossier.formData1a || null;
    const preservedStatus1a =
      dossier.status_1a === 'APPROVED' ? 'APPROVED' : 'PENDING';

    const mergedFormData = clearActiveRevisionSlots(
      dossier.form_data || dossier.formData || {},
      sanitizeFormPayload({
        ...(dossier.form_data || dossier.formData || {}),
        ...(preservedFormData1a || {}),
        ...sanitized2a,
      }),
      ['2a']
    );

    const docGen2a = await documentGeneratorService.generateVersionedDocuments({
      code: `${dossier.code}-${planKey}`,
      formData: planKey.endsWith('a') ? sanitized2a : mergedFormData,
      templateId: planTemplate.id,
      templateCode: planTemplate.code,
      templateTitle: planTemplate.title,
      version: nextVersion,
      previousFiles: [],
    });

    const currentTimeline = Array.isArray(dossier.timeline_logs) ? [...dossier.timeline_logs] : [];
    currentTimeline.push({
      step: 1,
      status: 'SUBMITTED',
      title: `Đã nộp lại Biểu mẫu ${planKey} (Phiên bản v${nextVersion})`,
      timestamp: new Date().toISOString(),
      note: `Thầy/Cô đã cập nhật và nộp lại Biểu mẫu ${planKey} (v${nextVersion}). Đã tái sinh file Word/PDF mới; Biểu mẫu ${proposalKey} giữ nguyên phiên bản đã nộp.`,
    });

    const updated = await dossierRepository.update(id, {
      form_data: mergedFormData,
      form_data_1a: preservedFormData1a,
      form_data_2a: sanitized2a,
      status_1a: preservedStatus1a,
      status_2a: 'PENDING',
      rejected_target: null,
      rejection_reason_2a: null,
      status: 'SUBMITTED',
      current_version: nextVersion,
      ke_hoach_docx_url: docGen2a.generatedDocxUrl,
      generated_docx_path: docGen2a.generatedDocxUrl,
      generated_pdf_path: docGen2a.generatedPdfUrl,
      submitted_at: new Date(),
      timeline_logs: currentTimeline,
    });

    const actorName = user?.name || dossier.createdBy?.name || 'Thầy/Cô Giảng viên';
    const changed2aKeys = computeChangedFields(dossier.form_data_2a || dossier.formData2a || {}, sanitized2a);
    const diffLabel2a = changed2aKeys.length > 0 ? ` (Đã sửa: ${changed2aKeys.join(', ')})` : '';

    await dossierRepository.saveVersion({
      id: 'ver-' + randomUUID(),
      dossierId: dossier.id,
      versionNumber: nextVersion,
      formData: mergedFormData,
      generatedDocxPath: docGen2a.generatedDocxUrl,
      generatedPdfPath: docGen2a.generatedPdfUrl,
      editedById: user?.id || dossier.user_id,
      editedByName: actorName,
      changeSummary: `Chỉnh sửa và nộp lại độc lập Biểu mẫu ${planKey} (Phiên bản v${nextVersion})${diffLabel2a}`,
    });

    await auditRepository.create({
      dossierId: dossier.id,
      actorId: user?.id || dossier.user_id,
      actorName,
      actorRole: user?.role || 'USER',
      action: 'RESUBMIT',
      fromStatus: prevStatus,
      toStatus: 'SUBMITTED',
      notes: `Thầy/Cô nộp lại độc lập Biểu mẫu ${planKey} (v${nextVersion})${diffLabel2a}. Đã tái sinh Word/PDF mới; Biểu mẫu ${proposalKey} giữ nguyên.`,
    });

    await emailService.sendEmail({
      dossierId: dossier.id,
      recipientEmail: config.smtp.adminNotificationEmail,
      recipientName: 'Phòng KH&CN',
      subject: `[CTUMP DocuGov] Hồ sơ ${dossier.code}: Đã nộp lại Biểu mẫu ${planKey} (Phiên bản v${nextVersion})`,
      content: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <h3 style="color: #1e3a8a;">Kính gửi Phòng KH&amp;CN,</h3>
          <p>Thầy/Cô <b>${escapeHtml(actorName)}</b> vừa hoàn tất chỉnh sửa và <b>Nộp lại Biểu mẫu ${escapeHtml(planKey)} (Kế hoạch)</b> cho hồ sơ mã <b>${escapeHtml(dossier.code)}</b> (<b>Phiên bản v${nextVersion}</b>).</p>
          <p>Hệ thống đã kết xuất lại tệp Word và PDF mới cho Biểu mẫu ${escapeHtml(planKey)}. Kính mời Chuyên viên vào kiểm tra và xét duyệt.</p>
        </div>
      `,
      stepName: `Bước 2B - Nộp lại Biểu mẫu ${planKey} (v${nextVersion})`,
    });

    return updated;
  },

  // =========================================================================
  // BƯỚC 2B [LUỒNG FALSE]: Thầy/Cô Chỉnh sửa & Nộp lại (SUBMITTED - v2, v3...)
  // =========================================================================
  async resubmitDossier(id, rawFormData, user, extra = {}) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) throw new Error('Không tìm thấy hồ sơ');

    const prevStatus1a = dossier.status_1a || 'PENDING';
    const prevStatus2a = dossier.status_2a || 'PENDING';
    const isOnly1aReturned =
      extra.target_form === '1a' ||
      dossier.rejected_target === '1a' ||
      (prevStatus1a === 'RETURNED' && prevStatus2a !== 'RETURNED');
    const isOnly2aReturned =
      extra.target_form === '2a' ||
      dossier.rejected_target === '2a' ||
      (prevStatus2a === 'RETURNED' && prevStatus1a !== 'RETURNED');

    if (isOnly1aReturned) {
      return this.resubmit1a(id, extra.formData1a || rawFormData, user, extra);
    }
    if (isOnly2aReturned) {
      return this.resubmit2a(id, extra.formData2a || rawFormData, user);
    }

    const prevStatus = dossier.status;
    const prevVersion = Number(dossier.current_version || 1);
    const nextVersion = prevVersion + 1;

    const is1aReturned = prevStatus1a === 'RETURNED';
    const is2aReturned = prevStatus2a === 'RETURNED';
    const hasSpecificReturn = is1aReturned || is2aReturned;

    const is1aEditable = !hasSpecificReturn || is1aReturned;
    const is2aEditable = !hasSpecificReturn || is2aReturned;

    const nextFormData1a = is1aEditable
      ? (extra.formData1a ? sanitizeFormPayload(extra.formData1a) : (dossier.form_data_1a || null))
      : (dossier.form_data_1a || null);

    const nextFormData2a = is2aEditable
      ? (extra.formData2a ? sanitizeFormPayload(extra.formData2a) : (dossier.form_data_2a || null))
      : (dossier.form_data_2a || null);

    const mergedFormData = sanitizeFormPayload({
      ...(dossier.form_data || dossier.formData || {}),
      ...(rawFormData || {}),
      ...(nextFormData2a || {}),
      ...(nextFormData1a || {}),
    });

    const nextStatus1a = prevStatus1a === 'RETURNED' ? 'PENDING' : prevStatus1a;
    const nextStatus2a = prevStatus2a === 'RETURNED' ? 'PENDING' : prevStatus2a;

    // Tập hợp các file nháp phiên bản cũ (v{prevVersion}) để DocumentGeneratorService tự động xóa bỏ
    const oldDraftFiles = [
      dossier.generated_docx_path,
      dossier.docx_file_url,
      dossier.generated_pdf_path,
      dossier.approved_pdf_path,
      dossier.precheck_pdf_url,
    ].filter(Boolean);

    const selectedOfficial = officialTemplate(dossier);
    const selectedVariant = selectedOfficial && !selectedOfficial.key.endsWith('a') ? selectedOfficial : null;
    const isMau2a = selectedVariant ? selectedVariant.key.startsWith('2') :
      String(dossier.template_id || dossier.templateId).includes('2a') ||
      String(dossier.templateCode).includes('2a') ||
      String(dossier.title || dossier.templateTitle).toLowerCase().includes('kế hoạch') ||
      String(dossier.title || dossier.templateTitle).toLowerCase().includes('ke hoach') ||
      Boolean(mergedFormData.plan_code || mergedFormData.product_name);

    const effectiveTemplateId = selectedVariant?.id || (isMau2a ? 'tmpl-cgcn-2a' : (dossier.template_id || dossier.templateId || 'tmpl-cgcn-1a'));
    const effectiveTemplateCode = selectedVariant?.code || (isMau2a ? 'Mẫu 2a-KH.CGCN' : (dossier.templateCode || 'Mẫu 1a-TT.CGCN'));
    const effectiveTemplateTitle = selectedVariant?.title || (isMau2a
      ? 'Kế hoạch tổ chức chuyển giao công nghệ trong trường'
      : (dossier.templateTitle || dossier.title || 'Tờ trình về việc chuyển giao tri thức từ kết quả đề tài nghiên cứu'));

    const newTitle = isMau2a
      ? (mergedFormData.product_name
          ? `Kế hoạch tổ chức chuyển giao công nghệ: “${mergedFormData.product_name}”`
          : effectiveTemplateTitle)
      : (mergedFormData.research_title ||
         mergedFormData.transfer_title ||
         dossier.title ||
         effectiveTemplateTitle);

    // Kết xuất lại (re-render) bộ file Word + PDF phiên bản mới nhất v{nextVersion} khớp 100% nội dung vừa sửa
    const docGen = await documentGeneratorService.generateVersionedDocuments({
      code: dossier.code,
      formData: mergedFormData,
      templateId: effectiveTemplateId,
      templateCode: effectiveTemplateCode,
      templateTitle: effectiveTemplateTitle,
      version: nextVersion,
      previousFiles: oldDraftFiles,
    });

    const currentTimeline = Array.isArray(dossier.timeline_logs) ? [...dossier.timeline_logs] : [];
    currentTimeline.push({
      step: 1,
      status: 'SUBMITTED',
      title: `Đã nộp lại hồ sơ (Phiên bản v${nextVersion})`,
      timestamp: new Date().toISOString(),
      note: `Thầy/Cô đã chỉnh sửa theo góp ý và nộp lại bản v${nextVersion}. Đã tự động cập nhật file Word & PDF mới.`,
    });

    const nextFormDataForSave = clearActiveRevisionSlots(
      dossier.form_data || dossier.formData || {},
      { ...docGen.sanitizedFormData },
      ['1a', '2a']
    );

    const updated = await dossierRepository.update(id, {
      title: newTitle,
      department_name: mergedFormData.department || dossier.department_name,
      form_data: nextFormDataForSave,
      form_data_1a: nextFormData1a,
      form_data_2a: nextFormData2a,
      status_1a: nextStatus1a,
      status_2a: nextStatus2a,
      rejected_target: null,
      rejection_reason_1a: null,
      rejection_reason_2a: null,
      status: 'SUBMITTED',
      current_version: nextVersion,
      generated_docx_path: docGen.generatedDocxUrl,
      generated_pdf_path: docGen.generatedPdfUrl,
      docx_file_url: docGen.generatedDocxUrl,
      approved_pdf_path: null,
      precheck_pdf_url: null,
      submitted_at: new Date(),
      timeline_logs: currentTimeline,
    });

    const actorName = user?.name || dossier.createdBy?.name || 'Thầy/Cô Giảng viên';

    await dossierRepository.saveVersion({
      id: 'ver-' + randomUUID(),
      dossierId: dossier.id,
      versionNumber: nextVersion,
      formData: docGen.sanitizedFormData,
      generatedDocxPath: docGen.generatedDocxUrl,
      generatedPdfPath: docGen.generatedPdfUrl,
      editedById: user?.id || dossier.user_id,
      editedByName: actorName,
      changeSummary: `Chỉnh sửa và nộp lại phiên bản v${nextVersion}`,
    });

    await auditRepository.create({
      dossierId: dossier.id,
      actorId: user?.id || dossier.user_id,
      actorName,
      actorRole: user?.role || 'USER',
      action: 'RESUBMIT',
      fromStatus: prevStatus,
      toStatus: 'SUBMITTED',
      notes: `Thầy/Cô chỉnh sửa và nộp lại hồ sơ phiên bản v${nextVersion}. Đã dọn file nháp v${prevVersion} và kết xuất lại Word/PDF v${nextVersion}.`,
    });

    await emailService.sendEmail({
      dossierId: dossier.id,
      recipientEmail: config.smtp.adminNotificationEmail,
      recipientName: 'Phòng KH&CN',
      subject: `[CTUMP DocuGov] Hồ sơ ${dossier.code} đã sửa và nộp lại (Phiên bản v${nextVersion})`,
      content: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <h3 style="color: #1e3a8a;">Kính gửi Phòng KH&amp;CN,</h3>
          <p>Thầy/Cô <b>${escapeHtml(actorName)}</b> vừa hoàn tất chỉnh sửa và <b>Nộp lại</b> hồ sơ mã <b>${escapeHtml(dossier.code)}</b> (<b>Phiên bản v${nextVersion}</b>).</p>
          <p>Hệ thống đã tự động kết xuất lại bộ file Word (.docx) và PDF (.pdf) phiên bản <b>v${nextVersion}</b> khớp 100% với dữ liệu mới. Kính mời Chuyên viên vào kiểm tra và xét duyệt lại.</p>
        </div>
      `,
      stepName: `Bước 2B [Luồng False] - Nộp lại (v${nextVersion})`,
    });

    return updated;
  },

  // =========================================================================
  // BƯỚC 2B (TÙY CHỌN): Thầy/Cô tải trực tiếp tệp Word/PDF đã tự sửa lên để nộp lại
  // =========================================================================
  async resubmitWithFiles(id, uploadedFiles = [], user, extra = {}) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) throw Object.assign(new Error('Không tìm thấy hồ sơ.'), { statusCode: 404 });
    if (!Array.isArray(uploadedFiles) || uploadedFiles.length === 0) {
      throw Object.assign(new Error('Vui lòng chọn ít nhất 01 tệp Word (.docx) hoặc PDF (.pdf).'), { statusCode: 400 });
    }

    const prevStatus = dossier.status;
    const prevVersion = Number(dossier.current_version || 1);
    const nextVersion = prevVersion + 1;
    const actorName = user?.name || dossier.createdBy?.name || 'Thầy/Cô Giảng viên';

    const prevStatus1a = dossier.status_1a || 'PENDING';
    const prevStatus2a = dossier.status_2a || 'PENDING';
    const targetForm = extra.targetForm || dossier.rejected_target || null;
    const isOnly1a = targetForm === '1a' || (prevStatus1a === 'RETURNED' && prevStatus2a !== 'RETURNED');
    const isOnly2a = targetForm === '2a' || (prevStatus2a === 'RETURNED' && prevStatus1a !== 'RETURNED');

    const nextStatus1a = isOnly2a ? prevStatus1a : prevStatus1a === 'RETURNED' ? 'PENDING' : prevStatus1a;
    const nextStatus2a = isOnly1a ? prevStatus2a : prevStatus2a === 'RETURNED' ? 'PENDING' : prevStatus2a;

    const existingFormData = { ...(dossier.form_data || dossier.formData || {}) };
    const activeRevisionFiles = {
      ...(existingFormData._activeRevisionFiles && typeof existingFormData._activeRevisionFiles === 'object'
        ? existingFormData._activeRevisionFiles
        : {}),
    };
    const batchAssignedSlots = new Set();
    const batchSlotDocx = {};
    const batchSlotPdf = {};
    const uploadedMeta = [];
    let primaryDocxUrl = dossier.generated_docx_path || dossier.docx_file_url || null;
    let primaryPdfUrl = dossier.generated_pdf_path || null;
    let nextToTrinhUrl = dossier.to_trinh_docx_url || null;
    let nextKeHoachUrl = dossier.ke_hoach_docx_url || null;
    const uploadedAtIso = new Date().toISOString();

    for (const f of uploadedFiles) {
      const ext = path.extname(f.originalname || f.filename || '').toLowerCase();
      const folder = ext === '.pdf' ? 'pdf' : 'docx';
      const fileUrl = `/uploads/${folder}/${f.filename}`;
      const sizeKb = `${((f.size || 0) / 1024).toFixed(1)} KB`;
      const decodedName = Buffer.from(f.originalname || f.filename, 'latin1').toString('utf8');
      const displayName = /[\uFFFD]/.test(decodedName) ? (f.originalname || f.filename) : decodedName;

      let slot;
      if (isOnly1a) {
        slot = '1a';
      } else if (isOnly2a) {
        slot = '2a';
      } else if (/2[a-d]|ke.?hoach|kế.?hoạch/i.test(displayName)) {
        slot = '2a';
      } else if (/1[a-d]|to.?trinh|tờ.?trình/i.test(displayName)) {
        slot = '1a';
      } else if (!batchAssignedSlots.has('1a')) {
        slot = '1a';
      } else {
        slot = '2a';
      }
      batchAssignedSlots.add(slot);

      let convertedPdfUrl = null;
      if (ext === '.docx') {
        batchSlotDocx[slot] = fileUrl;
        primaryDocxUrl = fileUrl;
        if (slot === '1a') nextToTrinhUrl = fileUrl;
        else nextKeHoachUrl = fileUrl;

        const converted = await convertUploadedDocxToPdf(fileUrl);
        if (converted?.pdfUrl) {
          convertedPdfUrl = converted.pdfUrl;
          if (!batchSlotPdf[slot]) {
            batchSlotPdf[slot] = converted.pdfUrl;
          }
          primaryPdfUrl = converted.pdfUrl;
          await execute(
            `INSERT INTO attachments (id, dossier_id, file_name, file_path, file_url, file_type, file_size, uploaded_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              'att-' + randomUUID(),
              dossier.id,
              displayName.replace(/\.docx$/i, '.pdf').slice(0, 255),
              converted.pdfUrl,
              converted.pdfUrl,
              'PRECHECK_PDF',
              `${(fs.statSync(converted.pdfAbs).size / 1024).toFixed(1)} KB`,
              user?.id || dossier.user_id,
            ]
          );
        }

        activeRevisionFiles[slot] = {
          name: displayName,
          docxUrl: fileUrl,
          pdfUrl: batchSlotPdf[slot] || convertedPdfUrl || null,
          version: nextVersion,
          uploadedAt: uploadedAtIso,
          uploadedBy: actorName,
          note: extra.note || '',
        };
      } else if (ext === '.pdf') {
        batchSlotPdf[slot] = fileUrl;
        primaryPdfUrl = fileUrl;
        activeRevisionFiles[slot] = {
          name: displayName,
          docxUrl: batchSlotDocx[slot] || null,
          pdfUrl: fileUrl,
          version: nextVersion,
          uploadedAt: uploadedAtIso,
          uploadedBy: actorName,
          note: extra.note || '',
        };
      }

      uploadedMeta.push({
        name: displayName,
        url: fileUrl,
        pdfUrl: ext === '.pdf' ? fileUrl : convertedPdfUrl,
        docxUrl: ext === '.docx' ? fileUrl : null,
        slot,
        size: sizeKb,
        ext,
        version: nextVersion,
        uploadedAt: uploadedAtIso,
        uploadedBy: actorName,
        note: extra.note || '',
      });

      const fileType = ext === '.docx' ? (slot === '2a' ? 'KE_HOACH_DOCX' : 'TO_TRINH_DOCX') : 'PRECHECK_PDF';
      await execute(
        `INSERT INTO attachments (id, dossier_id, file_name, file_path, file_url, file_type, file_size, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          'att-' + randomUUID(),
          dossier.id,
          displayName.slice(0, 255),
          fileUrl,
          fileUrl,
          fileType,
          sizeKb,
          user?.id || dossier.user_id,
        ]
      );
    }

    if (activeRevisionFiles['1a']?.pdfUrl) {
      primaryPdfUrl = activeRevisionFiles['1a'].pdfUrl;
    } else if (activeRevisionFiles['2a']?.pdfUrl) {
      primaryPdfUrl = activeRevisionFiles['2a'].pdfUrl;
    }
    if (activeRevisionFiles['1a']?.docxUrl) {
      primaryDocxUrl = activeRevisionFiles['1a'].docxUrl;
    } else if (activeRevisionFiles['2a']?.docxUrl) {
      primaryDocxUrl = activeRevisionFiles['2a'].docxUrl;
    }

    const prevRevisionUploads = Array.isArray(existingFormData._uploadedRevisionFiles)
      ? existingFormData._uploadedRevisionFiles
      : [];
    existingFormData._uploadedRevisionFiles = [...uploadedMeta, ...prevRevisionUploads].slice(0, 20);
    existingFormData._activeRevisionFiles = activeRevisionFiles;

    const currentTimeline = Array.isArray(dossier.timeline_logs) ? [...dossier.timeline_logs] : [];
    const fileListText = uploadedMeta.map((m) => m.name).join(', ');
    currentTimeline.push({
      step: currentTimeline.length + 1,
      status: 'SUBMITTED',
      title: `Đã tải tệp chỉnh sửa & nộp lại (Phiên bản v${nextVersion})`,
      timestamp: new Date().toISOString(),
      note: extra.note
        ? `Tệp tải lên: ${fileListText}. Ghi chú: ${extra.note}`
        : `Thầy/Cô đã tải lên tệp tự chỉnh sửa (${fileListText}) và nộp lại để Phòng KH&CN thẩm định.`,
    });

    const updated = await dossierRepository.update(id, {
      status: 'SUBMITTED',
      status_1a: nextStatus1a,
      status_2a: nextStatus2a,
      rejected_target: null,
      rejection_reason_1a: isOnly2a ? dossier.rejection_reason_1a : null,
      rejection_reason_2a: isOnly1a ? dossier.rejection_reason_2a : null,
      revision_note: null,
      current_version: nextVersion,
      form_data: existingFormData,
      generated_docx_path: primaryDocxUrl,
      docx_file_url: primaryDocxUrl,
      to_trinh_docx_url: nextToTrinhUrl,
      ke_hoach_docx_url: nextKeHoachUrl,
      generated_pdf_path: primaryPdfUrl,
      submitted_at: new Date(),
      timeline_logs: currentTimeline,
    });

    await dossierRepository.saveVersion({
      id: 'ver-' + randomUUID(),
      dossierId: dossier.id,
      versionNumber: nextVersion,
      formData: existingFormData,
      generatedDocxPath: primaryDocxUrl,
      generatedPdfPath: primaryPdfUrl,
      editedById: user?.id || dossier.user_id,
      editedByName: actorName,
      changeSummary: `Tải lên tệp tự chỉnh sửa (${fileListText}) — Phiên bản v${nextVersion}${extra.note ? `: ${extra.note}` : ''}`,
    });

    await auditRepository.create({
      dossierId: dossier.id,
      actorId: user?.id || dossier.user_id,
      actorName,
      actorRole: user?.role || 'USER',
      action: 'RESUBMIT',
      fromStatus: prevStatus,
      toStatus: 'SUBMITTED',
      notes: `Thầy/Cô tải tệp tự chỉnh sửa (${fileListText}) và nộp lại (v${nextVersion})${extra.note ? ` — ${extra.note}` : ''}.`,
    });

    await emailService.sendEmail({
      dossierId: dossier.id,
      recipientEmail: config.smtp.adminNotificationEmail,
      recipientName: 'Phòng KH&CN',
      subject: `[CTUMP DocuGov] Hồ sơ ${dossier.code}: Đã tải tệp chỉnh sửa & nộp lại (v${nextVersion})`,
      content: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <h3 style="color: #0F4C81;">Kính gửi Phòng KH&amp;CN,</h3>
          <p>Thầy/Cô <b>${escapeHtml(actorName)}</b> vừa tải lên tệp chỉnh sửa từ máy cá nhân cho hồ sơ mã <b>${escapeHtml(dossier.code)}</b> (<b>Phiên bản v${nextVersion}</b>).</p>
          <p><b>Tệp đã tải lên:</b> ${escapeHtml(fileListText)}</p>
          ${extra.note ? `<p><b>Ghi chú của giảng viên:</b> ${escapeHtml(extra.note)}</p>` : ''}
          <p>Kính mời Chuyên viên vào hệ thống tải tệp và kiểm tra xét duyệt.</p>
        </div>
      `,
      stepName: `Bước 2B - Tải tệp chỉnh sửa & nộp lại (v${nextVersion})`,
    });

    return updated;
  },

  // Lấy bản PDF của tệp chỉnh sửa Giảng viên đã tải lên (tự chuyển .docx -> .pdf khi cần)
  async getRevisionFilePdf(id, fileUrl) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) throw Object.assign(new Error('Không tìm thấy hồ sơ.'), { statusCode: 404 });
    const formData = { ...(dossier.form_data || dossier.formData || {}) };
    const uploads = Array.isArray(formData._uploadedRevisionFiles) ? formData._uploadedRevisionFiles : [];
    const entry = uploads.find((f) => f && (f.url === fileUrl || f.docxUrl === fileUrl || f.pdfUrl === fileUrl));
    if (!entry) throw Object.assign(new Error('Tệp không thuộc hồ sơ này.'), { statusCode: 404 });

    const baseName = String(entry.name || `${dossier.code}-chinh-sua`).replace(/\.(docx|pdf)$/i, '') + '.pdf';
    const existingPdf = entry.pdfUrl || (String(entry.url || '').toLowerCase().endsWith('.pdf') ? entry.url : null);
    if (existingPdf) {
      const abs = resolveUploadAbsolutePath(existingPdf);
      if (abs && fs.existsSync(abs)) return { filePath: abs, fileName: baseName };
    }

    const docxUrl = entry.docxUrl || (String(entry.url || '').toLowerCase().endsWith('.docx') ? entry.url : null);
    if (!docxUrl) throw Object.assign(new Error('Không tìm thấy tệp gốc trên máy chủ.'), { statusCode: 404 });
    const converted = await convertUploadedDocxToPdf(docxUrl);
    if (!converted) {
      throw Object.assign(
        new Error('Máy chủ chưa chuyển được tệp Word sang PDF (cần Microsoft Word hoặc LibreOffice). Vui lòng tải bản Word.'),
        { statusCode: 503 }
      );
    }

    // Ghi nhớ pdfUrl để lần sau không phải chuyển đổi lại
    formData._uploadedRevisionFiles = uploads.map((f) => (f === entry ? { ...f, pdfUrl: converted.pdfUrl } : f));
    if (formData._activeRevisionFiles && typeof formData._activeRevisionFiles === 'object') {
      const active = { ...formData._activeRevisionFiles };
      for (const slot of Object.keys(active)) {
        if (active[slot]?.docxUrl === docxUrl && !active[slot].pdfUrl) active[slot] = { ...active[slot], pdfUrl: converted.pdfUrl };
      }
      formData._activeRevisionFiles = active;
    }
    await dossierRepository.update(id, { form_data: formData });
    return { filePath: converted.pdfAbs, fileName: baseName };
  },

  async updateFormData(id, formData, user, _status = 'SUBMITTED') {
    return this.resubmitDossier(id, formData, user);
  },

  async updateFields(id, fields, user) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) throw new Error('Không tìm thấy hồ sơ');
    const nextFields = { ...fields };
    const returningToUpload =
      dossier.status === 'PENDING_SIGNED_REVIEW' &&
      String(fields.status || '').toUpperCase() === 'VALIDATED';
    let cleanNote = '';
    if (returningToUpload) {
      cleanNote =
        sanitizeStringValue(
          fields.revision_note ||
            fields.revisionNote ||
            fields.review_notes ||
            fields.reviewNotes ||
            fields.note ||
            ''
        ) ||
        'Bản ký phòng ban hoặc tệp minh chứng chưa hợp lệ. Đề nghị Thầy/Cô kiểm tra và tải lại.';
      const currentTimeline = Array.isArray(dossier.timeline_logs) ? [...dossier.timeline_logs] : [];
      currentTimeline.push({
        step: 3,
        status: 'VALIDATED',
        title: 'Trả về để tải lại bản ký & minh chứng',
        timestamp: new Date().toISOString(),
        note: cleanNote,
      });
      nextFields.timeline_logs = currentTimeline;
      nextFields.revision_note = cleanNote;
      nextFields.review_notes = cleanNote;
    }
    const updated = await dossierRepository.update(id, nextFields);
    if (returningToUpload) {
      const applicantEmail =
        dossier.applicant_email || dossier.createdBy?.email || 'thayco.giangvien@ctump.edu.vn';
      const applicantName = dossier.createdBy?.name || 'Thầy/Cô';

      await auditRepository.create({
        dossierId: dossier.id,
        actorId: user?.id || 'usr-admin',
        actorName: user?.name || 'Cô Admin (Phòng KH&CN)',
        actorRole: user?.role || 'ADMIN',
        action: 'RETURN_TO_UPLOAD_SIGNED',
        fromStatus: dossier.status,
        toStatus: 'VALIDATED',
        notes: `Admin trả hồ sơ về bước trước để Thầy/Cô tải lại bản ký phòng ban và minh chứng: "${cleanNote}"`,
      });

      await emailService.sendEmail({
        dossierId: dossier.id,
        recipientEmail: applicantEmail,
        recipientName: applicantName,
        subject: `[CTUMP DocuGov] Hồ sơ ${dossier.code}: Yêu cầu tải lại bản ký phòng ban & minh chứng`,
        content: `
          <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
            <h3 style="color: #b91c1c;">Kính gửi Thầy/Cô ${escapeHtml(applicantName)},</h3>
            <p>Hồ sơ chuyển giao công nghệ mã <b>${escapeHtml(dossier.code)}</b> đã được Phòng KH&amp;CN trả về bước trước để Thầy/Cô kiểm tra và <b>tải lại bản ký phòng ban (Tờ trình, Kế hoạch) và minh chứng</b>.</p>
            <div style="background: #fef2f2; border-left: 4px solid #ef4444; padding: 14px; margin: 16px 0; color: #991b1b;">
              <b>Lý do / Ghi chú từ Phòng KH&amp;CN:</b><br/>
              <div style="margin-top: 6px; white-space: pre-line;">${escapeHtml(cleanNote)}</div>
            </div>
            <p>Thầy/Cô vui lòng truy cập hệ thống, kiểm tra lại các tệp đã ký và minh chứng, sau đó tải lên lại để Phòng KH&amp;CN tiếp tục xét duyệt.</p>
          </div>
        `,
        stepName: 'Bước 4 - Trả về tải lại bản ký & minh chứng',
      });
    }
    return updated;
  },

  // =========================================================================
  // BƯỚC 3 [LUỒNG TRUE / SAU KHI SỬA XONG]: Admin Duyệt & Gửi Mail + PDF chuẩn (VALIDATED)
  // =========================================================================
  async approveApplication(id, reviewNotes, adminUser) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) throw new Error('Không tìm thấy hồ sơ');

    const prevStatus = dossier.status;
    const currentVer = Number(dossier.current_version || 1);
    const applicantEmail =
      dossier.applicant_email || dossier.createdBy?.email || 'thayco.giangvien@ctump.edu.vn';
    const applicantName = dossier.createdBy?.name || 'Thầy/Cô';
    const cleanNote =
      sanitizeStringValue(reviewNotes) ||
      `Hồ sơ phiên bản v${currentVer} đạt chuẩn thể thức và nội dung quy định.`;

    const proposalTemplate = pairedTemplate(dossier, '1');
    const planTemplate = pairedTemplate(dossier, '2');
    const currentFormData = dossier.form_data || dossier.formData || {};
    const formData1a = {
      ...currentFormData,
      ...(dossier.form_data_1a || dossier.formData1a || {}),
      _signatureConfig: dossier.signature_config || dossier.signatureConfig || null,
      templateId: proposalTemplate.id,
      templateCode: proposalTemplate.code,
    };
    const formData2a = {
      ...currentFormData,
      ...(dossier.form_data_2a || dossier.formData2a || {}),
      _signatureConfig: dossier.signature_config || dossier.signatureConfig || null,
      templateId: planTemplate.id,
      templateCode: planTemplate.code,
    };

    // Ưu tiên dùng tệp chỉnh tay Giảng viên vừa tải lên (nếu có); ngược lại kết xuất từ Web Form
    const resolveApprovedSlot = async (slot, tmpl, formDataForSlot) => {
      const rev = resolveActiveRevisionSlot(dossier, slot);
      if (rev) {
        let pdfUrl = rev.pdfUrl;
        let pdfAbs = rev.pdfAbs;
        if (!pdfAbs && rev.docxUrl) {
          const converted = await convertUploadedDocxToPdf(rev.docxUrl);
          if (converted) {
            pdfUrl = converted.pdfUrl;
            pdfAbs = converted.pdfAbs;
          }
        }
        if (pdfAbs) {
          return {
            generatedDocxUrl: rev.docxUrl || (slot === '1a' ? dossier.to_trinh_docx_url : dossier.ke_hoach_docx_url) || dossier.generated_docx_path,
            generatedPdfUrl: pdfUrl,
            generatedPdfPath: pdfAbs,
            attachment: {
              filename: `${dossier.code}_Mau_${tmpl.key}_v${currentVer}.pdf`,
              path: pdfAbs,
              contentType: 'application/pdf',
            },
          };
        }
        if (rev.docxAbs) {
          return {
            generatedDocxUrl: rev.docxUrl,
            generatedPdfUrl: dossier.generated_pdf_path || null,
            generatedPdfPath: null,
            attachment: {
              filename: rev.name || `${dossier.code}_Mau_${tmpl.key}_v${currentVer}.docx`,
              path: rev.docxAbs,
              contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            },
          };
        }
      }

      const generated = await documentGeneratorService.generateVersionedDocuments({
        code: `${dossier.code}-${tmpl.key}`,
        formData: formDataForSlot,
        templateId: tmpl.id,
        templateCode: tmpl.code,
        templateTitle: tmpl.title,
        version: currentVer,
        previousFiles: [],
      });
      return {
        ...generated,
        attachment: {
          filename: `${dossier.code}_Mau_${tmpl.key}_v${currentVer}.pdf`,
          path: generated.generatedPdfPath,
          contentType: 'application/pdf',
        },
      };
    };

    const latestDocGen1a = await resolveApprovedSlot('1a', proposalTemplate, formData1a);
    const latestDocGen2a = await resolveApprovedSlot('2a', planTemplate, formData2a);

    const primaryApprovedDocxUrl = latestDocGen1a.generatedDocxUrl || latestDocGen2a.generatedDocxUrl || dossier.generated_docx_path;
    const primaryApprovedPdfUrl = latestDocGen1a.generatedPdfUrl || latestDocGen2a.generatedPdfUrl || dossier.generated_pdf_path;

    const currentTimeline = Array.isArray(dossier.timeline_logs) ? [...dossier.timeline_logs] : [];
    currentTimeline.push({
      step: 3,
      status: 'VALIDATED',
      title: `Hồ sơ đã được duyệt (Phiên bản v${currentVer})`,
      timestamp: new Date().toISOString(),
      note: cleanNote,
    });

    const updated = await dossierRepository.update(id, {
      status: 'VALIDATED',
      status_1a: 'APPROVED',
      status_2a: 'APPROVED',
      rejected_target: null,
      rejection_reason_1a: null,
      rejection_reason_2a: null,
      review_notes: cleanNote,
      generated_docx_path: primaryApprovedDocxUrl,
      generated_pdf_path: primaryApprovedPdfUrl,
      docx_file_url: primaryApprovedDocxUrl,
      approved_pdf_path: primaryApprovedPdfUrl,
      precheck_pdf_url: primaryApprovedPdfUrl,
      reviewed_at: new Date(),
      timeline_logs: currentTimeline,
    });

    await dossierRepository.snapshotVersion(id,currentVer);
    await auditRepository.create({
      dossierId: dossier.id,
      actorId: adminUser?.id || 'usr-admin',
      actorName: adminUser?.name || 'Phòng KH&CN',
      actorRole: adminUser?.role || 'KHCN_REVIEWER',
      action: 'APPROVE_VALIDATED',
      fromStatus: prevStatus,
      toStatus: 'VALIDATED',
      notes: `Chuyên viên duyệt hợp lệ (VALIDATED) cho phiên bản v${currentVer}. Đã chốt 2 file chuẩn (Mẫu ${proposalTemplate.key} & Mẫu ${planTemplate.key}) v${currentVer} và ghi nhận thông báo email kèm attachment.`,
    });

    const emailAttachments = [latestDocGen1a.attachment, latestDocGen2a.attachment].filter(
      (att) => att && att.path && fs.existsSync(att.path)
    );

    await emailService.sendEmail({
      dossierId: dossier.id,
      recipientEmail: applicantEmail,
      recipientName: applicantName,
      subject: `[CTUMP DocuGov] Hồ sơ ${dossier.code} (v${currentVer}) ĐÃ ĐƯỢC DUYỆT - Kèm PDF Mẫu ${proposalTemplate.key} & Mẫu ${planTemplate.key} đi trình ký`,
      content: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <h3 style="color: #1e3a8a;">Kính gửi Thầy/Cô ${escapeHtml(applicantName)},</h3>
          <p>Hồ sơ CGCN mã <b>${escapeHtml(dossier.code)}</b> (<b>Phiên bản v${currentVer}</b>) đã được Phòng KH&amp;CN xét duyệt <b>ĐÃ HỢP LỆ (VALIDATED)</b>.</p>
          <p>Hai file chuẩn (<b>Mẫu ${escapeHtml(proposalTemplate.key)} - Tờ trình</b> và <b>Mẫu ${escapeHtml(planTemplate.key)} - Kế hoạch</b>) của phiên bản <b>v${currentVer}</b> đã được <b>đính kèm trực tiếp trong email này</b>.</p>
          <div style="background: #eff6ff; border-left: 4px solid #3b82f6; padding: 12px; margin: 16px 0;">
            <b>Hướng dẫn bước tiếp theo:</b>
            <ol style="margin: 8px 0 0 16px; padding: 0;">
              <li>Tải 2 file chuẩn (Mẫu ${escapeHtml(proposalTemplate.key)} &amp; Mẫu ${escapeHtml(planTemplate.key)}) đính kèm trong email (hoặc bấm nút <b>"Tải PDF Mẫu ${escapeHtml(proposalTemplate.key)}" / "Tải PDF Mẫu ${escapeHtml(planTemplate.key)}"</b> trên trang Chi tiết đơn).</li>
              <li>Đem trình ký Lãnh đạo Khoa / Phòng ban.</li>
              <li>Sau khi có chữ ký phòng ban, vào khung thao tác trên trang Chi tiết đơn để <b>Upload lại file đã ký + minh chứng</b>.</li>
            </ol>
          </div>
        </div>
      `,
      stepName: `Bước 3 - Duyệt hợp lệ & Gửi PDF ${proposalTemplate.key} + ${planTemplate.key} (v${currentVer})`,
      attachments: emailAttachments,
    });

    return updated;
  },

  // Hàm điều phối chung cho cả Duyệt (isValid = true) và Trả về sửa lỗi (isValid = false)
  async adminPrecheck(id, isValid, reviewNotes, adminUser, extra = {}) {
    if (!isValid) {
      return this.returnForRevision(id, reviewNotes, adminUser, extra);
    }
    return this.approveApplication(id, reviewNotes, adminUser);
  },

  // =========================================================================
  // BƯỚC 4: Thầy/Cô Upload bản ký phòng ban (PENDING_SIGNED_REVIEW - Chờ duyệt)
  // =========================================================================
  async uploadFacultySignature(id, facultySignedPdfUrl, evidenceFiles = [], user) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) throw new Error('Không tìm thấy hồ sơ');

    const prevStatus = dossier.status;
    const applicantName = user?.name || dossier.createdBy?.name || 'Thầy/Cô Giảng viên';
    const rawEvidence = Array.isArray(evidenceFiles) ? evidenceFiles : [];

    const signedDir = path.join(config.uploadDir, 'signed');
    if (!fs.existsSync(signedDir)) {
      fs.mkdirSync(signedDir, { recursive: true });
    }

    // Chỉ chấp nhận tệp đã được multer + verifyUploadedFiles xác thực định dạng & lưu an toàn;
    // tuyệt đối không ghi tệp tùy ý từ chuỗi base64 dataUrl.
    const cleanEvidence = rawEvidence
      .filter((ev) => ev && typeof ev.url === 'string' && ev.url.startsWith('/uploads/'))
      .map((ev, idx) => {
        const rawName = String(ev?.name || `minh-chung-${idx + 1}.pdf`).slice(0, 200);
        return {
          name: rawName,
          url: ev.url,
          size: ev?.size || '',
          mimeType: ev?.mimeType || (rawName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : ''),
          type: rawName.toLowerCase().endsWith('.pdf') ? 'DEPARTMENT_SIGNED_PDF' : 'EVIDENCE',
          uploadedAt: new Date().toISOString(),
        };
      });

    const signedUrl =
      cleanEvidence.find((f) => f.url?.toLowerCase().endsWith('.pdf'))?.url ||
      facultySignedPdfUrl ||
      `/uploads/signed/${dossier.code}-department-signed.pdf`;

    const departmentSignedFiles =
      cleanEvidence.length > 0
        ? cleanEvidence
        : [
            {
              name: `${dossier.code}_Ban_Ky_Phong_Ban.pdf`,
              url: signedUrl,
              type: 'DEPARTMENT_SIGNED_PDF',
              uploadedAt: new Date().toISOString(),
            },
          ];

    const currentTimeline = Array.isArray(dossier.timeline_logs) ? [...dossier.timeline_logs] : [];
    currentTimeline.push({
      step: 4,
      status: 'PENDING_SIGNED_REVIEW',
      title: 'Chờ duyệt (Đã tải lên bản ký phòng ban)',
      timestamp: new Date().toISOString(),
      note: `Thầy/Cô đã upload bản PDF có chữ ký phòng ban kèm ${cleanEvidence.length} tệp minh chứng`,
    });

    const updated = await dossierRepository.update(id, {
      status: 'PENDING_SIGNED_REVIEW',
      faculty_signed_pdf_url: signedUrl,
      evidence_files: cleanEvidence,
      department_signed_files: departmentSignedFiles,
      resubmitted_signed_files: departmentSignedFiles,
      timeline_logs: currentTimeline,
    });

    await auditRepository.create({
      dossierId: dossier.id,
      actorId: user?.id || dossier.user_id,
      actorName: applicantName,
      actorRole: user?.role || 'USER',
      action: 'UPLOAD_DEPARTMENT_SIGNED',
      fromStatus: prevStatus,
      toStatus: 'PENDING_SIGNED_REVIEW',
      notes: `Thầy/Cô upload file PDF đã ký phòng ban (${signedUrl}) và ${cleanEvidence.length} file minh chứng. Trạng thái: PENDING_SIGNED_REVIEW (Chờ duyệt).`,
    });

    await emailService.sendEmail({
      dossierId: dossier.id,
      recipientEmail: config.smtp.adminNotificationEmail,
      recipientName: 'Phòng KH&CN',
      subject: `[CTUMP DocuGov] Thầy/Cô đã upload bản ký phòng ban: ${dossier.code} - Chờ duyệt`,
      content: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <h3 style="color: #1e3a8a;">Kính gửi Phòng KH&amp;CN,</h3>
          <p>Thầy/Cô <b>${escapeHtml(applicantName)}</b> vừa tải lên <b>bản PDF đã có chữ ký phòng ban</b> và <b>${cleanEvidence.length} tệp minh chứng</b> cho hồ sơ mã <b>${escapeHtml(dossier.code)}</b>.</p>
          <p>Trạng thái hiện tại: <b style="color: #d97706;">PENDING_SIGNED_REVIEW (Chờ duyệt)</b>.</p>
          <p>Kính mời Chuyên viên kiểm tra file ký phòng ban và nhấn nút <b>"Chuyển sang Chờ ký Hiệu trưởng"</b>.</p>
        </div>
      `,
      stepName: 'Bước 4 - Upload bản ký phòng ban (Chờ duyệt)',
    });

    return updated;
  },

  // =========================================================================
  // BƯỚC 5: Admin Chuyển Trình ký Hiệu trưởng (WAITING_RECTOR_SIGNATURE)
  // =========================================================================
  async submitToRector(id, note, adminUser) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) throw new Error('Không tìm thấy hồ sơ');

    const prevStatus = dossier.status;
    const applicantEmail =
      dossier.applicant_email || dossier.createdBy?.email || 'thayco.giangvien@ctump.edu.vn';
    const applicantName = dossier.createdBy?.name || 'Thầy/Cô';
    const cleanNote =
      sanitizeStringValue(note) ||
      'Đã kiểm tra hợp lệ chữ ký phòng ban, hồ sơ đang được trình Hiệu trưởng ký ban hành.';

    const currentTimeline = Array.isArray(dossier.timeline_logs) ? [...dossier.timeline_logs] : [];
    currentTimeline.push({
      step: 5,
      status: 'WAITING_RECTOR_SIGNATURE',
      title: 'Chờ ký Hiệu trưởng',
      timestamp: new Date().toISOString(),
      note: cleanNote,
    });

    const updated = await dossierRepository.update(id, {
      status: 'WAITING_RECTOR_SIGNATURE',
      khcn_signed: true,
      timeline_logs: currentTimeline,
    });

    await auditRepository.create({
      dossierId: dossier.id,
      actorId: adminUser?.id || 'usr-admin',
      actorName: adminUser?.name || 'Phòng KH&CN',
      actorRole: adminUser?.role || 'KHCN_REVIEWER',
      action: 'SUBMIT_TO_RECTOR',
      fromStatus: prevStatus,
      toStatus: 'WAITING_RECTOR_SIGNATURE',
      notes: `Chuyển trạng thái sang WAITING_RECTOR_SIGNATURE (Chờ ký Hiệu trưởng). Ghi chú: "${cleanNote}"`,
    });

    await emailService.sendEmail({
      dossierId: dossier.id,
      recipientEmail: applicantEmail,
      recipientName: applicantName,
      subject: `[CTUMP DocuGov] Hồ sơ ${dossier.code} đã chuyển sang Chờ ký Hiệu trưởng`,
      content: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <h3 style="color: #1e3a8a;">Kính gửi Thầy/Cô ${escapeHtml(applicantName)},</h3>
          <p>Bản ký phòng ban và minh chứng của hồ sơ <b>${escapeHtml(dossier.code)}</b> đã được Phòng KH&amp;CN kiểm tra hợp lệ.</p>
          <p>Hồ sơ hiện đã được chuyển sang trạng thái <b>Chờ ký Hiệu trưởng (WAITING_RECTOR_SIGNATURE)</b>. Ngay khi có chữ ký Hiệu trưởng, hệ thống sẽ gửi email kèm bản PDF hoàn tất đến Thầy/Cô.</p>
        </div>
      `,
      stepName: 'Bước 5 - Chờ ký Hiệu trưởng',
    });

    return updated;
  },

  async updateSchoolSigning(id, signingFlags = {}, adminUser) {
    return this.submitToRector(id, signingFlags.note || '', adminUser);
  },

  // =========================================================================
  // BƯỚC 6: Hiệu trưởng Đã ký & Lưu trữ (SIGNED_ARCHIVED - Đã ký và lưu trữ)
  // =========================================================================
  async completeDossier(id, completionData = {}, adminUser) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) throw new Error('Không tìm thấy hồ sơ');

    const prevStatus = dossier.status;
    const currentVer = Number(dossier.current_version || 1);
    const { decisionNumber, decisionDate, finalPdfUrl, finalPdfPath, finalFile1a, finalFile2a } = completionData;
    const applicantEmail =
      dossier.applicant_email || dossier.createdBy?.email || 'thayco.giangvien@ctump.edu.vn';
    const applicantName = dossier.createdBy?.name || 'Thầy/Cô';
    const rawDecision = sanitizeStringValue(decisionNumber);
    const parseJsonSafe = (v) => {
      if (!v) return {};
      if (typeof v === 'object') return v;
      try { return JSON.parse(v); } catch { return {}; }
    };
    const form1aObj = parseJsonSafe(dossier.form_data_1a || dossier.formData1a);
    const formBaseObj = parseJsonSafe(dossier.form_data || dossier.formData);
    const existingProposalNumber = sanitizeStringValue(
      form1aObj?.proposal_number ||
        formBaseObj?.proposal_number ||
        formBaseObj?.so_to_trinh ||
        dossier.decision_number ||
        ''
    );
    const effectiveDecisionNumber = rawDecision
      ? /^\d+$/.test(rawDecision)
        ? formatDocumentNumber(rawDecision, '', 'QĐ', 'ĐHYDCT').formatted
        : rawDecision
      : existingProposalNumber || dossier.code;
    const effectiveDecisionDate =
      decisionDate || new Date().toISOString().slice(0, 10);

    const parsedEvidence = Array.isArray(dossier.evidence_files)
      ? dossier.evidence_files
      : (() => {
          try { return JSON.parse(dossier.evidence_files || '[]'); } catch { return []; }
        })();
    const firstEvidencePdf = Array.isArray(parsedEvidence)
      ? parsedEvidence.find((item) => /\.pdf$/i.test(String(item?.url || item?.name || '')))
      : null;
    const firstEvidenceAny = Array.isArray(parsedEvidence) ? parsedEvidence[0] : null;
    const fallbackExistingSigned =
      dossier.final_signed_pdf_path ||
      dossier.final_pdf_url ||
      dossier.faculty_signed_pdf_url ||
      firstEvidencePdf?.url ||
      dossier.pdf_url ||
      firstEvidenceAny?.url ||
      '';
    const resolvedPdfUrl = finalPdfUrl || fallbackExistingSigned;
    const resolvedPdfPath = finalPdfPath || (resolvedPdfUrl ? resolveUploadAbsolutePath(resolvedPdfUrl) : null);

    let sigInspection;
    if (resolvedPdfPath && fs.existsSync(resolvedPdfPath) && /\.pdf$/i.test(resolvedPdfPath)) {
      const pdfBytes = fs.readFileSync(resolvedPdfPath);
      sigInspection = inspectPdfSignature(pdfBytes);
      if (!sigInspection.isValidPdf) {
        const err = new Error('Tệp tải lên không phải là định dạng PDF hợp lệ.');
        err.statusCode = 400;
        throw err;
      }
      if (process.env.REQUIRE_PKI_SIGNATURE === 'true' && !sigInspection.signatureValid) {
        const err = new Error(
          'Tệp PDF chưa có chữ ký số PAdES/PKCS#7 hợp lệ (ByteRange/SubFilter). Vui lòng ký số CA hoặc dùng chức năng Chứng thực Sao y điện tử.'
        );
        err.statusCode = 400;
        throw err;
      }
    } else {
      if (process.env.REQUIRE_PKI_SIGNATURE === 'true') {
        const err = new Error(
          'Vui lòng tải lên tệp PDF đã ký ban hành (hoặc bản sao y điện tử hợp lệ) trước khi xác nhận Đã ký và lưu trữ theo Nghị định 30/2020/NĐ-CP.'
        );
        err.statusCode = 400;
        throw err;
      }
      const evidenceAbsPath = firstEvidenceAny?.url ? resolveUploadAbsolutePath(firstEvidenceAny.url) : null;
      const hashSource =
        evidenceAbsPath && fs.existsSync(evidenceAbsPath)
          ? fs.readFileSync(evidenceAbsPath)
          : Buffer.from(`${dossier.code}:${effectiveDecisionNumber}:${effectiveDecisionDate}`);
      sigInspection = {
        isValidPdf: true,
        pageCount: Number(dossier.page_amount || 1) || 1,
        signatureMode: 'WORKFLOW_ARCHIVED',
        signatureValid: false,
        sha256: createHash('sha256').update(hashSource).digest('hex'),
      };
    }

    const archiveYear = new Date(effectiveDecisionDate || Date.now()).getUTCFullYear() || new Date().getFullYear();
    const seqTail = String(dossier.code || '').split('-').pop() || '0001';
    const defaultFileCode = dossier.file_code || `CTUMP.${archiveYear}.KHCN.01.${seqTail}`;

    const currentTimeline = Array.isArray(dossier.timeline_logs) ? [...dossier.timeline_logs] : [];
    currentTimeline.push({
      step: 6,
      status: 'SIGNED_ARCHIVED',
      title: 'Đã ký và lưu trữ',
      timestamp: new Date().toISOString(),
      note: `Hoàn tất ký Hiệu trưởng (Số QĐ: ${effectiveDecisionNumber}) và lưu trữ hồ sơ vĩnh viễn (SHA-256: ${sigInspection.sha256.slice(0, 12)}...)`,
    });

    const uploadedAtIso = new Date().toISOString();
    const existingFinalMap =
      formBaseObj?._finalSignedFiles && typeof formBaseObj._finalSignedFiles === 'object'
        ? { ...formBaseObj._finalSignedFiles }
        : {};
    if (finalFile1a?.url) {
      existingFinalMap['1a'] = {
        name: finalFile1a.name,
        url: finalFile1a.url,
        size: finalFile1a.size,
        uploadedAt: uploadedAtIso,
      };
    }
    if (finalFile2a?.url) {
      existingFinalMap['2a'] = {
        name: finalFile2a.name,
        url: finalFile2a.url,
        size: finalFile2a.size,
        uploadedAt: uploadedAtIso,
      };
    }

    for (const meta of [finalFile1a, finalFile2a]) {
      if (meta?.url) {
        await execute(
          `INSERT INTO attachments (id, dossier_id, file_name, file_path, file_url, file_type, file_size, uploaded_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            'att-' + randomUUID(),
            dossier.id,
            String(meta.name || 'signed.pdf').slice(0, 255),
            meta.url,
            meta.url,
            'FINAL_DECISION_PDF',
            meta.size || '',
            adminUser?.id || dossier.user_id,
          ]
        );
      }
    }

    const nextFormData =
      Object.keys(existingFinalMap).length > 0
        ? { ...formBaseObj, _finalSignedFiles: existingFinalMap }
        : formBaseObj;

    const updated = await dossierRepository.update(id, {
      status: 'SIGNED_ARCHIVED',
      decision_number: effectiveDecisionNumber,
      decision_date: effectiveDecisionDate,
      form_data: nextFormData,
      final_signed_pdf_path: resolvedPdfUrl,
      final_pdf_url: resolvedPdfUrl,
      khcn_signed: true,
      bgh_signed: true,
      file_code: defaultFileCode,
      page_amount: sigInspection.pageCount,
      signature_mode: completionData.signatureMode || sigInspection.signatureMode,
      signature_verified: sigInspection.signatureValid,
      archive_sha256: sigInspection.sha256,
      completed_at: new Date(),
      timeline_logs: currentTimeline,
    });

    await auditRepository.create({
      dossierId: dossier.id,
      actorId: adminUser?.id || 'usr-admin',
      actorName: adminUser?.name || 'Văn thư - Lưu trữ',
      actorRole: adminUser?.role || 'CLERK',
      action: 'SIGN_AND_ARCHIVE',
      fromStatus: prevStatus,
      toStatus: 'SIGNED_ARCHIVED',
      notes: `Xác nhận "Đã ký và lưu trữ" (SIGNED_ARCHIVED). Số QĐ: ${effectiveDecisionNumber}. Đã ghi nhận thông báo email hoàn tất hồ sơ cho Thầy/Cô.`,
    });

    const proposalKey = pairedTemplate(dossier, '1').key;
    const planKey = pairedTemplate(dossier, '2').key;
    const finalAttachments = [];
    if (finalFile1a?.path && fs.existsSync(finalFile1a.path)) {
      finalAttachments.push({
        filename: `${dossier.code}_Mau_${proposalKey}_Da_Ky_Luu_Tru.pdf`,
        path: finalFile1a.path,
        contentType: 'application/pdf',
      });
    }
    if (finalFile2a?.path && fs.existsSync(finalFile2a.path)) {
      finalAttachments.push({
        filename: `${dossier.code}_Mau_${planKey}_Da_Ky_Luu_Tru.pdf`,
        path: finalFile2a.path,
        contentType: 'application/pdf',
      });
    }
    if (finalAttachments.length === 0 && resolvedPdfPath && fs.existsSync(resolvedPdfPath)) {
      finalAttachments.push({
        filename: `${dossier.code}_Da_Ky_Luu_Tru.pdf`,
        path: resolvedPdfPath,
        contentType: 'application/pdf',
      });
    }

    await emailService.sendEmail({
      dossierId: dossier.id,
      recipientEmail: applicantEmail,
      recipientName: applicantName,
      subject: `[CTUMP DocuGov] Hồ sơ ${dossier.code} ĐÃ KÝ VÀ LƯU TRỮ - Kèm file PDF chính thức`,
      content: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
          <h3 style="color: #047857;">Kính gửi Thầy/Cô ${escapeHtml(applicantName)},</h3>
          <p>Chúc mừng Thầy/Cô! Hồ sơ chuyển giao công nghệ mã <b>${escapeHtml(dossier.code)}</b> (${escapeHtml(dossier.title)}) đã được Hiệu trưởng ký duyệt hoàn tất và lưu trữ chính thức (<b>SIGNED_ARCHIVED</b>).</p>
          <table style="border-collapse: collapse; width: 100%; margin: 16px 0;">
            <tr><td style="padding: 8px; border: 1px solid #ddd; background: #ecfdf5; width: 32%;"><b>Số Quyết định:</b></td><td style="padding: 8px; border: 1px solid #ddd;"><b>${escapeHtml(effectiveDecisionNumber.trim())}</b></td></tr>
            <tr><td style="padding: 8px; border: 1px solid #ddd; background: #ecfdf5;"><b>Ngày ký ban hành:</b></td><td style="padding: 8px; border: 1px solid #ddd;">${escapeHtml(effectiveDecisionDate)}</td></tr>
            <tr><td style="padding: 8px; border: 1px solid #ddd; background: #ecfdf5;"><b>Trạng thái:</b></td><td style="padding: 8px; border: 1px solid #ddd; color: #047857; font-weight: bold;">Đã ký và lưu trữ (SIGNED_ARCHIVED)</td></tr>
          </table>
          <p>Văn bản PDF chính thức đã sẵn sàng tải về tại trang <b>"Chi tiết đơn"</b> hoặc <b>"Đã ký &amp; Lưu trữ"</b>.</p>
        </div>
      `,
      stepName: 'Bước 6 - Đã ký và lưu trữ (Kèm PDF chính thức)',
      attachments: finalAttachments,
    });

    return updated;
  },

  async confirmSigned(id, completionData, adminUser) {
    return this.completeDossier(id, completionData, adminUser);
  },

  async rollbackVersion(id,version,user) {
    const versions=await dossierRepository.findVersionsByDossierId(id);
    const snapshot=versions.find(item=>item.versionNumber===version);
    if(!snapshot)throw new Error('Không tìm thấy phiên bản đã chọn.');
    const archived=snapshot.snapshot;
    const restored={form_data:snapshot.formData};
    if(archived){restored.form_data_1a=archived.form_data_1a;restored.form_data_2a=archived.form_data_2a;restored.signature_config=archived.signature_config;}
    const updated=await dossierRepository.update(id,restored);
    await auditRepository.create({dossierId:id,actorId:user.id,actorName:user.name,actorRole:user.role,action:'RESTORE_VERSION',notes:'Phục hồi dữ liệu từ phiên bản '+version});
    return updated;
  },

  // =========================================================================
  // Xuất trực tiếp file PDF của phiên bản mới nhất khớp 100% với dữ liệu Web Form & Cấu hình duyệt của Admin
  // =========================================================================
  async exportPdf(id, overrideData = {}) {
    const dossier = await dossierRepository.findById(id);
    if (!dossier) throw new Error('Không tìm thấy hồ sơ.');
    const requestedCheck = `${overrideData.templateId || ''} ${overrideData.templateCode || ''} ${overrideData.templateTitle || ''} ${overrideData.formTarget || ''}`.toLowerCase();
    let isMau2a = false;
    if (/(?:^|[^a-z0-9])1[a-d](?=$|[^a-z0-9])/.test(requestedCheck) || requestedCheck.includes('tờ trình') || requestedCheck.includes('to trinh')) {
      isMau2a = false;
    } else if (/(?:^|[^a-z0-9])2[a-d](?=$|[^a-z0-9])/.test(requestedCheck) || requestedCheck.includes('kế hoạch') || requestedCheck.includes('ke hoach')) {
      isMau2a = true;
    } else {
      const fallbackCheck = `${dossier?.template_id || ''} ${dossier?.templateCode || ''} ${dossier?.title || ''}`.toLowerCase();
      isMau2a =
        /(?:^|[^a-z0-9])2[a-d](?=$|[^a-z0-9])/.test(fallbackCheck) ||
        fallbackCheck.includes('kế hoạch') ||
        fallbackCheck.includes('ke hoach');
    }

    const selectedTemplate = pairedTemplate(dossier, isMau2a ? '2' : '1');
    const slotKey = isMau2a ? '2a' : '1a';

    if (dossier.status === 'SIGNED_ARCHIVED') {
      const finalMap = (dossier.form_data || dossier.formData || {})._finalSignedFiles;
      const slotUrl = finalMap?.[slotKey]?.url || null;
      const slotFile = slotUrl ? resolveUploadAbsolutePath(slotUrl) : null;
      if (slotFile && fs.existsSync(slotFile)) {
        return {
          filePath: slotFile,
          fileName: `${dossier.code}-Mau-${selectedTemplate.key}-signed.pdf`,
          temporary: false,
        };
      }
      const finalFile = resolveUploadAbsolutePath(dossier.final_signed_pdf_path || dossier.final_pdf_url);
      if (finalFile && fs.existsSync(finalFile)) {
        return { filePath: finalFile, fileName: dossier.code + '-signed.pdf', temporary: false };
      }
      const error = new Error('Không tìm thấy bản PDF đã ký trên máy chủ. Vui lòng phục hồi từ bản sao lưu.');
      error.statusCode = 404;
      throw error;
    }
    const code = dossier?.code || overrideData.code || 'CGCN-2026-0001';
    const currentVer = Number(dossier?.current_version || overrideData.version || 1);
    const activeRevision = resolveActiveRevisionSlot(dossier, slotKey);
    if (activeRevision) {
      let resolvedPdfAbs = activeRevision.pdfAbs;
      let resolvedPdfUrl = activeRevision.pdfUrl;
      if (!resolvedPdfAbs && activeRevision.docxUrl) {
        const converted = await convertUploadedDocxToPdf(activeRevision.docxUrl);
        if (converted) {
          resolvedPdfAbs = converted.pdfAbs;
          resolvedPdfUrl = converted.pdfUrl;
        }
      }
      if (resolvedPdfAbs && fs.existsSync(resolvedPdfAbs)) {
        return {
          filePath: resolvedPdfAbs,
          fileUrl: resolvedPdfUrl,
          temporary: false,
          fileName: code + '-' + selectedTemplate.key + '-v' + currentVer + '.pdf',
          filename: path.basename(resolvedPdfAbs),
        };
      }
    }

    const baseForm = dossier?.form_data || dossier?.formData || {};
    const specificForm = isMau2a
      ? (dossier?.form_data_2a || dossier?.formData2a || {})
      : (dossier?.form_data_1a || dossier?.formData1a || {});
    const overrideForm =
      overrideData.formData && Object.keys(overrideData.formData).length > 0
        ? overrideData.formData
        : {};

    const formData = sanitizeFormPayload({
      ...baseForm,
      ...specificForm,
      ...overrideForm,
    });

    const sigConfig =
      overrideData.signatureConfig ||
      overrideData.signature_config ||
      overrideForm._signatureConfig ||
      dossier?.signature_config ||
      dossier?.signatureConfig ||
      null;

    const templateTitle = selectedTemplate.title;
    const templateCode = selectedTemplate.code;

    const statusUpper = String(dossier?.status || '').toUpperCase();
    const isCompleted =
      statusUpper === 'SIGNED_ARCHIVED' ||
      statusUpper === 'SIGNED' ||
      statusUpper === 'COMPLETED';

    const pdfRes = await generateLockedPdf(
      code,
      {
        ...formData,
        templateId: selectedTemplate.id,
        templateCode,
        _signatureConfig: sigConfig,
        _version: currentVer,
        _isCompleted: isCompleted,
        _decisionNumber: dossier?.decision_number || '',
      },
      templateTitle,
      templateCode,
      code+'-'+selectedTemplate.key+'-v'+currentVer+'-'+randomUUID()+'.pdf'
    );

    return {
      ...pdfRes,
      temporary: true,
      fileName:code+'-'+selectedTemplate.key+'-v'+currentVer+'.pdf',
      filename: pdfRes.fileName,
    };
  },
};

// Enforce the existing workflow and serialize persistence for each dossier.
const actionTargets={returnForRevision:'RETURNED_FOR_REVISION',resubmit1a:'SUBMITTED',resubmit2a:'SUBMITTED',resubmitDossier:'SUBMITTED',resubmitWithFiles:'SUBMITTED',approveApplication:'VALIDATED',uploadFacultySignature:'PENDING_SIGNED_REVIEW',submitToRector:'WAITING_RECTOR_SIGNATURE',completeDossier:'SIGNED_ARCHIVED'};
const strictTransitionActions = new Set(['resubmit1a', 'resubmit2a', 'resubmitDossier', 'resubmitWithFiles', 'approveApplication', 'uploadFacultySignature', 'submitToRector']);
for(const name of [...Object.keys(actionTargets),'updateFields','rollbackVersion','saveDraftUpdate']){
  const action=dossierService[name];
  dossierService[name]=async function(id,...args){return withDossierLock(id,async()=>{
    const dossier=await dossierRepository.findById(id);
    if(!dossier)throw new Error('Không tìm thấy hồ sơ.');
    const actor=name==='uploadFacultySignature'?args[2]:args[1];
    const target=actionTargets[name] || (name==='updateFields'?args[0].status:null);
    if(dossier.status==='SIGNED_ARCHIVED'){
      if(name==='completeDossier')return dossier;
      const error=new Error('Hồ sơ đã ký và lưu trữ đã được khóa.');error.statusCode=409;throw error;
    }
    if(target && (target!==dossier.status || strictTransitionActions.has(name)))assertWorkflowTransition(dossier.status,target,actor?.role||'USER');
    return action.call(this,id,...args);
  });};
}
const createDossier=dossierService.createDossier;
dossierService.createDossier=function(...args){return transaction(()=>createDossier.apply(this,args));};
