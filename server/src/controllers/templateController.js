import fs from 'node:fs';
import path from 'node:path';
import { templateService } from '../services/templateService.js';
import { ApiResponse } from '../dtos/apiResponse.js';

export const templateController = {
  // GET /api/templates
  async getAll(req, res) {
    try {
      const templates = await templateService.getAll();
      return ApiResponse.success(templates, 'Lấy danh sách biểu mẫu thành công').send(res);
    } catch (err) {
      console.error('[templateController.getAll]', err);
      return ApiResponse.error(err.message, 500).send(res);
    }
  },

  // GET /api/templates/:id
  async getById(req, res) {
    try {
      const { id } = req.params;
      const found = await templateService.getById(id);
      if (!found) {
        return ApiResponse.error('Không tìm thấy biểu mẫu', 404).send(res);
      }
      return ApiResponse.success(found, 'Lấy chi tiết biểu mẫu thành công').send(res);
    } catch (err) {
      console.error('[templateController.getById]', err);
      return ApiResponse.error(err.message, 500).send(res);
    }
  },

  // GET /api/templates/:id/file (?index=0|1|2... cho bộ nhiều file đi chung)
  async downloadTemplateFile(req, res) {
    try {
      const { id } = req.params;
      const found = (await templateService.getById(id)) || { id, code: id };
      const idxParam = req.query?.index;
      let targetTmpl = found;
      if (idxParam !== undefined && Array.isArray(found?.bundleFiles)) {
        const idx = Number(idxParam);
        if (Number.isInteger(idx) && idx >= 0 && idx < found.bundleFiles.length) {
          const item = found.bundleFiles[idx];
          targetTmpl = {
            ...found,
            fileName: item.fileName,
            code: item.label || `${found.code}_${idx + 1}`,
          };
        }
      }
      const resolved = templateService.resolveTemplateFilePath(targetTmpl);
      if (!resolved) {
        return ApiResponse.error('Không tìm thấy tệp biểu mẫu.', 404).send(res);
      }
      const ext = (resolved.ext || path.extname(resolved.absPath)).toLowerCase();
      const contentType =
        ext === '.xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : ext === '.xls'
          ? 'application/vnd.ms-excel'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      res.setHeader('Content-Type', contentType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${encodeURIComponent(resolved.downloadName)}"`
      );
      return res.sendFile(resolved.absPath);
    } catch (err) {
      console.error('[templateController.downloadTemplateFile]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/templates/extract-variables — Hỗ trợ quét 1 hoặc nhiều file Word đi chung (File A, File B...)
  async extractVariables(req, res) {
    try {
      const uploadedFiles = [
        ...(req.file ? [req.file] : []),
        ...(req.files?.file || []),
        ...(req.files?.files || []),
      ].filter((f) => f?.buffer);

      if (uploadedFiles.length === 0) {
        return ApiResponse.error('Vui lòng chọn ít nhất 1 tệp Word để đọc biến.', 400).send(res);
      }

      const mergedVariables = [];
      const seenVars = new Set();
      const filesSummary = [];
      let firstParagraphs = [];
      let firstComparison = null;
      let firstAutoMarks = [];
      let firstAutoFields = [];
      let firstSuggestedTitle = '';

      for (let i = 0; i < uploadedFiles.length; i += 1) {
        const f = uploadedFiles[i];
        const docxBuffer = await templateService.normalizeToDocx(f.buffer, f.originalname);
        const { variables, paragraphs } = templateService.inspectDocx(docxBuffer);
        for (const v of variables) {
          if (!seenVars.has(v)) {
            seenVars.add(v);
            mergedVariables.push(v);
          }
        }
        const cleanLabel = String(f.originalname || `File_${i + 1}`)
          .replace(/\.(docx|doc|docm|dotx|dot|rtf|odt)$/i, '')
          .replace(/[_-]+/g, ' ')
          .trim();

        const requestedBaseline = String(req.body?.baseline || 'auto').trim();
        const compared = templateService.compareWithBaseline(paragraphs, requestedBaseline);
        const autoRes = templateService.autoDetectFields(compared.paragraphs);

        filesSummary.push({
          index: i,
          originalName: f.originalname,
          label: cleanLabel || `Tệp ${i + 1}`,
          size: f.size,
          variables,
          paragraphs: compared.paragraphs,
          autoMarks: autoRes.autoMarks,
          autoFields: autoRes.autoFields,
          suggestedTitle: autoRes.suggestedTitle,
        });

        if (i === 0) {
          firstParagraphs = compared.paragraphs;
          firstComparison = {
            baselineKey: compared.baselineKey,
            baselineLabel: compared.baselineLabel,
            matchedCount: compared.matchedCount,
            changedCount: compared.changedCount,
          };
          firstAutoMarks = autoRes.autoMarks;
          firstAutoFields = autoRes.autoFields;
          firstSuggestedTitle = autoRes.suggestedTitle;
        }
      }

      return ApiResponse.success(
        {
          variables: mergedVariables,
          filesSummary,
          paragraphs: firstParagraphs,
          autoMarks: firstAutoMarks,
          autoFields: firstAutoFields,
          suggestedTitle: firstSuggestedTitle,
          comparison: firstComparison,
          originalName: uploadedFiles[0].originalname,
          size: uploadedFiles[0].size,
        },
        `Đã quét được ${mergedVariables.length} biến từ ${uploadedFiles.length} tệp Word.`
      ).send(res);
    } catch (err) {
      console.error('[templateController.extractVariables]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/templates/auto-diff — So sánh 2 file Word (1 Trống + 1 Đã điền) để tự động phát hiện & gắn biến
  async autoDiffTemplates(req, res) {
    try {
      const blankFile = req.files?.blankFile?.[0];
      const filledFile = req.files?.filledFile?.[0];
      if (!blankFile?.buffer || !filledFile?.buffer) {
        return ApiResponse.error(
          'Vui lòng chọn đủ cả 2 tệp Word: 1 tệp Biểu mẫu trống và 1 tệp Biểu mẫu đã điền.',
          400
        ).send(res);
      }

      const [blankDocx, filledDocx] = await Promise.all([
        templateService.normalizeToDocx(blankFile.buffer, blankFile.originalname),
        templateService.normalizeToDocx(filledFile.buffer, filledFile.originalname),
      ]);

      const result = templateService.diffBlankAndFilled(blankDocx, filledDocx);

      return ApiResponse.success(
        {
          paragraphs: result.paragraphs,
          marks: result.marks,
          fields: result.fields,
          sampleData: result.sampleData,
          comparison: {
            baselineKey: 'pair',
            baselineLabel: `Đối chiếu với bản đã điền (${filledFile.originalname})`,
            matchedCount: result.matchedCount,
            changedCount: result.changedCount,
          },
          originalName: blankFile.originalname,
          size: blankFile.size,
        },
        `Đã tự động phát hiện ${result.marks.length} vị trí cần điền từ 2 tệp Word!`
      ).send(res);
    } catch (err) {
      console.error('[templateController.autoDiffTemplates]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/templates/preview-docx — Kết xuất thử file Word từ dữ liệu test trước khi xác nhận tạo mẫu
  async previewDynamicTemplate(req, res) {
    try {
      if (!req.file?.buffer) {
        return ApiResponse.error('Vui lòng tải lên tệp Word mẫu để xem thử.', 400).send(res);
      }
      let parsedReplacements = [];
      if (typeof req.body?.replacements === 'string' && req.body.replacements.trim()) {
        try {
          parsedReplacements = JSON.parse(req.body.replacements);
        } catch {
          return ApiResponse.error('Danh sách vị trí chèn biến không hợp lệ.', 400).send(res);
        }
      }
      let parsedSampleData = {};
      if (typeof req.body?.sampleData === 'string' && req.body.sampleData.trim()) {
        try {
          parsedSampleData = JSON.parse(req.body.sampleData);
        } catch {
          return ApiResponse.error('Dữ liệu điền thử không hợp lệ.', 400).send(res);
        }
      }

      const docxBuffer = await templateService.normalizeToDocx(
        req.file.buffer,
        req.file.originalname
      );
      const renderedBuffer = templateService.renderPreviewDocx(
        docxBuffer,
        parsedReplacements,
        parsedSampleData
      );

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="Xem_thu_bieu_mau.docx"`
      );
      return res.send(renderedBuffer);
    } catch (err) {
      console.error('[templateController.previewDynamicTemplate]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/templates/inject-variables — Chèn biến {ten_bien} vào file Word bình thường và trả về file .docx đã chèn biến để kiểm tra / sử dụng tiếp
  async injectVariables(req, res) {
    try {
      if (!req.file?.buffer) {
        return ApiResponse.error('Vui lòng tải lên tệp Word cần chèn biến.', 400).send(res);
      }
      let parsedReplacements = [];
      if (typeof req.body?.replacements === 'string' && req.body.replacements.trim()) {
        try {
          parsedReplacements = JSON.parse(req.body.replacements);
        } catch {
          return ApiResponse.error('Danh sách vị trí chèn biến không hợp lệ.', 400).send(res);
        }
      }

      const docxBuffer = await templateService.normalizeToDocx(
        req.file.buffer,
        req.file.originalname
      );
      const taggedBuffer = templateService.injectPlaceholders(docxBuffer, parsedReplacements);

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="Da_chen_bien.docx"`
      );
      return res.send(taggedBuffer);
    } catch (err) {
      console.error('[templateController.injectVariables]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/templates/upload — Hỗ trợ lưu 1 file hoặc bộ nhiều file (File A, File B...) đi chung
  async uploadDynamicTemplate(req, res) {
    try {
      const body = req.body || {};
      const existing = body.id ? await templateService.getById(body.id) : null;
      const uploadedFiles = [
        ...(req.file ? [req.file] : []),
        ...(req.files?.file || []),
        ...(req.files?.files || []),
      ].filter((f) => f?.path);

      let parsedFields = [];
      if (typeof body.fields === 'string') {
        try {
          parsedFields = JSON.parse(body.fields);
        } catch {
          return ApiResponse.error('Cấu hình danh sách ô điền không hợp lệ.', 400).send(res);
        }
      } else if (Array.isArray(body.fields)) {
        parsedFields = body.fields;
      }

      let parsedReplacements = [];
      if (typeof body.replacements === 'string' && body.replacements.trim()) {
        try {
          parsedReplacements = JSON.parse(body.replacements);
        } catch {
          return ApiResponse.error('Danh sách vị trí tô đỏ không hợp lệ.', 400).send(res);
        }
      } else if (Array.isArray(body.replacements)) {
        parsedReplacements = body.replacements;
      }

      let parsedFileLabels = [];
      if (typeof body.fileLabels === 'string' && body.fileLabels.trim()) {
        try {
          parsedFileLabels = JSON.parse(body.fileLabels);
        } catch {
          parsedFileLabels = [];
        }
      } else if (Array.isArray(body.fileLabels)) {
        parsedFileLabels = body.fileLabels;
      }

      let bundleFiles = Array.isArray(existing?.bundleFiles) ? existing.bundleFiles : [];
      let fileName = body.fileName || existing?.fileName || '';

      if (uploadedFiles.length > 0) {
        bundleFiles = [];
        for (let i = 0; i < uploadedFiles.length; i += 1) {
          const f = uploadedFiles[i];
          const rawBuf = fs.readFileSync(f.path);
          const docxBuf = await templateService.normalizeToDocx(rawBuf, f.originalname);
          const finalBuf =
            i === 0 && parsedReplacements.length > 0
              ? templateService.injectPlaceholders(docxBuf, parsedReplacements)
              : docxBuf;

          const currentExt = path.extname(f.path).toLowerCase();
          let storedFileName = `/uploads/templates/${path.basename(f.path)}`;
          if (currentExt !== '.docx') {
            const docxFilePath = f.path.replace(/\.[^.]+$/, '.docx');
            fs.writeFileSync(docxFilePath, finalBuf);
            fs.rmSync(f.path, { force: true });
            storedFileName = `/uploads/templates/${path.basename(docxFilePath)}`;
          } else {
            fs.writeFileSync(f.path, finalBuf);
          }

          const defaultLabel = String(f.originalname || `Tệp ${i + 1}`)
            .replace(/\.(docx|doc|docm|dotx|dot|rtf|odt)$/i, '')
            .replace(/[_-]+/g, ' ')
            .trim();

          bundleFiles.push({
            label: String(parsedFileLabels[i] || defaultLabel || `Tệp ${i + 1}`).trim(),
            fileName: storedFileName,
            originalName: f.originalname,
          });
        }
        fileName = bundleFiles[0].fileName;
      }

      if (!fileName) {
        return ApiResponse.error('Vui lòng tải lên ít nhất 1 tệp Word mẫu.', 400).send(res);
      }

      const id = body.id || `tmpl-custom-${Date.now()}`;
      const code = String(body.code || '').trim() || `BM-${Date.now().toString().slice(-4)}`;
      const title = String(body.title || '').trim();
      if (!title) {
        return ApiResponse.error('Vui lòng nhập tên biểu mẫu.', 400).send(res);
      }

      const saved = await templateService.save({
        id,
        code,
        title,
        category: String(body.category || 'Biểu mẫu tùy chỉnh').trim(),
        description: String(body.description || '').trim(),
        version: String(body.version || '1.0').trim(),
        fileName,
        fields: parsedFields,
        bundleFiles: bundleFiles.length > 1 ? bundleFiles : [],
        active: true,
      });

      return ApiResponse.success(saved, 'Đã lưu biểu mẫu động thành công!', 201).send(res);
    } catch (err) {
      console.error('[templateController.uploadDynamicTemplate]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },

  // POST /api/templates
  async save(req, res) {
    try {
      const saved = await templateService.save(req.body);
      return ApiResponse.success(saved, 'Lưu cấu hình biểu mẫu thành công').send(res);
    } catch (err) {
      console.error('[templateController.save]', err);
      return ApiResponse.error(err.message, 500).send(res);
    }
  },

  // DELETE /api/templates/:id
  async remove(req, res) {
    try {
      const { id } = req.params;
      await templateService.deleteCustomTemplate(id);
      return ApiResponse.success({ id }, 'Đã xóa biểu mẫu tùy chỉnh thành công.').send(res);
    } catch (err) {
      console.error('[templateController.remove]', err);
      return ApiResponse.error(err.message, err.statusCode || 500).send(res);
    }
  },
};
