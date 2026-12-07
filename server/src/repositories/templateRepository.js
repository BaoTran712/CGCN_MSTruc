import { query } from '../utils/db.js';
import { TemplateModel } from '../models/templateModel.js';

export const templateRepository = {
  // Lấy tất cả biểu mẫu đang hoạt động
  async findAll() {

    try {
      const rows = await query(`
        SELECT * FROM document_templates 
        WHERE is_active = 1
        ORDER BY code ASC
      `);

      if (!rows || rows.length === 0) return [];
      return rows.map((r) => TemplateModel.fromRow(r).toObject());
    } catch (error) { throw error; }
  },

  // Lấy biểu mẫu theo ID hoặc Mã
  async findById(id) {

    try {
      const rows = await query(`
        SELECT * FROM document_templates 
        WHERE id = ? OR code = ?
        LIMIT 1
      `, [id, id]);

      if (!rows || rows.length === 0) return null;
      return TemplateModel.fromRow(rows[0]).toObject();
    } catch (error) { throw error; }
  },

  // Lưu hoặc cập nhật biểu mẫu
  async save(tmpl) {
    const id = tmpl.id || `tmpl_${Date.now()}`;

    const hasBundle = Array.isArray(tmpl.bundleFiles) && tmpl.bundleFiles.length > 0;
    const fieldsConfig = hasBundle
      ? JSON.stringify({ fields: tmpl.fields || [], bundleFiles: tmpl.bundleFiles })
      : typeof tmpl.fields === 'object'
      ? JSON.stringify(tmpl.fields)
      : tmpl.fields_config || null;
    try {
      await query(`
        INSERT INTO document_templates (id, code, title, category, description, version, file_name, fields_config, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          title = VALUES(title),
          category = VALUES(category),
          description = VALUES(description),
          version = VALUES(version),
          file_name = VALUES(file_name),
          fields_config = VALUES(fields_config),
          is_active = VALUES(is_active)
      `, [
        id,
        tmpl.code || id,
        tmpl.title || 'Biểu mẫu',
        tmpl.category || 'Khoa học Công nghệ',
        tmpl.description || '',
        tmpl.version || '1.0',
        tmpl.fileName || tmpl.file_name || 'template.docx',
        fieldsConfig,
        tmpl.active !== undefined ? (tmpl.active ? 1 : 0) : 1,
      ]);
      const saved = (await this.findById(id)) || (await this.findById(tmpl.code || id));
      return saved;
    } catch (error) { throw error; }
  },

  async softDelete(id) {
    await query('UPDATE document_templates SET is_active = 0 WHERE id = ?', [id]);
    return true;
  },
};
