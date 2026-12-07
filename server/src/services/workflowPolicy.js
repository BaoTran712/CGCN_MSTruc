// Đồng bộ 100% với ALLOWED_TRANSITIONS trong src/services/workflowEngine.ts
// Phân tách nhiệm vụ (ISO/IEC 27001 A.5.3 & Nghị định 30/2020/NĐ-CP):
// SYSTEM_ADMIN chỉ quản trị hạ tầng/tài khoản, KHÔNG được tự duyệt hoặc ký lưu trữ hồ sơ nghiệp vụ.
export const transitions = {
  DRAFT: {
    SUBMITTED: ['USER', 'DEPT_HEAD', 'ADMIN'],
  },
  SUBMITTED: {
    VALIDATED: ['KHCN_REVIEWER', 'ADMIN'],
    RETURNED_FOR_REVISION: ['KHCN_REVIEWER', 'ADMIN'],
  },
  RETURNED_FOR_REVISION: {
    SUBMITTED: ['USER', 'DEPT_HEAD', 'ADMIN'],
  },
  VALIDATED: {
    PENDING_SIGNED_REVIEW: ['USER', 'DEPT_HEAD', 'ADMIN'],
    RETURNED_FOR_REVISION: ['KHCN_REVIEWER', 'ADMIN'],
  },
  PENDING_SIGNED_REVIEW: {
    WAITING_RECTOR_SIGNATURE: ['KHCN_REVIEWER', 'ADMIN'],
    SIGNED_ARCHIVED: ['CLERK', 'RECTOR', 'ADMIN'],
    VALIDATED: ['KHCN_REVIEWER', 'ADMIN'],
    RETURNED_FOR_REVISION: ['KHCN_REVIEWER', 'ADMIN'],
  },
  WAITING_RECTOR_SIGNATURE: {
    SIGNED_ARCHIVED: ['CLERK', 'RECTOR', 'ADMIN'],
    PENDING_SIGNED_REVIEW: ['KHCN_REVIEWER', 'CLERK', 'ADMIN'],
    RETURNED_FOR_REVISION: ['KHCN_REVIEWER', 'RECTOR', 'ADMIN'],
  },
  SIGNED_ARCHIVED: {},
  CANCELLED: {},
};

export function assertWorkflowTransition(from, to, role) {
  const effectiveRole = String(role || '').trim().toUpperCase();
  const valid = transitions[from]?.[to]?.includes(effectiveRole);
  if (!valid) {
    const error = new Error('Thao tác không phù hợp với trạng thái hiện tại hoặc vai trò phân quyền của tài khoản.');
    error.statusCode = 409;
    throw error;
  }
}
