/**
 * Kiểm tra quyền vai trò dựa hoàn toàn trên role được máy chủ xác thực.
 * Hỗ trợ mô hình 6 vai trò nghiệp vụ văn thư (NĐ 30/2020/NĐ-CP & ISO/IEC 27001 A.5.3 Phân tách nhiệm vụ):
 * - USER: Cán bộ / Giảng viên
 * - DEPT_HEAD: Trưởng Khoa / Đơn vị
 * - KHCN_REVIEWER: Chuyên viên thẩm định Phòng KH&CN
 * - RECTOR: Ban Giám hiệu
 * - CLERK: Văn thư - Lưu trữ cơ quan
 * - SYSTEM_ADMIN: Quản trị kỹ thuật CNTT (không tự duyệt/cấp số hồ sơ nghiệp vụ)
 * - ADMIN: Tài khoản điều phối tổng hợp (tương thích ngược)
 */
const normRole = (user?: { role?: string } | null): string =>
  user ? String(user.role || '').trim().toUpperCase() : '';

export const isAdminUser = (user?: { role?: string } | null): boolean => {
  const r = normRole(user);
  return r === 'ADMIN' || r === 'SYSTEM_ADMIN';
};

export const isWorkflowStaffUser = (user?: { role?: string } | null): boolean => {
  const r = normRole(user);
  return ['ADMIN', 'KHCN_REVIEWER', 'RECTOR', 'CLERK'].includes(r);
};

export const canReviewDossierUser = (user?: { role?: string } | null): boolean => {
  const r = normRole(user);
  return r === 'ADMIN' || r === 'KHCN_REVIEWER';
};

export const canClericalArchiveUser = (user?: { role?: string } | null): boolean => {
  const r = normRole(user);
  return ['ADMIN', 'CLERK', 'RECTOR'].includes(r);
};

export const ROLE_LABELS_VI: Record<string, string> = {
  USER: 'Giảng viên / Cán bộ',
  DEPT_HEAD: 'Trưởng Khoa / Đơn vị',
  KHCN_REVIEWER: 'Chuyên viên Phòng KH&CN',
  RECTOR: 'Ban Giám hiệu',
  CLERK: 'Văn thư - Lưu trữ',
  SYSTEM_ADMIN: 'Quản trị CNTT (SoD)',
  ADMIN: 'Phòng KH&CN (Điều phối)',
};

export const AUTH_STORAGE_KEY = 'ctump_auth_user';
export const AUTH_TOKEN_KEY = 'ctump_auth_jwt_token';

export * from './templates';
