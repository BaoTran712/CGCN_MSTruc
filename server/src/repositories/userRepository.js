import { randomUUID } from 'node:crypto';
import { query, execute } from '../utils/db.js';
import { UserModel } from '../models/userModel.js';

export const userRepository = {
  // Lấy tất cả người dùng
  async findAll() {

    try {
      const rows = await query(`
        SELECT u.id, u.email, u.name, u.role, u.title, u.department, u.department_head, u.official_email, u.phone, u.avatar,
               u.created_at, u.updated_at
        FROM users u
        WHERE u.is_active = 1
        ORDER BY u.role DESC, u.name ASC
      `);

      if (!rows || rows.length === 0) return [];
      return rows.map((r) => UserModel.fromRow(r).toObject());
    } catch (error) { throw error; }
  },

  // Tìm người dùng theo Email
  async findByEmail(email) {

    try {
      const rows = await query(`
        SELECT u.*, (c.password_hash IS NOT NULL) AS has_password
        FROM users u
        LEFT JOIN auth_credentials c ON c.user_id = u.id
        WHERE LOWER(u.email) = LOWER(?)
        LIMIT 1
      `, [email]);

      if (!rows || rows.length === 0) return null;
      return UserModel.fromRow(rows[0]).toObject();
    } catch (error) { throw error; }
  },

  // Tìm theo ID
  async findById(id) {

    try {
      const rows = await query(`
        SELECT u.*, (c.password_hash IS NOT NULL) AS has_password
        FROM users u
        LEFT JOIN auth_credentials c ON c.user_id = u.id
        WHERE u.id = ?
        LIMIT 1
      `, [id]);

      if (!rows || rows.length === 0) return null;
      return UserModel.fromRow(rows[0]).toObject();
    } catch (error) { throw error; }
  },

  // Tạo người dùng mới
  async create(user) {

    try {
      await execute(`
        INSERT INTO users (id, email, name, role, title, department, phone, avatar)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        user.id,
        user.email,
        user.name,
        user.role || 'USER',
        user.title || 'Cán bộ / Giảng viên',
        user.department || 'Trường Đại học Y Dược Cần Thơ',
        user.phone || '',
        user.avatar || '',
      ]);
      return this.findById(user.id);
    } catch (error) { throw error; }
  },

  // Lưu hoặc cập nhật người dùng
  async save(user) {
    const id = user.id || `usr-${Date.now()}`;

    try {
      await execute(`
        INSERT INTO users (id, email, name, role, title, department, phone, avatar)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          name = VALUES(name),
          role = VALUES(role),
          title = VALUES(title),
          department = VALUES(department),
          phone = VALUES(phone),
          avatar = VALUES(avatar)
      `, [
        id,
        user.email,
        user.name,
        user.role || 'USER',
        user.title || 'Cán bộ / Giảng viên',
        user.department || 'Trường Đại học Y Dược Cần Thơ',
        user.phone || '',
        user.avatar || user.avatarUrl || '',
      ]);
        return this.findById(id);
    } catch (error) { throw error; }
  },

  async updateProfile(userId, profile = {}) {
    await execute(
      `UPDATE users
       SET name = ?, title = ?, department = ?, department_head = ?, phone = ?, official_email = ?
       WHERE id = ?`,
      [
        String(profile.fullName || profile.name || '').trim(),
        String(profile.position || profile.title || '').trim(),
        String(profile.department || '').trim(),
        String(profile.departmentHead || profile.department_head || '').trim() || null,
        String(profile.phone || '').trim() || null,
        String(profile.officialEmail || profile.official_email || '').trim().toLowerCase() || null,
        userId,
      ]
    );
    return this.findById(userId);
  },
};
