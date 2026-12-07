import { randomUUID } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { userRepository } from '../repositories/userRepository.js';
import { query, execute } from '../utils/db.js';
import { verifyPassword, hashPassword, validateStrongPassword } from '../utils/passwords.js';
import { config } from '../utils/config.js';

const google = new OAuth2Client(config.googleClientId);

export function isAllowedGoogleRegistration(
  email,
  { adminEmails = config.adminEmails, allowedDomains = config.allowedGoogleDomains } = {}
) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean.includes('@')) return false;
  if (adminEmails.includes(clean)) return true;
  const domain = clean.split('@').pop() || '';
  return Array.isArray(allowedDomains) && allowedDomains.length > 0 && allowedDomains.includes(domain);
}

export const userService = {
  getAll: () => userRepository.findAll(),
  getById: id => userRepository.findById(id),
  getByEmail: email => userRepository.findByEmail(email),
  save: user => userRepository.save(user),
  async updateProfile(userId, payload = {}) {
    const fullName = String(payload.fullName ?? payload.name ?? '').trim();
    if (!fullName || fullName.length > 150) {
      const err = new Error('Họ và tên là bắt buộc (tối đa 150 ký tự).');
      err.statusCode = 400;
      throw err;
    }
    const rawPhone = String(payload.phone ?? '').trim();
    if (rawPhone) {
      const cleanPhone = rawPhone.replace(/[\s.\-()]/g, '');
      if (!/^(0|\+84)[0-9]{8,10}$/.test(cleanPhone)) {
        const err = new Error('Số điện thoại liên hệ không hợp lệ.');
        err.statusCode = 400;
        throw err;
      }
    }
    const officialEmail = String(payload.officialEmail ?? payload.official_email ?? '').trim().toLowerCase();
    if (officialEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(officialEmail)) {
      const err = new Error('Địa chỉ email nhận thông báo không hợp lệ.');
      err.statusCode = 400;
      throw err;
    }
    return userRepository.updateProfile(userId, {
      fullName,
      position: String(payload.position ?? payload.title ?? '').trim().slice(0, 150),
      department: String(payload.department ?? '').trim().slice(0, 150),
      departmentHead: String(payload.departmentHead ?? payload.department_head ?? '').trim().slice(0, 150),
      phone: rawPhone.slice(0, 30),
      officialEmail,
    });
  },
  async changePassword(userId, currentPassword, newPassword) {
    validateStrongPassword(newPassword);
    const [record] = await query('SELECT password_hash FROM auth_credentials WHERE user_id = ?', [userId]);
    if (record?.password_hash) {
      const validCurrent = await verifyPassword(currentPassword, record.password_hash);
      if (!validCurrent) {
        throw Object.assign(new Error('Mật khẩu hiện tại không chính xác.'), { statusCode: 400 });
      }
    }
    const newHash = await hashPassword(newPassword);
    await execute(
      `INSERT INTO auth_credentials (user_id, password_hash, token_version)
       VALUES (?, ?, 1)
       ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), token_version = token_version + 1`,
      [userId, newHash]
    );
    return userRepository.findById(userId);
  },
  async completeAccountSetup(userId, { name, notificationEmail, newPassword } = {}) {
    const cleanName = String(name || '').trim();
    if (!cleanName || cleanName.length > 150) {
      throw Object.assign(new Error('Vui lòng nhập họ và tên hiển thị (tối đa 150 ký tự).'), { statusCode: 400 });
    }
    const cleanNotifEmail = String(notificationEmail || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanNotifEmail)) {
      throw Object.assign(new Error('Vui lòng nhập địa chỉ email nhận thông báo hợp lệ.'), { statusCode: 400 });
    }
    validateStrongPassword(newPassword);
    const newHash = await hashPassword(newPassword);

    await execute(
      'UPDATE users SET name = ?, official_email = ? WHERE id = ?',
      [cleanName, cleanNotifEmail, userId]
    );
    await execute(
      `INSERT INTO auth_credentials (user_id, password_hash, token_version)
       VALUES (?, ?, 1)
       ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), token_version = token_version + 1`,
      [userId, newHash]
    );
    return userRepository.findById(userId);
  },
  async login(email, credentials = {}) {
    let cleanEmail = String(email || '').trim().toLowerCase();
    let profile;
    if (credentials.credential) {
      if (!config.googleClientId) throw new Error('Chưa cấu hình Google Client ID trên máy chủ.');
      const ticket = await google.verifyIdToken({ idToken: credentials.credential, audience: config.googleClientId });
      const payload = ticket.getPayload();
      if (!payload?.email || payload.email_verified !== true) throw new Error('Tài khoản Google chưa xác minh email.');
      cleanEmail = payload.email.toLowerCase();
      profile = { name: payload.name, avatar: payload.picture };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw new Error('Địa chỉ email không hợp lệ.');
    let user = await userRepository.findByEmail(cleanEmail);
    if (!profile) {
      const [record] = await query('SELECT c.password_hash,u.is_active FROM users u LEFT JOIN auth_credentials c ON c.user_id=u.id WHERE LOWER(u.email)=?', [cleanEmail]);
      if (!record || !record.is_active || !(await verifyPassword(credentials.password, record.password_hash))) throw new Error('Email hoặc mật khẩu không đúng. Tài khoản chưa có mật khẩu có thể đăng nhập Google hoặc liên hệ quản trị viên.');
    } else if (!user) {
      if (!isAllowedGoogleRegistration(cleanEmail)) {
        const domainHint = config.allowedGoogleDomains.length
          ? `@${config.allowedGoogleDomains.join(', @')}`
          : 'đơn vị nội bộ';
        const denied = new Error(
          `Chỉ chấp nhận tài khoản Google thuộc tên miền ${domainHint} hoặc tài khoản đã được quản trị viên cấp quyền trước.`
        );
        denied.statusCode = 403;
        throw denied;
      }
      const isAdmin = config.adminEmails.includes(cleanEmail);
      try {
        user = await userRepository.create({
          id: 'usr-' + randomUUID(), email: cleanEmail, name: profile.name || cleanEmail.split('@')[0],
          avatar: profile.avatar || '', role: isAdmin ? 'ADMIN' : 'USER',
          title: isAdmin ? 'Quản trị viên Hệ thống' : 'Cán bộ / Giảng viên',
          department: isAdmin ? 'Phòng Khoa học Công nghệ' : 'Trường Đại học Y Dược Cần Thơ',
        });
      } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error;
        user = await userRepository.findByEmail(cleanEmail);
      }
    }
    const [state] = await query('SELECT is_active FROM users WHERE id=?', [user.id]);
    if (!state?.is_active) throw new Error('Tài khoản đã bị vô hiệu hóa.');
    // Existing database roles are authoritative, including roles assigned by an administrator.
    return user;
  },
};
