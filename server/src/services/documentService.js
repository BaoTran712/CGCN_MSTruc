import { config } from '../utils/config.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { officialTemplate } from '../utils/templateIdentity.js';
import { additionalTemplateData } from '../../../additionalTemplateData.js';
import { templateRepository } from '../repositories/templateRepository.js';
import { formatDecree30Month as sharedFormatDecree30Month, formatDecree30Day } from '../../../shared/decree30Formatters.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TEMPLATES_DIR = path.resolve(__dirname, '../../../docs/templates');
const UPLOADS_DOCX_DIR = path.join(config.uploadDir,'docx');
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function ensureUploadDir() {
  if (!fs.existsSync(UPLOADS_DOCX_DIR)) {
    fs.mkdirSync(UPLOADS_DOCX_DIR, { recursive: true });
  }
}

/**
 * Tìm file template chuẩn tương ứng (Mẫu 1a hoặc Mẫu 2a)
 * Chỉ chấp nhận file chuẩn ECMA-376 .docx (ZIP magic 50 4B 03 04), tuyệt đối không dùng .doc nhị phân
 */
export function findTemplateFile(templateId = '') {
  const official = officialTemplate(templateId);
  if (official && !official.key.endsWith('a')) {
    const filePath = path.resolve(__dirname, '../../templates', official.fileName);
    if (!fs.existsSync(filePath) || fs.readFileSync(filePath).subarray(0, 4).toString('hex') !== '504b0304') {
      throw new Error(`Không tìm thấy file mẫu Word: ${official.code}`);
    }
    return { filePath, is1a: official.key.startsWith('1') };
  }
  // 1. Kiểm tra trực tiếp nếu templateId là đường dẫn file .docx tồn tại
  if (typeof templateId === 'string' && templateId.endsWith('.docx') && fs.existsSync(templateId)) {
    try {
      const magic = fs.readFileSync(templateId).slice(0, 4).toString('hex');
      if (magic === '504b0304') {
        const is1aDirect =
          templateId.includes('1a') ||
          templateId.toLowerCase().includes('tt') ||
          templateId.toLowerCase().includes('tri-thuc');
        return { filePath: templateId, is1a: is1aDirect };
      }
    } catch {}
  }

  const is2aExplicit =
    String(templateId).includes('2a') ||
    String(templateId).toLowerCase().includes('kh') ||
    String(templateId).toLowerCase().includes('ke-hoach') ||
    String(templateId).toLowerCase().includes('ke hoach');

  const is1a = !is2aExplicit && (
    String(templateId).includes('1a') ||
    String(templateId).toLowerCase().includes('tt') ||
    String(templateId).toLowerCase().includes('tri-thuc')
  );

  const candidates = is1a
    ? [
        path.join(TEMPLATES_DIR, 'mau_1a_chuan.docx'),
        path.join(TEMPLATES_DIR, 'Mẫu 1a-TT.CGCN- Tờ trình CG Tri thức.docx'),
        path.resolve(__dirname, '../../templates/mau_1a_chuan.docx'),
        path.resolve(__dirname, '../../../CGCN_MSTruc/docs/templates/Mẫu 1a-TT.CGCN- Tờ trình CG Tri thức.docx'),
      ]
    : [
        path.join(TEMPLATES_DIR, 'mau_2a_chuan.docx'),
        path.join(TEMPLATES_DIR, 'Mẫu 2a-KH.CGCN -Ke hoach CGCN - Trong trường.docx'),
        path.resolve(__dirname, '../../templates/mau_2a_chuan.docx'),
        path.resolve(__dirname, '../../../CGCN_MSTruc/docs/templates/Mẫu 2a-KH.CGCN -Ke hoach CGCN - Trong trường.docx'),
      ];

  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const magic = fs.readFileSync(p).slice(0, 4).toString('hex');
      if (magic === '504b0304') {
        return { filePath: p, is1a };
      }
    }
  }

  throw new Error(`Không tìm thấy file mẫu biểu Word (.docx ECMA-376) cho templateId: ${templateId}`);
}

/**
 * Step 3.1 & 3.2: Chuẩn hóa chuỗi, chuyển null/undefined -> "", chuẩn hóa \r\n -> \n, xóa thẻ HTML
 */

export function formatAuthorsGroupText(rawInput, fallbackName = '') {
  if (!rawInput && !fallbackName) return '';
  if (Array.isArray(rawInput)) {
    const valid = rawInput.filter((r) => r && (r.ho_ten || r.name));
    if (valid.length > 0) {
      return valid
        .map((r, idx) => {
          const name = String(r.ho_ten || r.name || '').trim();
          const unit = String(r.chuc_vu || r.don_vi || r.unit || '').trim();
          const role = String(r.vai_tro || r.role || '').trim();
          const parts = [name, unit, role].filter(Boolean);
          const punct = idx === valid.length - 1 ? '.' : ';';
          return `${idx + 1}. ${parts.join(' – ').replace(/[;.,]+$/, '')}${punct}`;
        })
        .join('\n');
    }
  }
  const str = normalizeMultiline(rawInput || fallbackName);
  const lines = str
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';

  return lines
    .map((line, idx) => {
      const stt = idx + 1;
      let clean = line.replace(/^\d+\.\s*/, '').replace(/[;.,]+$/, '').trim();
      // Chuyển đổi định dạng cũ "TS. Nguyễn Văn Nam (Chủ nhiệm, Khoa CNTT)" -> "TS. Nguyễn Văn Nam – Giảng viên Khoa CNTT – Tác giả chính..."
      const parenMatch = clean.match(/^(.*?)\s*\(([^)]+)\)$/);
      if (parenMatch) {
        const personName = parenMatch[1].trim();
        const inside = parenMatch[2].split(',').map((s) => s.trim()).filter(Boolean);
        const rawRole = inside[0] || 'Thành viên';
        const rawUnit = inside.slice(1).join(', ') || 'Trường ĐHYD Cần Thơ';
        const stdRole = /chủ nhiệm|tác giả chính/i.test(rawRole)
          ? 'Tác giả chính, chủ trì xây dựng nội dung và triển khai chuyển giao kỹ thuật'
          : /đồng nghiên cứu|thành viên/i.test(rawRole)
          ? 'Thành viên'
          : rawRole;
        clean = `${personName} – ${rawUnit} – ${stdRole}`;
      } else {
        clean = clean.replace(/\s+-\s+/g, ' – ');
      }
      const punct = idx === lines.length - 1 ? '.' : ';';
      return `${stt}. ${clean}${punct}`;
    })
    .join('\n');
}

export function normalizeMultiline(str) {
  if (str === null || str === undefined) return '';
  if (typeof str !== 'string') return String(str);
  return str
    .replace(/\r\n?/g, '\n')
    .replace(/<[^>]*>/g, '');
}

/**
 * Đệ quy làm sạch toàn bộ payload JSON:
 * - Chuyển mọi giá trị null / undefined thành ""
 * - Chuẩn hóa xuống dòng \r\n | \r -> \n và loại bỏ thẻ HTML vô tình lọt vào
 */
export function sanitizePayload(input) {
  if (input === null || input === undefined) return '';
  if (typeof input === 'string') return normalizeMultiline(input);
  if (typeof input === 'number' || typeof input === 'boolean') return input;
  if (Array.isArray(input)) {
    return input.map((item) => sanitizePayload(item));
  }
  if (typeof input === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(input)) {
      out[k] = sanitizePayload(v);
    }
    return out;
  }
  return '';
}

/**
 * Step 3.3: Xử lý Số văn bản hành chính: Số: {so_hieu}/KH-{ten_don_vi} hoặc {so_hieu}/TTr-{ten_don_vi}
 * Nếu so_hieu trống, mặc định là "      " (6 khoảng trắng) để chừa chỗ ghi số khi in.
 */
export function formatDocumentNumber(rawNumber, soHieuInput, docType = 'KH', unitAbbr = 'ĐV') {
  const cleanUnit = normalizeMultiline(unitAbbr).trim() || 'ĐV';
  const explicitSoHieu = normalizeMultiline(soHieuInput).trim();
  const raw = normalizeMultiline(rawNumber).trim();

  const padSingleDigit = (val) => (/^\d$/.test(val) ? val.padStart(2, '0') : val);

  if (raw) {
    if (raw.includes('/')) {
      const idx = raw.indexOf('/');
      const left = raw.slice(0, idx).replace(/^\.+$/, '').trim();
      const right = raw.slice(idx + 1).trim();
      const finalLeft = padSingleDigit(left || explicitSoHieu) || '      ';
      return {
        so_hieu: finalLeft,
        ten_don_vi: cleanUnit,
        formatted: `${finalLeft}/${right || `${docType}-${cleanUnit}`}`,
      };
    }
    const cleanNum = padSingleDigit(raw.replace(/^\.+$/, '').trim() || explicitSoHieu) || '      ';
    return {
      so_hieu: cleanNum,
      ten_don_vi: cleanUnit,
      formatted: `${cleanNum}/${docType}-${cleanUnit}`,
    };
  }

  const finalSoHieu = padSingleDigit(explicitSoHieu.replace(/^\.+$/, '').trim()) || '      ';
  return {
    so_hieu: finalSoHieu,
    ten_don_vi: cleanUnit,
    formatted: `${finalSoHieu}/${docType}-${cleanUnit}`,
  };
}

/**
 * Step 3.4: Adapter gom mảng nhân sự thành 2 cột trên mỗi hàng (8.1, 8.2, 8.3, 9.1, 9.2)
 * Tự động đánh số stt (1, 2, 3...) và áp dụng Empty Table Safeguard nếu mảng rỗng.
 */
export function pairTwoColumns(input) {
  if (!input || (Array.isArray(input) && input.length === 0) || (typeof input === 'string' && !input.trim())) {
    return [{ stt: '', col1: '', col2: '' }];
  }

  if (Array.isArray(input)) {
    const valid = input.filter((item) => {
      if (item === null || item === undefined) return false;
      if (typeof item === 'string') return item.trim().length > 0;
      if (typeof item === 'object') {
        return Object.values(item).some((v) => v !== null && v !== undefined && String(v).trim() !== '');
      }
      return String(item).trim().length > 0;
    });

    if (valid.length === 0) {
      return [{ stt: '', col1: '', col2: '' }];
    }

    // Nếu phần tử đã có cấu trúc { col1, col2 }
    if (typeof valid[0] === 'object' && ('col1' in valid[0] || 'col2' in valid[0])) {
      const needsReparse = valid.some(
        (r) => !String(r.col2 || '').trim() && /[;-–|]/.test(String(r.col1 || ''))
      );
      if (needsReparse) {
        const lines = valid.map((r) =>
          String(r.col2 || '').trim() ? `${r.col1} - ${r.col2}` : String(r.col1 || '')
        );
        return parseStringLinesToTwoColumns(lines);
      }
      return valid.map((r, idx) => ({
        stt: r.stt !== undefined && r.stt !== '' ? r.stt : idx + 1,
        col1: normalizeMultiline(r.col1 || ''),
        col2: normalizeMultiline(r.col2 || ''),
      }));
    }

    // Nếu phần tử có cấu trúc { ho_ten/name, chuc_vu/role/don_vi }
    if (
      typeof valid[0] === 'object' &&
      ('ho_ten' in valid[0] || 'name' in valid[0] || 'chuc_vu' in valid[0] || 'role' in valid[0])
    ) {
      return valid.map((r, idx) => {
        const rawName = normalizeMultiline(r.ho_ten || r.name || '').trim();
        const rawRole = normalizeMultiline(r.chuc_vu || r.role || r.don_vi || '').trim();
        const stt = idx + 1;
        const numberedName = rawName ? (/^\d+\./.test(rawName) ? rawName : `${stt}. ${rawName}`) : '';
        return {
          stt,
          col1: numberedName,
          col2: rawRole,
        };
      });
    }

    // Mảng chuỗi
    const strItems = valid.map((item) => normalizeMultiline(String(item)).trim()).filter(Boolean);
    return parseStringLinesToTwoColumns(strItems);
  }

    if (typeof input === 'string') {
    const lines = normalizeMultiline(input)
      .split(/[\n;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      return [{ stt: '', col1: '', col2: '' }];
    }
    return parseStringLinesToTwoColumns(lines);
  }

  return [{ stt: '', col1: '', col2: '' }];
}

function parseStringLinesToTwoColumns(rawLines) {
  const lines = rawLines
    .flatMap((l) => String(l).split(/[\n;]+/))
    .map((s) => s.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return [{ stt: '', col1: '', col2: '' }];
  }

  return lines.map((line, idx) => {
    const stt = idx + 1;
    const cleanLine = line.replace(/^\d+\.\s*/, '').trim();
    const match = cleanLine.match(/^(.*?)(?:\s+[-–|]\s+|\s*:\s+)(.+)$/);
    if (match) {
      const left = match[1].trim();
      const right = match[2].trim();
      return { stt, col1: `${stt}. ${left}`, col2: right };
    }
    // Fallback cho dữ liệu cũ chưa có dấu gạch ngang phân tách chức vụ/vai trò
    let inferredRole = '';
    if (/Ban Giám Hiệu/i.test(cleanLine)) inferredRole = 'Chủ tọa';
    else if (/Ban Chủ nhiệm Khoa|Trưởng Khoa|Lãnh đạo Khoa/i.test(cleanLine)) inferredRole = 'Đồng Chủ tọa';
    else if (/Chủ nhiệm đề tài/i.test(cleanLine)) inferredRole = 'Báo cáo viên chính';
    else if (/Báo cáo viên/i.test(cleanLine)) inferredRole = 'Báo cáo viên';
    else if (/Nhóm tác giả|Thành viên/i.test(cleanLine)) inferredRole = 'Thành viên thực hiện';
    return { stt, col1: `${stt}. ${cleanLine}`, col2: inferredRole };
  });
}

/**
 * Phân loại rủi ro dựa trên giá trị R = P * S (thang 1 - 25)
 */
export function getRiskLevel(r) {
  const val = Number(r);
  if (val <= 4) return 'Thấp';
  if (val <= 9) return 'Trung bình';
  if (val <= 15) return 'Cao';
  return 'Rất cao';
}

/**
 * Adapter bảng đánh giá rủi ro 10.1:
 * - Tự động đánh số stt (1, 2, 3...)
 * - Tự động tính r = Number(p) * Number(s) nếu có p và s
 * - Empty Table Safeguard: nếu mảng rỗng, trả về 1 hàng trống giữ nguyên độ rộng cột
 */
export function adaptRiskTable(risks) {
  if (Array.isArray(risks)) {
    if (risks.length === 0) {
      return [{ stt: '', yeu_to_rui_ro: '', p: '', s: '', r: '', phan_loai: '' }];
    }
    return risks.map((item, idx) => {
      if (!item || typeof item !== 'object') {
        return { stt: idx + 1, yeu_to_rui_ro: normalizeMultiline(item), p: '', s: '', r: '', phan_loai: '' };
      }
      const yeuTo = normalizeMultiline(item.yeu_to_rui_ro ?? item.risk_factor ?? item.cong_viec ?? item.name ?? '');
      const rawP = item.p ?? item.probability ?? '';
      const rawS = item.s ?? item.severity ?? '';
      const hasPS = rawP !== '' && rawP !== null && rawP !== undefined && rawS !== '' && rawS !== null && rawS !== undefined;
      const p = hasPS ? Number(rawP) : normalizeMultiline(rawP);
      const s = hasPS ? Number(rawS) : normalizeMultiline(rawS);
      const r =
        item.r !== undefined && item.r !== null && item.r !== ''
          ? Number(item.r)
          : hasPS
            ? Number(p) * Number(s)
            : '';
      const phan_loai = normalizeMultiline(
        item.phan_loai || item.risk_level || (r !== '' && !Number.isNaN(Number(r)) ? getRiskLevel(Number(r)) : '')
      );
      const isAllBlank = !yeuTo && p === '' && s === '' && r === '' && !phan_loai;
      return {
        stt: isAllBlank ? (item.stt ?? '') : (item.stt || idx + 1),
        yeu_to_rui_ro: yeuTo,
        p,
        s,
        r,
        phan_loai,
      };
    });
  }

  if (typeof risks === 'string' && risks.trim()) {
    const lines = normalizeMultiline(risks).split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length > 0) {
      return lines.map((line, idx) => ({
        stt: idx + 1,
        yeu_to_rui_ro: line,
        p: 2,
        s: 2,
        r: 4,
        phan_loai: 'Thấp',
      }));
    }
  }

  return [{ stt: '', yeu_to_rui_ro: '', p: '', s: '', r: '', phan_loai: '' }];
}

/**
 * Adapter bảng biện pháp kiểm soát rủi ro 10.2
 * - Tự động đánh số stt (1, 2, 3...)
 * - Empty Table Safeguard: nếu mảng rỗng, trả về 1 hàng trống giữ nguyên độ rộng cột
 */
export function adaptRiskControlTable(controls) {
  if (Array.isArray(controls)) {
    if (controls.length === 0) {
      return [
        {
          stt: '',
          yeu_to_rui_ro: '',
          bien_phap: '',
          don_vi_phu_trach: '',
          don_vi_phoi_hop: '',
          thoi_gian: '',
          san_pham: '',
        },
      ];
    }
    return controls.map((item, idx) => {
      if (!item || typeof item !== 'object') {
        return {
          stt: idx + 1,
          yeu_to_rui_ro: '',
          bien_phap: normalizeMultiline(item),
          don_vi_phu_trach: '',
          don_vi_phoi_hop: '',
          thoi_gian: '',
          san_pham: '',
        };
      }
      const yeu_to_rui_ro = normalizeMultiline(item.yeu_to_rui_ro ?? item.risk_factor ?? '');
      const bien_phap = normalizeMultiline(item.bien_phap ?? item.control_measure ?? '');
      const don_vi_phu_trach = normalizeMultiline(item.don_vi_phu_trach ?? item.responsible_unit ?? '');
      const don_vi_phoi_hop = normalizeMultiline(item.don_vi_phoi_hop ?? item.cooperating_unit ?? '');
      const thoi_gian = normalizeMultiline(item.thoi_gian ?? item.time ?? '');
      const san_pham = normalizeMultiline(item.san_pham ?? item.output ?? '');
      const isAllBlank =
        !yeu_to_rui_ro && !bien_phap && !don_vi_phu_trach && !don_vi_phoi_hop && !thoi_gian && !san_pham;

      return {
        stt: isAllBlank ? (item.stt ?? '') : (item.stt || idx + 1),
        yeu_to_rui_ro,
        bien_phap,
        don_vi_phu_trach,
        don_vi_phoi_hop,
        thoi_gian,
        san_pham,
      };
    });
  }

  if (typeof controls === 'string' && controls.trim()) {
    const lines = normalizeMultiline(controls).split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length > 0) {
      return lines.map((line, idx) => ({
        stt: idx + 1,
        yeu_to_rui_ro: '',
        bien_phap: line,
        don_vi_phu_trach: '',
        don_vi_phoi_hop: '',
        thoi_gian: '',
        san_pham: '',
      }));
    }
  }

  return [
    {
      stt: '',
      yeu_to_rui_ro: '',
      bien_phap: '',
      don_vi_phu_trach: '',
      don_vi_phoi_hop: '',
      thoi_gian: '',
      san_pham: '',
    },
  ];
}

/**
 * Adapter chương trình chi tiết hội thảo 9.3
 * - Tự động đánh số stt (1, 2, 3...)
 * - Empty Table Safeguard: nếu mảng rỗng, trả về 1 hàng trống giữ nguyên độ rộng cột
 */
function parseScheduleLine(line, idx) {
  if (line.includes('|')) {
    const parts = line.split('|').map((s) => s.trim());
    return {
      stt: idx + 1,
      thoi_gian: parts[0] || '',
      noi_dung: parts[1] || '',
      thanh_phan: parts[2] || 'Đại biểu tham dự',
    };
  }
  const colonIdx = line.indexOf(':');
  if (colonIdx > 0 && colonIdx <= 25) {
    const timePart = line.slice(0, colonIdx).trim();
    const rest = line.slice(colonIdx + 1).trim();
    const dashMatch = rest.match(/^(.*?)\s+[-–]\s+(.+)$/);
    return {
      stt: idx + 1,
      thoi_gian: timePart,
      noi_dung: dashMatch ? dashMatch[1].trim() : rest,
      thanh_phan: dashMatch ? dashMatch[2].trim() : 'Ban Tổ chức và đại biểu',
    };
  }
  return {
    stt: idx + 1,
    thoi_gian: 'Theo chương trình',
    noi_dung: line,
    thanh_phan: 'Ban Tổ chức và đại biểu',
  };
}

export function adaptWorkshopSchedule(schedule) {
  if (Array.isArray(schedule)) {
    if (schedule.length === 0) {
      return [{ stt: '', thoi_gian: '', noi_dung: '', thanh_phan: '' }];
    }
    return schedule.map((item, idx) => {
      if (!item || typeof item !== 'object') {
        return parseScheduleLine(normalizeMultiline(item), idx);
      }
      const thoi_gian = normalizeMultiline(item.thoi_gian ?? item.time ?? '');
      const noi_dung = normalizeMultiline(item.noi_dung ?? item.content ?? '');
      const thanh_phan = normalizeMultiline(item.thanh_phan ?? item.attendees ?? '');
      if (!thoi_gian && noi_dung && (noi_dung.includes('|') || (noi_dung.indexOf(':') > 0 && noi_dung.indexOf(':') <= 25))) {
        const parsed = parseScheduleLine(noi_dung, idx);
        return {
          stt: item.stt || idx + 1,
          thoi_gian: parsed.thoi_gian,
          noi_dung: parsed.noi_dung,
          thanh_phan: thanh_phan || parsed.thanh_phan,
        };
      }
      const isAllBlank = !thoi_gian && !noi_dung && !thanh_phan;
      return {
        stt: isAllBlank ? (item.stt ?? '') : (item.stt || idx + 1),
        thoi_gian,
        noi_dung: noi_dung.replace(/^\d{1,2}[h:]\d{0,2}\s*[-–]\s*\d{1,2}[h:]\d{0,2}\s*:\s*/i, ''),
        thanh_phan: thanh_phan || (noi_dung ? 'Ban Tổ chức và đại biểu' : ''),
      };
    });
  }

  if (typeof schedule === 'string' && schedule.trim()) {
    const lines = normalizeMultiline(schedule).split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length > 0) {
      return lines.map((line, idx) => parseScheduleLine(line, idx));
    }
  }

  return [{ stt: '', thoi_gian: '', noi_dung: '', thanh_phan: '' }];
}

function parseAssignmentLine(line, idx) {
  const cleanLine = line.replace(/^\d+\.\s*/, '').trim();
  if (cleanLine.includes('|')) {
    const parts = cleanLine.split('|').map((s) => s.trim());
    return {
      stt: idx + 1,
      noi_dung: parts[0] || '',
      phu_trach: parts[1] || 'Ban Tổ chức',
    };
  }
  const dashMatch = cleanLine.match(/^(.*?)\s+[-–]\s+(.+)$/);
  if (dashMatch) {
    return {
      stt: idx + 1,
      noi_dung: dashMatch[1].trim(),
      phu_trach: dashMatch[2].trim(),
    };
  }
  return {
    stt: idx + 1,
    noi_dung: cleanLine,
    phu_trach: 'Nhóm tác giả & Ban Tổ chức',
  };
}

/**
 * Adapter phân công nhiệm vụ tổ chức 9.4
 * - Tự động đánh số stt (1, 2, 3...)
 * - Empty Table Safeguard: nếu mảng rỗng, trả về 1 hàng trống giữ nguyên độ rộng cột
 */
export function adaptWorkshopAssignment(assignments) {
  if (Array.isArray(assignments)) {
    if (assignments.length === 0) {
      return [{ stt: '', noi_dung: '', phu_trach: '' }];
    }
    return assignments.map((item, idx) => {
      if (!item || typeof item !== 'object') {
        return parseAssignmentLine(normalizeMultiline(item), idx);
      }
      const noi_dung = normalizeMultiline(item.noi_dung ?? item.task ?? item.cong_viec ?? '');
      const phu_trach = normalizeMultiline(item.phu_trach ?? item.person ?? '');
      if (!phu_trach && noi_dung && (noi_dung.includes('|') || /\s+[-–]\s+/.test(noi_dung))) {
        return parseAssignmentLine(noi_dung, idx);
      }
      const isAllBlank = !noi_dung && !phu_trach;
      return {
        stt: isAllBlank ? (item.stt ?? '') : (item.stt || idx + 1),
        noi_dung: noi_dung.replace(/^\d+\.\s*/, ''),
        phu_trach: phu_trach || (noi_dung ? 'Nhóm tác giả & Ban Tổ chức' : ''),
      };
    });
  }

  if (typeof assignments === 'string' && assignments.trim()) {
    const lines = normalizeMultiline(assignments).split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length > 0) {
      return lines.map((line, idx) => parseAssignmentLine(line, idx));
    }
  }

  return [{ stt: '', noi_dung: '', phu_trach: '' }];
}

function getDirectChildren(parent, tagName) {
  const result = [];
  if (!parent || !parent.childNodes) return result;
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i];
    if (child.nodeType === 1 && (!tagName || child.tagName === tagName)) {
      result.push(child);
    }
  }
  return result;
}

/**
 * Step 4: OpenXML Post-Processing Dimension Lock (The "Anti-Skew" Layer)
 * 1. Lock All Table Widths & Column Grids:
 *    - Ensure every <w:tblPr> contains <w:tblLayout w:type="fixed"/> (overwriting autofit if present).
 *    - Verify <w:tblGrid> and its <w:gridCol w:w="..."/> children match the template dxa measurements,
 *      and ensure every <w:tcPr> inside every row retains its explicit <w:tcW w:w="..." w:type="dxa"/>.
 * 2. Enforce Flexible Row Heights & Prevent Row Splitting:
 *    - Ensure every <w:trPr> contains <w:cantSplit/>.
 *    - If <w:trHeight> is present in any data table row, set w:hRule="atLeast" (never exact).
 * 3. Protect Signature Blocks from Page Breaks:
 *    - Locate the bottom signature tables ("Trưởng đơn vị nhận", "Trưởng đơn vị", "Phòng KH&CN", "HIỆU TRƯỞNG").
 *    - Inject <w:cantSplit/> into every <w:trPr> and <w:keepNext/> + <w:keepLines/> into <w:pPr>
 *      of the rows in these signature tables so signature titles and their 4+4=8 blank signing rows
 *      are never separated across a page break.
 * 4. Leave <w:sectPr> (<w:pgSz>, <w:pgMar>) 100% untouched byte-for-byte.
 */
const MAX_CONTENT_DXA = 9355; // A4 11906 - Left 30mm (1701) - Right 15mm (850) theo Phụ lục I NĐ 30/2020/NĐ-CP
const SIG_GRID_6 = [1560, 1559, 1559, 1559, 1559, 1559];
const SIG_RECIPIENTS_DXA = 3929; // 42% of 9355 dxa
const SIG_RECTOR_DXA = 5426; // 58% of 9355 dxa

function cleanSigText(raw) {
  return String(raw || '')
    .replace(/\u00A0/g, ' ')
    .replace(/\t+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

export function stripDuplicateResearchPrefix(input = '') {
  const normalized = String(input ?? '').normalize('NFC').trim();
  if (!normalized) return '';
  return normalized
    .replace(/^(?:(?:đề\s+tài\s+)?nghiên\s+cứu(?:\s*[:–-]\s*|\s+|$))+/gi, '')
    .trim();
}

function formatRecipientLine(raw) {
  const cleaned = cleanSigText(raw);
  if (!cleaned) return '';
  const withoutLeadingDashes = cleaned.replace(/^(?:-\s*)+/, '').trim();
  if (!withoutLeadingDashes) return '';
  const withDash = `- ${withoutLeadingDashes}`;
  return /[;.]$/.test(withDash) ? withDash : `${withDash};`;
}

function resolveRectorRoleLines(rawRole) {
  const normalized = String(rawRole || '')
    .replace(/\u00A0/g, ' ')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!normalized) return ['HIỆU TRƯỞNG'];
  if (normalized.includes('\n')) {
    const lines = normalized.split('\n').map(cleanSigText).filter(Boolean);
    if (lines.length > 0) return lines;
  }
  if (normalized.includes('/')) {
    const parts = normalized.split('/').map(cleanSigText).filter(Boolean);
    if (parts.length > 0) return parts;
  }
  const single = cleanSigText(normalized);
  if (/^KT\./i.test(single) && /PHÓ\s+HIỆU\s+TRƯỞNG/i.test(single)) {
    return ['KT. HIỆU TRƯỞNG', 'PHÓ HIỆU TRƯỞNG'];
  }
  if (/^PHÓ\s+HIỆU\s+TRƯỞNG$/i.test(single)) {
    return ['KT. HIỆU TRƯỞNG', 'PHÓ HIỆU TRƯỞNG'];
  }
  return [single];
}

function createRunElement(domDoc, text, { halfPt = 26, bold = false, italic = false } = {}) {
  const r = domDoc.createElementNS(W_NS, 'w:r');
  const rPr = domDoc.createElementNS(W_NS, 'w:rPr');
  const rFonts = domDoc.createElementNS(W_NS, 'w:rFonts');
  rFonts.setAttribute('w:ascii', 'Times New Roman');
  rFonts.setAttribute('w:hAnsi', 'Times New Roman');
  rFonts.setAttribute('w:cs', 'Times New Roman');
  rFonts.setAttribute('w:eastAsia', 'Times New Roman');
  rPr.appendChild(rFonts);
  if (bold) {
    rPr.appendChild(domDoc.createElementNS(W_NS, 'w:b'));
    rPr.appendChild(domDoc.createElementNS(W_NS, 'w:bCs'));
  }
  if (italic) {
    rPr.appendChild(domDoc.createElementNS(W_NS, 'w:i'));
    rPr.appendChild(domDoc.createElementNS(W_NS, 'w:iCs'));
  }
  const color = domDoc.createElementNS(W_NS, 'w:color');
  color.setAttribute('w:val', '000000');
  rPr.appendChild(color);
  const sz = domDoc.createElementNS(W_NS, 'w:sz');
  sz.setAttribute('w:val', String(halfPt));
  rPr.appendChild(sz);
  const szCs = domDoc.createElementNS(W_NS, 'w:szCs');
  szCs.setAttribute('w:val', String(halfPt));
  rPr.appendChild(szCs);
  r.appendChild(rPr);

  const t = domDoc.createElementNS(W_NS, 'w:t');
  if (text && /^\s|\s$/.test(text)) {
    t.setAttribute('xml:space', 'preserve');
  }
  t.textContent = text;
  r.appendChild(t);
  return r;
}

function createSigParagraph(
  domDoc,
  text,
  { jc = 'center', halfPt = 26, bold = false, italic = false, before = 0, after = 0, line = 252, keepNext = false } = {}
) {
  const p = domDoc.createElementNS(W_NS, 'w:p');
  const pPr = domDoc.createElementNS(W_NS, 'w:pPr');
  if (keepNext) {
    pPr.appendChild(domDoc.createElementNS(W_NS, 'w:keepNext'));
  }
  pPr.appendChild(domDoc.createElementNS(W_NS, 'w:keepLines'));
  const spacing = domDoc.createElementNS(W_NS, 'w:spacing');
  spacing.setAttribute('w:before', String(before));
  spacing.setAttribute('w:after', String(after));
  spacing.setAttribute('w:line', String(line));
  spacing.setAttribute('w:lineRule', 'auto');
  pPr.appendChild(spacing);
  const ind = domDoc.createElementNS(W_NS, 'w:ind');
  ind.setAttribute('w:left', '0');
  ind.setAttribute('w:right', '0');
  ind.setAttribute('w:firstLine', '0');
  pPr.appendChild(ind);
  const jcEl = domDoc.createElementNS(W_NS, 'w:jc');
  jcEl.setAttribute('w:val', jc);
  pPr.appendChild(jcEl);
  p.appendChild(pPr);

  if (text) {
    p.appendChild(createRunElement(domDoc, text, { halfPt, bold, italic }));
  } else {
    const rPr = domDoc.createElementNS(W_NS, 'w:rPr');
    const rFonts = domDoc.createElementNS(W_NS, 'w:rFonts');
    rFonts.setAttribute('w:ascii', 'Times New Roman');
    rFonts.setAttribute('w:hAnsi', 'Times New Roman');
    rFonts.setAttribute('w:cs', 'Times New Roman');
    rFonts.setAttribute('w:eastAsia', 'Times New Roman');
    rPr.appendChild(rFonts);
    const sz = domDoc.createElementNS(W_NS, 'w:sz');
    sz.setAttribute('w:val', String(halfPt));
    rPr.appendChild(sz);
    const szCs = domDoc.createElementNS(W_NS, 'w:szCs');
    szCs.setAttribute('w:val', String(halfPt));
    rPr.appendChild(szCs);
    pPr.appendChild(rPr);
  }
  return p;
}

function createBorderlessTblPr(domDoc, totalW = MAX_CONTENT_DXA, cellMargins = { top: 20, bottom: 20, left: 40, right: 40 }) {
  const tblPr = domDoc.createElementNS(W_NS, 'w:tblPr');
  const tblW = domDoc.createElementNS(W_NS, 'w:tblW');
  tblW.setAttribute('w:w', String(totalW));
  tblW.setAttribute('w:type', 'dxa');
  tblPr.appendChild(tblW);

  const tblInd = domDoc.createElementNS(W_NS, 'w:tblInd');
  tblInd.setAttribute('w:w', '0');
  tblInd.setAttribute('w:type', 'dxa');
  tblPr.appendChild(tblInd);

  const tblBorders = domDoc.createElementNS(W_NS, 'w:tblBorders');
  for (const edge of ['w:top', 'w:left', 'w:bottom', 'w:right', 'w:insideH', 'w:insideV']) {
    const b = domDoc.createElementNS(W_NS, edge);
    b.setAttribute('w:val', 'none');
    b.setAttribute('w:sz', '0');
    b.setAttribute('w:space', '0');
    b.setAttribute('w:color', 'auto');
    tblBorders.appendChild(b);
  }
  tblPr.appendChild(tblBorders);

  const tblLayout = domDoc.createElementNS(W_NS, 'w:tblLayout');
  tblLayout.setAttribute('w:type', 'fixed');
  tblPr.appendChild(tblLayout);

  const tblCellMar = domDoc.createElementNS(W_NS, 'w:tblCellMar');
  for (const [side, val] of Object.entries({
    'w:top': cellMargins.top,
    'w:bottom': cellMargins.bottom,
    'w:left': cellMargins.left,
    'w:right': cellMargins.right,
  })) {
    const m = domDoc.createElementNS(W_NS, side);
    m.setAttribute('w:w', String(val));
    m.setAttribute('w:type', 'dxa');
    tblCellMar.appendChild(m);
  }
  tblPr.appendChild(tblCellMar);
  return tblPr;
}

function createTblGrid(domDoc, colWidths) {
  const tblGrid = domDoc.createElementNS(W_NS, 'w:tblGrid');
  for (const w of colWidths) {
    const col = domDoc.createElementNS(W_NS, 'w:gridCol');
    col.setAttribute('w:w', String(w));
    tblGrid.appendChild(col);
  }
  return tblGrid;
}

function createTableCell(domDoc, widthDxa, gridSpan = 1) {
  const tc = domDoc.createElementNS(W_NS, 'w:tc');
  const tcPr = domDoc.createElementNS(W_NS, 'w:tcPr');
  const tcW = domDoc.createElementNS(W_NS, 'w:tcW');
  tcW.setAttribute('w:w', String(widthDxa));
  tcW.setAttribute('w:type', 'dxa');
  tcPr.appendChild(tcW);
  if (gridSpan > 1) {
    const gs = domDoc.createElementNS(W_NS, 'w:gridSpan');
    gs.setAttribute('w:val', String(gridSpan));
    tcPr.appendChild(gs);
  }
  const vAlign = domDoc.createElementNS(W_NS, 'w:vAlign');
  vAlign.setAttribute('w:val', 'top');
  tcPr.appendChild(vAlign);
  tc.appendChild(tcPr);
  return tc;
}

function buildSignatureCell(
  domDoc,
  widthDxa,
  { titleLines = [], signerName = '', blankLines = 3, gridSpan = 1, beforeTop = 0, keepNextOnLast = false }
) {
  const tc = createTableCell(domDoc, widthDxa, gridSpan);
  const cleanTitles = titleLines.map(cleanSigText).filter(Boolean);
  const cleanSigner = cleanSigText(signerName);

  if (cleanTitles.length === 0 && !cleanSigner) {
    tc.appendChild(createSigParagraph(domDoc, '', { jc: 'center', halfPt: 26, keepNext: keepNextOnLast }));
    return tc;
  }

  for (let i = 0; i < cleanTitles.length; i++) {
    tc.appendChild(
      createSigParagraph(domDoc, cleanTitles[i], {
        jc: 'center',
        halfPt: 26,
        bold: true,
        before: i === 0 ? beforeTop : 0,
        after: 20,
        line: 252,
        keepNext: true,
      })
    );
  }

  for (let b = 0; b < blankLines; b++) {
    tc.appendChild(
      createSigParagraph(domDoc, '', {
        jc: 'center',
        halfPt: 26,
        before: 0,
        after: 0,
        line: 252,
        keepNext: Boolean(cleanSigner) || b < blankLines - 1 || keepNextOnLast,
      })
    );
  }

  if (cleanSigner) {
    tc.appendChild(
      createSigParagraph(domDoc, cleanSigner, {
        jc: 'center',
        halfPt: 26,
        bold: true,
        before: 0,
        after: 0,
        line: 252,
        keepNext: keepNextOnLast,
      })
    );
  }

  return tc;
}

function extractParagraphLinesWithBreaks(pNode) {
  const lines = [''];
  const appendSegment = (str) => {
    const parts = String(str || '').replace(/\r\n?/g, '\n').split('\n');
    lines[lines.length - 1] += parts[0];
    for (let i = 1; i < parts.length; i++) {
      lines.push(parts[i]);
    }
  };
  const walk = (node) => {
    if (!node) return;
    if (node.nodeType === 1) {
      if (node.tagName === 'w:br' || node.tagName === 'w:cr') {
        lines.push('');
        return;
      }
      if (node.tagName === 'w:tab') {
        lines[lines.length - 1] += ' ';
        return;
      }
      if (node.tagName === 'w:t') {
        appendSegment(node.textContent || '');
        return;
      }
    }
    if (node.childNodes) {
      for (let i = 0; i < node.childNodes.length; i++) {
        walk(node.childNodes[i]);
      }
    }
  };
  walk(pNode);
  return lines.map(cleanSigText);
}

function extractCellLines(tc) {
  const ps = getDirectChildren(tc, 'w:p');
  const out = [];
  for (const p of ps) {
    out.push(...extractParagraphLinesWithBreaks(p));
  }
  return out;
}

function clearElementChildren(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function rebuildRecipientsAndRectorTable(tbl, domDoc, sigConfig) {
  const rows = getDirectChildren(tbl, 'w:tr');
  const extractedRecipients = [];
  const extractedBghLines = [];

  for (const tr of rows) {
    const cells = getDirectChildren(tr, 'w:tc');
    for (const tc of cells) {
      const lines = extractCellLines(tc);
      const nonEmpty = lines.filter(Boolean);
      if (nonEmpty.length === 0) continue;
      if (/^Nơi nhận/i.test(nonEmpty[0])) {
        for (let i = 1; i < nonEmpty.length; i++) {
          const fmt = formatRecipientLine(nonEmpty[i]);
          if (fmt) extractedRecipients.push(fmt);
        }
      } else {
        extractedBghLines.push(...lines);
      }
    }
  }

  let parsedRoleLines = [];
  let parsedSigner = '';
  let sawBlankAfterTitle = false;
  for (const line of extractedBghLines) {
    if (!line) {
      if (parsedRoleLines.length > 0) sawBlankAfterTitle = true;
      continue;
    }
    if (sawBlankAfterTitle) {
      parsedSigner = parsedSigner ? `${parsedSigner} ${line}` : line;
    } else {
      parsedRoleLines.push(line);
    }
  }

  const finalRecipients =
    Array.isArray(sigConfig?.recipients) && sigConfig.recipients.length > 0
      ? sigConfig.recipients.map(formatRecipientLine).filter(Boolean)
      : extractedRecipients;

  const finalRoleLines = sigConfig?.rectorRole
    ? resolveRectorRoleLines(sigConfig.rectorRole)
    : parsedRoleLines.length > 0
      ? resolveRectorRoleLines(parsedRoleLines.join('\n'))
      : ['HIỆU TRƯỞNG'];

  const finalSigner =
    sigConfig && typeof sigConfig.rectorSignerName === 'string' && sigConfig.rectorSignerName.trim()
      ? cleanSigText(sigConfig.rectorSignerName)
      : parsedSigner;

  clearElementChildren(tbl);
  tbl.appendChild(createBorderlessTblPr(domDoc, MAX_CONTENT_DXA, { top: 20, bottom: 20, left: 40, right: 40 }));
  tbl.appendChild(createTblGrid(domDoc, [SIG_RECIPIENTS_DXA, SIG_RECTOR_DXA]));

  const tr = domDoc.createElementNS(W_NS, 'w:tr');
  const trPr = domDoc.createElementNS(W_NS, 'w:trPr');
  trPr.appendChild(domDoc.createElementNS(W_NS, 'w:cantSplit'));
  tr.appendChild(trPr);

  const leftCell = createTableCell(domDoc, SIG_RECIPIENTS_DXA, 1);
  leftCell.appendChild(
    createSigParagraph(domDoc, 'Nơi nhận:', {
      jc: 'left',
      halfPt: 24,
      bold: true,
      italic: true,
      before: 0,
      after: 20,
      line: 252,
      keepNext: false,
    })
  );
  for (const rec of finalRecipients) {
    leftCell.appendChild(
      createSigParagraph(domDoc, rec, {
        jc: 'left',
        halfPt: 22,
        bold: false,
        italic: false,
        before: 0,
        after: 10,
        line: 252,
        keepNext: false,
      })
    );
  }
  tr.appendChild(leftCell);

  const rightCell = buildSignatureCell(domDoc, SIG_RECTOR_DXA, {
    titleLines: finalRoleLines,
    signerName: finalSigner,
    blankLines: 3,
    keepNextOnLast: false,
  });
  tr.appendChild(rightCell);

  tbl.appendChild(tr);
}

const SIG_GROUP_START_REGEX =
  /^(Phòng\b|Văn\s*Phòng|TTDV|Trung\s*tâm|Khoa\b|Bộ\s*môn|Ban\b|Đơn\s*vị|Trưởng\b|Chủ\b|Cá\s*nhân|Tác\s*giả|Thư\s*ký|HIỆU\s*TRƯỞNG|PHÓ\s*HIỆU\s*TRƯỞNG|KT\.\s*HIỆU|Người\s*lập|Thủ\s*trưởng|Đại\s*diện)/i;

function splitOverflowDepartments(entries) {
  const expanded = [];
  for (const entry of entries) {
    const joined = entry.titleLines.join('\n');
    if (entry.titleLines.length > 1 && entry.rawLines && /\n\n+/.test(entry.rawLines.join('\n'))) {
      // Split overflow blocks combined via "\n\n\n" in additionalTemplateData
      const chunks = [];
      let cur = [];
      for (const rl of entry.rawLines) {
        if (!rl) {
          if (cur.length > 0) {
            chunks.push(cur);
            cur = [];
          }
        } else {
          cur.push(rl);
        }
      }
      if (cur.length > 0) chunks.push(cur);
      for (const ch of chunks) {
        expanded.push({ titleLines: ch, signerName: '' });
      }
    } else if (joined) {
      expanded.push({ titleLines: entry.titleLines, signerName: entry.signerName || '' });
    }
  }
  return expanded;
}

function appendSignatureGroupRows(tbl, domDoc, entries, { isFirstGroup = false, keepNext = true } = {}) {
  const chunkRows = [];
  if (entries.length === 3) {
    chunkRows.push(entries);
  } else if (entries.length === 5) {
    chunkRows.push(entries.slice(0, 3));
    chunkRows.push(entries.slice(3, 5));
  } else {
    for (let i = 0; i < entries.length; i += 2) {
      chunkRows.push(entries.slice(i, i + 2));
    }
  }

  for (let rowIdx = 0; rowIdx < chunkRows.length; rowIdx++) {
    const chunk = chunkRows[rowIdx];
    const tr = domDoc.createElementNS(W_NS, 'w:tr');
    const trPr = domDoc.createElementNS(W_NS, 'w:trPr');
    trPr.appendChild(domDoc.createElementNS(W_NS, 'w:cantSplit'));
    tr.appendChild(trPr);

    const beforeTop = isFirstGroup && rowIdx === 0 ? 0 : 80;
    const isVeryLastChunk = rowIdx === chunkRows.length - 1;

    if (chunk.length === 3) {
      const spans = [2, 2, 2];
      const widths = [3138, 3138, 3136];
      for (let i = 0; i < 3; i++) {
        tr.appendChild(
          buildSignatureCell(domDoc, widths[i], {
            titleLines: chunk[i].titleLines,
            signerName: chunk[i].signerName,
            blankLines: 3,
            gridSpan: spans[i],
            beforeTop,
            keepNextOnLast: keepNext,
          })
        );
      }
    } else {
      const leftEntry = chunk[0] || { titleLines: [], signerName: '' };
      const rightEntry = chunk[1] || { titleLines: [], signerName: '' };
      tr.appendChild(
        buildSignatureCell(domDoc, 4707, {
          titleLines: leftEntry.titleLines,
          signerName: leftEntry.signerName,
          blankLines: 3,
          gridSpan: 3,
          beforeTop,
          keepNextOnLast: keepNext || !isVeryLastChunk,
        })
      );
      tr.appendChild(
        buildSignatureCell(domDoc, 4705, {
          titleLines: rightEntry.titleLines,
          signerName: rightEntry.signerName,
          blankLines: 3,
          gridSpan: 3,
          beforeTop,
          keepNextOnLast: keepNext || !isVeryLastChunk,
        })
      );
    }

    tbl.appendChild(tr);
  }
}

function findSignerForTitle(titleLines, deptSigners) {
  if (!deptSigners || typeof deptSigners !== 'object') return '';
  const joined = cleanSigText(titleLines.join(' ')).toLowerCase();
  for (const [k, v] of Object.entries(deptSigners)) {
    const keyClean = cleanSigText(k).toLowerCase();
    if (keyClean && (joined === keyClean || joined.includes(keyClean))) {
      return cleanSigText(v);
    }
  }
  return '';
}

function normalizeOtherSignatureTable(tbl, domDoc, sigConfig, isAdditional, isLastInDoc) {
  const rows = getDirectChildren(tbl, 'w:tr');
  if (rows.length === 0) return null;

  // Case 1: Mixed table containing both signer rows AND a "Nơi nhận" row (e.g. uploaded BIÊN BẢN NGHIỆM THU)
  const recipRowIdx = rows.findIndex((tr) => /Nơi nhận/i.test(tr.textContent || ''));
  let createdRecipTbl = null;
  if (recipRowIdx >= 0) {
    createdRecipTbl = domDoc.createElementNS(W_NS, 'w:tbl');
    const clonedRecipRow = rows[recipRowIdx].cloneNode(true);
    createdRecipTbl.appendChild(clonedRecipRow);
    const parent = tbl.parentNode;
    if (parent) {
      const spacerP = createSigParagraph(domDoc, '', { jc: 'left', halfPt: 26, after: 40, line: 276, keepNext: true });
      const refNext = tbl.nextSibling;
      parent.insertBefore(spacerP, refNext);
      parent.insertBefore(createdRecipTbl, refNext);
    }
    rebuildRecipientsAndRectorTable(createdRecipTbl, domDoc, sigConfig);
  }

  const workRows = recipRowIdx >= 0 ? rows.slice(0, recipRowIdx) : rows;
  if (workRows.length === 0) {
    if (tbl.parentNode) tbl.parentNode.removeChild(tbl);
    return createdRecipTbl;
  }

  let groups = [];

  if (workRows.length === 1) {
    // Case 3: Single-row signature table (e.g. Mẫu 5a-BB.CGCN where title + blank <w:br/> + signer are inside each cell)
    const cells = getDirectChildren(workRows[0], 'w:tc');
    const entries = [];
    for (const tc of cells) {
      const rawLines = extractCellLines(tc);
      const nonEmpty = rawLines.filter(Boolean);
      if (nonEmpty.length === 0) continue;
      const titleLines = [];
      let signerName = '';
      let sawBlankAfterTitle = false;
      for (const ln of rawLines) {
        if (!ln) {
          if (titleLines.length > 0) sawBlankAfterTitle = true;
          continue;
        }
        if (sawBlankAfterTitle) {
          signerName = signerName ? `${signerName} ${ln}` : ln;
        } else {
          titleLines.push(ln);
        }
      }
      entries.push({ titleLines, signerName });
    }
    if (entries.length > 0) {
      groups.push(entries);
    }
  } else {
    // Case 2: Multi-row signature table (1a/2a/1b..2d)
    for (let rIdx = 0; rIdx < workRows.length; rIdx++) {
      const tr = workRows[rIdx];
      const cells = getDirectChildren(tr, 'w:tc');
      const cellData = [];
      for (let cIdx = 0; cIdx < cells.length; cIdx++) {
        const rawLines = extractCellLines(cells[cIdx]);
        const nonEmpty = rawLines.filter(Boolean);
        if (nonEmpty.length > 0) {
          cellData.push({ colIdx: cIdx, rawLines, nonEmpty });
        }
      }
      if (cellData.length === 0) continue;

      const looksLikeNewTitleRow =
        rIdx === 0 ||
        rIdx >= 5 ||
        cellData.some((cd) => SIG_GROUP_START_REGEX.test(cd.nonEmpty[0]));

      if (looksLikeNewTitleRow) {
        const groupEntries = cellData.map((cd) => ({
          colIdx: cd.colIdx,
          titleLines: cd.nonEmpty,
          rawLines: cd.rawLines,
          signerName: '',
        }));
        groups.push(groupEntries);
      } else if (groups.length > 0) {
        const prevGroup = groups[groups.length - 1];
        for (const cd of cellData) {
          const target = prevGroup.find((e) => e.colIdx === cd.colIdx) || prevGroup[cd.colIdx];
          if (target) {
            target.signerName = cd.nonEmpty.join(' ');
          }
        }
      }
    }
  }

  if (groups.length === 0) return createdRecipTbl;

  // Apply Admin signatureConfig for departments and departmentSigners
  const deptSigners = sigConfig?.departmentSigners || {};
  if (sigConfig && !isAdditional && Array.isArray(sigConfig.departments)) {
    const deptEntries = sigConfig.departments
      .map((dept) => cleanSigText(dept))
      .filter(Boolean)
      .map((dept) => ({
        titleLines: [dept],
        signerName: cleanSigText(deptSigners[dept] || ''),
      }));
    if (groups.length >= 2) {
      groups[1] = deptEntries;
    } else if (deptEntries.length > 0 && workRows.length > 1) {
      groups.push(deptEntries);
    }
  } else {
    groups = groups.map((grp, gIdx) => {
      const expanded = gIdx >= 1 ? splitOverflowDepartments(grp) : grp;
      return expanded.map((entry) => ({
        titleLines: entry.titleLines,
        signerName: entry.signerName || findSignerForTitle(entry.titleLines, deptSigners),
      }));
    });
  }

  clearElementChildren(tbl);
  tbl.appendChild(createBorderlessTblPr(domDoc, MAX_CONTENT_DXA));
  tbl.appendChild(createTblGrid(domDoc, SIG_GRID_6));

  const nonEmptyGroups = groups.filter((g) => g.length > 0);
  for (let gIdx = 0; gIdx < nonEmptyGroups.length; gIdx++) {
    const keepNext = !isLastInDoc || gIdx < nonEmptyGroups.length - 1 || Boolean(createdRecipTbl);
    appendSignatureGroupRows(tbl, domDoc, nonEmptyGroups[gIdx], {
      isFirstGroup: gIdx === 0,
      keepNext,
    });
  }

  return createdRecipTbl;
}

export function applyPaginationAndSignatureProtection(zip, options = {}) {
  const sigConfig =
    options?.sigConfig || options?.signature_config || options?.signatureConfig || null;
  const isAdditional = Boolean(options?.isAdditional);
  const xmlString = zip.file('word/document.xml').asText();
  const domDoc = new DOMParser().parseFromString(xmlString, 'text/xml');

  const signatureKeywords = [
    'Trưởng đơn vị nhận',
    'Trưởng đơn vị giao',
    'Trưởng đơn vị',
    'Chủ nhiệm đề tài',
    'Cá nhân/Chủ nhiệm',
    'Phòng KH&CN',
    'Phòng TCKT',
    'Phòng KHTH',
    'Phòng QTTB',
    'Văn Phòng',
    'HIỆU TRƯỞNG',
    'Nơi nhận',
    'Thư ký',
    'Chủ tọa',
    'Trưởng khoa',
    'Trưởng bộ môn',
    'Tác giả của sản phẩm',
    'Người lập biểu',
    'Thủ trưởng đơn vị',
    'Đại diện bên',
  ];

  const allTables = Array.from(domDoc.getElementsByTagName('w:tbl'));
  const signatureTables = [];

  for (let t = 0; t < allTables.length; t++) {
    const tbl = allTables[t];
    const text = tbl.textContent || '';
    const isSignatureTable =
      t > 0 && signatureKeywords.some((kw) => text.includes(kw));

    if (isSignatureTable) {
      signatureTables.push(tbl);
      continue;
    }

    // 4.1: Ensure <w:tblPr> has <w:tblLayout w:type="fixed"/>
    let tblPr = getDirectChildren(tbl, 'w:tblPr')[0];
    if (!tblPr) {
      tblPr = domDoc.createElementNS(W_NS, 'w:tblPr');
      tbl.insertBefore(tblPr, tbl.firstChild);
    }
    let tblLayout = getDirectChildren(tblPr, 'w:tblLayout')[0];
    if (!tblLayout) {
      tblLayout = domDoc.createElementNS(W_NS, 'w:tblLayout');
      const tblLook = getDirectChildren(tblPr, 'w:tblLook')[0];
      if (tblLook) {
        tblPr.insertBefore(tblLayout, tblLook);
      } else {
        tblPr.appendChild(tblLayout);
      }
    }
    tblLayout.setAttribute('w:type', 'fixed');

    const tblGrid = getDirectChildren(tbl, 'w:tblGrid')[0];
    const gridCols = tblGrid
      ? getDirectChildren(tblGrid, 'w:gridCol').map((gc) => Number(gc.getAttribute('w:w') || 0))
      : [];

    const rows = getDirectChildren(tbl, 'w:tr');
    for (let r = 0; r < rows.length; r++) {
      const tr = rows[r];
      let trPr = getDirectChildren(tr, 'w:trPr')[0];
      if (!trPr) {
        trPr = domDoc.createElementNS(W_NS, 'w:trPr');
        tr.insertBefore(trPr, tr.firstChild);
      }
      if (getDirectChildren(trPr, 'w:cantSplit').length === 0) {
        trPr.appendChild(domDoc.createElementNS(W_NS, 'w:cantSplit'));
      }
      if (t > 0) {
        const trHeights = getDirectChildren(trPr, 'w:trHeight');
        for (const th of trHeights) {
          th.setAttribute('w:hRule', 'atLeast');
        }
      }

      const cells = getDirectChildren(tr, 'w:tc');
      let gridIdx = 0;
      for (let c = 0; c < cells.length; c++) {
        const tc = cells[c];
        let tcPr = getDirectChildren(tc, 'w:tcPr')[0];
        if (!tcPr) {
          tcPr = domDoc.createElementNS(W_NS, 'w:tcPr');
          tc.insertBefore(tcPr, tc.firstChild);
        }
        const gridSpanEl = getDirectChildren(tcPr, 'w:gridSpan')[0];
        const span = gridSpanEl ? Number(gridSpanEl.getAttribute('w:val') || 1) : 1;
        let expectedWidth = 0;
        for (let s = 0; s < span && gridIdx + s < gridCols.length; s++) {
          expectedWidth += gridCols[gridIdx + s];
        }
        gridIdx += span;

        let tcW = getDirectChildren(tcPr, 'w:tcW')[0];
        if (!tcW) {
          tcW = domDoc.createElementNS(W_NS, 'w:tcW');
          tcPr.insertBefore(tcW, tcPr.firstChild);
        }
        if (!tcW.getAttribute('w:w') && expectedWidth > 0) {
          tcW.setAttribute('w:w', String(expectedWidth));
        }
        tcW.setAttribute('w:type', 'dxa');
      }
    }
  }

  // 4.2: Rebuild & normalize every signature table as borderless fixed-width Decree 30 table
  const normalizedSigTables = [];
  for (let sIdx = 0; sIdx < signatureTables.length; sIdx++) {
    const sigTbl = signatureTables[sIdx];
    const sigText = sigTbl.textContent || '';
    const isLastSig = sIdx === signatureTables.length - 1;
    const isPureRecipientsTable =
      /Nơi nhận/i.test(sigText) && getDirectChildren(sigTbl, 'w:tr').length <= 1;

    if (isPureRecipientsTable) {
      rebuildRecipientsAndRectorTable(sigTbl, domDoc, sigConfig);
      normalizedSigTables.push(sigTbl);
    } else {
      const extraRecipTbl = normalizeOtherSignatureTable(sigTbl, domDoc, sigConfig, isAdditional, isLastSig);
      normalizedSigTables.push(sigTbl);
      if (extraRecipTbl) normalizedSigTables.push(extraRecipTbl);
    }

    if (!isLastSig && sigTbl.nextSibling && sigTbl.nextSibling.nodeName === 'w:p') {
      const betweenP = sigTbl.nextSibling;
      let pPr = getDirectChildren(betweenP, 'w:pPr')[0];
      if (!pPr) {
        pPr = domDoc.createElementNS(W_NS, 'w:pPr');
        betweenP.insertBefore(pPr, betweenP.firstChild);
      }
      if (getDirectChildren(pPr, 'w:keepNext').length === 0) {
        pPr.appendChild(domDoc.createElementNS(W_NS, 'w:keepNext'));
      }
    }
  }

  // 4.3: Header Table Borderless + Padding + Decree 30 Typography
  enforceDecree30DocxFormatting(zip, domDoc, normalizedSigTables);

  const updatedXml = new XMLSerializer().serializeToString(domDoc);
  zip.file('word/document.xml', updatedXml);
}

function enforceRunFont(rPr, domDoc, halfPt = 26, preserveTinySpacer = false) {
  let rFonts = getDirectChildren(rPr, 'w:rFonts')[0];
  if (!rFonts) {
    rFonts = domDoc.createElementNS(W_NS, 'w:rFonts');
    rPr.insertBefore(rFonts, rPr.firstChild);
  }
  rFonts.setAttribute('w:ascii', 'Times New Roman');
  rFonts.setAttribute('w:hAnsi', 'Times New Roman');
  rFonts.setAttribute('w:cs', 'Times New Roman');
  rFonts.setAttribute('w:eastAsia', 'Times New Roman');

  let colorEl = getDirectChildren(rPr, 'w:color')[0];
  if (!colorEl) {
    colorEl = domDoc.createElementNS(W_NS, 'w:color');
    rPr.appendChild(colorEl);
  }
  colorEl.setAttribute('w:val', '000000');

  const existingSz = getDirectChildren(rPr, 'w:sz')[0];
  const existingVal = existingSz ? Number(existingSz.getAttribute('w:val') || 0) : 0;
  if (!(preserveTinySpacer && existingVal > 0 && existingVal <= 12)) {
    for (const tag of ['w:sz', 'w:szCs']) {
      let szEl = getDirectChildren(rPr, tag)[0];
      if (!szEl) {
        szEl = domDoc.createElementNS(W_NS, tag);
        rPr.appendChild(szEl);
      }
      szEl.setAttribute('w:val', String(halfPt));
    }
  }

  const wScale = getDirectChildren(rPr, 'w:w')[0];
  if (wScale) {
    rPr.removeChild(wScale);
  }
}

function setParagraphRunsSize(pNode, domDoc, halfPt, preserveTinySpacer = false) {
  const pPr = getDirectChildren(pNode, 'w:pPr')[0];
  if (pPr) {
    const pRPr = getDirectChildren(pPr, 'w:rPr')[0];
    if (pRPr) enforceRunFont(pRPr, domDoc, halfPt, preserveTinySpacer);
  }
  const runs = Array.from(pNode.getElementsByTagName('w:r'));
  for (const r of runs) {
    let rPr = getDirectChildren(r, 'w:rPr')[0];
    if (!rPr) {
      rPr = domDoc.createElementNS(W_NS, 'w:rPr');
      r.insertBefore(rPr, r.firstChild);
    }
    enforceRunFont(rPr, domDoc, halfPt, preserveTinySpacer);
  }
}

function setTableColumnWidths(tbl, domDoc, colWidths) {
  const totalW = colWidths.reduce((a, b) => a + b, 0);
  let tblPr = getDirectChildren(tbl, 'w:tblPr')[0];
  if (!tblPr) {
    tblPr = domDoc.createElementNS(W_NS, 'w:tblPr');
    tbl.insertBefore(tblPr, tbl.firstChild);
  }
  let tblW = getDirectChildren(tblPr, 'w:tblW')[0];
  if (!tblW) {
    tblW = domDoc.createElementNS(W_NS, 'w:tblW');
    tblPr.insertBefore(tblW, tblPr.firstChild);
  }
  tblW.setAttribute('w:w', String(totalW));
  tblW.setAttribute('w:type', 'dxa');

  const tblGrid = getDirectChildren(tbl, 'w:tblGrid')[0];
  const gridColEls = tblGrid ? getDirectChildren(tblGrid, 'w:gridCol') : [];
  for (let i = 0; i < gridColEls.length && i < colWidths.length; i++) {
    gridColEls[i].setAttribute('w:w', String(colWidths[i]));
  }

  const rows = getDirectChildren(tbl, 'w:tr');
  for (const tr of rows) {
    const cells = getDirectChildren(tr, 'w:tc');
    let colCursor = 0;
    for (const tc of cells) {
      let tcPr = getDirectChildren(tc, 'w:tcPr')[0];
      if (!tcPr) {
        tcPr = domDoc.createElementNS(W_NS, 'w:tcPr');
        tc.insertBefore(tcPr, tc.firstChild);
      }
      const spanEl = getDirectChildren(tcPr, 'w:gridSpan')[0];
      const span = spanEl ? Number(spanEl.getAttribute('w:val') || 1) : 1;
      let sumW = 0;
      for (let s = 0; s < span && colCursor + s < colWidths.length; s++) {
        sumW += colWidths[colCursor + s];
      }
      colCursor += span;
      if (sumW > 0) {
        let tcW = getDirectChildren(tcPr, 'w:tcW')[0];
        if (!tcW) {
          tcW = domDoc.createElementNS(W_NS, 'w:tcW');
          tcPr.insertBefore(tcW, tcPr.firstChild);
        }
        tcW.setAttribute('w:w', String(sumW));
        tcW.setAttribute('w:type', 'dxa');
      }
    }
  }
}

function enforceDecree30DocxFormatting(zip, domDoc, signatureTables) {
  const sectPrList = Array.from(domDoc.getElementsByTagName('w:sectPr'));
  for (const sectPr of sectPrList) {
    let pgSz = getDirectChildren(sectPr, 'w:pgSz')[0];
    if (!pgSz) {
      pgSz = domDoc.createElementNS(W_NS, 'w:pgSz');
      sectPr.insertBefore(pgSz, sectPr.firstChild);
    }
    pgSz.setAttribute('w:w', '11906');
    pgSz.setAttribute('w:h', '16838');

    let pgMar = getDirectChildren(sectPr, 'w:pgMar')[0];
    if (!pgMar) {
      pgMar = domDoc.createElementNS(W_NS, 'w:pgMar');
      sectPr.appendChild(pgMar);
    }
    // Chuẩn Phụ lục I Phần I Mục I.3 Nghị định 30/2020/NĐ-CP:
    // Lề trên/dưới 20mm (1134 dxa), lề trái 30mm (1701 dxa), lề phải 15mm (850 dxa)
    pgMar.setAttribute('w:top', '1134');
    pgMar.setAttribute('w:right', '850');
    pgMar.setAttribute('w:bottom', '1134');
    pgMar.setAttribute('w:left', '1701');
    pgMar.setAttribute('w:header', '567');
    pgMar.setAttribute('w:footer', '567');
    pgMar.setAttribute('w:gutter', '0');

    // Đảm bảo đánh số trang chuẩn NĐ 30 (ẩn trang 1, chữ số Ả Rập 13pt căn giữa lề trên) nếu mẫu động chưa có header
    try {
      const hasHeaderRef = getDirectChildren(sectPr, 'w:headerReference').length > 0;
      if (!hasHeaderRef && zip.file('[Content_Types].xml') && zip.file('word/_rels/document.xml.rels')) {
        const headerPartName = 'header_decree30.xml';
        const headerRelId = 'rIdDecree30Header';
        const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:pPr><w:jc w:val="center"/></w:pPr>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="26"/><w:szCs w:val="26"/>
      </w:rPr>
      <w:fldChar w:fldCharType="begin"/>
    </w:r>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="26"/><w:szCs w:val="26"/>
      </w:rPr>
      <w:instrText xml:space="preserve"> PAGE </w:instrText>
    </w:r>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="26"/><w:szCs w:val="26"/>
      </w:rPr>
      <w:fldChar w:fldCharType="separate"/>
    </w:r>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="26"/><w:szCs w:val="26"/>
      </w:rPr>
      <w:fldChar w:fldCharType="end"/>
    </w:r>
  </w:p>
</w:hdr>`;
        zip.file(`word/${headerPartName}`, headerXml);

        const relsDom = new DOMParser().parseFromString(zip.file('word/_rels/document.xml.rels').asText(), 'text/xml');
        const relsRoot = relsDom.documentElement;
        const existingRel = Array.from(relsRoot.getElementsByTagName('Relationship')).find(
          (r) => r.getAttribute('Id') === headerRelId
        );
        if (!existingRel) {
          const relEl = relsDom.createElementNS(relsRoot.namespaceURI || 'http://schemas.openxmlformats.org/package/2006/relationships', 'Relationship');
          relEl.setAttribute('Id', headerRelId);
          relEl.setAttribute('Type', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/header');
          relEl.setAttribute('Target', headerPartName);
          relsRoot.appendChild(relEl);
          zip.file('word/_rels/document.xml.rels', new XMLSerializer().serializeToString(relsDom));
        }

        const ctDom = new DOMParser().parseFromString(zip.file('[Content_Types].xml').asText(), 'text/xml');
        const ctRoot = ctDom.documentElement;
        const hasOverride = Array.from(ctRoot.getElementsByTagName('Override')).some(
          (o) => o.getAttribute('PartName') === `/word/${headerPartName}`
        );
        if (!hasOverride) {
          const ov = ctDom.createElementNS(ctRoot.namespaceURI || 'http://schemas.openxmlformats.org/package/2006/content-types', 'Override');
          ov.setAttribute('PartName', `/word/${headerPartName}`);
          ov.setAttribute('ContentType', 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml');
          ctRoot.appendChild(ov);
          zip.file('[Content_Types].xml', new XMLSerializer().serializeToString(ctDom));
        }

        const headerRef = domDoc.createElementNS(W_NS, 'w:headerReference');
        headerRef.setAttribute('w:type', 'default');
        headerRef.setAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'r:id', headerRelId);
        sectPr.insertBefore(headerRef, sectPr.firstChild);

        if (getDirectChildren(sectPr, 'w:titlePg').length === 0) {
          sectPr.appendChild(domDoc.createElementNS(W_NS, 'w:titlePg'));
        }
      }
    } catch {
      // Non-fatal fallback for minimal XML stubs in unit tests
    }
  }

  const allTables = Array.from(domDoc.getElementsByTagName('w:tbl'));
  for (let t = 0; t < allTables.length; t++) {
    const tbl = allTables[t];
    const isSig = signatureTables.includes(tbl);
    const tblText = tbl.textContent || '';
    const isHeaderTbl = t === 0 && /CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM/i.test(tblText);
    let tblPr = getDirectChildren(tbl, 'w:tblPr')[0];
    if (!tblPr) {
      tblPr = domDoc.createElementNS(W_NS, 'w:tblPr');
      tbl.insertBefore(tblPr, tbl.firstChild);
    }

    const tblInd = getDirectChildren(tblPr, 'w:tblInd')[0];
    if (tblInd && Number(tblInd.getAttribute('w:w') || 0) < 0) {
      tblInd.setAttribute('w:w', '0');
    }

    const tblGrid = getDirectChildren(tbl, 'w:tblGrid')[0];
    const gridColEls = tblGrid ? getDirectChildren(tblGrid, 'w:gridCol') : [];
    const colCount = gridColEls.length;
    const totalGridW = gridColEls.reduce((s, el) => s + Number(el.getAttribute('w:w') || 0), 0);

    if (isHeaderTbl && colCount === 2) {
      setTableColumnWidths(tbl, domDoc, [4069, 5286]);
      const headerRows = getDirectChildren(tbl, 'w:tr');
      for (const htr of headerRows) {
        for (const htc of getDirectChildren(htr, 'w:tc')) {
          let tcPr = getDirectChildren(htc, 'w:tcPr')[0];
          if (!tcPr) {
            tcPr = domDoc.createElementNS(W_NS, 'w:tcPr');
            htc.insertBefore(tcPr, htc.firstChild);
          }
          let tcMar = getDirectChildren(tcPr, 'w:tcMar')[0];
          if (!tcMar) {
            tcMar = domDoc.createElementNS(W_NS, 'w:tcMar');
            tcPr.appendChild(tcMar);
          }
          for (const side of ['w:left', 'w:right']) {
            let mNode = getDirectChildren(tcMar, side)[0];
            if (!mNode) {
              mNode = domDoc.createElementNS(W_NS, side);
              tcMar.appendChild(mNode);
            }
            mNode.setAttribute('w:w', '40');
            mNode.setAttribute('w:type', 'dxa');
          }
        }
      }
    } else if (totalGridW > MAX_CONTENT_DXA) {
      const ratio = MAX_CONTENT_DXA / totalGridW;
      let acc = 0;
      const newColWidths = [];
      for (let i = 0; i < gridColEls.length; i++) {
        const rawW = Number(gridColEls[i].getAttribute('w:w') || 0);
        const scaled = i === gridColEls.length - 1 ? MAX_CONTENT_DXA - acc : Math.max(200, Math.round(rawW * ratio));
        acc += scaled;
        newColWidths.push(scaled);
      }
      setTableColumnWidths(tbl, domDoc, newColWidths);
    }

    if (t > 0 && !isSig) {
      let tblCellMar = getDirectChildren(tblPr, 'w:tblCellMar')[0];
      if (!tblCellMar) {
        tblCellMar = domDoc.createElementNS(W_NS, 'w:tblCellMar');
        tblPr.appendChild(tblCellMar);
      }
      const margins = { 'w:top': '60', 'w:bottom': '60', 'w:left': '90', 'w:right': '90' };
      for (const [side, val] of Object.entries(margins)) {
        let mEl = getDirectChildren(tblCellMar, side)[0];
        if (!mEl) {
          mEl = domDoc.createElementNS(W_NS, side);
          tblCellMar.appendChild(mEl);
        }
        mEl.setAttribute('w:w', val);
        mEl.setAttribute('w:type', 'dxa');
      }
    }

    const rows = getDirectChildren(tbl, 'w:tr');
    for (const tr of rows) {
      const cells = getDirectChildren(tr, 'w:tc');
      for (const tc of cells) {
        const cellText = (tc.textContent || '').trim();
        const isRecipientsCell = isSig && /Nơi nhận/i.test(cellText);
        const cellPs = Array.from(tc.getElementsByTagName('w:p'));
        for (const p of cellPs) {
          const pText = (p.textContent || '').trim();
          if (!pText) {
            setParagraphRunsSize(p, domDoc, 26, true);
            continue;
          }
          if (isHeaderTbl) {
            if (/TRƯỜNG\s+ĐẠI\s+HỌC\s+Y\s+DƯỢC\s+CẦN\s+THƠ/i.test(pText)) {
              const tNodes = Array.from(p.getElementsByTagName('w:t'));
              for (const tNode of tNodes) {
                const tv = tNode.textContent || '';
                const m = tv.match(/^(.*?Y\s+DƯỢC)\s+(CẦN\s+THƠ.*)$/i);
                if (m && tNode.parentNode) {
                  tNode.textContent = m[1];
                  const br = domDoc.createElementNS(W_NS, 'w:br');
                  const t2 = domDoc.createElementNS(W_NS, 'w:t');
                  t2.setAttribute('xml:space', 'preserve');
                  t2.textContent = m[2];
                  const nextSib = tNode.nextSibling;
                  tNode.parentNode.insertBefore(br, nextSib);
                  tNode.parentNode.insertBefore(t2, nextSib);
                  break;
                }
              }
            }
            if (/Độc lập|Số:|ngày\s+.*tháng\s+.*năm/i.test(pText)) {
              setParagraphRunsSize(p, domDoc, 26);
            } else {
              setParagraphRunsSize(p, domDoc, 24);
            }
          } else if (isRecipientsCell) {
            if (/^Nơi nhận/i.test(pText)) {
              setParagraphRunsSize(p, domDoc, 24);
            } else {
              setParagraphRunsSize(p, domDoc, 22);
            }
          } else if (!isSig && colCount >= 5) {
            setParagraphRunsSize(p, domDoc, 22);
          } else if (!isSig && colCount >= 3) {
            setParagraphRunsSize(p, domDoc, 24);
          } else {
            setParagraphRunsSize(p, domDoc, 26);
          }
        }
      }
    }
  }

  const body = domDoc.getElementsByTagName('w:body')[0];
  if (body) {
    // Loại bỏ đoạn trống dư thừa trước/giữa/sau bảng chữ ký để gói gọn vừa 1 trang A4
    const bodyChildren = Array.from(body.childNodes);
    const firstSigTbl = signatureTables[0] || null;
    for (let bi = bodyChildren.length - 1; bi >= 0; bi--) {
      const node = bodyChildren[bi];
      if (node.nodeName !== 'w:p') continue;
      const txt = (node.textContent || '').trim();
      const hasSectOrDraw =
        node.getElementsByTagName('w:sectPr').length > 0 ||
        node.getElementsByTagName('w:drawing').length > 0 ||
        node.getElementsByTagName('w:pict').length > 0;
      if (!txt && !hasSectOrDraw) {
        const prev = node.previousSibling;
        const next = node.nextSibling;
        const nearTable =
          (prev && prev.nodeName === 'w:tbl') ||
          (next && (next.nodeName === 'w:tbl' || next === firstSigTbl || next.nodeName === 'w:sectPr'));
        if (nearTable) {
          body.removeChild(node);
        }
      }
    }

    const bodyPs = getDirectChildren(body, 'w:p');
    for (const p of bodyPs) {
      const txt = (p.textContent || '').trim();
      let pPr = getDirectChildren(p, 'w:pPr')[0];
      if (!pPr) {
        pPr = domDoc.createElementNS(W_NS, 'w:pPr');
        p.insertBefore(pPr, p.firstChild);
      }

      if (!txt) {
        setParagraphRunsSize(p, domDoc, 26, true);
        continue;
      }

      if (/đề\s+tài\s+nghiên\s+cứu\s+(?:đề\s+tài\s+)?nghiên\s+cứu/i.test(txt)) {
        const tNodes = Array.from(p.getElementsByTagName('w:t'));
        const combined = tNodes.map((n) => n.textContent || '').join('');
        const fixed = combined.replace(
          /(đề\s+tài\s+nghiên\s+cứu)(?:\s+(?:đề\s+tài\s+)?nghiên\s+cứu(?:\s*[:–-]\s*|\s+|$))+/gi,
          '$1 '
        ).replace(/ {2,}/g, ' ');
        if (tNodes.length > 0 && fixed !== combined) {
          tNodes[0].textContent = fixed;
          tNodes[0].setAttribute('xml:space', 'preserve');
          for (let ti = 1; ti < tNodes.length; ti++) tNodes[ti].textContent = '';
        }
      }

      const jc = getDirectChildren(pPr, 'w:jc')[0];
      const jcVal = jc?.getAttribute('w:val') || '';
      const isDocTypeTitle =
        jcVal === 'center' &&
        /^(TỜ TRÌNH|KẾ HOẠCH|BÁO CÁO|BIÊN BẢN(?:\s+CHUYỂN\s+GIAO.*)?|QUYẾT ĐỊNH|HỢP ĐỒNG|THÔNG BÁO)$/i.test(txt);

      setParagraphRunsSize(p, domDoc, isDocTypeTitle ? 28 : 26);

      let spacing = getDirectChildren(pPr, 'w:spacing')[0];
      if (!spacing) {
        spacing = domDoc.createElementNS(W_NS, 'w:spacing');
        pPr.appendChild(spacing);
      }

      if (jcVal === 'center' || jcVal === 'right') {
        spacing.setAttribute('w:before', '0');
        spacing.setAttribute('w:after', '120');
        spacing.setAttribute('w:line', '276');
        spacing.setAttribute('w:lineRule', 'auto');
      } else {
        const isMajorHeading = /^(I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)\.\s/i.test(txt);
        spacing.setAttribute('w:before', isMajorHeading ? '120' : '0');
        spacing.setAttribute('w:after', '120');
        spacing.setAttribute('w:line', '276');
        spacing.setAttribute('w:lineRule', 'auto');

        const isHeadingOrList =
          isMajorHeading ||
          /^\d+(\.\d+)*\.?\s/.test(txt) ||
          /^(Kính gửi|Thang đánh giá|Nơi nhận|[-–+•*]\s)/i.test(txt);
        if (!isHeadingOrList) {
          let indEl = getDirectChildren(pPr, 'w:ind')[0];
          const hasHanging = indEl && Number(indEl.getAttribute('w:hanging') || 0) > 0;
          if (!hasHanging) {
            if (!indEl) {
              indEl = domDoc.createElementNS(W_NS, 'w:ind');
              pPr.appendChild(indEl);
            }
            indEl.setAttribute('w:firstLine', '567');
          }
        }

        if (/^(Căn cứ|Kính trình|Kính mong|Buổi chuyển giao)/i.test(txt) || txt.length > 60) {
          let jcEl = jc;
          if (!jcEl) {
            jcEl = domDoc.createElementNS(W_NS, 'w:jc');
            pPr.appendChild(jcEl);
          }
          jcEl.setAttribute('w:val', 'both');
        }
      }
    }
  }

  const stylesFile = zip.file('word/styles.xml');
  if (stylesFile) {
    const stylesDom = new DOMParser().parseFromString(stylesFile.asText(), 'text/xml');
    const rPrNodes = Array.from(stylesDom.getElementsByTagName('w:rPr'));
    for (const rPr of rPrNodes) {
      enforceRunFont(rPr, stylesDom, 26, true);
    }
    zip.file('word/styles.xml', new XMLSerializer().serializeToString(stylesDom));
  }
}

/**
 * Chuẩn bị dữ liệu đã tiền xử lý cho Docxtemplater (Mẫu 1a & Mẫu 2a)
 */
export function formatDecree30Month(rawMonth) {
  return sharedFormatDecree30Month(rawMonth);
}

export function prepareRenderData(code, rawFormData = {}, is1a = false) {
  const formData = sanitizePayload(rawFormData || {});
  const docDateMatch = String(formData.document_date || '').trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const now = new Date();
  const day = formatDecree30Day(formData.ngay || (docDateMatch ? docDateMatch[3] : now.getDate()));
  const month = formatDecree30Month(formData.thang || (docDateMatch ? docDateMatch[2] : now.getMonth() + 1));
  const year = String(formData.nam || (docDateMatch ? docDateMatch[1] : now.getFullYear()));

  const dept =
    formData.department ||
    formData.department_name ||
    formData.don_vi ||
    formData.ten_don_vi ||
    'KHOA CÔNG NGHỆ THÔNG TIN';
  const getDeptAbbr = (name = '') => {
    const clean = String(name).trim().toLowerCase();
    if (!clean) return 'KHCN';
    if (clean.includes('công nghệ thông tin') || clean.includes('cntt')) return 'KCNTT';
    if (clean.includes('khoa học công nghệ') || clean.includes('kh&cn') || clean.includes('khcn')) return 'KHCN';
    if (clean.includes('kế hoạch') || clean.includes('tài chính') || clean.includes('khtc') || clean.includes('tckt')) return 'TCKT';
    if (clean.includes('răng hàm mặt') || clean.includes('rhm')) return 'RHM';
    if (clean.includes('y tế công cộng') || clean.includes('ytcc')) return 'YTCC';
    if (clean.includes('điều dưỡng')) return 'ĐD-KTYH';
    if (clean.includes('khoa học cơ bản') || clean.includes('khcb')) return 'KHCB';
    if (clean.includes('khoa dược') || clean === 'dược') return 'KD';
    if (clean.includes('khoa y') || clean === 'y') return 'KY';
    if (clean.includes('bệnh viện') || clean.includes('bv')) return 'BV';
    if (clean.includes('văn phòng') || clean.includes('hành chính')) return 'VPT';
    return (
      String(name)
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => w[0])
        .join('')
        .toUpperCase() || 'ĐV'
    );
  };
  const unitAbbr = formData.don_vi_viet_tat || formData.ten_don_vi || getDeptAbbr(dept);
  const sigConfig = rawFormData?._signatureConfig || rawFormData?.signature_config || rawFormData?.signatureConfig || null;
  const dsPhongBanKy = Array.isArray(sigConfig?.departments) && sigConfig.departments.length > 0
    ? sigConfig.departments
    : ['Phòng KH&CN', 'Phòng TCKT'];
  const chucDanhBgh = sigConfig?.rectorRole || 'HIỆU TRƯỞNG';
  const nguoiKyBgh = cleanSigText(sigConfig?.rectorSignerName || '');
  const dsNoiNhan = Array.isArray(sigConfig?.recipients) && sigConfig.recipients.length > 0
    ? sigConfig.recipients
    : [
        `Như kính gửi (${unitAbbr})`,
        ...(dsPhongBanKy.includes('Phòng TCKT') ? ['TCKT'] : []),
        'TTDV&ĐTTNCXH',
        'Lưu: VT, KHCN.',
      ];
  const donViChuQuan = normalizeMultiline(
    formData.don_vi_chu_quan || formData.governing_body || dept.toUpperCase()
  );
  const tenDeTai = normalizeMultiline(
    formData.ten_de_tai || formData.research_title || formData.product_name || ''
  );
  const truongDonViNhan = normalizeMultiline(
    formData.receiver_manager || formData.truong_don_vi_nhan || ''
  );
  const donViNhan = normalizeMultiline(
    formData.don_vi_nhan || formData.receiving_party || formData.ben_nhan_chuyen_giao || ''
  );

  if (is1a) {
    const docNumInfo = formatDocumentNumber(
      formData.proposal_number || formData.so_to_trinh || '',
      formData.so_hieu || '',
      'TTr',
      unitAbbr
    );

    return {
      ...formData,
      don_vi_chu_quan: donViChuQuan,
      don_vi_uppercase: dept.toUpperCase(),
      so_hieu: docNumInfo.so_hieu,
      so_bien_ban: formData.so_bien_ban || docNumInfo.so_hieu,
      ten_don_vi: docNumInfo.ten_don_vi,
      so_to_trinh: docNumInfo.formatted,
      ngay: day,
      thang: month,
      nam: year,
      ho_ten: formData.full_name || formData.creator_name || formData.ho_ten || '',
      chuc_danh: formData.position || formData.chuc_danh || '',
      dien_thoai: formData.phone || formData.dien_thoai || '',
      email: formData.email || '',
      ten_de_tai: stripDuplicateResearchPrefix(tenDeTai),
      muc_dich: normalizeMultiline(formData.purpose || formData.muc_dich || formData.research_title || ''),
      nhu_cau_tiep_nhan: normalizeMultiline(formData.receiver_needs || formData.nhu_cau_tiep_nhan || ''),
      dap_ung_thuc_hien: normalizeMultiline(formData.provider_capacity || formData.dap_ung_thuc_hien || ''),
      muc_tieu: normalizeMultiline(formData.transfer_goals || formData.muc_tieu || ''),
      doi_tuong: normalizeMultiline(formData.transfer_target || formData.doi_tuong || ''),
      phuong_thuc: normalizeMultiline(formData.transfer_method || formData.phuong_thuc || ''),
      hinh_thuc: normalizeMultiline(formData.transfer_form || formData.hinh_thuc || 'Chuyển giao công nghệ độc lập.'),
      quyen_chuyen_giao: normalizeMultiline(formData.transfer_rights || formData.quyen_chuyen_giao || ''),
      thoi_gian: normalizeMultiline(formData.transfer_time || formData.thoi_gian || ''),
      dia_diem: normalizeMultiline(formData.transfer_location || formData.dia_diem || ''),
      thanh_phan: normalizeMultiline(formData.attendees || formData.thanh_phan || ''),
      kinh_phi: normalizeMultiline(
        formData.funding_source || formData.financial_plan || formData.kinh_phi || ''
      ),
      truong_don_vi: formData.assigned_manager || formData.truong_don_vi || '',
      truong_don_vi_nhan: truongDonViNhan,
      don_vi_nhan: donViNhan,
      noi_nhan_don_vi: `Như kính gửi (${unitAbbr})`,
      ds_phong_ban_ky: dsPhongBanKy,
      chuc_danh_bgh: chucDanhBgh,
      nguoi_ky_bgh: nguoiKyBgh,
      ds_noi_nhan: dsNoiNhan,
    };
  }

  // Mẫu 2a
  const docNumInfo = formatDocumentNumber(
    formData.plan_code || formData.so_ke_hoach || '',
    formData.so_hieu || '',
    'KH',
    unitAbbr
  );

  const explicitCoHoiThao =
    rawFormData?.co_hoi_thao !== undefined
      ? Boolean(rawFormData.co_hoi_thao)
      : rawFormData?.has_hoi_thao !== undefined
        ? Boolean(rawFormData.has_hoi_thao)
        : rawFormData?.has_workshop !== undefined
          ? Boolean(rawFormData.has_workshop)
          : Boolean(
              formData.workshop_chair ||
                formData.workshop_speaker ||
                formData.workshop_program ||
                formData.chu_toa ||
                formData.bao_cao_vien ||
                (Array.isArray(formData.ds_chu_toa) && formData.ds_chu_toa.length > 0) ||
                (Array.isArray(formData.ds_bao_cao_vien) && formData.ds_bao_cao_vien.length > 0) ||
                (Array.isArray(formData.ds_chuong_trinh_hoi_thao) && formData.ds_chuong_trinh_hoi_thao.length > 0)
            );

  const rawTransferCost = rawFormData?.transfer_cost ?? rawFormData?.chi_phi;
  let formattedChiPhi = "Không thu phí chuyển giao. Chi phí phát sinh (nếu có) thực hiện theo quy chế chi tiêu nội bộ của Trường.";
  if (rawTransferCost !== undefined && rawTransferCost !== null && String(rawTransferCost).trim() !== '') {
    const trimmedCost = String(rawTransferCost).trim();
    if (typeof rawTransferCost === 'number' || /^\d+$/.test(trimmedCost)) {
      formattedChiPhi =
        Number(trimmedCost) === 0
          ? "Không thu phí chuyển giao. Chi phí phát sinh (nếu có) thực hiện theo quy chế chi tiêu nội bộ của Trường."
          : `${Number(trimmedCost).toLocaleString('vi-VN')} đồng. Chi phí phát sinh (nếu có) thực hiện theo quy chế chi tiêu nội bộ của Trường.`;
    } else if (/không thu phí/i.test(trimmedCost)) {
      formattedChiPhi = "Không thu phí chuyển giao. Chi phí phát sinh (nếu có) thực hiện theo quy chế chi tiêu nội bộ của Trường.";
    } else {
      formattedChiPhi = normalizeMultiline(trimmedCost);
    }
  }

  return {
    ...formData,
    don_vi_chu_quan: donViChuQuan,
    so_hieu: docNumInfo.so_hieu,
    so_bien_ban: formData.so_bien_ban || docNumInfo.so_hieu,
    ten_don_vi: docNumInfo.ten_don_vi,
    so_ke_hoach: docNumInfo.formatted,
    don_vi_uppercase: dept.toUpperCase(),
    don_vi_viet_tat: unitAbbr,
    ngay: day,
    thang: month,
    nam: year,
    ten_de_tai: tenDeTai,
    ten_san_pham: normalizeMultiline(
      formData.product_name || formData.ten_san_pham || formData.title || formData.research_title || ''
    ),
    ho_ten: normalizeMultiline(formData.full_name || formData.creator_name || formData.ho_ten || ''),
    truong_don_vi: normalizeMultiline(formData.assigned_manager || formData.truong_don_vi || ''),
    truong_don_vi_nhan: truongDonViNhan,
    don_vi_nhan: donViNhan,
    dien_thoai: normalizeMultiline(formData.phone || formData.dien_thoai || ''),
    email: normalizeMultiline(formData.email || ''),
    muc_dich: normalizeMultiline(formData.purpose || formData.muc_dich || ''),
    nhom_tac_gia: formatAuthorsGroupText(rawFormData?.ds_nhom_tac_gia ?? formData.authors_group ?? formData.nhom_tac_gia, formData.full_name || formData.creator_name || formData.ho_ten || ''),
    loai_hinh_san_pham: normalizeMultiline(formData.product_type || formData.loai_hinh_san_pham || ''),
    phuong_thuc: normalizeMultiline(formData.transfer_method || formData.phuong_thuc || ''),
    ben_nhan_chuyen_giao: normalizeMultiline(
      formData.receiving_party || formData.ben_nhan_chuyen_giao || formData.partner || ''
    ),
    noi_nhan_don_vi: `${normalizeMultiline(formData.receiving_party || formData.ben_nhan_chuyen_giao || 'Đơn vị nhận chuyển giao')}, ${unitAbbr}`,
    ds_phong_ban_ky: dsPhongBanKy,
    chuc_danh_bgh: chucDanhBgh,
    nguoi_ky_bgh: nguoiKyBgh,
    ds_noi_nhan: dsNoiNhan,
    thoi_gian: /^\d{4}-\d{2}-\d{2}$/.test(String(formData.transfer_date || '').trim())
      ? new Date(formData.transfer_date).toLocaleDateString('vi-VN')
      : normalizeMultiline(formData.transfer_date || formData.transfer_time || formData.thoi_gian || ''),
    dia_diem: normalizeMultiline(formData.transfer_location || formData.dia_diem || ''),
    chi_phi: formattedChiPhi,
    // Nhân sự 2 cột Mục VIII
    ds_ban_chi_dao: pairTwoColumns(
      rawFormData?.ds_ban_chi_dao ?? rawFormData?.steering_committee ?? rawFormData?.ban_chi_dao
    ),
    ds_ban_to_chuc: pairTwoColumns(
      rawFormData?.ds_ban_to_chuc ?? rawFormData?.organizing_committee ?? rawFormData?.ban_to_chuc
    ),
    ds_nhan_su: pairTwoColumns(
      rawFormData?.ds_nhan_su ?? rawFormData?.implementing_staff ?? rawFormData?.nhan_su
    ),
    // Khối điều kiện Mục IX
    co_hoi_thao: explicitCoHoiThao,
    has_hoi_thao: explicitCoHoiThao,
    so_la_ma_rui_ro: explicitCoHoiThao ? 'X' : 'IX',
    so_muc_rui_ro: explicitCoHoiThao ? '10' : '9',
    ds_chu_toa: pairTwoColumns(rawFormData?.ds_chu_toa ?? rawFormData?.workshop_chair ?? rawFormData?.chu_toa),
    ds_bao_cao_vien: pairTwoColumns(
      rawFormData?.ds_bao_cao_vien ?? rawFormData?.workshop_speaker ?? rawFormData?.bao_cao_vien
    ),
    ds_chuong_trinh_hoi_thao: adaptWorkshopSchedule(
      rawFormData?.ds_chuong_trinh_hoi_thao ?? rawFormData?.workshop_program ?? rawFormData?.chuong_trinh_hoi_thao
    ),
    ds_phan_cong_hoi_thao: adaptWorkshopAssignment(
      rawFormData?.ds_phan_cong_hoi_thao ?? rawFormData?.workshop_assignments ?? rawFormData?.phan_cong_hoi_thao
    ),
    kinh_phi_hoi_thao: normalizeMultiline(
      formData.workshop_budget || formData.kinh_phi_hoi_thao || ''
    ),
    // Bảng rủi ro Mục X
    ds_danh_gia_rui_ro: adaptRiskTable(
      rawFormData?.ds_danh_gia_rui_ro ?? rawFormData?.risks ?? rawFormData?.danh_gia_rui_ro ?? rawFormData?.risk_management
    ),
    ds_kiem_soat_rui_ro: adaptRiskControlTable(
      rawFormData?.ds_kiem_soat_rui_ro ?? rawFormData?.risk_controls ?? rawFormData?.kiem_soat_rui_ro
    ),
  };
}

/**
 * Render buffer .docx từ template chuẩn và dữ liệu Web Form
 */
export function renderDocxBuffer(formData = {}, templateId = 'tmpl-cgcn-2a', code = 'CGCN-0001', customTemplatePath = null) {
  const isCustom = Boolean(customTemplatePath && fs.existsSync(customTemplatePath));
  const { filePath: templatePath, is1a } = isCustom
    ? { filePath: customTemplatePath, is1a: true }
    : findTemplateFile(templateId);
  const templateBuffer = fs.readFileSync(templatePath);

  const zip = new PizZip(templateBuffer);
  const preXml = zip.file('word/document.xml')?.asText() || '';
  if (!isCustom && (preXml.includes('thêm tên tắt đơn vị CG') || preXml.includes('Lưu VT, KHCN.'))) {
    zip.file(
      'word/document.xml',
      preXml
        .replace(/-\s*\(\s*thêm tên tắt đơn vị CG v nhận CG\s*\)\s*;/g, '- {noi_nhan_don_vi};')
        .replace(/-\s*Lưu\s+VT,\s*KHCN\./g, '- Lưu: VT, KHCN.')
    );
  }
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter() {
      return '';
    },
  });

  const selectedTemplate = isCustom ? null : officialTemplate(templateId);
  const sigConfig = formData?._signatureConfig || formData?.signature_config || formData?.signatureConfig || null;
  const isAdditional = Boolean(selectedTemplate && !selectedTemplate.key.endsWith('a'));
  const baseData = prepareRenderData(code, formData, is1a);
  const renderData = isCustom
    ? { ...sanitizePayload(formData), ...baseData }
    : isAdditional
    ? additionalTemplateData({ ...prepareRenderData(code, formData, false), ...baseData }, formData, selectedTemplate.key, sigConfig)
    : baseData;
  doc.render(renderData);

  // Hậu xử lý DOM (Step 4: Anti-Skew & Borderless Decree 30 Signature Protection)
  applyPaginationAndSignatureProtection(doc.getZip(), { sigConfig, isAdditional, isCustom });

  const buffer = doc.getZip().generate({
    type: 'nodebuffer',
    compression: 'DEFLATE',
  });

  return { buffer, templatePath, is1a, renderData };
}

/**
 * Sinh file Word .docx mapping dữ liệu từ Web Form không lỗi định dạng
 */
export async function generateDocx(code, formData = {}, templateId = 'tmpl-cgcn-2a') {
  ensureUploadDir();

  const cleanCode = String(code || '').trim();
  const normalizedCode = cleanCode.startsWith('CGCN-') ? cleanCode : `CGCN-${cleanCode}`;
  const fileName = `${normalizedCode}.docx`;
  const outputPath = path.join(UPLOADS_DOCX_DIR, fileName);

  let customTemplatePath = null;
  if (templateId && !officialTemplate(templateId)) {
    try {
      const dbTmpl = await templateRepository.findById(templateId);
      const rawFileName = String(dbTmpl?.fileName || '').trim();
      if (rawFileName.startsWith('/uploads/templates/')) {
        const candidate = path.resolve(config.uploadDir, 'templates', path.basename(rawFileName));
        if (fs.existsSync(candidate)) {
          customTemplatePath = candidate;
        }
      }
    } catch {
      // Fallback to default template resolution if DB lookup fails
    }
  }

  const { buffer } = renderDocxBuffer(formData, templateId, normalizedCode, customTemplatePath);

  fs.writeFileSync(outputPath, buffer);

  return {
    fileName,
    filePath: `server/uploads/docx/${fileName}`,
    absolutePath: outputPath,
    fileUrl: `/uploads/docx/${fileName}`,
    code: normalizedCode,
    fileSize: `${(buffer.length / 1024).toFixed(1)} KB`,
  };
}

export const documentService = {
  generateDocx,
  renderDocxBuffer,
  prepareRenderData,
  findTemplateFile,
  sanitizePayload,
  normalizeMultiline,
  formatDocumentNumber,
  pairTwoColumns,
  getRiskLevel,
  adaptRiskTable,
  adaptRiskControlTable,
  adaptWorkshopSchedule,
  adaptWorkshopAssignment,
  applyPaginationAndSignatureProtection,
};

export default documentService;
