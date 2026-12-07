import { DocumentTemplate, TemplateField } from '../types';

export interface StandardVariableDef {
  key: string;
  label: string;
  type: TemplateField['type'];
  section: string;
  required?: boolean;
  placeholder?: string;
  autoDerived?: boolean;
  description: string;
}

export const STANDARD_TEMPLATE_VARIABLES: StandardVariableDef[] = [
  {
    key: 'don_vi_uppercase',
    label: 'Khoa / Đơn vị trình',
    type: 'select',
    section: 'Thông tin chung',
    required: true,
    autoDerived: true,
    description: 'Tự động viết hoa từ trường Đơn vị / Khoa được chọn',
  },
  {
    key: 'so_hieu',
    label: 'Số tờ trình / Số văn bản',
    type: 'text',
    section: 'Thông tin chung',
    required: true,
    placeholder: 'Ví dụ: 01',
    description: 'Số thứ tự văn bản trên biểu ngữ (Số: {so_hieu}/TTr-{ten_don_vi})',
  },
  {
    key: 'ten_don_vi',
    label: 'Tên viết tắt đơn vị',
    type: 'text',
    section: 'Thông tin chung',
    autoDerived: true,
    description: 'Tự động viết tắt từ Khoa / Đơn vị (VD: KY, KCNTT, KHCN)',
  },
  {
    key: 'so_to_trinh',
    label: 'Số tờ trình đầy đủ',
    type: 'text',
    section: 'Thông tin chung',
    required: true,
    placeholder: 'Ví dụ: 01/TTr-KY',
    description: 'Chuỗi số hiệu văn bản đầy đủ',
  },
  {
    key: 'ngay',
    label: 'Ngày văn bản',
    type: 'date',
    section: 'Thông tin chung',
    autoDerived: true,
    description: 'Tự động tách từ trường Ngày tháng năm (document_date)',
  },
  {
    key: 'thang',
    label: 'Tháng văn bản',
    type: 'date',
    section: 'Thông tin chung',
    autoDerived: true,
    description: 'Tự động tách từ trường Ngày tháng năm (document_date)',
  },
  {
    key: 'nam',
    label: 'Năm văn bản',
    type: 'date',
    section: 'Thông tin chung',
    autoDerived: true,
    description: 'Tự động tách từ trường Ngày tháng năm (document_date)',
  },
  {
    key: 'ten_de_tai',
    label: 'Tên đề tài / sản phẩm chuyển giao',
    type: 'text',
    section: 'Thông tin chung',
    required: true,
    placeholder: 'Nhập tên đề tài hoặc sản phẩm...',
    description: 'Tên đề tài nghiên cứu / sản phẩm chuyển giao công nghệ',
  },
  {
    key: 'ho_ten',
    label: 'Họ và tên người trình / Chủ nhiệm',
    type: 'text',
    section: 'Thông tin chung',
    required: true,
    placeholder: 'Ví dụ: TS. Nguyễn Văn Nam',
    description: 'Tự động điền từ Hồ sơ cá nhân',
  },
  {
    key: 'truong_don_vi',
    label: 'Họ và tên Trưởng đơn vị',
    type: 'text',
    section: 'Thông tin chung',
    required: false,
    placeholder: 'Nhập họ và tên Trưởng đơn vị...',
    description: 'Tự động điền từ Hồ sơ cá nhân',
  },
  {
    key: 'chuc_danh',
    label: 'Chức danh / Học hàm, học vị',
    type: 'text',
    section: 'Thông tin chung',
    required: false,
    placeholder: 'Ví dụ: Giảng viên chính',
    description: 'Tự động điền từ Hồ sơ cá nhân',
  },
  {
    key: 'dien_thoai',
    label: 'Số điện thoại liên hệ',
    type: 'tel',
    section: 'Thông tin chung',
    required: true,
    placeholder: 'Ví dụ: 0912.345.678',
    description: 'Tự động điền từ Hồ sơ cá nhân',
  },
  {
    key: 'email',
    label: 'Email công vụ (@ctump.edu.vn)',
    type: 'email',
    section: 'Thông tin chung',
    required: true,
    placeholder: 'Ví dụ: canbo@ctump.edu.vn',
    description: 'Tự động điền từ Hồ sơ cá nhân',
  },
  {
    key: 'muc_dich',
    label: 'Mục đích chuyển giao',
    type: 'textarea',
    section: 'Nội dung chi tiết',
    required: true,
    description: 'Lý do và mục đích thực hiện chuyển giao',
  },
  {
    key: 'nhu_cau_tiep_nhan',
    label: 'Nhu cầu của đơn vị tiếp nhận',
    type: 'textarea',
    section: 'Nội dung chi tiết',
    required: true,
    description: 'Nhu cầu sử dụng kết quả nghiên cứu của đơn vị tiếp nhận',
  },
  {
    key: 'dap_ung_thuc_hien',
    label: 'Đáp ứng thực hiện chuyển giao',
    type: 'textarea',
    section: 'Nội dung chi tiết',
    required: true,
    description: 'Năng lực đáp ứng của cá nhân/đơn vị chuyển giao',
  },
  {
    key: 'muc_tieu',
    label: 'Mục tiêu chuyển giao',
    type: 'textarea',
    section: 'Nội dung chi tiết',
    required: true,
    description: 'Mục tiêu cụ thể đạt được sau chuyển giao',
  },
  {
    key: 'doi_tuong',
    label: 'Đối tượng chuyển giao',
    type: 'textarea',
    section: 'Nội dung chi tiết',
    required: true,
    description: 'Sản phẩm, kiến thức, quy trình được chuyển giao',
  },
  {
    key: 'phuong_thuc',
    label: 'Phương thức chuyển giao',
    type: 'textarea',
    section: 'Nội dung chi tiết',
    required: true,
    description: 'Cách thức thực hiện chuyển giao',
  },
  {
    key: 'hinh_thuc',
    label: 'Hình thức chuyển giao',
    type: 'text',
    section: 'Nội dung chi tiết',
    required: true,
    description: 'Ví dụ: Chuyển giao công nghệ độc lập',
  },
  {
    key: 'quyen_chuyen_giao',
    label: 'Quyền chuyển giao cụ thể',
    type: 'textarea',
    section: 'Nội dung chi tiết',
    required: true,
    description: 'Quyền sử dụng/sở hữu đối với sản phẩm chuyển giao',
  },
  {
    key: 'thoi_gian',
    label: 'Thời gian chuyển giao (dự kiến)',
    type: 'text',
    section: 'Thời gian, Địa điểm & Kinh phí',
    required: true,
    description: 'Thời gian dự kiến triển khai',
  },
  {
    key: 'dia_diem',
    label: 'Địa điểm chuyển giao',
    type: 'text',
    section: 'Thời gian, Địa điểm & Kinh phí',
    required: true,
    description: 'Địa điểm tổ chức chuyển giao',
  },
  {
    key: 'thanh_phan',
    label: 'Thành phần tham dự',
    type: 'textarea',
    section: 'Thời gian, Địa điểm & Kinh phí',
    required: false,
    description: 'Danh sách thành phần tham dự dự kiến',
  },
  {
    key: 'kinh_phi',
    label: 'Kinh phí tổ chức',
    type: 'textarea',
    section: 'Thời gian, Địa điểm & Kinh phí',
    required: false,
    description: 'Nguồn kinh phí và dự toán chi phí',
  },
  {
    key: 'noi_nhan_don_vi',
    label: 'Nơi nhận đơn vị',
    type: 'text',
    section: 'Thông tin chung',
    autoDerived: true,
    description: 'Tự động sinh "Như kính gửi ({ten_don_vi})"',
  },
];

const STANDARD_VAR_MAP = new Map(STANDARD_TEMPLATE_VARIABLES.map((v) => [v.key, v]));

export function getStandardVariable(key: string): StandardVariableDef | undefined {
  return STANDARD_VAR_MAP.get(key);
}

export function isDynamicTemplate(tmpl?: Partial<DocumentTemplate> | null): boolean {
  if (!tmpl) return false;
  const fileName = String(tmpl.fileName || (tmpl as any).file_name || '');
  const id = String(tmpl.id || '');
  return fileName.startsWith('/uploads/templates/') || id.startsWith('tmpl-custom-');
}

/**
 * Chuyển danh sách tên biến quét từ file .docx thành danh sách TemplateField gợi ý sẵn:
 * - Gộp ngay/thang/nam thành 1 trường document_date (type: 'date')
 * - Gộp don_vi_uppercase/ten_don_vi/noi_nhan_don_vi thành 1 trường department
 * - Giữ nguyên các biến mới để Admin chỉ việc gõ nhãn tiếng Việt!
 */
export function buildSuggestedFieldsFromVariables(variables: string[]): Array<TemplateField & { isNewVar?: boolean }> {
  const fields: Array<TemplateField & { isNewVar?: boolean }> = [];
  const addedKeys = new Set<string>();
  let order = 1;

  const hasDateVars = variables.some((v) => v === 'ngay' || v === 'thang' || v === 'nam');
  const hasDeptVars = variables.some((v) => v === 'don_vi_uppercase' || v === 'ten_don_vi' || v === 'noi_nhan_don_vi');

  if (hasDeptVars) {
    addedKeys.add('department');
    fields.push({
      id: `f-dyn-department`,
      name: 'department',
      label: 'Đơn vị / Khoa / Bộ môn trình',
      type: 'select',
      required: true,
      wordPlaceholder: '{don_vi_uppercase}',
      section: 'Thông tin chung',
      order: order++,
      isNewVar: false,
    });
  }

  if (hasDateVars) {
    addedKeys.add('document_date');
    fields.push({
      id: `f-dyn-document-date`,
      name: 'document_date',
      label: 'Ngày tháng năm (biểu ngữ)',
      type: 'date',
      required: true,
      wordPlaceholder: '{ngay}/{thang}/{nam}',
      section: 'Thông tin chung',
      order: order++,
      isNewVar: false,
    });
  }

  for (const key of variables) {
    if (['ngay', 'thang', 'nam', 'don_vi_uppercase', 'ten_don_vi', 'noi_nhan_don_vi'].includes(key)) {
      continue;
    }
    if (addedKeys.has(key)) continue;
    addedKeys.add(key);

    const std = getStandardVariable(key);
    if (std) {
      fields.push({
        id: `f-dyn-${key}`,
        name: key,
        label: std.label,
        type: std.type,
        required: std.required ?? true,
        placeholder: std.placeholder,
        wordPlaceholder: `{${key}}`,
        section: std.section,
        order: order++,
        isNewVar: false,
      });
    } else {
      const prettyLabel = key
        .replace(/_/g, ' ')
        .replace(/^\w/, (c) => c.toUpperCase());
      fields.push({
        id: `f-dyn-${key}`,
        name: key,
        label: prettyLabel,
        type: 'text',
        required: true,
        placeholder: `Nhập ${prettyLabel.toLowerCase()}...`,
        wordPlaceholder: `{${key}}`,
        section: 'Thông tin bổ sung',
        order: order++,
        isNewVar: true,
      });
    }
  }

  return fields;
}

/**
 * Chuyển nhãn tiếng Việt thân thiện (VD: "Mã hợp đồng", "Đơn vị phối hợp")
 * thành tên biến kỹ thuật hợp lệ ("ma_hop_dong", "don_vi_phoi_hop") cho Docxtemplater.
 */
export function vietnameseLabelToVariableKey(label: string, existingKeys?: Set<string>): string {
  const base = String(label || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'truong_moi';

  if (!existingKeys || !existingKeys.has(base)) return base;
  let counter = 2;
  while (existingKeys.has(`${base}_${counter}`)) {
    counter += 1;
  }
  return `${base}_${counter}`;
}

/**
 * Tự động gợi ý tên ô điền tiếng Việt từ ngữ cảnh đứng trước đoạn cô vừa tô đỏ.
 * Ví dụ: dòng "1. Họ và tên giảng viên: .........." -> gợi ý "Họ và tên giảng viên".
 */
export function guessLabelFromContext(
  paragraphText: string,
  selectionStart: number,
  selectedText: string
): string {
  const before = paragraphText.slice(0, selectionStart).trim();
  if (before) {
    const afterLastPunct = before.split(/[;.\n]/).pop() || before;
    const cleaned = afterLastPunct
      .replace(/^[\dIVX]+\.\s*/i, '')
      .replace(/^[-+*•]\s*/, '')
      .replace(/^[a-z]\)\s*/i, '')
      .replace(/[:：]+$/, '')
      .trim();
    if (cleaned.length >= 2 && cleaned.length <= 60) {
      return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    }
  }
  const trimmedSel = selectedText.trim();
  if (trimmedSel && !/^[.…_\-\s]+$/.test(trimmedSel) && trimmedSel.length <= 50) {
    return trimmedSel;
  }
  return '';
}

/**
 * Các ô thông dụng gợi ý 1 chạm cho Admin (gồm Hồ sơ cá nhân + các mục từ biểu mẫu chuẩn 1a-2d).
 */
export const QUICK_FILL_PRESETS: Array<{
  key: string;
  label: string;
  type: TemplateField['type'];
  section: string;
  group: 'profile' | 'standard';
}> = [
  // Nhóm 1: Thông tin chung & Hồ sơ cá nhân
  { key: 'ho_ten', label: 'Họ và tên giảng viên', type: 'text', section: 'Thông tin chung', group: 'profile' },
  { key: 'don_vi_uppercase', label: 'Đơn vị / Khoa (tên đầy đủ, in hoa)', type: 'text', section: 'Thông tin chung', group: 'profile' },
  { key: 'ten_don_vi', label: 'Tên viết tắt đơn vị (VD: KCNTT, KY)', type: 'text', section: 'Thông tin chung', group: 'profile' },
  { key: 'truong_don_vi', label: 'Trưởng đơn vị', type: 'text', section: 'Thông tin chung', group: 'profile' },
  { key: 'chuc_danh', label: 'Chức danh / Học vị', type: 'text', section: 'Thông tin chung', group: 'profile' },
  { key: 'dien_thoai', label: 'Số điện thoại', type: 'tel', section: 'Thông tin chung', group: 'profile' },
  { key: 'email', label: 'Email công vụ', type: 'email', section: 'Thông tin chung', group: 'profile' },
  { key: 'so_hieu', label: 'Số văn bản / Số biên bản (VD: 05)', type: 'text', section: 'Thông tin chung', group: 'profile' },
  { key: 'ngay', label: 'Ngày (VD: 03)', type: 'text', section: 'Thông tin chung', group: 'profile' },
  { key: 'thang', label: 'Tháng (VD: 12)', type: 'text', section: 'Thông tin chung', group: 'profile' },
  { key: 'nam', label: 'Năm (VD: 2026)', type: 'text', section: 'Thông tin chung', group: 'profile' },
  { key: 'document_date', label: 'Ngày tháng năm (chọn lịch)', type: 'date', section: 'Thông tin chung', group: 'profile' },

  // Nhóm 2: Các mục quen thuộc từ biểu mẫu 1a/2a, 1b/2b, 1c/2c, 1d/2d
  { key: 'ten_de_tai', label: 'Tên đề tài / Sản phẩm', type: 'textarea', section: 'Nội dung chính', group: 'standard' },
  { key: 'muc_dich', label: 'Mục đích chuyển giao', type: 'textarea', section: 'Nội dung chi tiết', group: 'standard' },
  { key: 'nhu_cau_tiep_nhan', label: 'Nhu cầu đơn vị tiếp nhận', type: 'textarea', section: 'Nội dung chi tiết', group: 'standard' },
  { key: 'dap_ung_thuc_hien', label: 'Đáp ứng thực hiện', type: 'textarea', section: 'Nội dung chi tiết', group: 'standard' },
  { key: 'muc_tieu', label: 'Mục tiêu chuyển giao', type: 'textarea', section: 'Nội dung chi tiết', group: 'standard' },
  { key: 'doi_tuong', label: 'Đối tượng chuyển giao', type: 'textarea', section: 'Nội dung chi tiết', group: 'standard' },
  { key: 'phuong_thuc', label: 'Phương thức chuyển giao', type: 'textarea', section: 'Nội dung chi tiết', group: 'standard' },
  { key: 'hinh_thuc', label: 'Hình thức chuyển giao', type: 'text', section: 'Nội dung chi tiết', group: 'standard' },
  { key: 'quyen_chuyen_giao', label: 'Quyền chuyển giao', type: 'textarea', section: 'Nội dung chi tiết', group: 'standard' },
  { key: 'nhom_tac_gia', label: 'Nhóm tác giả', type: 'textarea', section: 'Nội dung chi tiết', group: 'standard' },
  { key: 'loai_hinh_san_pham', label: 'Loại hình sản phẩm', type: 'text', section: 'Nội dung chi tiết', group: 'standard' },
  { key: 'ben_nhan_chuyen_giao', label: 'Bên nhận chuyển giao', type: 'text', section: 'Nội dung chi tiết', group: 'standard' },
  { key: 'thoi_gian', label: 'Thời gian chuyển giao', type: 'text', section: 'Thời gian, Địa điểm & Kinh phí', group: 'standard' },
  { key: 'dia_diem', label: 'Địa điểm chuyển giao', type: 'text', section: 'Thời gian, Địa điểm & Kinh phí', group: 'standard' },
  { key: 'thanh_phan', label: 'Thành phần tham dự', type: 'textarea', section: 'Thời gian, Địa điểm & Kinh phí', group: 'standard' },
  { key: 'kinh_phi', label: 'Kinh phí thực hiện', type: 'textarea', section: 'Thời gian, Địa điểm & Kinh phí', group: 'standard' },
  { key: 'noi_nhan_don_vi', label: 'Nơi nhận', type: 'text', section: 'Thông tin chung', group: 'standard' },
];
