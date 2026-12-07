import fs from 'node:fs';
import path from 'node:path';
import {
  registryService,
  inspectPdfSignature,
  countPdfPagesAccurate,
  convertDocxToPdfA2b,
} from '../services/registryService.js';
import { dossierRepository } from '../repositories/dossierRepository.js';
import { userService } from '../services/userService.js';
import { securityAuditService } from '../services/securityAuditService.js';
import { VALID_USER_ROLES } from '../middlewares/authMiddleware.js';
import { resolveUploadAbsolutePath } from '../utils/cleanupGarbageData.js';
import { execute } from '../utils/db.js';
import { ApiResponse } from '../dtos/apiResponse.js';

export const registryController = {
  // GET /api/registry/outgoing
  async listOutgoing(req, res) {
    try {
      const items = await registryService.listOutgoingRegistry({
        year: req.query.year,
        docType: req.query.docType,
      });
      return ApiResponse.success(items, 'Lấy Sổ đăng ký văn bản đi thành công.').send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/registry/outgoing
  async issueOutgoingNumber(req, res) {
    try {
      const created = await registryService.issueDocumentNumber(req.user, req.body || {});
      return ApiResponse.success(
        created,
        `Đã cấp số văn bản đi chính thức: ${created.formattedNumber}`,
        201
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // GET /api/registry/catalogs
  async listCatalogs(req, res) {
    try {
      const items = await registryService.listFileCatalogs(req.query.year || null);
      return ApiResponse.success(items, 'Lấy Danh mục hồ sơ năm (Phụ lục V) thành công.').send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/registry/catalogs
  async createCatalog(req, res) {
    try {
      const created = await registryService.createFileCatalog(req.body || {});
      return ApiResponse.success(created, 'Đã thêm Danh mục hồ sơ lưu trữ năm.', 201).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/registry/dossiers/:id/sao-y
  async createSaoY(req, res) {
    try {
      const result = await registryService.createCertifiedSaoY(
        req.user,
        req.params.id,
        req.body || {}
      );
      return ApiResponse.success(
        result,
        `Đã cấp bản Sao y điện tử (${result.registryEntry.formattedNumber}) theo Mục 9 Phụ lục I Nghị định 30/2020/NĐ-CP.`,
        201
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // PATCH /api/registry/dossiers/:id/metadata
  async updateMetadata(req, res) {
    try {
      const updated = await registryService.updateArchivalMetadata(req.params.id, req.body || {});
      return ApiResponse.success(updated, 'Đã cập nhật Metadata hồ sơ lưu trữ Phụ lục VI.').send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // GET /api/registry/dossiers/:id/verify-signature
  async verifyDossierSignature(req, res) {
    try {
      const dossier = await dossierRepository.findById(req.params.id);
      if (!dossier) return ApiResponse.error('Không tìm thấy hồ sơ.', 404).send(res);
      const targetUrl =
        dossier.final_signed_pdf_path ||
        dossier.faculty_signed_pdf_url ||
        dossier.approved_pdf_path ||
        dossier.generated_pdf_path;
      const absPath = targetUrl ? resolveUploadAbsolutePath(targetUrl) : null;
      if (!absPath || !fs.existsSync(absPath)) {
        return ApiResponse.error('Chưa có tệp PDF trên máy chủ để kiểm chứng chữ ký số.', 404).send(res);
      }
      const pdfBytes = fs.readFileSync(absPath);
      const inspection = inspectPdfSignature(pdfBytes);
      inspection.pageCount = await countPdfPagesAccurate(pdfBytes, inspection.pageCount);
      return ApiResponse.success(
        { fileUrl: targetUrl, ...inspection },
        'Đã kiểm chứng cấu trúc tệp PDF và mã băm SHA-256.'
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/registry/dossiers/:id/convert-pdfa
  async convertDossierPdfA(req, res) {
    try {
      const dossier = await dossierRepository.findById(req.params.id);
      if (!dossier) return ApiResponse.error('Không tìm thấy hồ sơ.', 404).send(res);
      const docxAbs = dossier.generated_docx_path
        ? resolveUploadAbsolutePath(dossier.generated_docx_path)
        : null;
      if (!docxAbs || !fs.existsSync(docxAbs)) {
        return ApiResponse.error('Không tìm thấy tệp Word (.docx) nguồn của hồ sơ.', 404).send(res);
      }
      const pdfAbs = docxAbs.replace(/\.docx$/i, '-pdfa.pdf').replace(/[\\/]docx[\\/]/, '/pdf/');
      const conversion = await convertDocxToPdfA2b(docxAbs, pdfAbs);
      const fileUrl = conversion.converted ? `/uploads/pdf/${path.basename(pdfAbs)}` : null;
      return ApiResponse.success(
        { ...conversion, fileUrl },
        conversion.converted
          ? 'Đã kết xuất thành công tệp PDF/A-2b từ bản Word chuẩn qua LibreOffice.'
          : conversion.reason
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/registry/dossiers/:id/sip-package
  async buildSipPackage(req, res) {
    try {
      const pkg = await registryService.generateArchivalSipPackage(req.params.id, req.user);
      return ApiResponse.success(
        pkg,
        `Đã đóng gói hồ sơ nộp lưu điện tử SIP (${pkg.fileCode}) chuẩn Phụ lục VI Nghị định 30/2020/NĐ-CP.`
      ).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // PATCH /api/registry/roles/:userId (Phân tách nhiệm vụ 6 vai trò - Chỉ SYSTEM_ADMIN hoặc ADMIN)
  async assignUserRole(req, res) {
    try {
      const { userId } = req.params;
      const nextRole = String(req.body?.role || '').trim().toUpperCase();
      if (!VALID_USER_ROLES.includes(nextRole)) {
        return ApiResponse.error(`Vai trò không hợp lệ: ${nextRole}`, 400).send(res);
      }
      if (userId === req.user.id && nextRole !== req.user.role) {
        return ApiResponse.error('Không thể tự thay đổi vai trò của tài khoản đang đăng nhập.', 400).send(res);
      }
      const target = await userService.getById(userId);
      if (!target) {
        return ApiResponse.error('Không tìm thấy người dùng.', 404).send(res);
      }
      await execute('UPDATE users SET role = ? WHERE id = ?', [nextRole, userId]);
      // Tăng token_version để áp dụng quyền mới ngay lập tức
      await execute(
        'INSERT INTO auth_credentials (user_id, password_hash, token_version) VALUES (?, NULL, 1) ON DUPLICATE KEY UPDATE token_version = token_version + 1',
        [userId]
      );
      await securityAuditService.recordEvent({
        req,
        eventType: 'USER_ROLE_CHANGED',
        resourceType: 'users',
        resourceId: userId,
        outcome: 'SUCCESS',
        metadata: {
          targetEmail: target.email,
          previousRole: target.role,
          nextRole,
        },
      });
      const updated = await userService.getById(userId);
      return ApiResponse.success(updated, `Đã cập nhật vai trò người dùng thành ${nextRole}.`).send(res);
    } catch (err) {
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },
};
