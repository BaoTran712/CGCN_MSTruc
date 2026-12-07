import { DossierStatus } from '../types';
import { normalizeStatus } from '../services/workflowEngine';

export interface StatusMeta {
  label: string;
  badgeClass: string;
  dotClass: string;
  stepIndex: number;
  description: string;
}

export const STATUS_MAP: Record<string, StatusMeta> = {
  // 6 TRẠNG THÁI CỐT LÕI (TRUE FLOW + FALSE FLOW) — Ngôn ngữ rõ ràng cho Giảng viên & Admin
  SUBMITTED: {
    label: 'Chờ duyệt thể thức',
    badgeClass: 'text-[#0F4C81] bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-[#0F4C81] animate-pulse',
    stepIndex: 1,
    description: 'Hồ sơ đã gửi thành công, đang chờ Phòng KH&CN kiểm tra thể thức văn bản.',
  },
  RETURNED_FOR_REVISION: {
    label: 'Cần chỉnh sửa',
    badgeClass: 'text-rose-700 bg-rose-50 border border-rose-300 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-rose-600 animate-pulse',
    stepIndex: 1,
    description: 'Phòng KH&CN đã gửi góp ý chỉnh sửa. Thầy/Cô cập nhật lại biểu mẫu và gửi lại.',
  },
  VALIDATED: {
    label: 'Đã duyệt thể thức',
    badgeClass: 'text-sky-700 bg-sky-50 border border-sky-300 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-sky-600',
    stepIndex: 2,
    description: 'Biểu mẫu đã hợp lệ. Thầy/Cô tải bản PDF đi xin chữ ký đơn vị rồi tải lên hệ thống.',
  },
  PENDING_SIGNED_REVIEW: {
    label: 'Chờ duyệt bản ký',
    badgeClass: 'text-amber-800 bg-amber-50 border border-amber-300 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-amber-600',
    stepIndex: 3,
    description: 'Đã nộp bản ký đơn vị và minh chứng, đang chờ Phòng KH&CN đối chiếu.',
  },
  WAITING_RECTOR_SIGNATURE: {
    label: 'Chờ ký Hiệu trưởng',
    badgeClass: 'text-purple-700 bg-purple-50 border border-purple-300 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-purple-600',
    stepIndex: 4,
    description: 'Bản ký đơn vị đã đạt yêu cầu và đang trình Ban Giám hiệu ký duyệt.',
  },
  SIGNED_ARCHIVED: {
    label: 'Đã ký & Lưu trữ',
    badgeClass: 'text-emerald-800 bg-emerald-50 border border-emerald-300 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-emerald-600',
    stepIndex: 5,
    description: 'Ban Giám hiệu đã ký ban hành chính thức và lưu trữ hoàn tất.',
  },

  // Aliases tương thích ngược
  NEW: {
    label: 'Chờ duyệt thể thức',
    badgeClass: 'text-[#0F4C81] bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-[#0F4C81]',
    stepIndex: 1,
    description: 'Chờ duyệt thể thức.',
  },
  NEEDS_REVISION: {
    label: 'Cần chỉnh sửa',
    badgeClass: 'text-rose-700 bg-rose-50 border border-rose-300 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-rose-600',
    stepIndex: 1,
    description: 'Cần chỉnh sửa theo góp ý của Phòng KH&CN.',
  },
  PRECHECK_PASSED: {
    label: 'Đã duyệt thể thức',
    badgeClass: 'text-sky-700 bg-sky-50 border border-sky-300 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-sky-600',
    stepIndex: 2,
    description: 'Biểu mẫu đã được duyệt thể thức.',
  },
  WAITING_FOR_SUBMISSION: {
    label: 'Chờ duyệt bản ký',
    badgeClass: 'text-amber-800 bg-amber-50 border border-amber-300 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-amber-600',
    stepIndex: 3,
    description: 'Đã nộp bản ký đơn vị, chờ kiểm tra.',
  },
  FACULTY_SIGNED: {
    label: 'Chờ duyệt bản ký',
    badgeClass: 'text-amber-800 bg-amber-50 border border-amber-300 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-amber-600',
    stepIndex: 3,
    description: 'Đã nộp bản ký đơn vị.',
  },
  SCHOOL_SIGNING: {
    label: 'Chờ ký Hiệu trưởng',
    badgeClass: 'text-purple-700 bg-purple-50 border border-purple-300 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-purple-600',
    stepIndex: 4,
    description: 'Đang trình Ban Giám hiệu ký duyệt.',
  },
  SIGNED: {
    label: 'Đã ký & Lưu trữ',
    badgeClass: 'text-emerald-800 bg-emerald-50 border border-emerald-300 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-emerald-600',
    stepIndex: 5,
    description: 'Đã ký và lưu trữ.',
  },
  COMPLETED: {
    label: 'Đã ký & Lưu trữ',
    badgeClass: 'text-emerald-800 bg-emerald-50 border border-emerald-300 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-emerald-600',
    stepIndex: 5,
    description: 'Đã ký và lưu trữ.',
  },
  DRAFT: {
    label: 'Bản nháp',
    badgeClass: 'text-slate-600 bg-slate-100 border border-slate-200 px-2.5 py-0.5 rounded-full text-xs font-semibold',
    dotClass: 'bg-slate-400',
    stepIndex: 1,
    description: 'Hồ sơ đang soạn thảo.',
  },
};

export function getStatusMeta(status: DossierStatus | string): StatusMeta {
  if (!status) return STATUS_MAP.SUBMITTED;
  const upper = status.toUpperCase();
  if (STATUS_MAP[upper]) return STATUS_MAP[upper];
  const norm = normalizeStatus(status);
  return STATUS_MAP[norm] || STATUS_MAP.SUBMITTED;
}

export function isReturnedForSignedReupload(dossier?: any): boolean {
  if (!dossier) return false;
  if (normalizeStatus(dossier.status) !== 'VALIDATED') return false;
  const logs = Array.isArray(dossier.timeline_logs || dossier.timelineLogs)
    ? dossier.timeline_logs || dossier.timelineLogs
    : [];
  const lastLog = logs[logs.length - 1];
  return Boolean(lastLog && String(lastLog.title || '').includes('tải lại bản ký'));
}

export function getReturnedSignedReuploadNote(dossier?: any): string {
  if (!isReturnedForSignedReupload(dossier)) return '';
  const logs = Array.isArray(dossier.timeline_logs || dossier.timelineLogs)
    ? dossier.timeline_logs || dossier.timelineLogs
    : [];
  const lastLog = logs[logs.length - 1];
  return (
    lastLog?.note ||
    dossier.revision_note ||
    dossier.revisionNote ||
    dossier.review_notes ||
    dossier.reviewNotes ||
    ''
  );
}

/**
 * Chuyển đổi an toàn ngày tháng sang định dạng tiếng Việt (DD/MM/YYYY).
 * Tuyệt đối không bao giờ hiển thị "Invalid Date" nếu dữ liệu bị thiếu hoặc null.
 */
export function formatDateVi(val?: any, fallbackToToday = true): string {
  if (!val || val === 'Invalid Date') {
    return fallbackToToday ? new Date().toLocaleDateString('vi-VN') : '--';
  }
  const d = new Date(val);
  if (isNaN(d.getTime())) {
    return fallbackToToday ? new Date().toLocaleDateString('vi-VN') : '--';
  }
  return d.toLocaleDateString('vi-VN');
}

/**
 * Chuyển đổi an toàn ngày giờ sang định dạng tiếng Việt (HH:mm:ss DD/MM/YYYY).
 */
export function formatDateTimeVi(val?: any, fallbackToToday = true): string {
  if (!val || val === 'Invalid Date') {
    return fallbackToToday ? new Date().toLocaleString('vi-VN') : '--';
  }
  const d = new Date(val);
  if (isNaN(d.getTime())) {
    return fallbackToToday ? new Date().toLocaleString('vi-VN') : '--';
  }
  return d.toLocaleString('vi-VN');
}

/**
 * Lấy ngày nộp hoặc ngày tạo của hồ sơ một cách an toàn nhất (hỗ trợ cả camelCase và snake_case).
 */
export function getDossierDate(dossier: any, fallbackToToday = true): string {
  if (!dossier) {
    return fallbackToToday ? new Date().toLocaleDateString('vi-VN') : '--';
  }
  const candidate =
    dossier.submittedAt ||
    dossier.submitted_at ||
    dossier.createdAt ||
    dossier.created_at ||
    dossier.updatedAt ||
    dossier.updated_at;

  return formatDateVi(candidate, fallbackToToday);
}

