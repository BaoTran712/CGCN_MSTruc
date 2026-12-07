/**
 * Single Source of Truth — Quy tắc thể thức văn bản hành chính theo Nghị định 30/2020/NĐ-CP
 * Dùng chung cho cả Frontend (src/) và Backend (server/) theo chuẩn ISO/IEC 25010 Maintainability.
 */

export function formatDecree30Day(day) {
  const num = Number(day);
  if (!Number.isFinite(num) || num < 1 || num > 31) return String(day ?? '').trim();
  return num < 10 ? `0${num}` : String(num);
}

/**
 * Phụ lục I NĐ 30/2020/NĐ-CP: Tháng 1 và tháng 2 phải ghi thêm số 0 phía trước (01, 02);
 * Tháng 3 đến tháng 9 KHÔNG ghi số 0 phía trước (3..9).
 */
export function formatDecree30Month(month) {
  const num = Number(month);
  if (!Number.isFinite(num) || num < 1 || num > 12) return String(month ?? '').trim();
  return num <= 2 ? `0${num}` : String(num);
}

export function formatDecree30DateLine(dateInput, location = 'Cần Thơ') {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput || Date.now());
  if (Number.isNaN(d.getTime())) return `${location}, ngày ...... tháng ...... năm ......`;
  const dd = formatDecree30Day(d.getDate());
  const mm = formatDecree30Month(d.getMonth() + 1);
  const yyyy = d.getFullYear();
  return `${location}, ngày ${dd} tháng ${mm} năm ${yyyy}`;
}

export function formatDecree30DocNumber(seqNumber, docType = 'QĐ', organCode = 'ĐHYDCT') {
  const seq = Number(seqNumber);
  if (!Number.isInteger(seq) || seq < 1) {
    return `      /${docType}-${organCode}`;
  }
  const padded = seq < 10 ? `0${seq}` : String(seq);
  const cleanOrgan = String(organCode || 'ĐHYDCT').trim().toUpperCase();
  if (String(docType).toUpperCase() === 'CV') {
    return `${padded}/${cleanOrgan}`;
  }
  return `${padded}/${docType}-${cleanOrgan}`;
}

export function normalizeOfficialTitleCase(text) {
  return String(text || '').replace(/\bBan\s+giám\s+hiệu\b/g, 'Ban Giám hiệu');
}
