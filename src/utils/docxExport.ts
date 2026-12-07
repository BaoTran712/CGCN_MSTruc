import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import { saveAs } from 'file-saver';
import { Dossier, WordTemplate } from '../types';
import { normalizeNFC } from './textUtils';
import { isMau2aTemplateOrDossier, getPairedTemplate, getTemplateKey } from './templateUtils';
import { additionalTemplateData } from '../../additionalTemplateData.js';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { fetchTemplateFileBuffer } from '../services/api';
import { isDynamicTemplate } from '../constants/templateVariables';
import { formatDecree30Month, formatDecree30Day } from '../../shared/decree30Formatters.js';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/**
 * Step 3.1 & 3.2: Chuẩn hóa chuỗi nhiều dòng:
 * - Chuyển null / undefined -> ""
 * - Chuẩn hóa \r\n hoặc \r -> \n (để Docxtemplater linebreaks: true chuyển thành <w:br/>)
 * - Loại bỏ các thẻ HTML vô tình lọt vào
 */

export function formatAuthorsGroupText(rawInput: any, fallbackName = ''): string {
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

export function normalizeMultiline(str: any): string {
  if (str === null || str === undefined) return '';
  if (typeof str !== 'string') return String(str);
  return str
    .replace(/\r\n?/g, '\n')
    .replace(/<[^>]*>/g, '');
}

/**
 * Đệ quy làm sạch toàn bộ payload JSON:
 * - Chuyển mọi giá trị null / undefined thành ""
 * - Chuẩn hóa xuống dòng \r\n | \r -> \n và xóa thẻ HTML
 */
export function sanitizePayload(input: any): any {
  if (input === null || input === undefined) return '';
  if (typeof input === 'string') return normalizeMultiline(input);
  if (typeof input === 'number' || typeof input === 'boolean') return input;
  if (Array.isArray(input)) {
    return input.map((item) => sanitizePayload(item));
  }
  if (typeof input === 'object') {
    const out: Record<string, any> = {};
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
export function formatDocumentNumber(
  rawNumber?: any,
  soHieuInput?: any,
  docType = 'KH',
  unitAbbr = 'ĐV'
): { so_hieu: string; ten_don_vi: string; formatted: string } {
  const cleanUnit = normalizeMultiline(unitAbbr).trim() || 'ĐV';
  const explicitSoHieu = normalizeMultiline(soHieuInput).trim();
  const raw = normalizeMultiline(rawNumber).trim();

  const padSingleDigit = (val: string) => (/^\d$/.test(val) ? val.padStart(2, '0') : val);

  if (raw) {
    if (raw.includes('/')) {
      const idx = raw.indexOf('/');
      const left = raw.slice(0, idx).replace(/^\.+$/, '').trim();
      const right = raw.slice(idx + 1).trim();
      const finalLeft = padSingleDigit(left || explicitSoHieu) || '      ';
      const rightDashIdx = right.indexOf('-');
      const parsedUnit = rightDashIdx !== -1 ? right.slice(rightDashIdx + 1).trim() : '';
      const resolvedUnit = parsedUnit || cleanUnit;
      return {
        so_hieu: finalLeft,
        ten_don_vi: resolvedUnit,
        formatted: `${finalLeft}/${right || `${docType}-${resolvedUnit}`}`,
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

function parseStringLinesToTwoColumns(rawLines: string[]): { stt: number | string; col1: string; col2: string }[] {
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
 * Step 3.4: Adapter gom mảng nhân sự thành cặp 2 cột trên mỗi hàng (8.1, 8.2, 8.3, 9.1, 9.2)
 * Tự động đánh số stt (1, 2, 3...) và áp dụng Empty Table Safeguard nếu mảng rỗng.
 */
export function pairTwoColumns(input: any): { stt: number | string; col1: string; col2: string }[] {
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

    const strItems = valid.map((item) => normalizeMultiline(String(item)).trim()).filter(Boolean);
    return parseStringLinesToTwoColumns(strItems);
  }

  if (typeof input === 'string') {
    const lines = normalizeMultiline(input)
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      return [{ stt: '', col1: '', col2: '' }];
    }
    return parseStringLinesToTwoColumns(lines);
  }

  return [{ stt: '', col1: '', col2: '' }];
}

/**
 * Phân loại rủi ro theo R = P * S
 */
export function getRiskLevel(r: number): string {
  const val = Number(r);
  if (val <= 4) return 'Thấp';
  if (val <= 9) return 'Trung bình';
  if (val <= 15) return 'Cao';
  return 'Rất cao';
}

/**
 * Adapter bảng đánh giá rủi ro 10.1:
 * - Tự động đánh số stt (1, 2, 3...)
 * - Tự động tính r = Number(p) * Number(s)
 * - Empty Table Safeguard: nếu mảng rỗng, trả về 1 hàng trống giữ nguyên độ rộng cột
 */
export function adaptRiskTable(risks: any): any[] {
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
      const hasPS =
        rawP !== '' && rawP !== null && rawP !== undefined && rawS !== '' && rawS !== null && rawS !== undefined;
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
export function adaptRiskControlTable(controls: any): any[] {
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
function parseScheduleLine(line: string, idx: number) {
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

export function adaptWorkshopSchedule(schedule: any): any[] {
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

function parseAssignmentLine(line: string, idx: number) {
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
export function adaptWorkshopAssignment(assignments: any): any[] {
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

function getDirectChildren(parent: any, tagName?: string): any[] {
  const result: any[] = [];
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
 * 1. Lock All Table Widths & Column Grids (<w:tblLayout w:type="fixed"/>, <w:tcW w:type="dxa"/>)
 * 2. Enforce Flexible Row Heights (<w:trHeight w:hRule="atLeast"/>) & Prevent Row Splitting (<w:cantSplit/>)
 * 3. Protect Signature Blocks from Page Breaks (<w:keepLines/>, <w:keepNext/>)
 * 4. Preserve <w:sectPr> (<w:pgSz>, <w:pgMar>) 100% untouched byte-for-byte
 */
const MAX_CONTENT_DXA = 9355; // A4 11906 - Left 30mm (1701) - Right 15mm (850) theo Phụ lục I NĐ 30/2020/NĐ-CP
const SIG_GRID_6 = [1560, 1559, 1559, 1559, 1559, 1559];
const SIG_RECIPIENTS_DXA = 3929; // 42% of 9355 dxa
const SIG_RECTOR_DXA = 5426; // 58% of 9355 dxa

function cleanSigText(raw: any): string {
  return String(raw || '')
    .replace(/\u00A0/g, ' ')
    .replace(/\t+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

export function stripDuplicateResearchPrefix(input?: string | null): string {
  const normalized = String(input ?? '').normalize('NFC').trim();
  if (!normalized) return '';
  return normalized
    .replace(/^(?:(?:đề\s+tài\s+)?nghiên\s+cứu(?:\s*[:–-]\s*|\s+|$))+/gi, '')
    .trim();
}

function formatRecipientLine(raw: any): string {
  const cleaned = cleanSigText(raw);
  if (!cleaned) return '';
  const withoutLeadingDashes = cleaned.replace(/^(?:-\s*)+/, '').trim();
  if (!withoutLeadingDashes) return '';
  const withDash = `- ${withoutLeadingDashes}`;
  return /[;.]$/.test(withDash) ? withDash : `${withDash};`;
}

function resolveRectorRoleLines(rawRole: any): string[] {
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

function createRunElement(
  domDoc: any,
  text: string,
  { halfPt = 26, bold = false, italic = false }: { halfPt?: number; bold?: boolean; italic?: boolean } = {}
): any {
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
  domDoc: any,
  text: string,
  {
    jc = 'center',
    halfPt = 26,
    bold = false,
    italic = false,
    before = 0,
    after = 0,
    line = 252,
    keepNext = false,
  }: {
    jc?: string;
    halfPt?: number;
    bold?: boolean;
    italic?: boolean;
    before?: number;
    after?: number;
    line?: number;
    keepNext?: boolean;
  } = {}
): any {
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

function createBorderlessTblPr(
  domDoc: any,
  totalW = MAX_CONTENT_DXA,
  cellMargins = { top: 20, bottom: 20, left: 40, right: 40 }
): any {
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

function createTblGrid(domDoc: any, colWidths: number[]): any {
  const tblGrid = domDoc.createElementNS(W_NS, 'w:tblGrid');
  for (const w of colWidths) {
    const col = domDoc.createElementNS(W_NS, 'w:gridCol');
    col.setAttribute('w:w', String(w));
    tblGrid.appendChild(col);
  }
  return tblGrid;
}

function createTableCell(domDoc: any, widthDxa: number, gridSpan = 1): any {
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
  domDoc: any,
  widthDxa: number,
  {
    titleLines = [],
    signerName = '',
    blankLines = 3,
    gridSpan = 1,
    beforeTop = 0,
    keepNextOnLast = false,
  }: {
    titleLines?: string[];
    signerName?: string;
    blankLines?: number;
    gridSpan?: number;
    beforeTop?: number;
    keepNextOnLast?: boolean;
  }
): any {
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

function extractParagraphLinesWithBreaks(pNode: any): string[] {
  const lines = [''];
  const appendSegment = (str: string) => {
    const parts = String(str || '').replace(/\r\n?/g, '\n').split('\n');
    lines[lines.length - 1] += parts[0];
    for (let i = 1; i < parts.length; i++) {
      lines.push(parts[i]);
    }
  };
  const walk = (node: any) => {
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

function extractCellLines(tc: any): string[] {
  const ps = getDirectChildren(tc, 'w:p');
  const out: string[] = [];
  for (const p of ps) {
    out.push(...extractParagraphLinesWithBreaks(p));
  }
  return out;
}

function clearElementChildren(el: any): void {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function rebuildRecipientsAndRectorTable(tbl: any, domDoc: any, sigConfig: any): void {
  const rows = getDirectChildren(tbl, 'w:tr');
  const extractedRecipients: string[] = [];
  const extractedBghLines: string[] = [];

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

  const parsedRoleLines: string[] = [];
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

  const finalRecipients: string[] =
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

function splitOverflowDepartments(entries: any[]): any[] {
  const expanded: any[] = [];
  for (const entry of entries) {
    const joined = entry.titleLines.join('\n');
    if (entry.titleLines.length > 1 && entry.rawLines && /\n\n+/.test(entry.rawLines.join('\n'))) {
      const chunks: string[][] = [];
      let cur: string[] = [];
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

function appendSignatureGroupRows(
  tbl: any,
  domDoc: any,
  entries: any[],
  { isFirstGroup = false, keepNext = true }: { isFirstGroup?: boolean; keepNext?: boolean } = {}
): void {
  const chunkRows: any[][] = [];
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

function findSignerForTitle(titleLines: string[], deptSigners: Record<string, string> | undefined): string {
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

function normalizeOtherSignatureTable(
  tbl: any,
  domDoc: any,
  sigConfig: any,
  isAdditional: boolean,
  isLastInDoc: boolean
): any {
  const rows = getDirectChildren(tbl, 'w:tr');
  if (rows.length === 0) return null;

  const recipRowIdx = rows.findIndex((tr) => /Nơi nhận/i.test(tr.textContent || ''));
  let createdRecipTbl: any = null;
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

  let groups: any[][] = [];

  if (workRows.length === 1) {
    const cells = getDirectChildren(workRows[0], 'w:tc');
    const entries: any[] = [];
    for (const tc of cells) {
      const rawLines = extractCellLines(tc);
      const nonEmpty = rawLines.filter(Boolean);
      if (nonEmpty.length === 0) continue;
      const titleLines: string[] = [];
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
    for (let rIdx = 0; rIdx < workRows.length; rIdx++) {
      const tr = workRows[rIdx];
      const cells = getDirectChildren(tr, 'w:tc');
      const cellData: any[] = [];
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

  const deptSigners: Record<string, string> = sigConfig?.departmentSigners || {};
  if (sigConfig && !isAdditional && Array.isArray(sigConfig.departments)) {
    const deptEntries = sigConfig.departments
      .map((dept: string) => cleanSigText(dept))
      .filter(Boolean)
      .map((dept: string) => ({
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

export function applyPaginationAndSignatureProtection(
  zip: any,
  dossierOrOptions?: Dossier | { sigConfig?: any; isAdditional?: boolean }
): void {
  const xmlString = zip.file('word/document.xml').asText();
  const domDoc = new DOMParser().parseFromString(xmlString, 'text/xml');

  const isAdditional = Boolean((dossierOrOptions as any)?.isAdditional);
  const sigConfig =
    (dossierOrOptions as any)?.sigConfig ||
    (dossierOrOptions as any)?.signature_config ||
    (dossierOrOptions as any)?.signatureConfig ||
    null;

  // Kiểm tra nếu là Mẫu 2a và không tổ chức hội thảo -> Tự động ẩn luôn Quản lý rủi ro (Tiêu đề và 2 bảng rủi ro)
  const dossier = dossierOrOptions as Dossier | undefined;
  const rawData = { ...(dossier?.formData || {}), ...(dossier?.formData2a || {}) };
  const hasHoiThao =
    rawData.co_hoi_thao !== undefined
      ? Boolean(
          rawData.co_hoi_thao &&
            rawData.co_hoi_thao !== 'Không tổ chức hội thảo (ẩn Mục IX)' &&
            rawData.co_hoi_thao !== 'false'
        )
      : rawData.has_hoi_thao !== undefined
        ? Boolean(rawData.has_hoi_thao && rawData.has_hoi_thao !== 'false')
        : rawData.has_workshop !== undefined
          ? Boolean(rawData.has_workshop && rawData.has_workshop !== 'false')
          : Boolean(
              rawData.workshop_chair ||
                rawData.workshop_speaker ||
                rawData.workshop_program ||
                rawData.chu_toa ||
                rawData.bao_cao_vien ||
                (Array.isArray(rawData.ds_chu_toa) && rawData.ds_chu_toa.length > 0) ||
                (Array.isArray(rawData.ds_bao_cao_vien) && rawData.ds_bao_cao_vien.length > 0) ||
                (Array.isArray(rawData.ds_chuong_trinh_hoi_thao) &&
                  rawData.ds_chuong_trinh_hoi_thao.length > 0)
            );

  const body = domDoc.getElementsByTagName('w:body')[0];
  if (!hasHoiThao && body) {
    const nodesToRemove: any[] = [];
    const children = Array.from(body.childNodes);
    for (const node of children) {
      const text = (node.textContent || '').trim();
      if (node.nodeName === 'w:p') {
        if (
          /quản lý rủi ro/i.test(text) ||
          /xác định và đánh giá rủi ro/i.test(text) ||
          /biện pháp kiểm soát rủi ro/i.test(text) ||
          /thang đánh giá:\s*p/i.test(text)
        ) {
          nodesToRemove.push(node);
        }
      } else if (node.nodeName === 'w:tbl') {
        if (
          /khả năng xảy ra\s*\(p\)/i.test(text) ||
          /biện pháp kiểm soát/i.test(text)
        ) {
          nodesToRemove.push(node);
        }
      }
    }
    for (const node of nodesToRemove) {
      body.removeChild(node);
    }
  }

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
  const signatureTables: any[] = [];

  for (let t = 0; t < allTables.length; t++) {
    const tbl = allTables[t];
    const text = tbl.textContent || '';
    const isSignatureTable = t > 0 && signatureKeywords.some((kw) => text.includes(kw));

    if (isSignatureTable) {
      signatureTables.push(tbl);
      continue;
    }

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

  // Chuẩn hóa mọi bảng chữ ký sang Borderless Fixed Table (Nghị định 30/2020/NĐ-CP)
  const normalizedSigTables: any[] = [];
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

  // 4.6: Chuẩn hóa Nghị định 30/2020/NĐ-CP (lề A4, Times New Roman #000000, line 1.15, thụt 1cm)
  enforceDecree30DocxFormatting(zip, domDoc, normalizedSigTables);

  const updatedXml = new XMLSerializer().serializeToString(domDoc);
  zip.file('word/document.xml', updatedXml);
}

function enforceRunFont(rPr: any, domDoc: any, halfPt: number = 26, preserveTinySpacer = false): void {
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

function setParagraphRunsSize(pNode: any, domDoc: any, halfPt: number, preserveTinySpacer = false): void {
  const pPr = getDirectChildren(pNode, 'w:pPr')[0];
  if (pPr) {
    const pRPr = getDirectChildren(pPr, 'w:rPr')[0];
    if (pRPr) enforceRunFont(pRPr, domDoc, halfPt, preserveTinySpacer);
  }
  const runs = Array.from(pNode.getElementsByTagName('w:r')) as any[];
  for (const r of runs) {
    let rPr = getDirectChildren(r, 'w:rPr')[0];
    if (!rPr) {
      rPr = domDoc.createElementNS(W_NS, 'w:rPr');
      r.insertBefore(rPr, r.firstChild);
    }
    enforceRunFont(rPr, domDoc, halfPt, preserveTinySpacer);
  }
}

function setTableColumnWidths(tbl: any, domDoc: any, colWidths: number[]): void {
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

function enforceDecree30DocxFormatting(zip: any, domDoc: any, signatureTables: any[]): void {
  // 1. Lề trang A4 chuẩn Phụ lục I Phần I Mục I.3 NĐ 30/2020/NĐ-CP:
  // Trái 30mm (1701 dxa), Phải 15mm (850 dxa), Trên/Dưới 20mm (1134 dxa)
  const sectPrList = Array.from(domDoc.getElementsByTagName('w:sectPr')) as any[];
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
    pgMar.setAttribute('w:top', '1134');
    pgMar.setAttribute('w:right', '850');
    pgMar.setAttribute('w:bottom', '1134');
    pgMar.setAttribute('w:left', '1701');
    pgMar.setAttribute('w:header', '567');
    pgMar.setAttribute('w:footer', '567');
    pgMar.setAttribute('w:gutter', '0');
  }

  // 2. Đồng bộ kích thước bảng trong 9071 dxa & cỡ chữ NĐ30 theo từng loại bảng
  const allTables = Array.from(domDoc.getElementsByTagName('w:tbl')) as any[];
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

    // Không cho bảng thụt âm sang lề trái 30mm
    const tblInd = getDirectChildren(tblPr, 'w:tblInd')[0];
    if (tblInd) {
      const indVal = Number(tblInd.getAttribute('w:w') || 0);
      if (indVal < 0) tblInd.setAttribute('w:w', '0');
    }

    const tblGrid = getDirectChildren(tbl, 'w:tblGrid')[0];
    const gridColEls = tblGrid ? getDirectChildren(tblGrid, 'w:gridCol') : [];
    const colCount = gridColEls.length;
    const totalGridW = gridColEls.reduce((s, el) => s + Number(el.getAttribute('w:w') || 0), 0);

    if (isHeaderTbl && colCount === 2) {
      // Cột trái 43.5% (4069 dxa), cột phải 56.5% (5286 dxa) trong 9355 dxa vùng in NĐ 30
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
      const newColWidths: number[] = [];
      for (let i = 0; i < gridColEls.length; i++) {
        const rawW = Number(gridColEls[i].getAttribute('w:w') || 0);
        const scaled = i === gridColEls.length - 1 ? MAX_CONTENT_DXA - acc : Math.max(200, Math.round(rawW * ratio));
        acc += scaled;
        newColWidths.push(scaled);
      }
      setTableColumnWidths(tbl, domDoc, newColWidths);
    }

    // Đặt cell padding 4px 6px (60/90 dxa) cho các bảng dữ liệu (không phải header/chữ ký)
    if (t > 0 && !isSig) {
      let tblCellMar = getDirectChildren(tblPr, 'w:tblCellMar')[0];
      if (!tblCellMar) {
        tblCellMar = domDoc.createElementNS(W_NS, 'w:tblCellMar');
        tblPr.appendChild(tblCellMar);
      }
      const margins: Record<string, string> = {
        'w:top': '60',
        'w:bottom': '60',
        'w:left': '90',
        'w:right': '90',
      };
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

    // Áp dụng cỡ chữ chuẩn NĐ30/2020/NĐ-CP bên trong bảng
    const rows = getDirectChildren(tbl, 'w:tr');
    for (const tr of rows) {
      const cells = getDirectChildren(tr, 'w:tc');
      for (const tc of cells) {
        const cellText = (tc.textContent || '').trim();
        const isRecipientsCell = isSig && /Nơi nhận/i.test(cellText);
        const cellPs = Array.from(tc.getElementsByTagName('w:p')) as any[];
        for (const p of cellPs) {
          const pText = (p.textContent || '').trim();
          if (!pText) {
            setParagraphRunsSize(p, domDoc, 26, true);
            continue;
          }
          if (isHeaderTbl) {
            // Tránh rớt chữ "THƠ" đứng lẻ 1 dòng khi tiêu đề là "TRƯỜNG ĐẠI HỌC Y DƯỢC CẦN THƠ"
            if (/TRƯỜNG\s+ĐẠI\s+HỌC\s+Y\s+DƯỢC\s+CẦN\s+THƠ/i.test(pText)) {
              const tNodes = Array.from(p.getElementsByTagName('w:t')) as any[];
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
            // Quốc hiệu & Tên cơ quan: 12pt (24); Tiêu ngữ, Số hiệu, Địa danh ngày tháng: 13pt (26)
            if (/Độc lập|Số:|ngày\s+.*tháng\s+.*năm/i.test(pText)) {
              setParagraphRunsSize(p, domDoc, 26);
            } else {
              setParagraphRunsSize(p, domDoc, 24);
            }
          } else if (isRecipientsCell) {
            // Nơi nhận: nhãn 12pt (24), danh sách nơi nhận 11pt (22) theo NĐ30
            if (/^Nơi nhận/i.test(pText)) {
              setParagraphRunsSize(p, domDoc, 24);
            } else {
              setParagraphRunsSize(p, domDoc, 22);
            }
          } else if (!isSig && colCount >= 5) {
            // Bảng nhiều cột (6-7 cột như 10.1, 10.2): 11pt (22) theo NĐ30
            setParagraphRunsSize(p, domDoc, 22);
          } else if (!isSig && colCount >= 3) {
            // Bảng 3-4 cột (9.3, 9.4): 12pt (24) theo NĐ30
            setParagraphRunsSize(p, domDoc, 24);
          } else {
            setParagraphRunsSize(p, domDoc, 26);
          }
        }
      }
    }
  }

  // 3. Định dạng Times New Roman & cỡ chữ chuẩn NĐ30, co giãn gọn 1 trang A4
  const body = domDoc.getElementsByTagName('w:body')[0];
  if (body) {
    const bodyChildren = Array.from(body.childNodes) as any[];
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
        const tNodes = Array.from(p.getElementsByTagName('w:t')) as any[];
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

  // 4. Đồng bộ Times New Roman 13pt mặc định trong word/styles.xml (giữ nguyên spacer nhỏ)
  const stylesFile = zip.file('word/styles.xml');
  if (stylesFile) {
    const stylesDom = new DOMParser().parseFromString(stylesFile.asText(), 'text/xml');
    const rPrNodes = Array.from(stylesDom.getElementsByTagName('w:rPr')) as any[];
    for (const rPr of rPrNodes) {
      enforceRunFont(rPr, stylesDom, 26, true);
    }
    zip.file('word/styles.xml', new XMLSerializer().serializeToString(stylesDom));
  }
}

/**
 * Xây dựng tập hợp biến mapping cho Docxtemplater (Mẫu 1a & Mẫu 2a)
 */
export function buildDocxRenderData(dossier: Dossier, isMau1a: boolean): Record<string, any> {
  const rawFormData = {
    ...((dossier as any).form_data || {}),
    ...(dossier.formData || {}),
  };
  const d = sanitizePayload(rawFormData);
  const docDateMatch = String(d.document_date || '').trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const dateObj = new Date(dossier.createdAt || Date.now());
  const day = formatDecree30Day(d.ngay || (docDateMatch ? docDateMatch[3] : dateObj.getDate()));
  const month = formatDecree30Month(d.thang || (docDateMatch ? docDateMatch[2] : dateObj.getMonth() + 1));
  const year = String(d.nam || (docDateMatch ? docDateMatch[1] : dateObj.getFullYear()));
  const dept =
    d.department ||
    d.department_name ||
    d.don_vi ||
    d.ten_don_vi ||
    dossier.department_name ||
    dossier.createdBy?.department ||
    'Khoa Y';
  const unitAbbr =
    d.don_vi_viet_tat ||
    d.ten_don_vi ||
    dept
      .split(/\s+/)
      .filter(Boolean)
      .map((w: string) => w[0])
      .join('')
      .toUpperCase() ||
    'ĐV';
  const fullName = d.full_name || d.ho_ten || dossier.createdBy?.name || '';

  const sigConfig = (dossier as any).signature_config || (dossier as any).signatureConfig;
  const dsPhongBanKy = sigConfig?.departments || ['Phòng KH&CN', 'Phòng TCKT'];
  const chucDanhBgh = sigConfig?.rectorRole || 'HIỆU TRƯỞNG';
  const nguoiKyBgh = cleanSigText(sigConfig?.rectorSignerName || '');
  const dsNoiNhan = sigConfig?.recipients || [
    `Như kính gửi (${unitAbbr})`,
    ...(dsPhongBanKy.includes('Phòng TCKT') ? ['TCKT'] : []),
    'TTDV&ĐTTNCXH',
    'Lưu: VT, KHCN.'
  ];
  const donViChuQuan = normalizeMultiline(
    d.don_vi_chu_quan || d.governing_body || dept.toUpperCase()
  );
  const tenDeTai = normalizeMultiline(
    d.ten_de_tai || d.research_title || d.product_name || (dossier as any).ten_de_tai || ''
  );
  const truongDonViNhan = normalizeMultiline(
    d.receiver_manager || d.truong_don_vi_nhan || ''
  );
  const donViNhan = normalizeMultiline(
    d.don_vi_nhan || d.receiving_party || d.ben_nhan_chuyen_giao || ''
  );
  const rawTruongDonVi = normalizeMultiline(
    d.truong_don_vi || (dossier as any).truong_don_vi || ''
  );
  const truongDonVi =
    rawTruongDonVi.trim() === 'PGS.TS. Nguyễn Văn A' || rawTruongDonVi.trim() === 'Phòng KH&CN'
      ? ''
      : rawTruongDonVi;

  if (isMau1a) {
    const docNumInfo = formatDocumentNumber(
      d.proposal_number || d.so_to_trinh || '',
      d.so_hieu || '',
      'TTr',
      unitAbbr
    );

    return {
      ...d,
      don_vi_chu_quan: donViChuQuan,
      don_vi_uppercase: dept.toUpperCase(),
      so_hieu: docNumInfo.so_hieu,
      so_bien_ban: d.so_bien_ban || docNumInfo.so_hieu,
      ten_don_vi: docNumInfo.ten_don_vi,
      so_to_trinh: docNumInfo.formatted,
      ngay: day,
      thang: month,
      nam: year,
      ho_ten: fullName,
      chuc_danh: d.position || d.chuc_danh || '',
      dien_thoai: d.phone || d.dien_thoai || '',
      email: d.email || '',
      ten_de_tai: stripDuplicateResearchPrefix(tenDeTai),
      muc_dich: normalizeMultiline(d.purpose || d.muc_dich || ''),
      nhu_cau_tiep_nhan: normalizeMultiline(d.receiver_needs || d.nhu_cau_tiep_nhan || ''),
      dap_ung_thuc_hien: normalizeMultiline(d.provider_capacity || d.dap_ung_thuc_hien || ''),
      muc_tieu: normalizeMultiline(d.transfer_goals || d.muc_tieu || ''),
      doi_tuong: normalizeMultiline(d.transfer_target || d.doi_tuong || ''),
      phuong_thuc: normalizeMultiline(d.transfer_method || d.phuong_thuc || ''),
      hinh_thuc: normalizeMultiline(d.transfer_form || d.hinh_thuc || 'Chuyển giao công nghệ độc lập.'),
      quyen_chuyen_giao: normalizeMultiline(d.transfer_rights || d.quyen_chuyen_giao || ''),
      thoi_gian: normalizeMultiline(d.transfer_time || d.thoi_gian || ''),
      dia_diem: normalizeMultiline(d.transfer_location || d.dia_diem || ''),
      thanh_phan: normalizeMultiline(d.attendees || d.thanh_phan || ''),
      kinh_phi: normalizeMultiline(d.funding_source || d.financial_plan || d.kinh_phi || ''),
      truong_don_vi: truongDonVi,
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
    d.plan_code || d.so_ke_hoach || '',
    d.so_hieu || '',
    'KH',
    unitAbbr
  );

  const hasHoiThao =
    rawFormData.co_hoi_thao !== undefined
      ? Boolean(
          rawFormData.co_hoi_thao &&
            rawFormData.co_hoi_thao !== 'Không tổ chức hội thảo (ẩn Mục IX)' &&
            rawFormData.co_hoi_thao !== 'false'
        )
      : rawFormData.has_hoi_thao !== undefined
        ? Boolean(rawFormData.has_hoi_thao && rawFormData.has_hoi_thao !== 'false')
        : rawFormData.has_workshop !== undefined
          ? Boolean(rawFormData.has_workshop && rawFormData.has_workshop !== 'false')
          : Boolean(
              d.workshop_chair ||
                d.workshop_speaker ||
                d.workshop_program ||
                d.chu_toa ||
                d.bao_cao_vien ||
                (Array.isArray(d.ds_chu_toa) && d.ds_chu_toa.length > 0) ||
                (Array.isArray(d.ds_bao_cao_vien) && d.ds_bao_cao_vien.length > 0) ||
                (Array.isArray(d.ds_chuong_trinh_hoi_thao) && d.ds_chuong_trinh_hoi_thao.length > 0)
            );

  const rawTransferCost = rawFormData.transfer_cost ?? rawFormData.chi_phi;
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
    ...d,
    don_vi_chu_quan: donViChuQuan,
    so_hieu: docNumInfo.so_hieu,
    so_bien_ban: d.so_bien_ban || docNumInfo.so_hieu,
    ten_don_vi: docNumInfo.ten_don_vi,
    so_ke_hoach: docNumInfo.formatted,
    don_vi_uppercase: dept.toUpperCase(),
    don_vi_viet_tat: unitAbbr,
    ngay: day,
    thang: month,
    nam: year,
    ten_san_pham: normalizeMultiline(d.product_name || d.ten_san_pham || d.research_title || ''),
    ho_ten: fullName,
    truong_don_vi_nhan: truongDonViNhan,
    don_vi_nhan: donViNhan,
    dien_thoai: normalizeMultiline(d.phone || d.dien_thoai || ''),
    email: normalizeMultiline(d.email || ''),
    muc_dich: normalizeMultiline(d.purpose || d.muc_dich || ''),
    nhom_tac_gia: formatAuthorsGroupText(rawFormData.ds_nhom_tac_gia ?? d.authors_group ?? d.nhom_tac_gia, fullName),
    loai_hinh_san_pham: normalizeMultiline(d.product_type || d.loai_hinh_san_pham || ''),
    phuong_thuc: normalizeMultiline(d.transfer_method || d.phuong_thuc || ''),
    ben_nhan_chuyen_giao: normalizeMultiline(d.receiving_party || d.ben_nhan_chuyen_giao || ''),
    noi_nhan_don_vi: `${normalizeMultiline(d.receiving_party || d.ben_nhan_chuyen_giao || 'Đơn vị nhận chuyển giao')}, ${unitAbbr}`,
    thoi_gian: /^\d{4}-\d{2}-\d{2}$/.test(String(d.transfer_date || '').trim())
      ? new Date(d.transfer_date).toLocaleDateString('vi-VN')
      : normalizeMultiline(d.transfer_date || d.transfer_time || d.thoi_gian || ''),
    dia_diem: normalizeMultiline(d.transfer_location || d.dia_diem || ''),
    chi_phi: formattedChiPhi,
    // Nhân sự 2 cột Mục VIII
    ds_ban_chi_dao: pairTwoColumns(
      rawFormData.ds_ban_chi_dao ?? rawFormData.steering_committee ?? rawFormData.ban_chi_dao
    ),
    ds_ban_to_chuc: pairTwoColumns(
      rawFormData.ds_ban_to_chuc ?? rawFormData.organizing_committee ?? rawFormData.ban_to_chuc
    ),
    ds_nhan_su: pairTwoColumns(
      rawFormData.ds_nhan_su ?? rawFormData.implementing_staff ?? rawFormData.nhan_su
    ),
    // Khối điều kiện Mục IX & Mục X
    co_hoi_thao: hasHoiThao,
    has_hoi_thao: hasHoiThao,
    so_la_ma_rui_ro: 'X',
    so_muc_rui_ro: '10',
    ds_chu_toa: pairTwoColumns(rawFormData.ds_chu_toa ?? rawFormData.workshop_chair ?? rawFormData.chu_toa),
    ds_bao_cao_vien: pairTwoColumns(
      rawFormData.ds_bao_cao_vien ?? rawFormData.workshop_speaker ?? rawFormData.bao_cao_vien
    ),
    ds_chuong_trinh_hoi_thao: adaptWorkshopSchedule(
      rawFormData.ds_chuong_trinh_hoi_thao ?? rawFormData.workshop_program ?? rawFormData.chuong_trinh_hoi_thao
    ),
    ds_phan_cong_hoi_thao: adaptWorkshopAssignment(
      rawFormData.ds_phan_cong_hoi_thao ?? rawFormData.workshop_assignments ?? rawFormData.phan_cong_hoi_thao
    ),
    kinh_phi_hoi_thao: normalizeMultiline(d.workshop_budget || d.kinh_phi_hoi_thao || ''),
    // Bảng rủi ro Mục X
    ds_danh_gia_rui_ro: adaptRiskTable(
      rawFormData.ds_danh_gia_rui_ro ?? rawFormData.risks ?? rawFormData.danh_gia_rui_ro ?? rawFormData.risk_management
    ),
    ds_kiem_soat_rui_ro: adaptRiskControlTable(
      rawFormData.ds_kiem_soat_rui_ro ?? rawFormData.risk_controls ?? rawFormData.kiem_soat_rui_ro
    ),
    ten_de_tai: tenDeTai,
    truong_don_vi: truongDonVi,
    ds_phong_ban_ky: dsPhongBanKy,
    chuc_danh_bgh: chucDanhBgh,
    nguoi_ky_bgh: nguoiKyBgh,
    ds_noi_nhan: dsNoiNhan,
  };
}

/**
 * HÀM XUẤT FILE WORD CHUẨN ZERO-MUTATION TEMPLATE CLONING:
 * Nạp biểu mẫu chuẩn gốc (/templates/mau_1a_chuan.docx hoặc /templates/mau_2a_chuan.docx),
 * render bằng PizZip + Docxtemplater và áp dụng khóa cấu trúc bảng OpenXML (Dimension Lock).
 */
export async function generateSingleDocxBlob(
  rawDossier: Dossier,
  isMau1a: boolean
): Promise<{ blob: Blob; fileName: string }> {
  const dossier = normalizeNFC(rawDossier);
  const selectedTemplate = getPairedTemplate(dossier, isMau1a ? '1' : '2');
  const key = getTemplateKey(selectedTemplate)!;
  const outFileName = `${dossier.code}_Mau_${key}_${isMau1a ? 'To_trinh' : 'Ke_hoach'}.docx`;
  const templateUrl = `/templates/mau_${key}_chuan.docx`;

  const resp = await fetch(templateUrl, { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`Không thể tải biểu mẫu chuẩn từ ${templateUrl} (HTTP ${resp.status})`);
  }

  const buffer = await resp.arrayBuffer();
  const zip = new PizZip(buffer);
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter() {
      return '';
    },
  });

  const isAdditional = !key.endsWith('a');
  const renderDossier = isAdditional ? {
    ...dossier,
    formData: {
      ...(dossier.formData2a || dossier.form_data_2a || {}),
      ...(dossier.formData1a || dossier.form_data_1a || {}),
      ...(dossier.form_data || {}),
      ...(dossier.formData || {}),
    },
  } : dossier;
  const baseData = buildDocxRenderData(renderDossier, isMau1a);
  const renderData = isAdditional
    ? additionalTemplateData({ ...buildDocxRenderData(renderDossier, false), ...baseData }, renderDossier.formData, key, dossier.signature_config || dossier.signatureConfig)
    : baseData;
  doc.render(renderData);

  // Hậu xử lý DOM OpenXML: khóa kích thước bảng (fixed dxa), cantSplit và bảo vệ chữ ký
  applyPaginationAndSignatureProtection(doc.getZip(), {
    sigConfig: dossier.signature_config || dossier.signatureConfig || null,
    isAdditional,
  });

  const blob = doc.getZip().generate({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    compression: 'DEFLATE',
  });

  return { blob, fileName: outFileName };
}

/**
 * Tự động bơm dữ liệu vào CẢ 2 FILE WORD (Tờ trình Mẫu 1a + Kế hoạch Mẫu 2a)
 * Đáp ứng nghiệp vụ Cô Trúc: Tờ trình & Kế hoạch thường đi chung 1 lượt.
 */
export async function generateAndDownloadBothDocx(rawDossier: Dossier): Promise<void> {
  const file1 = await generateSingleDocxBlob(rawDossier, true);
  saveAs(file1.blob, file1.fileName);

  // Nghỉ 450ms để trình duyệt không chặn pop-up multi-download
  setTimeout(async () => {
    try {
      const file2 = await generateSingleDocxBlob(rawDossier, false);
      saveAs(file2.blob, file2.fileName);
    } catch (err) {
      console.error('Lỗi khi tải file thứ hai:', err);
    }
  }, 450);
}

/**
 * Render biểu mẫu động (.docx do Admin tải lên từ Giao diện Quản lý biểu mẫu)
 */
export async function generateDynamicDocxBlob(
  rawDossier: Dossier,
  tmpl: WordTemplate,
  fileIndex?: number,
  customLabel?: string
): Promise<{ blob: Blob; fileName: string }> {
  const dossier = normalizeNFC(rawDossier);
  const buffer = await fetchTemplateFileBuffer(tmpl.id, fileIndex);
  const zip = new PizZip(buffer);
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter() {
      return '';
    },
  });

  const rawFormData = dossier.formData || dossier.form_data || {};
  const baseData = buildDocxRenderData(dossier, true);
  const renderData = {
    ...sanitizePayload(rawFormData),
    ...baseData,
  };
  doc.render(renderData);

  applyPaginationAndSignatureProtection(doc.getZip(), dossier);

  const blob = doc.getZip().generate({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    compression: 'DEFLATE',
  });

  const safeCode = String(customLabel || tmpl.code || 'Bieu_mau')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const outFileName = `${dossier.code}_${safeCode || 'Bieu_mau'}.docx`;
  return { blob, fileName: outFileName };
}

export async function generateAndDownloadDocx(
  rawDossier: Dossier,
  rawTemplate?: WordTemplate,
  forcedType?: '1a' | '2a'
): Promise<void> {
  const dossier = normalizeNFC(rawDossier);

  if (rawTemplate && isDynamicTemplate(rawTemplate)) {
    const bundle = rawTemplate.bundleFiles;
    if (Array.isArray(bundle) && bundle.length > 1) {
      for (let i = 0; i < bundle.length; i += 1) {
        const { blob, fileName } = await generateDynamicDocxBlob(
          dossier,
          rawTemplate,
          i,
          bundle[i].label || `${rawTemplate.code}_${i + 1}`
        );
        saveAs(blob, fileName);
        if (i < bundle.length - 1) {
          await new Promise((r) => setTimeout(r, 450));
        }
      }
      return;
    }
    const { blob, fileName } = await generateDynamicDocxBlob(dossier, rawTemplate);
    saveAs(blob, fileName);
    return;
  }

  const isMau2a =
    forcedType === '2a'
      ? true
      : forcedType === '1a'
      ? false
      : isMau2aTemplateOrDossier(dossier, rawTemplate);

  const isMau1a = !isMau2a;

  const { blob, fileName } = await generateSingleDocxBlob({ ...dossier, templateId: rawTemplate?.id || dossier.templateId }, isMau1a);
  saveAs(blob, fileName);
}
