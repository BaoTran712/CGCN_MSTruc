import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import PizZip from 'pizzip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { templateRepository } from '../repositories/templateRepository.js';
import { config } from '../utils/config.js';
import { officialTemplate } from '../utils/templateIdentity.js';
import { convertOffice } from './officeConverter.js';
import {
  prepareRenderData,
  sanitizePayload,
  applyPaginationAndSignatureProtection,
} from './documentService.js';
import Docxtemplater from 'docxtemplater';

/**
 * Chuẩn hóa mọi định dạng Word (.doc, .docx, .docm, .dotx, .dot, .rtf, .odt)
 * sang chuẩn .docx (ECMA-376) bằng Microsoft Word / LibreOffice nếu cần.
 */
export async function normalizeWordBufferToDocx(buffer, originalName = 'template.docx') {
  if (!buffer || buffer.length < 4) {
    const err = new Error('Tệp tải lên rỗng hoặc không hợp lệ.');
    err.statusCode = 400;
    throw err;
  }

  const ext = path.extname(originalName || '').toLowerCase();
  const isZipMagic = buffer[0] === 80 && buffer[1] === 75;

  // Nếu đã là .docx chuẩn ZIP thì dùng trực tiếp, không cần chuyển đổi
  if (ext === '.docx' && isZipMagic) {
    return buffer;
  }

  // Các định dạng Word khác (.doc, .docm, .dotx, .dot, .rtf, .odt) -> chuyển sang .docx chuẩn
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'cgcn-tmpl-conv-'));
  try {
    const safeExt = ['.doc', '.docx', '.docm', '.dotx', '.dot', '.rtf', '.odt'].includes(ext)
      ? ext
      : '.doc';
    const inPath = path.join(tempDir, `input${safeExt}`);
    const outPath = path.join(tempDir, 'output.docx');
    await fsp.writeFile(inPath, buffer);
    await convertOffice(inPath, outPath, 'docx');
    const converted = await fsp.readFile(outPath);
    assertValidDocxBuffer(converted);
    return converted;
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => { });
  }
}

function assertValidDocxBuffer(buffer) {
  if (!buffer || buffer.length < 4 || buffer[0] !== 80 || buffer[1] !== 75) {
    const err = new Error('Tệp tải lên không phải định dạng Word (.docx) hợp lệ.');
    err.statusCode = 400;
    throw err;
  }
}

/**
 * Lấy tất cả các thẻ <w:t> thuộc trực tiếp đoạn <w:p> (bỏ qua <w:p> lồng nhau).
 * Dùng chung cho cả bước đọc xem trước lẫn bước tiêm {ten_bien} để đảm bảo khớp 100% vị trí ký tự.
 */
function getDirectParagraphTextNodes(pNode) {
  const nodes = [];
  const walk = (node) => {
    if (!node || !node.childNodes) return;
    for (let i = 0; i < node.childNodes.length; i += 1) {
      const child = node.childNodes[i];
      if (child.nodeType !== 1) continue;
      if (child.nodeName === 'w:p') continue;
      if (child.nodeName === 'w:t') {
        nodes.push(child);
      } else {
        walk(child);
      }
    }
  };
  walk(pNode);
  return nodes;
}

function hasAncestorTag(node, tagName) {
  let cur = node?.parentNode;
  while (cur) {
    if (cur.nodeName === tagName) return true;
    cur = cur.parentNode;
  }
  return false;
}

/**
 * Đọc toàn bộ các đoạn văn bản từ word/document.xml để hiển thị cho Admin tô đỏ chỗ cần điền.
 */
export function inspectDocxDocument(buffer) {
  assertValidDocxBuffer(buffer);
  const variables = extractDocxVariables(buffer);
  const zip = new PizZip(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    return { variables, paragraphs: [] };
  }

  const dom = new DOMParser().parseFromString(docFile.asText(), 'application/xml');
  const pList = dom.getElementsByTagName('w:p');
  const paragraphs = [];

  for (let i = 0; i < pList.length; i += 1) {
    const pNode = pList[i];
    const textNodes = getDirectParagraphTextNodes(pNode);
    const text = textNodes.map((n) => n.textContent || '').join('');
    if (!text.trim()) continue;

    let align = 'left';
    const jcNodes = pNode.getElementsByTagName('w:jc');
    if (jcNodes.length > 0) {
      const val = jcNodes[0].getAttribute('w:val');
      if (val) align = val;
    }

    const boldNodes = pNode.getElementsByTagName('w:b');
    const bold = boldNodes.length > 0 && boldNodes[0].getAttribute('w:val') !== '0';

    paragraphs.push({
      index: i,
      text,
      align,
      bold,
      inTable: hasAncestorTag(pNode, 'w:tc'),
    });
  }

  return { variables, paragraphs };
}

const BASELINE_LABELS = {
  '1a': 'Mẫu 1a (Tờ trình chuẩn)',
  '1b': 'Mẫu 1b (Tờ trình sản phẩm)',
  '2a': 'Mẫu 2a (Kế hoạch chuẩn)',
  '2b': 'Mẫu 2b (Kế hoạch ngoài trường)',
};

function normalizeForCompare(str = '') {
  return String(str)
    .replace(/\{[a-zA-Z0-9_]+\}/g, ' ')
    .replace(/[.…_:/\\\-–—(),;'"“”\[\]]+/g, ' ')
    .replace(/\b\d+\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function getBaselineDocxPath(key) {
  const safeKey = BASELINE_LABELS[key] ? key : '1a';
  const candidates = [
    path.resolve(process.cwd(), 'server/templates', `mau_${safeKey}_chuan.docx`),
    path.resolve(process.cwd(), 'public/templates', `mau_${safeKey}_chuan.docx`),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/**
 * So sánh từng đoạn văn bản của file mới với biểu mẫu chuẩn (1a cho Tờ trình, 1b/2a cho Kế hoạch).
 * - Giống mẫu chuẩn -> diffStatus: 'matched' (giữ nguyên)
 * - Khác mẫu chuẩn -> diffStatus: 'changed' (hiển thị nổi bật để cô chèn biến)
 */
export function compareDocxWithBaseline(paragraphs = [], requestedBaseline = 'auto') {
  const fullText = paragraphs.map((p) => p.text || '').join('\n').toLowerCase();
  let baselineKey = requestedBaseline;
  if (!baselineKey || baselineKey === 'auto') {
    if (fullText.includes('kế hoạch') && !fullText.includes('tờ trình')) {
      baselineKey = '1b';
    } else {
      baselineKey = '1a';
    }
  }
  if (!BASELINE_LABELS[baselineKey]) baselineKey = '1a';

  const baselinePath = getBaselineDocxPath(baselineKey);
  if (!baselinePath) {
    return {
      baselineKey,
      baselineLabel: BASELINE_LABELS[baselineKey],
      matchedCount: 0,
      changedCount: paragraphs.length,
      paragraphs: paragraphs.map((p) => ({ ...p, diffStatus: 'changed', suggestedVars: [] })),
    };
  }

  const baseBuf = fs.readFileSync(baselinePath);
  const { paragraphs: baseParagraphs } = inspectDocxDocument(baseBuf);

  const baseEntries = baseParagraphs.map((bp) => {
    const norm = normalizeForCompare(bp.text);
    const words = new Set(norm.split(' ').filter((w) => w.length > 1));
    const vars = [...bp.text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]);
    return { raw: bp.text, norm, words, vars };
  });

  let matchedCount = 0;
  let changedCount = 0;

  const annotated = paragraphs.map((p) => {
    const norm = normalizeForCompare(p.text);
    if (!norm) {
      changedCount += 1;
      return { ...p, diffStatus: 'changed', suggestedVars: [] };
    }
    const words = new Set(norm.split(' ').filter((w) => w.length > 1));

    let bestScore = 0;
    let bestEntry = null;

    for (const entry of baseEntries) {
      if (!entry.norm) continue;
      if (entry.norm === norm) {
        bestScore = 1;
        bestEntry = entry;
        break;
      }
      if (norm.length >= 8 && (entry.norm.includes(norm) || norm.includes(entry.norm))) {
        const score = Math.min(norm.length, entry.norm.length) / Math.max(norm.length, entry.norm.length);
        if (score > bestScore) {
          bestScore = score;
          bestEntry = entry;
        }
      }
      if (words.size > 0 && entry.words.size > 0) {
        let inter = 0;
        for (const w of words) {
          if (entry.words.has(w)) inter += 1;
        }
        const union = words.size + entry.words.size - inter;
        const jaccard = union > 0 ? inter / union : 0;
        if (jaccard > bestScore) {
          bestScore = jaccard;
          bestEntry = entry;
        }
      }
    }

    const isMatched = bestScore >= 0.52;
    if (isMatched) {
      matchedCount += 1;
      return {
        ...p,
        diffStatus: 'matched',
        matchedBaselineText: bestEntry?.raw || '',
        suggestedVars: bestEntry?.vars || [],
      };
    }
    changedCount += 1;
    return {
      ...p,
      diffStatus: 'changed',
      suggestedVars: [],
    };
  });

  return {
    baselineKey,
    baselineLabel: BASELINE_LABELS[baselineKey],
    matchedCount,
    changedCount,
    paragraphs: annotated,
  };
}

/**
 * Chuyển nhãn tiếng Việt sang khóa biến hợp lệ (trùng logic frontend)
 */
function labelToVarKey(label, usedKeys) {
  const base =
    String(label || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'truong_moi';

  if (!usedKeys.has(base)) {
    usedKeys.add(base);
    return base;
  }
  let idx = 2;
  while (usedKeys.has(`${base}_${idx}`)) idx += 1;
  const unique = `${base}_${idx}`;
  usedKeys.add(unique);
  return unique;
}

/**
 * Đoán nhãn tiếng Việt + khóa biến chuẩn từ ngữ cảnh trước vị trí khác biệt
 */
function inferFieldMeta(paragraphText, startOffset, blankSnippet, filledExample, usedKeys) {
  const before = paragraphText.slice(0, startOffset).trim();
  const afterLastPunct = (before.split(/[;.\n]/).pop() || before).trim();
  const cleanedContext = afterLastPunct
    .replace(/^[\dIVX]+\.\s*/i, '')
    .replace(/^[-+*•]\s*/, '')
    .replace(/^[a-z]\)\s*/i, '')
    .replace(/[:：]+$/, '')
    .trim();

  const lowerCtx = cleanedContext.toLowerCase();
  const lowerFull = paragraphText.toLowerCase();

  // Nhận diện các biến chuẩn quen thuộc từ mẫu 1a-2d
  const tryPreset = (key, label, type = 'text', section = 'Nội dung cần điền') => {
    if (!usedKeys.has(key)) {
      usedKeys.add(key);
      return { key, label, type, section, isNewVar: false };
    }
    return null;
  };

  if (/\bngày\s*$/i.test(before) && /^\d{1,2}$/.test(filledExample.trim())) {
    const p = tryPreset('ngay', 'Ngày (VD: 03)', 'text', 'Thông tin chung');
    if (p) return p;
  }
  if (/\btháng\s*$/i.test(before) && /^\d{1,2}$/.test(filledExample.trim())) {
    const p = tryPreset('thang', 'Tháng (VD: 12)', 'text', 'Thông tin chung');
    if (p) return p;
  }
  if (/\bnăm(\s*20)?\s*$/i.test(before) && /^\d{2,4}$/.test(filledExample.trim())) {
    const p = tryPreset('nam', 'Năm (VD: 2026)', 'text', 'Thông tin chung');
    if (p) return p;
  }
  if (/^số\s*[:：]?\s*$/i.test(before)) {
    const p = tryPreset('so_hieu', 'Số văn bản / Số biên bản', 'text', 'Thông tin chung');
    if (p) return p;
  }
  if (/\/(bb|ttr|kh)\s*[-–]?\s*$/i.test(before) || /đơn vị\/khoa\/bm/i.test(blankSnippet)) {
    const p = tryPreset('ten_don_vi', 'Tên viết tắt đơn vị (VD: KCNTT, KY)', 'text', 'Thông tin chung');
    if (p) return p;
  }
  if (/đơn vị\/khoa/i.test(blankSnippet) || /khoa\s*\/\s*đơn vị/i.test(lowerFull)) {
    const p = tryPreset('don_vi_uppercase', 'Đơn vị / Khoa (tên đầy đủ, in hoa)', 'text', 'Thông tin chung');
    if (p) return p;
  }
  if (/thời gian/i.test(lowerCtx)) {
    const p = tryPreset('thoi_gian', 'Thời gian chuyển giao', 'text', 'Thời gian, Địa điểm & Kinh phí');
    if (p) return p;
  }
  if (/địa điểm/i.test(lowerCtx)) {
    const p = tryPreset('dia_diem', 'Địa điểm chuyển giao', 'text', 'Thời gian, Địa điểm & Kinh phí');
    if (p) return p;
  }
  if (/thành phần/i.test(lowerCtx)) {
    const p = tryPreset('thanh_phan', 'Thành phần tham dự', 'textarea', 'Thời gian, Địa điểm & Kinh phí');
    if (p) return p;
  }
  if (/kinh phí|chi phí/i.test(lowerCtx)) {
    const p = tryPreset('kinh_phi', 'Kinh phí thực hiện', 'textarea', 'Thời gian, Địa điểm & Kinh phí');
    if (p) return p;
  }
  if (/họ\s*(và\s*)?tên|người trình|chủ nhiệm/i.test(lowerCtx)) {
    const p = tryPreset('ho_ten', 'Họ và tên giảng viên', 'text', 'Thông tin chung');
    if (p) return p;
  }
  if (/điện thoại|sđt/i.test(lowerCtx)) {
    const p = tryPreset('dien_thoai', 'Số điện thoại', 'tel', 'Thông tin chung');
    if (p) return p;
  }
  if (/email/i.test(lowerCtx)) {
    const p = tryPreset('email', 'Email công vụ', 'email', 'Thông tin chung');
    if (p) return p;
  }
  if (/tên đề tài|tên sản phẩm/i.test(lowerCtx)) {
    const p = tryPreset('ten_de_tai', 'Tên đề tài / Sản phẩm', 'textarea', 'Nội dung chính');
    if (p) return p;
  }
  if (/mục đích/i.test(lowerCtx)) {
    const p = tryPreset('muc_dich', 'Mục đích chuyển giao', 'textarea', 'Nội dung chi tiết');
    if (p) return p;
  }
  if (/mục tiêu/i.test(lowerCtx)) {
    const p = tryPreset('muc_tieu', 'Mục tiêu chuyển giao', 'textarea', 'Nội dung chi tiết');
    if (p) return p;
  }
  if (/đối tượng/i.test(lowerCtx)) {
    const p = tryPreset('doi_tuong', 'Đối tượng chuyển giao', 'textarea', 'Nội dung chi tiết');
    if (p) return p;
  }
  if (/phương thức/i.test(lowerCtx)) {
    const p = tryPreset('phuong_thuc', 'Phương thức chuyển giao', 'textarea', 'Nội dung chi tiết');
    if (p) return p;
  }
  if (/bên nhận/i.test(lowerCtx)) {
    const p = tryPreset('ben_nhan_chuyen_giao', 'Bên nhận chuyển giao', 'text', 'Nội dung chi tiết');
    if (p) return p;
  }

  let label = cleanedContext;
  if (!label || label.length < 2 || label.length > 60) {
    const cleanBlank = blankSnippet.replace(/[.…_\-\s]+/g, ' ').trim();
    label = cleanBlank && cleanBlank.length <= 50 ? cleanBlank : `Thông tin cần điền`;
  } else {
    label = label.charAt(0).toUpperCase() + label.slice(1);
  }

  const key = labelToVarKey(label, usedKeys);
  const type = filledExample.length > 65 || filledExample.includes('\n') ? 'textarea' : 'text';
  return { key, label, type, section: 'Nội dung cần điền', isNewVar: true };
}

/**
 * Tách 1 dòng văn bản thành các điểm khác biệt giữa bản trống và bản đã điền
 * (hỗ trợ nhiều chỗ điền trên cùng 1 dòng như "Số: .../BB-...." hoặc "ngày ... tháng ... năm 20...")
 */
function diffSingleLine(blankText, filledText) {
  if (blankText === filledText) return [];

  // Trường hợp 1: Bản đã điền giữ nguyên toàn bộ đầu dòng và viết thêm vào cuối (VD: "Thời gian chuyển giao:" -> "Thời gian chuyển giao: 08h00")
  const trimmedBlank = blankText.trimEnd();
  if (trimmedBlank.length >= 3 && filledText.startsWith(trimmedBlank)) {
    const appended = filledText.slice(trimmedBlank.length).trim();
    if (appended) {
      return [
        {
          mode: 'append',
          start: blankText.length,
          end: blankText.length,
          originalText: '',
          filledExample: appended,
        },
      ];
    }
  }

  // Trường hợp 2: Tách theo các token ổn định (chữ bình thường không phải dấu chấm) bằng LCS cấp từ
  const tokenize = (str) => {
    const tokens = [];
    const re = /(\.{2,}|…+|_+|\s+|[/:–—-]|[^\s.…_/:–—-]+)/g;
    let m;
    while ((m = re.exec(str)) !== null) {
      tokens.push({ text: m[0], start: m.index, end: m.index + m[0].length });
    }
    return tokens;
  };

  const bToks = tokenize(blankText);
  const fToks = tokenize(filledText);

  // LCS trên mảng token
  const n = bToks.length;
  const m = fToks.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (bToks[i].text === fToks[j].text && !/^[.…_]+$/.test(bToks[i].text)) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (bToks[i].text === fToks[j].text && !/^[.…_]+$/.test(bToks[i].text)) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  pairs.push([n, m]);

  const diffs = [];
  let prevB = 0;
  let prevF = 0;
  for (const [nextB, nextF] of pairs) {
    if (nextB > prevB || nextF > prevF) {
      const bSlice = bToks.slice(prevB, nextB);
      const fSlice = fToks.slice(prevF, nextF);
      const bStr = bSlice.map((t) => t.text).join('');
      const fStr = fSlice.map((t) => t.text).join('');

      if (bStr.trim() !== fStr.trim() && fStr.trim().length > 0) {
        if (bSlice.length > 0) {
          // Bỏ khoảng trắng đầu/cuối của vùng replace để giữ gọn khoảng cách
          let sIdx = bSlice[0].start;
          let eIdx = bSlice[bSlice.length - 1].end;
          while (sIdx < eIdx && /\s/.test(blankText[sIdx])) sIdx += 1;
          while (eIdx > sIdx && /\s/.test(blankText[eIdx - 1])) eIdx -= 1;
          if (eIdx > sIdx) {
            diffs.push({
              mode: 'replace',
              start: sIdx,
              end: eIdx,
              originalText: blankText.slice(sIdx, eIdx),
              filledExample: fStr.trim(),
            });
          } else {
            diffs.push({
              mode: 'append',
              start: blankText.length,
              end: blankText.length,
              originalText: '',
              filledExample: fStr.trim(),
            });
          }
        } else {
          // Chèn thêm text ở vị trí khoảng trống giữa dòng -> nếu ở cuối dòng thì append
          if (prevB >= n) {
            diffs.push({
              mode: 'append',
              start: blankText.length,
              end: blankText.length,
              originalText: '',
              filledExample: fStr.trim(),
            });
          }
        }
      }
    }
    prevB = nextB + 1;
    prevF = nextF + 1;
  }

  return diffs;
}

function paragraphSimilarity(a, b) {
  const na = normalizeForCompare(a);
  const nb = normalizeForCompare(b);
  if (!na && !nb) return 1;
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  // Nếu cả 2 dòng cùng mở đầu bằng nhãn trước dấu ":" giống nhau (VD: "Số: ..." vs "Số: 05/BB-KCNTT")
  const colonA = a.indexOf(':');
  const colonB = b.indexOf(':');
  if (colonA > 0 && colonB > 0) {
    const preA = normalizeForCompare(a.slice(0, colonA));
    const preB = normalizeForCompare(b.slice(0, colonB));
    if (preA && preA === preB) return 0.85;
  }
  if (nb.startsWith(na) && na.length >= 4) return 0.92;
  if (na.startsWith(nb) && nb.length >= 4) return 0.85;
  const wa = new Set(na.split(' ').filter(Boolean));
  const wb = new Set(nb.split(' ').filter(Boolean));
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter += 1;
  const union = wa.size + wb.size - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Tự động đối chiếu 2 file Word: 1 file TRỐNG + 1 file ĐÃ ĐIỀN MẪU.
 * Tự động phát hiện mọi chỗ được điền (thay thế dấu chấm, điền cuối dòng, hoặc điền thêm dòng mới bên dưới)
 * và tạo sẵn danh sách biến + nhãn tiếng Việt + dữ liệu mẫu!
 */
export function diffBlankAndFilledDocx(blankBuffer, filledBuffer) {
  const blankDoc = inspectDocxDocument(blankBuffer);
  const filledDoc = inspectDocxDocument(filledBuffer);
  const bParas = blankDoc.paragraphs;
  const fParas = filledDoc.paragraphs;

  // Khớp các đoạn giữa file trống và file đã điền theo thứ tự (greedy DP alignment)
  const n = bParas.length;
  const m = fParas.length;
  const dp = Array.from({ length: n + 1 }, () => new Float32Array(m + 1));

  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      const sim = paragraphSimilarity(bParas[i].text, fParas[j].text);
      const matchScore = sim >= 0.35 ? sim + dp[i + 1][j + 1] : -1;
      const skipB = dp[i + 1][j];
      const skipF = dp[i][j + 1];
      dp[i][j] = Math.max(matchScore, skipB, skipF);
    }
  }

  const aligned = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const sim = paragraphSimilarity(bParas[i].text, fParas[j].text);
    const matchScore = sim >= 0.35 ? sim + dp[i + 1][j + 1] : -1;
    if (matchScore >= dp[i + 1][j] && matchScore >= dp[i][j + 1]) {
      aligned.push({ type: 'pair', b: bParas[i], f: fParas[j] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      aligned.push({ type: 'blankOnly', b: bParas[i] });
      i += 1;
    } else {
      aligned.push({ type: 'filledOnly', f: fParas[j] });
      j += 1;
    }
  }
  while (i < n) {
    aligned.push({ type: 'blankOnly', b: bParas[i] });
    i += 1;
  }
  while (j < m) {
    aligned.push({ type: 'filledOnly', f: fParas[j] });
    j += 1;
  }

  const usedKeys = new Set();
  const marks = [];
  const fields = [];
  const sampleData = {};
  const changedParagraphSet = new Set();
  let lastBlankPara = null;

  for (let idx = 0; idx < aligned.length; idx += 1) {
    const entry = aligned[idx];

    if (entry.type === 'pair') {
      lastBlankPara = entry.b;
      if (entry.b.text.trim() === entry.f.text.trim()) continue;

      const lineDiffs = diffSingleLine(entry.b.text, entry.f.text);
      for (const d of lineDiffs) {
        const meta = inferFieldMeta(
          entry.b.text,
          d.start,
          d.originalText,
          d.filledExample,
          usedKeys
        );
        changedParagraphSet.add(entry.b.index);
        marks.push({
          id: `auto-${entry.b.index}-${d.start}-${marks.length}`,
          paragraphIndex: entry.b.index,
          mode: d.mode,
          start: d.start,
          end: d.end,
          originalText: d.originalText,
          variableKey: meta.key,
          label: meta.label,
          filledExample: d.filledExample,
        });
        fields.push({
          id: `f-dyn-${meta.key}`,
          name: meta.key,
          label: meta.label,
          type: meta.type,
          required: true,
          placeholder: `Ví dụ: ${d.filledExample.slice(0, 60)}`,
          wordPlaceholder: `{${meta.key}}`,
          section: meta.section,
          order: fields.length + 1,
          isNewVar: meta.isNewVar,
        });
        sampleData[meta.key] = d.filledExample;
      }
    } else if (entry.type === 'blankOnly') {
      lastBlankPara = entry.b;
    } else if (entry.type === 'filledOnly' && lastBlankPara) {
      // Gom các đoạn liên tiếp được điền thêm ngay bên dưới cùng 1 dòng trống
      const extraLines = [entry.f.text.trim()];
      while (idx + 1 < aligned.length && aligned[idx + 1].type === 'filledOnly') {
        idx += 1;
        extraLines.push(aligned[idx].f.text.trim());
      }
      const combinedExample = extraLines.filter(Boolean).join('\n');
      if (!combinedExample) continue;

      const meta = inferFieldMeta(
        lastBlankPara.text,
        lastBlankPara.text.length,
        '',
        combinedExample,
        usedKeys
      );
      changedParagraphSet.add(lastBlankPara.index);
      marks.push({
        id: `auto-after-${lastBlankPara.index}-${marks.length}`,
        paragraphIndex: lastBlankPara.index,
        mode: 'after',
        start: lastBlankPara.text.length,
        end: lastBlankPara.text.length,
        originalText: '',
        variableKey: meta.key,
        label: meta.label,
        filledExample: combinedExample,
      });
      fields.push({
        id: `f-dyn-${meta.key}`,
        name: meta.key,
        label: meta.label,
        type: 'textarea',
        required: true,
        placeholder: `Ví dụ: ${combinedExample.slice(0, 60)}`,
        wordPlaceholder: `{${meta.key}}`,
        section: meta.section,
        order: fields.length + 1,
        isNewVar: meta.isNewVar,
      });
      sampleData[meta.key] = combinedExample;
    }
  }

  const annotatedParagraphs = bParas.map((p) => ({
    ...p,
    diffStatus: changedParagraphSet.has(p.index) ? 'changed' : 'matched',
  }));

  return {
    paragraphs: annotatedParagraphs,
    marks,
    fields,
    sampleData,
    matchedCount: bParas.length - changedParagraphSet.size,
    changedCount: changedParagraphSet.size,
  };
}

/**
 * Tự động quét 1 file Word trống duy nhất để phát hiện tất cả chỗ cần điền theo chuẩn hành chính VN:
 * 1) Cụm dấu chấm (... / …… / ___ / [...]) và cụm placeholder hành chính (Đơn vị/Khoa/bm, ĐƠN VỊ/KHOA.../BM....)
 * 2) Dòng kết thúc bằng dấu ":" chưa có nội dung (VD: "Thời gian chuyển giao:", "Địa điểm chuyển giao:")
 * 3) Mục đánh số (VD: "1. Công việc chuyển giao đã làm") mà dòng tiếp theo không phải nội dung -> chèn dòng dưới
 * Ưu tiên ánh xạ vào Kho biến chuẩn 1a-2d để tái sử dụng & tự điền từ Hồ sơ cá nhân!
 */
export function autoDetectBlankDocxFields(paragraphs = []) {
  const usedKeys = new Set();
  const autoMarks = [];
  const autoFields = [];
  let suggestedTitle = '';

  const skipBoilerplate = (text) => {
    const t = text.trim();
    if (!t) return true;
    return (
      /cộng hòa xã hội chủ nghĩa việt nam/i.test(t) ||
      /độc lập\s*[–\-—]\s*tự do\s*[–\-—]\s*hạnh phúc/i.test(t) ||
      /^trường\s+(đh|đại học)\s+y\s+dược\s+cần\s+thơ$/i.test(t) ||
      /^bộ\s+y\s+tế$/i.test(t) ||
      /^nơi nhận\s*:?$/i.test(t) ||
      /^kính gửi\s*:?$/i.test(t) ||
      /^\(ký(\s+và\s+ghi\s+rõ\s+họ\s+tên)?\)$/i.test(t) ||
      /^(hiệu trưởng|kt\.\s*hiệu trưởng|phó hiệu trưởng|người lập|trưởng bộ môn|trưởng đơn vị|đại diện bên|phòng kh&cn|phòng tckt)/i.test(t) ||
      /^trân trọng\.?\/?\.?$/i.test(t) ||
      /^lưu\s*:?\s*vt/i.test(t)
    );
  };

  // Tìm tiêu đề chính của biểu mẫu (dòng in đậm / căn giữa viết hoa như "BIÊN BẢN CHUYỂN GIAO", "TỜ TRÌNH")
  for (const p of paragraphs.slice(0, 12)) {
    const t = p.text.trim();
    if (
      t.length >= 6 &&
      t.length <= 90 &&
      !skipBoilerplate(t) &&
      !/^số\s*:/i.test(t) &&
      !/cần thơ,\s*ngày/i.test(t) &&
      !/đơn vị\/khoa/i.test(t) &&
      (p.align === 'center' || p.bold) &&
      t === t.toUpperCase()
    ) {
      suggestedTitle = t.charAt(0) + t.slice(1).toLowerCase();
      break;
    }
  }

  const pushAutoSlot = (p, mode, start, end, originalText, meta) => {
    autoMarks.push({
      id: `auto1-${p.index}-${start}-${autoMarks.length}`,
      paragraphIndex: p.index,
      mode,
      start,
      end,
      originalText,
      variableKey: meta.key,
      label: meta.label,
    });
    if (!autoFields.some((f) => f.name === meta.key)) {
      autoFields.push({
        id: `f-dyn-${meta.key}`,
        name: meta.key,
        label: meta.label,
        type: meta.type,
        required: true,
        placeholder: `Nhập ${meta.label.toLowerCase()}...`,
        wordPlaceholder: `{${meta.key}}`,
        section: meta.section,
        order: autoFields.length + 1,
        isNewVar: meta.isNewVar,
      });
    }
  };

  const hintRegex =
    /(20\.{2,}|20…+|20_+|\.{2,}|…+|_+|\[\s*[^\]]{0,40}\s*\]|Đơn vị\/Khoa\/bm|ĐƠN VỊ\/KHOA[^/\n]*\/BM\.{2,}|Đơn vị\/Khoa)/gi;

  for (let i = 0; i < paragraphs.length; i += 1) {
    const p = paragraphs[i];
    const text = p.text || '';
    const trimmed = text.trim();
    if (skipBoilerplate(trimmed)) continue;
    // Bỏ qua dòng đã có sẵn {var}
    if (/\{[a-zA-Z0-9_]+\}/.test(text)) continue;

    // 0. Bắt dòng ngày tháng năm để trống khoảng trắng (VD: "Cần Thơ, ngày    tháng    năm 2026" hoặc "ngày ... tháng ... năm 20...")
    if (/ngày\s*(\.{2,}|…+|_+|\s{2,})\s*tháng/i.test(text) && !/\.\.\./.test(text)) {
      const mNgay = /ngày(\s{2,})(?=tháng)/i.exec(text);
      if (mNgay) {
        const s = mNgay.index + mNgay[0].length - mNgay[1].length;
        const meta = inferFieldMeta(text, s, '', '03', usedKeys);
        pushAutoSlot(p, 'replace', s, s + mNgay[1].length, mNgay[1], { ...meta, key: usedKeys.has('ngay') ? meta.key : 'ngay', label: 'Ngày (VD: 03)' });
        usedKeys.add('ngay');
      }
      const mThang = /tháng(\s{2,})(?=năm)/i.exec(text);
      if (mThang) {
        const s = mThang.index + mThang[0].length - mThang[1].length;
        pushAutoSlot(p, 'replace', s, s + mThang[1].length, mThang[1], { key: 'thang', label: 'Tháng (VD: 12)', type: 'text', section: 'Thông tin chung', isNewVar: false });
        usedKeys.add('thang');
      }
      continue;
    }

    // 1. Bắt các chỗ dấu chấm / gạch dưới / placeholder hành chính
    let foundInLine = false;
    hintRegex.lastIndex = 0;
    let m;
    while ((m = hintRegex.exec(text)) !== null) {
      const token = m[0];
      // Tránh bắt nhầm dấu ".." ngắn nếu chỉ là dấu câu cuối câu bình thường không nằm sau nhãn
      if (token === '..' && !/(ngày|tháng|năm|số\s*:|[:/])\s*$/i.test(text.slice(0, m.index))) {
        continue;
      }
      foundInLine = true;
      const sampleHint = /^20[.…_]+$/.test(token)
        ? '2026'
        : /\b(ngày|tháng)\s*$/i.test(text.slice(0, m.index))
          ? '03'
          : '';
      const meta = inferFieldMeta(text, m.index, token, sampleHint, usedKeys);
      pushAutoSlot(p, 'replace', m.index, m.index + token.length, token, meta);
    }
    if (foundInLine) continue;

    // 2. Dòng kết thúc bằng ":" không có nội dung phía sau (VD: "Thời gian chuyển giao:", "Địa điểm chuyển giao:")
    if (/[:：]\s*$/.test(trimmed) && trimmed.length >= 4 && trimmed.length <= 65 && !/^nội dung\s*:?$/i.test(trimmed)) {
      const meta = inferFieldMeta(text, text.length, '', '', usedKeys);
      pushAutoSlot(p, 'append', text.length, text.length, '', meta);
      continue;
    }

    // 3. Mục đánh số (VD: "1. Công việc chuyển giao đã làm") mà dòng tiếp theo cũng là mục mới hoặc kết thúc
    if (/^\d+\.\s+\S+/.test(trimmed) && trimmed.length <= 80 && p.bold) {
      const nextP = paragraphs[i + 1];
      const nextText = (nextP?.text || '').trim();
      const nextIsSectionOrEnd =
        !nextP ||
        /^\d+\.\s+/.test(nextText) ||
        /^[IVX]+\.\s+/.test(nextText) ||
        nextP.bold ||
        /buổi chuyển giao|kính mong|trân trọng/i.test(nextText);
      if (nextIsSectionOrEnd) {
        const meta = inferFieldMeta(text, text.length, '', 'Nội dung chi tiết...', usedKeys);
        meta.type = 'textarea';
        pushAutoSlot(p, 'after', text.length, text.length, '', meta);
      }
    }
  }

  return { autoMarks, autoFields, suggestedTitle };
}

/**
 * Kết xuất thử file Word (.docx) từ file gốc + danh sách vị trí chèn biến + dữ liệu thử nghiệm
 * (trước khi lưu chính thức vào database) để cô mở Word kiểm tra.
 */
export function renderPreviewDocxBuffer(docxBuffer, replacements = [], sampleFormData = {}) {
  const preparedDocx =
    Array.isArray(replacements) && replacements.length > 0
      ? injectPlaceholdersIntoDocx(docxBuffer, replacements)
      : docxBuffer;

  const zip = new PizZip(preparedDocx);
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter() {
      return '';
    },
  });

  const cleanSample = sanitizePayload(sampleFormData || {});
  const baseData = prepareRenderData('CGCN-XEM-THU', cleanSample, true);
  doc.render({ ...cleanSample, ...baseData });

  applyPaginationAndSignatureProtection(doc.getZip());

  return doc.getZip().generate({
    type: 'nodebuffer',
    compression: 'DEFLATE',
  });
}

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/**
 * Tạo một thẻ <w:r> chứa placeholder, giữ nguyên font/cỡ chữ của đoạn gốc
 * nhưng bỏ in đậm (<w:b>) để phần nội dung giảng viên điền hiển thị chữ thường gọn đẹp.
 */
function createCleanRun(dom, pNode, text) {
  const r = dom.createElementNS(W_NS, 'w:r');
  const existingRuns = pNode.getElementsByTagName('w:r');
  if (existingRuns.length > 0) {
    const lastRun = existingRuns[existingRuns.length - 1];
    const rPrList = lastRun.getElementsByTagName('w:rPr');
    if (rPrList.length > 0) {
      const clonedRPr = rPrList[0].cloneNode(true);
      for (const tag of ['w:b', 'w:bCs']) {
        const bolds = clonedRPr.getElementsByTagName(tag);
        for (let i = bolds.length - 1; i >= 0; i -= 1) {
          bolds[i].parentNode?.removeChild(bolds[i]);
        }
      }
      r.appendChild(clonedRPr);
    }
  }
  const t = dom.createElementNS(W_NS, 'w:t');
  t.setAttribute('xml:space', 'preserve');
  t.textContent = text;
  r.appendChild(t);
  return r;
}

/**
 * Thay thế chính xác các vùng text mà Admin đã tô đỏ trên Web thành {ten_bien}
 * HOẶC chèn thêm ô điền vào cuối dòng (mode: 'append') / dòng bên dưới (mode: 'after')
 * trực tiếp trong word/document.xml, giữ nguyên 100% font, bảng, lề, chữ ký của file gốc.
 */
export function injectPlaceholdersIntoDocx(buffer, replacements = []) {
  assertValidDocxBuffer(buffer);
  if (!Array.isArray(replacements) || replacements.length === 0) {
    return buffer;
  }

  const zip = new PizZip(buffer);
  const docFile = zip.file('word/document.xml');
  if (!docFile) return buffer;

  const dom = new DOMParser().parseFromString(docFile.asText(), 'application/xml');
  // Chụp mảng tĩnh trước khi chèn thêm <w:p> để chỉ số đoạn không bị xê dịch
  const pNodes = Array.from(dom.getElementsByTagName('w:p'));

  const replaceByParagraph = new Map();
  const appendItems = [];
  const afterItems = [];

  for (const item of replacements) {
    const pIdx = Number(item?.paragraphIndex);
    const mode = item?.mode || 'replace';
    const cleanKey = String(item?.variableKey || '')
      .trim()
      .replace(/[^a-zA-Z0-9_]/g, '_');
    if (!Number.isInteger(pIdx) || pIdx < 0 || pIdx >= pNodes.length) continue;
    if (!cleanKey) continue;

    if (mode === 'append') {
      appendItems.push({ pIdx, placeholder: `{${cleanKey}}` });
    } else if (mode === 'after') {
      afterItems.push({ pIdx, placeholder: `{${cleanKey}}` });
    } else {
      const start = Number(item?.start);
      const end = Number(item?.end);
      if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) continue;
      if (!replaceByParagraph.has(pIdx)) replaceByParagraph.set(pIdx, []);
      replaceByParagraph.get(pIdx).push({ start, end, placeholder: `{${cleanKey}}` });
    }
  }

  // 1. Thay thế các vùng đã tô đỏ trong đoạn
  for (const [pIdx, items] of replaceByParagraph.entries()) {
    const pNode = pNodes[pIdx];
    items.sort((a, b) => b.start - a.start);

    for (const item of items) {
      const textNodes = getDirectParagraphTextNodes(pNode);
      let cursor = 0;
      const segments = textNodes.map((node) => {
        const text = node.textContent || '';
        const seg = { node, start: cursor, end: cursor + text.length, text };
        cursor += text.length;
        return seg;
      });

      if (item.start < 0 || item.end > cursor) continue;

      const fullParaText = segments.map((s) => s.text).join('');
      const replacedSlice = fullParaText.slice(item.start, item.end);
      let replacementText = item.placeholder;
      // Nếu vùng thay thế chỉ gồm khoảng trắng (VD: "Số: /BB-" hoặc "ngày    tháng"),
      // tự giữ khoảng cách hợp lý xung quanh {ten_bien} để không bị dính chữ khi xuất Word.
      if (replacedSlice.length > 0 && !replacedSlice.trim()) {
        const charBefore = item.start > 0 ? fullParaText[item.start - 1] : '';
        const charAfter = item.end < fullParaText.length ? fullParaText[item.end] : '';
        const needLeadingSpace =
          Boolean(charBefore) && !/\s/.test(charBefore) && !/[([{"'/\-–—]/.test(charBefore);
        const needTrailingSpace =
          Boolean(charAfter) && !/\s/.test(charAfter) && !/[.,;:!?)\]}"'/\-–—]/.test(charAfter);
        replacementText = `${needLeadingSpace ? ' ' : ''}${item.placeholder}${needTrailingSpace ? ' ' : ''}`;
      }

      let inserted = false;
      for (const seg of segments) {
        if (seg.end <= item.start || seg.start >= item.end) continue;

        const localStart = Math.max(0, item.start - seg.start);
        const localEnd = Math.min(seg.text.length, item.end - seg.start);
        const before = seg.text.slice(0, localStart);
        const after = seg.text.slice(localEnd);

        const nextText = !inserted ? `${before}${replacementText}${after}` : `${before}${after}`;
        inserted = true;
        seg.node.textContent = nextText;
        if (/^\s|\s$/.test(nextText)) {
          seg.node.setAttribute('xml:space', 'preserve');
        }
      }
    }
  }

  // 2. Chèn ô điền vào cuối dòng (mode: 'append')
  for (const item of appendItems) {
    const pNode = pNodes[item.pIdx];
    const currentText = getDirectParagraphTextNodes(pNode)
      .map((n) => n.textContent || '')
      .join('');
    const prefix = currentText.endsWith(' ') ? '' : ' ';
    pNode.appendChild(createCleanRun(dom, pNode, `${prefix}${item.placeholder}`));
  }

  // 3. Chèn đoạn mới ngay bên dưới (mode: 'after')
  for (let i = afterItems.length - 1; i >= 0; i -= 1) {
    const item = afterItems[i];
    const pNode = pNodes[item.pIdx];
    if (!pNode.parentNode) continue;

    const newP = dom.createElementNS(W_NS, 'w:p');
    const pPrNodes = pNode.getElementsByTagName('w:pPr');
    if (pPrNodes.length > 0 && pPrNodes[0].parentNode === pNode) {
      newP.appendChild(pPrNodes[0].cloneNode(true));
    }
    newP.appendChild(createCleanRun(dom, pNode, item.placeholder));
    pNode.parentNode.insertBefore(newP, pNode.nextSibling);
  }

  const updatedXml = new XMLSerializer().serializeToString(dom);
  zip.file('word/document.xml', updatedXml);

  return zip.generate({
    type: 'nodebuffer',
    compression: 'DEFLATE',
  });
}

/**
 * Quét toàn bộ biến {ten_bien} có trong file Word (.docx),
 * tự động nối các <w:t> run bị Word tách rời bên trong từng đoạn <w:p>.
 */
export function extractDocxVariables(buffer) {
  if (!buffer || buffer.length < 4 || buffer[0] !== 80 || buffer[1] !== 75) {
    const err = new Error('Tệp tải lên không phải định dạng Word (.docx) hợp lệ.');
    err.statusCode = 400;
    throw err;
  }

  const zip = new PizZip(buffer);
  const xmlPaths = Object.keys(zip.files).filter(
    (name) =>
      name === 'word/document.xml' ||
      /^word\/header\d*\.xml$/i.test(name) ||
      /^word\/footer\d*\.xml$/i.test(name)
  );

  const found = [];
  const seen = new Set();

  for (const xmlPath of xmlPaths) {
    const file = zip.file(xmlPath);
    if (!file) continue;
    const xml = file.asText();
    const paragraphs = xml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) || [xml];
    for (const pXml of paragraphs) {
      const plain = (pXml.match(/<w:t[^>]*>([^<]*)<\/w:t>/g) || [])
        .map((node) => node.replace(/<[^>]+>/g, ''))
        .join('');
      const matches = plain.matchAll(/\{([a-zA-Z0-9_]+)\}/g);
      for (const m of matches) {
        const key = m[1].trim();
        if (key && !seen.has(key)) {
          seen.add(key);
          found.push(key);
        }
      }
    }
  }

  return found;
}

export const templateService = {
  async getAll() {
    return templateRepository.findAll();
  },

  async getById(id) {
    return templateRepository.findById(id);
  },

  async save(tmpl) {
    return templateRepository.save(tmpl);
  },

  extractVariables(buffer) {
    return extractDocxVariables(buffer);
  },

  inspectDocx(buffer) {
    return inspectDocxDocument(buffer);
  },

  compareWithBaseline(paragraphs, baselineKey) {
    return compareDocxWithBaseline(paragraphs, baselineKey);
  },

  diffBlankAndFilled(blankBuffer, filledBuffer) {
    return diffBlankAndFilledDocx(blankBuffer, filledBuffer);
  },

  autoDetectFields(paragraphs) {
    return autoDetectBlankDocxFields(paragraphs);
  },

  renderPreviewDocx(docxBuffer, replacements, sampleData) {
    return renderPreviewDocxBuffer(docxBuffer, replacements, sampleData);
  },

  async normalizeToDocx(buffer, originalName) {
    return normalizeWordBufferToDocx(buffer, originalName);
  },

  injectPlaceholders(buffer, replacements) {
    return injectPlaceholdersIntoDocx(buffer, replacements);
  },

  async deleteCustomTemplate(id) {
    const existing = await templateRepository.findById(id);
    if (!existing) {
      const err = new Error('Không tìm thấy biểu mẫu.');
      err.statusCode = 404;
      throw err;
    }
    if (String(existing.id).startsWith('tmpl-cgcn-')) {
      const err = new Error('Không thể xóa biểu mẫu chuẩn mặc định của hệ thống.');
      err.statusCode = 400;
      throw err;
    }
    return templateRepository.softDelete(existing.id);
  },

  resolveTemplateFilePath(tmpl) {
    const fileName = String(tmpl?.fileName || tmpl?.file_name || '');
    if (fileName.startsWith('/uploads/templates/')) {
      const baseName = path.basename(fileName);
      const abs = path.resolve(config.uploadDir, 'templates', baseName);
      const ext = path.extname(baseName).toLowerCase() || '.docx';
      if (fs.existsSync(abs)) return { absPath: abs, downloadName: `${tmpl.code || tmpl.id}${ext}`, ext };
    }
    const official = officialTemplate({ templateId: tmpl?.id, templateCode: tmpl?.code });
    if (official?.key) {
      const abs = path.resolve(process.cwd(), 'server/templates', `mau_${official.key}_chuan.docx`);
      if (fs.existsSync(abs)) return { absPath: abs, downloadName: `mau_${official.key}_chuan.docx` };
    }
    return null;
  },
};
