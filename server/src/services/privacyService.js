import { randomUUID } from 'node:crypto';
import PizZip from 'pizzip';
import { query, execute, transaction } from '../utils/db.js';
import { dossierRepository } from '../repositories/dossierRepository.js';
import { deletePhysicalFile } from '../utils/cleanupGarbageData.js';
import { emailService } from './emailService.js';

export const PRIVACY_PURPOSES = [
  {
    code: 'ACCOUNT_AUTH',
    required: true,
    title: 'Xác thực tài khoản & Quản lý định danh nội bộ',
    description:
      'Xử lý email công vụ (@ctump.edu.vn), họ tên, chức danh, đơn vị và nhật ký phiên đăng nhập nhằm xác thực và phân quyền truy cập theo Luật An ninh mạng.',
  },
  {
    code: 'DOSSIER_PROCESSING',
    required: true,
    title: 'Tiếp nhận, thẩm định, trình ký và lưu trữ hồ sơ CGCN',
    description:
      'Xử lý thông tin cá nhân của chủ nhiệm/thành viên trong Tờ trình, Kế hoạch chuyển giao công nghệ và lưu trữ hồ sơ hành chính theo Nghị định 30/2020/NĐ-CP & Luật Lưu trữ.',
  },
  {
    code: 'EMAIL_NOTIFICATION',
    required: false,
    title: 'Nhận thông báo tự động qua Email về tiến trình hồ sơ',
    description:
      'Gửi thông báo tự động tới địa chỉ email công vụ khi hồ sơ được tiếp nhận, yêu cầu bổ sung hoặc hoàn tất phê duyệt (có thể rút lại bất kỳ lúc nào).',
  },
];

export const VALID_DSAR_TYPES = [
  'ACCESS_EXPORT',
  'RECTIFY',
  'ERASURE',
  'RESTRICT',
  'WITHDRAW_CONSENT',
  'OBJECT',
];

export const VALID_INCIDENT_DATA_CATEGORIES = ['BASIC', 'SENSITIVE', 'MIXED'];

export const VALID_DSAR_STATUSES = [
  'PENDING',
  'ACKNOWLEDGED',
  'IN_PROGRESS',
  'COMPLETED',
  'REJECTED_LEGAL_HOLD',
];

export const VALID_INCIDENT_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
export const VALID_INCIDENT_STATUSES = ['OPEN', 'CONTAINED', 'REPORTED', 'CLOSED'];

const FALLBACK_POLICY = {
  id: 'pol-2026-1',
  version: '2026.1',
  title: 'Chính sách Bảo vệ Dữ liệu Cá nhân Hệ thống CTUMP DocuGov',
  contentMd:
    '# Chính sách Bảo vệ Dữ liệu Cá nhân (Phiên bản 2026.1)\n\n' +
    '**Căn cứ pháp lý:** Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15, Nghị định số 356/2025/NĐ-CP và Luật Lưu trữ số 33/2024/QH15.\n\n' +
    '1. **Mục đích xử lý dữ liệu:** Xác thực tài khoản công vụ (`@ctump.edu.vn`), tiếp nhận, thẩm định, trình ký và lưu trữ hồ sơ Chuyển giao Công nghệ (CGCN), và gửi thông báo tiến trình xử lý hồ sơ.\n' +
    '2. **Loại dữ liệu xử lý:** Họ tên, chức danh/học vị, đơn vị công tác, email công vụ, số điện thoại liên hệ công tác, chữ ký trên văn bản hành chính và nhật ký thao tác hệ thống.\n' +
    '3. **Nguyên tắc tối thiểu hóa dữ liệu:** Người dùng **tuyệt đối không** nhập dữ liệu bệnh án, thông tin sức khỏe nhạy cảm của bệnh nhân hoặc tài khoản ngân hàng cá nhân vào biểu mẫu hành chính.\n' +
    '4. **Quyền của chủ thể dữ liệu & Thời hạn phản hồi (SLA):** Phản hồi tiếp nhận trong **02 ngày làm việc**; cung cấp/chỉnh sửa trong **10 ngày** (15 ngày nếu có bên thứ ba); rút lại sự đồng ý/hạn chế/phản đối xử lý trong **15 ngày** (20 ngày nếu có bên thứ ba); xóa/ẩn danh tài khoản trong **20 ngày** (30 ngày nếu có bên thứ ba), trừ trường hợp pháp luật lưu trữ yêu cầu bảo quản.\n' +
    '5. **Đầu mối Bảo vệ Dữ liệu Cá nhân:** Phòng Khoa học Công nghệ & Hợp tác Quốc tế — Trường Đại học Y Dược Cần Thơ (`khcn@ctump.edu.vn`).',
  effectiveAt: '2026-01-01T00:00:00.000Z',
  isActive: true,
};

function toMysqlUtc(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) {
    throw Object.assign(new Error('Thời điểm không hợp lệ.'), { statusCode: 400 });
  }
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function toIsoString(val) {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? String(val) : d.toISOString();
}

const VN_FIXED_HOLIDAYS_MM_DD = new Set(['01-01', '04-30', '05-01', '09-02']);

/**
 * Cộng số ngày làm việc theo múi giờ Việt Nam (UTC+7), bỏ qua Thứ Bảy, Chủ Nhật và các ngày lễ dương lịch cố định
 */
export function addWorkingDays(startDate, workingDays) {
  const result = new Date(startDate);
  if (Number.isNaN(result.getTime())) {
    throw Object.assign(new Error('Ngày bắt đầu không hợp lệ.'), { statusCode: 400 });
  }
  let remaining = Math.max(0, Math.floor(Number(workingDays) || 0));
  while (remaining > 0) {
    result.setTime(result.getTime() + 24 * 60 * 60 * 1000);
    const vnDate = new Date(result.getTime() + 7 * 60 * 60 * 1000);
    const day = vnDate.getUTCDay();
    const mmdd = `${String(vnDate.getUTCMonth() + 1).padStart(2, '0')}-${String(vnDate.getUTCDate()).padStart(2, '0')}`;
    if (day !== 0 && day !== 6 && !VN_FIXED_HOLIDAYS_MM_DD.has(mmdd)) {
      remaining -= 1;
    }
  }
  return result;
}

/**
 * Tính thời hạn phản hồi (SLA) yêu cầu chủ thể dữ liệu theo Điều 5 Nghị định 356/2025/NĐ-CP:
 * - Tiếp nhận/phản hồi ban đầu: 02 ngày làm việc
 * - Cung cấp / Chỉnh sửa (ACCESS_EXPORT, RECTIFY): 10 ngày (15 ngày nếu liên quan bên thứ ba)
 * - Rút lại đồng ý / Hạn chế / Phản đối xử lý (WITHDRAW_CONSENT, RESTRICT, OBJECT): 15 ngày (20 ngày nếu có bên thứ ba)
 * - Xóa dữ liệu (ERASURE): 20 ngày (30 ngày nếu có bên thứ ba)
 */
export function calculateDsarDeadlines(requestType, fromDate = new Date(), { hasThirdParty = false } = {}) {
  const normalizedType = String(requestType || '').trim().toUpperCase();
  if (!VALID_DSAR_TYPES.includes(normalizedType)) {
    throw Object.assign(new Error(`Loại yêu cầu không hợp lệ: ${requestType}`), { statusCode: 400 });
  }
  const base = new Date(fromDate);
  if (Number.isNaN(base.getTime())) {
    throw Object.assign(new Error('Thời điểm tạo yêu cầu không hợp lệ.'), { statusCode: 400 });
  }
  const ackDueAt = addWorkingDays(base, 2);
  let resolveCalendarDays = hasThirdParty ? 15 : 10;
  if (normalizedType === 'ERASURE') {
    resolveCalendarDays = hasThirdParty ? 30 : 20;
  } else if (['WITHDRAW_CONSENT', 'RESTRICT', 'OBJECT'].includes(normalizedType)) {
    resolveCalendarDays = hasThirdParty ? 20 : 15;
  }
  const resolveDueAt = new Date(base.getTime() + resolveCalendarDays * 24 * 60 * 60 * 1000);
  return {
    requestType: normalizedType,
    hasThirdParty: Boolean(hasThirdParty),
    requestedAt: base,
    ackDueAt,
    resolveDueAt,
    resolveCalendarDays,
  };
}

/**
 * Đánh giá trạng thái SLA hiện tại của một yêu cầu DSAR
 */
export function computeDsarSlaState(row, now = new Date()) {
  const status = String(row.status || '').toUpperCase();
  if (status === 'COMPLETED' || status === 'REJECTED_LEGAL_HOLD') {
    return 'COMPLETED';
  }
  const currentMs = new Date(now).getTime();
  const ackDueMs = row.ack_due_at || row.ackDueAt ? new Date(row.ack_due_at || row.ackDueAt).getTime() : null;
  const resolveDueMs = row.resolve_due_at || row.resolveDueAt ? new Date(row.resolve_due_at || row.resolveDueAt).getTime() : null;

  if (status === 'PENDING' && ackDueMs && currentMs > ackDueMs) {
    return 'OVERDUE';
  }
  if (resolveDueMs && currentMs > resolveDueMs) {
    return 'OVERDUE';
  }
  const nextDeadlineMs = status === 'PENDING' && ackDueMs ? Math.min(ackDueMs, resolveDueMs || ackDueMs) : resolveDueMs;
  if (nextDeadlineMs && nextDeadlineMs - currentMs <= 48 * 60 * 60 * 1000) {
    return 'DUE_SOON';
  }
  return 'ON_TRACK';
}

/**
 * Tính hạn 72 giờ thông báo vi phạm dữ liệu cá nhân theo Điều 28 Nghị định 356/2025/NĐ-CP
 */
export function calculateBreachDeadline(detectedAt = new Date()) {
  const base = new Date(detectedAt);
  if (Number.isNaN(base.getTime())) {
    throw Object.assign(new Error('Thời điểm phát hiện sự cố không hợp lệ.'), { statusCode: 400 });
  }
  return new Date(base.getTime() + 72 * 60 * 60 * 1000);
}

/**
 * Kết xuất báo cáo theo Mẫu số 08 (Ban hành kèm theo Nghị định 356/2025/NĐ-CP) gửi Cục A05 - Bộ Công an
 */
export function buildMau08Report(incident, organizationName = 'Trường Đại học Y Dược Cần Thơ (CTUMP)') {
  if (!incident) {
    throw Object.assign(new Error('Không tìm thấy thông tin sự cố.'), { statusCode: 404 });
  }
  const detectedIso = toIsoString(incident.detected_at || incident.detectedAt);
  const occurredIso = toIsoString(incident.occurred_at || incident.occurredAt);
  const deadlineIso = toIsoString(incident.report_deadline_at || incident.reportDeadlineAt);
  const reportedIso = toIsoString(incident.reported_a05_at || incident.reportedA05At);
  const notifiedIso = toIsoString(incident.notified_subjects_at || incident.notifiedSubjectsAt);
  const incidentLocation =
    incident.incident_location ||
    incident.incidentLocation ||
    'Hệ thống Quản lý Hồ sơ CGCN — Trường Đại học Y Dược Cần Thơ (CTUMP)';
  const dataCategory = String(incident.data_category || incident.dataCategory || 'BASIC').toUpperCase();
  const dataCategoryLabel =
    dataCategory === 'SENSITIVE'
      ? 'Dữ liệu cá nhân nhạy cảm'
      : dataCategory === 'MIXED'
      ? 'Dữ liệu cá nhân cơ bản và nhạy cảm'
      : 'Dữ liệu cá nhân cơ bản';
  const delayReason = incident.delay_reason || incident.delayReason || '';
  const legalRepresentative =
    incident.legal_representative ||
    incident.legalRepresentative ||
    'Hiệu trưởng Trường Đại học Y Dược Cần Thơ';
  const attachmentsNote =
    incident.attachments_note ||
    incident.attachmentsNote ||
    'Biên bản xác nhận sự cố nội bộ và nhật ký an ninh hệ thống (trích xuất từ security_audit_logs)';

  let dataTypes = incident.affected_data_types ?? incident.affectedDataTypes ?? [];
  if (typeof dataTypes === 'string') {
    try {
      dataTypes = JSON.parse(dataTypes);
    } catch {
      dataTypes = [dataTypes];
    }
  }
  if (!Array.isArray(dataTypes)) dataTypes = [];

  const checkTimeMs = reportedIso ? new Date(reportedIso).getTime() : Date.now();
  const within72Hours = deadlineIso ? checkTimeMs <= new Date(deadlineIso).getTime() : true;
  const contactPoint =
    incident.contact_point ||
    incident.contactPoint ||
    'Phòng Khoa học Công nghệ & HTQT - Trường Đại học Y Dược Cần Thơ (khcn@ctump.edu.vn)';

  const markdown = [
    '# CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
    '## Độc lập - Tự do - Hạnh phúc',
    '---',
    '### MẪU SỐ 08: THÔNG BÁO VI PHẠM QUY ĐỊNH VỀ BẢO VỆ DỮ LIỆU CÁ NHÂN',
    '*(Ban hành kèm theo Nghị định số 356/2025/NĐ-CP quy định chi tiết Luật Bảo vệ dữ liệu cá nhân)*',
    '',
    '**Kính gửi:** Cục An ninh mạng và phòng, chống tội phạm sử dụng công nghệ cao (A05) — Bộ Công an',
    '',
    `1. **Tổ chức thông báo (Bên Kiểm soát và Xử lý DLCN):** ${organizationName}`,
    `2. **Mã hồ sơ sự cố:** \`${incident.id}\` — **Mức độ nghiêm trọng:** \`${incident.severity}\``,
    `3. **Tiêu đề sự cố:** ${incident.title}`,
    `4. **Thời gian xảy ra sự cố (ước tính):** ${occurredIso || detectedIso}`,
    `5. **Địa điểm / Hệ thống xảy ra sự cố:** ${incidentLocation}`,
    `6. **Thời gian phát hiện sự cố:** ${detectedIso}`,
    `7. **Hạn chót báo cáo 72 giờ (Điều 28 NĐ 356/2025/NĐ-CP):** ${deadlineIso} (${within72Hours ? 'Đúng hạn 72 giờ' : 'Cảnh báo quá hạn 72 giờ — cần nêu rõ lý do chậm trễ'})`,
    `8. **Thời điểm gửi báo cáo Cục A05:** ${reportedIso || 'Chưa ghi nhận gửi chính thức'}`,
    `9. **Thời điểm thông báo cho Chủ thể dữ liệu:** ${notifiedIso || 'Đang thực hiện'}`,
    '',
    '### I. Mô tả bản chất, bối cảnh hành vi vi phạm quy định bảo vệ dữ liệu cá nhân',
    incident.incident_nature || incident.incidentNature || '(Chưa mô tả)',
    '',
    '### II. Phân loại dữ liệu cá nhân và số lượng chủ thể dữ liệu bị ảnh hưởng',
    `- **Phân loại dữ liệu cá nhân:** ${dataCategoryLabel} (\`${dataCategory}\`)`,
    `- **Các nhóm dữ liệu liên quan:** ${dataTypes.length > 0 ? dataTypes.join(', ') : 'Không xác định'}`,
    `- **Số lượng chủ thể dữ liệu ước tính bị ảnh hưởng:** ${Number(incident.estimated_subjects ?? incident.estimatedSubjects ?? 0)} người`,
    '',
    '### III. Đầu mối liên hệ phụ trách bảo vệ dữ liệu cá nhân (DPO)',
    `- ${contactPoint}`,
    '',
    '### IV. Mô tả hậu quả, thiệt hại có thể xảy ra',
    incident.consequences || '(Đang đánh giá mức độ ảnh hưởng)',
    '',
    '### V. Các biện pháp đã áp dụng để xử lý, ngăn chặn và giảm thiểu tác hại',
    incident.containment_measures || incident.containmentMeasures || '(Đang triển khai biện pháp cô lập và thu hồi phiên đăng nhập)',
    '',
    '### VI. Lý do chậm thông báo (nếu quá thời hạn 72 giờ)',
    delayReason || (within72Hours ? 'Không áp dụng (thông báo trong thời hạn 72 giờ).' : '(Cần bổ sung lý do chậm thông báo theo Điều 28 NĐ 356/2025/NĐ-CP)'),
    '',
    '### VII. Tài liệu, biên bản đính kèm',
    `- ${attachmentsNote}`,
    '',
    '### VIII. Xác nhận của Người đại diện theo pháp luật',
    `- **Người đại diện theo pháp luật:** ${legalRepresentative}`,
    '- *(Ký tên, đóng dấu của cơ quan/tổ chức)*',
    '',
    `*Trạng thái hồ sơ sự cố hiện tại:* **${incident.status}** — *Kết xuất lúc:* ${new Date().toISOString()}`,
  ].join('\n');

  return {
    formCode: 'Mẫu số 08 - Nghị định 356/2025/NĐ-CP',
    recipientAuthority: 'Cục An ninh mạng và phòng, chống tội phạm sử dụng công nghệ cao (A05) - Bộ Công an',
    organization: organizationName,
    incidentId: incident.id,
    title: incident.title,
    severity: incident.severity,
    status: incident.status,
    occurredAt: occurredIso,
    incidentLocation,
    dataCategory,
    detectedAt: detectedIso,
    reportDeadlineAt: deadlineIso,
    reportedA05At: reportedIso,
    notifiedSubjectsAt: notifiedIso,
    within72Hours,
    incidentNature: incident.incident_nature || incident.incidentNature || '',
    affectedDataTypes: dataTypes,
    estimatedSubjects: Number(incident.estimated_subjects ?? incident.estimatedSubjects ?? 0),
    contactPoint,
    consequences: incident.consequences || '',
    containmentMeasures: incident.containment_measures || incident.containmentMeasures || '',
    delayReason,
    legalRepresentative,
    attachmentsNote,
    markdown,
  };
}

function escapeXmlDocx(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildMau08DocxBuffer(incident, organizationName = 'Trường Đại học Y Dược Cần Thơ (CTUMP)') {
  const report = buildMau08Report(incident, organizationName);
  const para = (text, { bold = false, italic = false, center = false, sizeHalfPt = 26, before = 0, after = 120 } = {}) => {
    const jc = center ? '<w:jc w:val="center"/>' : '<w:jc w:val="both"/>';
    const rPr = [
      '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>',
      bold ? '<w:b/>' : '',
      italic ? '<w:i/>' : '',
      `<w:sz w:val="${sizeHalfPt}"/><w:szCs w:val="${sizeHalfPt}"/>`,
    ].join('');
    return `<w:p><w:pPr>${jc}<w:spacing w:before="${before}" w:after="${after}" w:line="276" w:lineRule="auto"/></w:pPr><w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${escapeXmlDocx(text)}</w:t></w:r></w:p>`;
  };

  const bodyBlocks = [
    para('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', { bold: true, center: true, sizeHalfPt: 24, after: 40 }),
    para('Độc lập - Tự do - Hạnh phúc', { bold: true, center: true, sizeHalfPt: 26, after: 160 }),
    para('MẪU SỐ 08', { bold: true, center: true, sizeHalfPt: 28, after: 40 }),
    para('THÔNG BÁO VI PHẠM QUY ĐỊNH VỀ BẢO VỆ DỮ LIỆU CÁ NHÂN', { bold: true, center: true, sizeHalfPt: 26, after: 60 }),
    para('(Ban hành kèm theo Nghị định số 356/2025/NĐ-CP của Chính phủ)', { italic: true, center: true, sizeHalfPt: 24, after: 160 }),
    para('Kính gửi: Cục An ninh mạng và phòng, chống tội phạm sử dụng công nghệ cao (A05) - Bộ Công an', { bold: true, center: true, after: 160 }),
    para(`1. Tổ chức thông báo: ${report.organization}`),
    para(`2. Mã hồ sơ sự cố: ${report.incidentId} — Mức độ nghiêm trọng: ${report.severity}`),
    para(`3. Tiêu đề sự cố: ${report.title}`),
    para(`4. Thời gian xảy ra (ước tính): ${report.occurredAt || report.detectedAt}`),
    para(`5. Địa điểm / Hệ thống xảy ra sự cố: ${report.incidentLocation}`),
    para(`6. Thời gian phát hiện: ${report.detectedAt}`),
    para(`7. Hạn chót thông báo 72 giờ: ${report.reportDeadlineAt} (${report.within72Hours ? 'Trong hạn 72 giờ' : 'Quá hạn 72 giờ'})`),
    para('I. Mô tả bản chất, bối cảnh hành vi vi phạm', { bold: true, before: 120 }),
    para(report.incidentNature || '(Chưa mô tả)'),
    para('II. Phân loại dữ liệu cá nhân và số lượng chủ thể bị ảnh hưởng', { bold: true, before: 120 }),
    para(`- Phân loại dữ liệu: ${report.dataCategory} — Các nhóm dữ liệu: ${report.affectedDataTypes.join(', ') || 'Không xác định'}`),
    para(`- Số lượng chủ thể dữ liệu ước tính bị ảnh hưởng: ${report.estimatedSubjects} người`),
    para('III. Đầu mối liên hệ phụ trách bảo vệ dữ liệu cá nhân (DPO)', { bold: true, before: 120 }),
    para(report.contactPoint),
    para('IV. Mô tả hậu quả, thiệt hại có thể xảy ra', { bold: true, before: 120 }),
    para(report.consequences || '(Đang đánh giá mức độ ảnh hưởng)'),
    para('V. Biện pháp đã áp dụng để xử lý, ngăn chặn và giảm thiểu tác hại', { bold: true, before: 120 }),
    para(report.containmentMeasures || '(Đang triển khai)'),
    para('VI. Lý do chậm thông báo (nếu quá 72 giờ)', { bold: true, before: 120 }),
    para(report.delayReason || (report.within72Hours ? 'Không áp dụng (thông báo trong thời hạn 72 giờ).' : '(Cần bổ sung lý do chậm thông báo)')),
    para('VII. Tài liệu, biên bản đính kèm', { bold: true, before: 120 }),
    para(report.attachmentsNote),
    para('ĐẠI DIỆN THEO PHÁP LUẬT CỦA TỔ CHỨC', { bold: true, center: true, before: 240, after: 40 }),
    para('(Ký tên, ghi rõ họ tên và đóng dấu)', { italic: true, center: true, sizeHalfPt: 24, after: 600 }),
    para(report.legalRepresentative, { bold: true, center: true, after: 120 }),
  ].join('');

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyBlocks}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="850" w:bottom="1134" w:left="1701" w:header="567" w:footer="567" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const zip = new PizZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('word/document.xml', documentXml);
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function formatPolicyRow(row) {
  if (!row) return { ...FALLBACK_POLICY };
  return {
    id: row.id,
    version: row.version,
    title: row.title,
    contentMd: row.content_md,
    effectiveAt: toIsoString(row.effective_at),
    isActive: Boolean(row.is_active),
  };
}

function formatDsarRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    requesterEmail: row.requester_email,
    requesterName: row.requester_name,
    requestType: row.request_type,
    status: row.status,
    details: row.details || '',
    hasThirdParty: Boolean(row.has_third_party),
    extendedOnce: Boolean(row.extended_once),
    extensionReason: row.extension_reason || '',
    requestedAt: toIsoString(row.requested_at),
    ackDueAt: toIsoString(row.ack_due_at),
    resolveDueAt: toIsoString(row.resolve_due_at),
    acknowledgedAt: toIsoString(row.acknowledged_at),
    resolvedAt: toIsoString(row.resolved_at),
    handlerId: row.handler_id || null,
    handlerName: row.handler_name || null,
    resolutionNote: row.resolution_note || '',
    slaState: computeDsarSlaState(row),
  };
}

function formatIncidentRow(row) {
  let affectedDataTypes = [];
  if (Array.isArray(row.affected_data_types)) {
    affectedDataTypes = row.affected_data_types;
  } else if (typeof row.affected_data_types === 'string') {
    try {
      affectedDataTypes = JSON.parse(row.affected_data_types);
    } catch {
      affectedDataTypes = [row.affected_data_types];
    }
  }
  const deadlineMs = row.report_deadline_at ? new Date(row.report_deadline_at).getTime() : null;
  const reportedMs = row.reported_a05_at ? new Date(row.reported_a05_at).getTime() : null;
  const isOverdue72h = deadlineMs
    ? reportedMs
      ? reportedMs > deadlineMs
      : row.status !== 'CLOSED' && Date.now() > deadlineMs
    : false;

  return {
    id: row.id,
    title: row.title,
    severity: row.severity,
    detectedAt: toIsoString(row.detected_at),
    occurredAt: toIsoString(row.occurred_at),
    incidentLocation: row.incident_location || '',
    dataCategory: row.data_category || 'BASIC',
    reportDeadlineAt: toIsoString(row.report_deadline_at),
    incidentNature: row.incident_nature,
    affectedDataTypes,
    estimatedSubjects: Number(row.estimated_subjects || 0),
    consequences: row.consequences || '',
    containmentMeasures: row.containment_measures || '',
    contactPoint: row.contact_point || '',
    delayReason: row.delay_reason || '',
    legalRepresentative: row.legal_representative || '',
    attachmentsNote: row.attachments_note || '',
    reportedA05At: toIsoString(row.reported_a05_at),
    notifiedSubjectsAt: toIsoString(row.notified_subjects_at),
    status: row.status,
    createdBy: row.created_by,
    createdAt: toIsoString(row.created_at),
    isOverdue72h,
  };
}

export const privacyService = {
  async getActivePolicy() {
    const rows = await query(
      'SELECT * FROM privacy_policies WHERE is_active = 1 ORDER BY effective_at DESC LIMIT 1'
    );
    return formatPolicyRow(rows[0]);
  },

  async hasWithdrawnEmailConsent(email) {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail) return false;
    try {
      const rows = await query(
        `SELECT c.granted
         FROM user_consents c
         INNER JOIN users u ON u.id = c.user_id
         WHERE LOWER(u.email) = ? AND c.purpose_code = 'EMAIL_NOTIFICATION'
         ORDER BY c.created_at DESC, c.granted_at DESC
         LIMIT 1`,
        [normalizedEmail]
      );
      if (!rows || rows.length === 0) return false;
      return !Boolean(rows[0].granted);
    } catch {
      return false;
    }
  },

  async getUserPrivacySummary(userId) {
    const activePolicy = await this.getActivePolicy();
    const consentRows = await query(
      `SELECT * FROM user_consents
       WHERE user_id = ?
       ORDER BY created_at DESC, granted_at DESC`,
      [userId]
    );
    const latestByPurpose = new Map();
    for (const row of consentRows) {
      if (!latestByPurpose.has(row.purpose_code)) {
        latestByPurpose.set(row.purpose_code, row);
      }
    }

    const consents = PRIVACY_PURPOSES.map((purpose) => {
      const latest = latestByPurpose.get(purpose.code);
      const grantedForActiveVersion = Boolean(
        latest && latest.granted && latest.policy_version === activePolicy.version
      );
      return {
        purposeCode: purpose.code,
        title: purpose.title,
        description: purpose.description,
        required: purpose.required,
        granted: grantedForActiveVersion,
        policyVersion: latest?.policy_version || null,
        grantedAt: toIsoString(latest?.granted_at),
        withdrawnAt: toIsoString(latest?.withdrawn_at),
      };
    });

    const hasRequiredConsents = consents
      .filter((c) => c.required)
      .every((c) => c.granted === true);

    const dsarRows = await query(
      'SELECT * FROM data_subject_requests WHERE user_id = ? ORDER BY requested_at DESC',
      [userId]
    );

    return {
      activePolicy,
      purposes: PRIVACY_PURPOSES,
      consents,
      hasRequiredConsents,
      consentHistory: consentRows.slice(0, 30).map((row) => ({
        id: row.id,
        policyVersion: row.policy_version,
        purposeCode: row.purpose_code,
        granted: Boolean(row.granted),
        grantedAt: toIsoString(row.granted_at),
        withdrawnAt: toIsoString(row.withdrawn_at),
        ipAddress: row.ip_address || null,
      })),
      requests: dsarRows.map(formatDsarRow),
    };
  },

  async saveUserConsents(userId, { policyVersion, consents, ipAddress, userAgent }) {
    if (!consents || typeof consents !== 'object') {
      throw Object.assign(new Error('Dữ liệu xác nhận sự đồng ý không hợp lệ.'), { statusCode: 400 });
    }
    const activePolicy = await this.getActivePolicy();
    const versionToRecord = String(policyVersion || activePolicy.version).trim();
    const safeIp = ipAddress ? String(ipAddress).slice(0, 45) : null;
    const safeUa = userAgent ? String(userAgent).slice(0, 500) : null;

    for (const purpose of PRIVACY_PURPOSES) {
      if (!(purpose.code in consents)) continue;
      const granted = Boolean(consents[purpose.code]);
      if (purpose.required && !granted) {
        throw Object.assign(
          new Error(
            `Mục đích bắt buộc "${purpose.title}" cần được đồng ý để hệ thống xử lý hồ sơ công vụ hợp pháp (hoặc vui lòng gửi yêu cầu Hạn chế/Xóa tài khoản tại Trung tâm Quyền riêng tư).`
          ),
          { statusCode: 400 }
        );
      }
    }

    await transaction(async () => {
      const nowSql = toMysqlUtc(new Date());
      for (const purpose of PRIVACY_PURPOSES) {
        if (!(purpose.code in consents)) continue;
        const granted = Boolean(consents[purpose.code]);
        await execute(
          `INSERT INTO user_consents
            (id, user_id, policy_version, purpose_code, granted, granted_at, withdrawn_at, ip_address, user_agent, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            `cns-${randomUUID().slice(0, 12)}`,
            userId,
            versionToRecord,
            purpose.code,
            granted ? 1 : 0,
            nowSql,
            granted ? null : nowSql,
            safeIp,
            safeUa,
            nowSql,
          ]
        );
      }
    });

    return this.getUserPrivacySummary(userId);
  },

  async exportUserPersonalData(user) {
    const [userRows, consentRows, dsarRows, allDossiers, auditRows] = await Promise.all([
      query('SELECT id, email, name, role, title, department, phone, department_head, official_email, created_at, anonymized_at FROM users WHERE id = ?', [user.id]),
      query('SELECT policy_version, purpose_code, granted, granted_at, withdrawn_at, ip_address, created_at FROM user_consents WHERE user_id = ? ORDER BY created_at DESC', [user.id]),
      query('SELECT id, request_type, status, details, requested_at, ack_due_at, resolve_due_at, acknowledged_at, resolved_at, resolution_note FROM data_subject_requests WHERE user_id = ? ORDER BY requested_at DESC', [user.id]),
      dossierRepository.findAll(),
      query('SELECT id, dossier_id, action, from_status, to_status, notes, created_at FROM audit_logs WHERE actor_id = ? ORDER BY created_at DESC LIMIT 200', [user.id]),
    ]);

    const normalizedEmail = String(user.email || '').trim().toLowerCase();
    const myDossiers = allDossiers
      .filter(
        (d) =>
          d.user_id === user.id ||
          d.createdBy?.id === user.id ||
          String(d.applicant_email || '').toLowerCase() === normalizedEmail
      )
      .map((d) => ({
        id: d.id,
        code: d.code,
        title: d.title,
        templateCode: d.templateCode,
        status: d.status,
        currentVersion: d.currentVersion || d.current_version,
        createdAt: d.createdAt || d.created_at,
        updatedAt: d.updatedAt || d.updated_at,
        formData: d.formData || d.form_data || {},
      }));

    return {
      schemaVersion: 'CTUMP-PDP-EXPORT-2026.1',
      legalBasis: 'Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15 & Nghị định số 356/2025/NĐ-CP (Quyền truy cập & di chuyển dữ liệu)',
      exportedAt: new Date().toISOString(),
      accountProfile: userRows[0] || null,
      consentsHistory: consentRows,
      dataSubjectRequests: dsarRows,
      dossiers: myDossiers,
      activityAuditTrail: auditRows,
    };
  },

  async exportUserPersonalDataByAdmin(targetUserId) {
    const [targetUser] = await query('SELECT id, email, name FROM users WHERE id = ? LIMIT 1', [targetUserId]);
    if (!targetUser) {
      throw Object.assign(new Error('Không tìm thấy tài khoản người dùng.'), { statusCode: 404 });
    }
    return this.exportUserPersonalData(targetUser);
  },

  async createDsarRequest(user, { requestType, details, hasThirdParty = false }, reqMeta = {}) {
    const cleanDetails = String(details || '').trim();
    const deadlines = calculateDsarDeadlines(requestType, new Date(), { hasThirdParty: Boolean(hasThirdParty) });
    const id = `dsar-${randomUUID().slice(0, 12)}`;

    await transaction(async () => {
      await execute(
        `INSERT INTO data_subject_requests
          (id, user_id, requester_email, requester_name, request_type, status, details, has_third_party, requested_at, ack_due_at, resolve_due_at)
         VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?)`,
        [
          id,
          user.id,
          user.email,
          user.name || user.email,
          deadlines.requestType,
          cleanDetails || null,
          deadlines.hasThirdParty ? 1 : 0,
          toMysqlUtc(deadlines.requestedAt),
          toMysqlUtc(deadlines.ackDueAt),
          toMysqlUtc(deadlines.resolveDueAt),
        ]
      );

      if (deadlines.requestType === 'WITHDRAW_CONSENT') {
        const activePolicy = await this.getActivePolicy();
        const nowSql = toMysqlUtc(new Date());
        await execute(
          `INSERT INTO user_consents
            (id, user_id, policy_version, purpose_code, granted, granted_at, withdrawn_at, ip_address, user_agent, created_at)
           VALUES (?, ?, ?, 'EMAIL_NOTIFICATION', 0, ?, ?, ?, ?, ?)`,
          [
            `cns-${randomUUID().slice(0, 12)}`,
            user.id,
            activePolicy.version,
            nowSql,
            nowSql,
            reqMeta.ipAddress ? String(reqMeta.ipAddress).slice(0, 45) : null,
            reqMeta.userAgent ? String(reqMeta.userAgent).slice(0, 500) : null,
            nowSql,
          ]
        );
      }
    });

    const [created] = await query('SELECT * FROM data_subject_requests WHERE id = ?', [id]);
    return formatDsarRow(created);
  },

  async listAllDsarRequests() {
    const rows = await query('SELECT * FROM data_subject_requests ORDER BY requested_at DESC');
    return rows.map(formatDsarRow);
  },

  async anonymizeUserAccount(targetUserId, adminUser) {
    if (!targetUserId) {
      throw Object.assign(new Error('Thiếu mã người dùng cần ẩn danh hóa.'), { statusCode: 400 });
    }
    if (adminUser && targetUserId === adminUser.id) {
      throw Object.assign(new Error('Quản trị viên không thể tự ẩn danh hóa tài khoản đang đăng nhập của chính mình.'), {
        statusCode: 400,
      });
    }

    const [targetUser] = await query('SELECT * FROM users WHERE id = ?', [targetUserId]);
    if (!targetUser) {
      throw Object.assign(new Error('Không tìm thấy người dùng.'), { statusCode: 404 });
    }

    const lockedStatuses = [
      'VALIDATED',
      'PENDING_SIGNED_REVIEW',
      'WAITING_RECTOR_SIGNATURE',
      'SIGNED_ARCHIVED',
    ];
    const officialDossiers = await query(
      `SELECT id, code, status FROM dossiers WHERE user_id = ? AND status IN ('VALIDATED','PENDING_SIGNED_REVIEW','WAITING_RECTOR_SIGNATURE','SIGNED_ARCHIVED')`,
      [targetUserId]
    );
    const shortHash = String(targetUserId).replace(/[^a-zA-Z0-9]/g, '').slice(-8) || 'anon';
    const anonEmail = `anonymized-${shortHash}-${Date.now().toString(36)}@deleted.local`;
    const anonName = `Tài khoản đã ẩn danh (${shortHash})`;
    const nowSql = toMysqlUtc(new Date());

    const draftRows = await query(
      `SELECT generated_docx_path, generated_pdf_path, docx_file_url, approved_pdf_path,
              faculty_signed_pdf_url, final_signed_pdf_path, sao_y_pdf_url, archived_package_path
       FROM dossiers WHERE user_id = ? AND status = 'DRAFT'`,
      [targetUserId]
    );
    const draftFilesToDelete = [];
    for (const r of draftRows) {
      for (const p of Object.values(r)) {
        if (p) draftFilesToDelete.push(p);
      }
    }

    await transaction(async () => {
      // Xóa các hồ sơ NHÁP chưa trình chính thức; giữ nguyên hồ sơ chính thức theo Luật Lưu trữ
      await execute(`DELETE FROM dossiers WHERE user_id = ? AND status = 'DRAFT'`, [targetUserId]);

      // Ẩn danh hóa email/họ tên trên lịch sử yêu cầu DSAR của người dùng
      await execute(
        `UPDATE data_subject_requests SET requester_email = ?, requester_name = ? WHERE user_id = ?`,
        [anonEmail, anonName, targetUserId]
      );

      // Thu hồi toàn bộ mật khẩu và token phiên đăng nhập
      await execute(
        `INSERT INTO auth_credentials (user_id, password_hash, token_version)
         VALUES (?, NULL, 1)
         ON DUPLICATE KEY UPDATE password_hash = NULL, token_version = token_version + 1`,
        [targetUserId]
      );

      // Ẩn danh hóa định danh tài khoản cá nhân
      await execute(
        `UPDATE users
         SET email = ?,
             name = ?,
             phone = NULL,
             department_head = NULL,
             official_email = NULL,
             avatar = NULL,
             is_active = 0,
             anonymized_at = ?
         WHERE id = ?`,
        [anonEmail, anonName, nowSql, targetUserId]
      );
    });

    for (const fileUrl of draftFilesToDelete) {
      deletePhysicalFile(fileUrl);
    }

    return {
      anonymizedUserId: targetUserId,
      retainedArchivedCount: officialDossiers.length,
      retainedStatuses: lockedStatuses,
      note:
        officialDossiers.length > 0
          ? `Đã ẩn danh hóa tài khoản và thu hồi quyền truy cập; bảo lưu ${officialDossiers.length} hồ sơ công vụ chính thức theo Luật Lưu trữ số 33/2024/QH15.`
          : 'Đã xóa hồ sơ nháp, thu hồi phiên đăng nhập và ẩn danh hóa toàn bộ thông tin tài khoản.',
    };
  },

  async resolveDsarRequest(id, adminUser, { status, resolutionNote, executeAnonymize = false }) {
    const [existing] = await query('SELECT * FROM data_subject_requests WHERE id = ?', [id]);
    if (!existing) {
      throw Object.assign(new Error('Không tìm thấy yêu cầu chủ thể dữ liệu.'), { statusCode: 404 });
    }

    const nextStatus = String(status || existing.status).trim().toUpperCase();
    if (!VALID_DSAR_STATUSES.includes(nextStatus)) {
      throw Object.assign(new Error(`Trạng thái xử lý không hợp lệ: ${status}`), { statusCode: 400 });
    }

    let finalNote = String(resolutionNote ?? existing.resolution_note ?? '').trim();
    if (executeAnonymize) {
      if (existing.request_type !== 'ERASURE') {
        throw Object.assign(new Error('Chỉ thực hiện ẩn danh hóa tài khoản đối với yêu cầu Xóa dữ liệu (ERASURE).'), {
          statusCode: 400,
        });
      }
      const anonResult = await this.anonymizeUserAccount(existing.user_id, adminUser);
      finalNote = finalNote ? `${finalNote}\n[${anonResult.note}]` : anonResult.note;
    }

    const nowSql = toMysqlUtc(new Date());
    const ackAtSql =
      existing.acknowledged_at
        ? toMysqlUtc(existing.acknowledged_at)
        : ['ACKNOWLEDGED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED_LEGAL_HOLD'].includes(nextStatus)
        ? nowSql
        : null;
    const resolvedAtSql = ['COMPLETED', 'REJECTED_LEGAL_HOLD'].includes(nextStatus) ? nowSql : null;

    await execute(
      `UPDATE data_subject_requests
       SET status = ?,
           acknowledged_at = COALESCE(acknowledged_at, ?),
           resolved_at = ?,
           handler_id = ?,
           handler_name = ?,
           resolution_note = ?
       WHERE id = ?`,
      [
        executeAnonymize && nextStatus === 'PENDING' ? 'COMPLETED' : nextStatus,
        ackAtSql || (executeAnonymize ? nowSql : null),
        resolvedAtSql || (executeAnonymize ? nowSql : null),
        adminUser.id,
        adminUser.name || adminUser.email,
        finalNote || null,
        id,
      ]
    );

    const [updated] = await query('SELECT * FROM data_subject_requests WHERE id = ?', [id]);
    return formatDsarRow(updated);
  },

  async extendDsarDeadline(id, adminUser, reason) {
    const cleanReason = String(reason || '').trim();
    if (!cleanReason) {
      throw Object.assign(new Error('Vui lòng nhập lý do gia hạn xử lý yêu cầu (Điều 5 NĐ 356/2025/NĐ-CP).'), {
        statusCode: 400,
      });
    }
    const [existing] = await query('SELECT * FROM data_subject_requests WHERE id = ?', [id]);
    if (!existing) {
      throw Object.assign(new Error('Không tìm thấy yêu cầu chủ thể dữ liệu.'), { statusCode: 404 });
    }
    if (existing.extended_once) {
      throw Object.assign(new Error('Yêu cầu này đã được gia hạn 01 lần (tối đa 01 lần theo Điều 5 NĐ 356/2025/NĐ-CP).'), {
        statusCode: 409,
      });
    }
    if (['COMPLETED', 'REJECTED_LEGAL_HOLD'].includes(existing.status)) {
      throw Object.assign(new Error('Không thể gia hạn yêu cầu đã hoàn tất.'), { statusCode: 409 });
    }

    const baseDeadlines = calculateDsarDeadlines(existing.request_type, existing.requested_at, {
      hasThirdParty: Boolean(existing.has_third_party),
    });
    const currentDue = new Date(existing.resolve_due_at || Date.now());
    const extendedDue = new Date(currentDue.getTime() + baseDeadlines.resolveCalendarDays * 24 * 60 * 60 * 1000);

    await execute(
      `UPDATE data_subject_requests
       SET resolve_due_at = ?,
           extended_once = 1,
           extension_reason = ?,
           handler_id = ?,
           handler_name = ?
       WHERE id = ?`,
      [toMysqlUtc(extendedDue), cleanReason, adminUser.id, adminUser.name || adminUser.email, id]
    );

    if (existing.requester_email && !existing.requester_email.endsWith('@deleted.local')) {
      try {
        await emailService.sendEmail({
          dossierId: null,
          recipientEmail: existing.requester_email,
          recipientName: existing.requester_name || existing.requester_email,
          subject: `[CTUMP DocuGov] Thông báo gia hạn thời gian xử lý yêu cầu dữ liệu (${id})`,
          stepName: 'Gia hạn yêu cầu dữ liệu (Điều 5 NĐ 356)',
          bypassConsent: true,
          content:
            `Yêu cầu dữ liệu cá nhân (${id}) của bạn đã được gia hạn 01 lần đến ngày ${extendedDue.toISOString().slice(0, 10)}.\n` +
            `Lý do gia hạn: ${cleanReason}`,
        });
      } catch {
        // Non-fatal
      }
    }

    const [updated] = await query('SELECT * FROM data_subject_requests WHERE id = ?', [id]);
    return formatDsarRow(updated);
  },

  async listIncidents() {
    const rows = await query('SELECT * FROM security_incidents ORDER BY detected_at DESC');
    return rows.map(formatIncidentRow);
  },

  async createIncident(adminUser, payload = {}) {
    const title = String(payload.title || '').trim();
    const incidentNature = String(payload.incidentNature || '').trim();
    if (!title || !incidentNature) {
      throw Object.assign(new Error('Vui lòng nhập tiêu đề sự cố và mô tả bản chất vi phạm.'), { statusCode: 400 });
    }

    const severity = String(payload.severity || 'HIGH').trim().toUpperCase();
    if (!VALID_INCIDENT_SEVERITIES.includes(severity)) {
      throw Object.assign(new Error(`Mức độ sự cố không hợp lệ: ${severity}`), { statusCode: 400 });
    }

    const detectedAt = payload.detectedAt ? new Date(payload.detectedAt) : new Date();
    const occurredAt = payload.occurredAt ? new Date(payload.occurredAt) : detectedAt;
    const reportDeadlineAt = calculateBreachDeadline(detectedAt);
    const dataCategory = VALID_INCIDENT_DATA_CATEGORIES.includes(String(payload.dataCategory || '').toUpperCase())
      ? String(payload.dataCategory).toUpperCase()
      : 'BASIC';
    const affectedDataTypes = Array.isArray(payload.affectedDataTypes)
      ? payload.affectedDataTypes.map((x) => String(x).trim()).filter(Boolean)
      : String(payload.affectedDataTypes || 'Họ tên, Email công vụ')
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);

    const id = `inc-${randomUUID().slice(0, 12)}`;
    const nowSql = toMysqlUtc(new Date());

    await execute(
      `INSERT INTO security_incidents
        (id, title, severity, detected_at, occurred_at, incident_location, data_category, report_deadline_at,
         incident_nature, affected_data_types, estimated_subjects, consequences, containment_measures,
         contact_point, delay_reason, legal_representative, attachments_note, status, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)`,
      [
        id,
        title,
        severity,
        toMysqlUtc(detectedAt),
        toMysqlUtc(occurredAt),
        payload.incidentLocation ? String(payload.incidentLocation).trim().slice(0, 255) : null,
        dataCategory,
        toMysqlUtc(reportDeadlineAt),
        incidentNature,
        JSON.stringify(affectedDataTypes),
        Math.max(0, Number(payload.estimatedSubjects || 0)),
        payload.consequences ? String(payload.consequences).trim() : null,
        payload.containmentMeasures ? String(payload.containmentMeasures).trim() : null,
        payload.contactPoint
          ? String(payload.contactPoint).trim()
          : 'Phòng KH&CN - Trường ĐH Y Dược Cần Thơ (khcn@ctump.edu.vn)',
        payload.delayReason ? String(payload.delayReason).trim() : null,
        payload.legalRepresentative ? String(payload.legalRepresentative).trim().slice(0, 150) : null,
        payload.attachmentsNote ? String(payload.attachmentsNote).trim() : null,
        adminUser.id,
        nowSql,
      ]
    );

    const [created] = await query('SELECT * FROM security_incidents WHERE id = ?', [id]);
    return formatIncidentRow(created);
  },

  async updateIncident(id, payload = {}) {
    const [existing] = await query('SELECT * FROM security_incidents WHERE id = ?', [id]);
    if (!existing) {
      throw Object.assign(new Error('Không tìm thấy hồ sơ sự cố.'), { statusCode: 404 });
    }

    const nextStatus = payload.status
      ? String(payload.status).trim().toUpperCase()
      : existing.status;
    if (!VALID_INCIDENT_STATUSES.includes(nextStatus)) {
      throw Object.assign(new Error(`Trạng thái sự cố không hợp lệ: ${nextStatus}`), { statusCode: 400 });
    }

    const nowSql = toMysqlUtc(new Date());
    const reportedA05Sql = payload.markReportedA05
      ? nowSql
      : existing.reported_a05_at
      ? toMysqlUtc(existing.reported_a05_at)
      : nextStatus === 'REPORTED'
      ? nowSql
      : null;

    const notifiedSubjectsSql = payload.markNotifiedSubjects
      ? nowSql
      : existing.notified_subjects_at
      ? toMysqlUtc(existing.notified_subjects_at)
      : null;

    await execute(
      `UPDATE security_incidents
       SET status = ?,
           consequences = ?,
           containment_measures = ?,
           contact_point = ?,
           estimated_subjects = ?,
           incident_location = ?,
           data_category = ?,
           delay_reason = ?,
           legal_representative = ?,
           attachments_note = ?,
           reported_a05_at = ?,
           notified_subjects_at = ?
       WHERE id = ?`,
      [
        nextStatus,
        payload.consequences !== undefined ? String(payload.consequences).trim() : existing.consequences,
        payload.containmentMeasures !== undefined
          ? String(payload.containmentMeasures).trim()
          : existing.containment_measures,
        payload.contactPoint !== undefined ? String(payload.contactPoint).trim() : existing.contact_point,
        payload.estimatedSubjects !== undefined
          ? Math.max(0, Number(payload.estimatedSubjects || 0))
          : existing.estimated_subjects,
        payload.incidentLocation !== undefined
          ? String(payload.incidentLocation).trim().slice(0, 255)
          : existing.incident_location,
        payload.dataCategory !== undefined &&
        VALID_INCIDENT_DATA_CATEGORIES.includes(String(payload.dataCategory).toUpperCase())
          ? String(payload.dataCategory).toUpperCase()
          : existing.data_category || 'BASIC',
        payload.delayReason !== undefined ? String(payload.delayReason).trim() : existing.delay_reason,
        payload.legalRepresentative !== undefined
          ? String(payload.legalRepresentative).trim().slice(0, 150)
          : existing.legal_representative,
        payload.attachmentsNote !== undefined ? String(payload.attachmentsNote).trim() : existing.attachments_note,
        reportedA05Sql,
        notifiedSubjectsSql,
        id,
      ]
    );

    const [updated] = await query('SELECT * FROM security_incidents WHERE id = ?', [id]);
    return formatIncidentRow(updated);
  },

  async exportIncidentMau08(id) {
    const [existing] = await query('SELECT * FROM security_incidents WHERE id = ?', [id]);
    if (!existing) {
      throw Object.assign(new Error('Không tìm thấy hồ sơ sự cố.'), { statusCode: 404 });
    }
    return buildMau08Report(existing);
  },

  async exportIncidentMau08Docx(id) {
    const [existing] = await query('SELECT * FROM security_incidents WHERE id = ?', [id]);
    if (!existing) {
      throw Object.assign(new Error('Không tìm thấy hồ sơ sự cố.'), { statusCode: 404 });
    }
    return {
      incidentId: existing.id,
      buffer: buildMau08DocxBuffer(existing),
    };
  },
};
