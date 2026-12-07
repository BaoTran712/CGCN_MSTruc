import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import PizZip from 'pizzip';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { query, execute, transaction } from '../utils/db.js';
import { dossierRepository } from '../repositories/dossierRepository.js';
import { config } from '../utils/config.js';
import { resolveUploadAbsolutePath } from '../utils/cleanupGarbageData.js';

const execFileAsync = promisify(execFile);

const ELIGIBLE_QD_STATUSES = new Set(['WAITING_RECTOR_SIGNATURE', 'SIGNED_ARCHIVED']);
const ELIGIBLE_SAO_Y_STATUSES = new Set(['PENDING_SIGNED_REVIEW', 'WAITING_RECTOR_SIGNATURE', 'SIGNED_ARCHIVED']);
const BLOCKED_CLERICAL_STATUSES = new Set(['DRAFT', 'RETURNED_FOR_REVISION', 'CANCELLED']);

function formatVietnamIso8601(dateInput = Date.now()) {
  const base = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const d = Number.isNaN(base.getTime()) ? new Date() : base;
  const vnMs = d.getTime() + 7 * 60 * 60 * 1000;
  const vn = new Date(vnMs);
  const pad = (n) => String(n).padStart(2, '0');
  return `${vn.getUTCFullYear()}-${pad(vn.getUTCMonth() + 1)}-${pad(vn.getUTCDate())}T${pad(vn.getUTCHours())}:${pad(vn.getUTCMinutes())}:${pad(vn.getUTCSeconds())}+07:00`;
}

export async function countPdfPagesAccurate(buffer, fallbackCount = 1) {
  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    return Math.max(1, doc.getPageCount());
  } catch {
    return Math.max(1, Number(fallbackCount || 1));
  }
}

export const DOC_TYPE_MAP = {
  QD: 'QĐ',
  TTr: 'TTr',
  KH: 'KH',
  TB: 'TB',
  CV: 'CV',
  SY: 'SY',
};

export const VALID_DOC_TYPES = Object.keys(DOC_TYPE_MAP);
export const VALID_SECURITY_LEVELS = ['THUONG', 'MAT', 'TOI_MAT'];
export const VALID_PRIORITY_LEVELS = ['THUONG', 'KHAN', 'THUONG_KHAN', 'HOA_TOC'];

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Định dạng số và ký hiệu văn bản đi chuẩn Điều 8 & Phụ lục I Nghị định 30/2020/NĐ-CP:
 * - Số nhỏ hơn 10 phải ghi thêm số 0 phía trước (01..09)
 * - Công văn (CV) không có tên loại: Số: 01/ĐHYDCT-KHCN
 * - Văn bản có tên loại: Số: 01/QĐ-ĐHYDCT, 01/TTr-KY, 01/SY-ĐHYDCT
 */
export function formatOutgoingDocumentNumber(seqNumber, docType = 'QD', organCode = 'ĐHYDCT') {
  const seq = Number(seqNumber);
  if (!Number.isInteger(seq) || seq < 1) {
    throw Object.assign(new Error('Số thứ tự văn bản đi phải là số nguyên dương >= 1.'), { statusCode: 400 });
  }
  const normalizedType = String(docType || 'QD').trim();
  if (!VALID_DOC_TYPES.includes(normalizedType)) {
    throw Object.assign(new Error(`Loại văn bản không hợp lệ: ${docType}`), { statusCode: 400 });
  }
  const paddedSeq = seq < 10 ? `0${seq}` : String(seq);
  const cleanOrgan = String(organCode || 'ĐHYDCT').trim().toUpperCase();
  if (normalizedType === 'CV') {
    return `${paddedSeq}/${cleanOrgan}`;
  }
  const displayType = DOC_TYPE_MAP[normalizedType] || normalizedType;
  return `${paddedSeq}/${displayType}-${cleanOrgan}`;
}

/**
 * Kiểm tra cấu trúc chữ ký số PAdES / PKCS#7, tính toàn vẹn ByteRange, số trang và mã băm SHA-256 của tệp PDF
 */
export function inspectPdfSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    return {
      isValidPdf: false,
      pageCount: 0,
      sha256: null,
      hasDigitalSignature: false,
      hasSignatureStructure: false,
      signatureValid: false,
      cryptographicallyVerified: false,
      verificationNote: 'Tệp PDF không hợp lệ hoặc bị rỗng.',
      subFilter: null,
      isPdfA: false,
      signatureMode: 'UNSIGNED',
    };
  }

  const header = buffer.subarray(0, 16).toString('latin1');
  if (!header.startsWith('%PDF-')) {
    return {
      isValidPdf: false,
      pageCount: 0,
      sha256: null,
      hasDigitalSignature: false,
      hasSignatureStructure: false,
      signatureValid: false,
      cryptographicallyVerified: false,
      verificationNote: 'Tệp không có định dạng PDF hợp lệ.',
      subFilter: null,
      isPdfA: false,
      signatureMode: 'INVALID_PDF',
    };
  }

  const sha256 = createHash('sha256').update(buffer).digest('hex');
  const latin1Text = buffer.toString('latin1');

  const pageMatches = latin1Text.match(/\/Type\s*\/Page\b(?!s)/g);
  const countMatches = [...latin1Text.matchAll(/\/Type\s*\/Pages[\s\S]{0,160}?\/Count\s+(\d+)/g)].map((m) => Number(m[1]) || 0);
  const maxCatalogCount = countMatches.length > 0 ? Math.max(...countMatches) : 0;
  const pageCount = Math.max(1, pageMatches ? pageMatches.length : 0, maxCatalogCount);

  const isPdfA = /pdfaid:part|PDF\/A/i.test(latin1Text);
  const hasSigType = /\/(?:Type|FT)\s*\/Sig\b/.test(latin1Text);
  const subFilterMatch = latin1Text.match(
    /\/SubFilter\s*\/(adbe\.pkcs7\.detached|adbe\.pkcs7\.sha1|ETSI\.CAdES\.detached|ETSI\.RFC3161)/
  );
  const byteRangeMatch = latin1Text.match(
    /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/
  );

  let byteRangeCoversDocument = false;
  if (byteRangeMatch) {
    const start1 = Number(byteRangeMatch[1]);
    const len1 = Number(byteRangeMatch[2]);
    const start2 = Number(byteRangeMatch[3]);
    const len2 = Number(byteRangeMatch[4]);
    byteRangeCoversDocument =
      start1 === 0 &&
      len1 > 0 &&
      start2 > len1 &&
      len2 > 0 &&
      start2 + len2 <= buffer.length &&
      buffer.length - (start2 + len2) <= 64;
  }

  const hasDigitalSignature = Boolean(hasSigType && byteRangeMatch);
  const hasSignatureStructure = Boolean(hasDigitalSignature && subFilterMatch && byteRangeCoversDocument);

  return {
    isValidPdf: true,
    pageCount,
    sha256,
    hasDigitalSignature,
    hasSignatureStructure,
    signatureValid: hasSignatureStructure,
    cryptographicallyVerified: false,
    verificationNote: hasSignatureStructure
      ? 'Chỉ kiểm tra cấu trúc ByteRange/SubFilter (chưa xác thực chuỗi chứng thư CA trực tuyến).'
      : 'Chưa phát hiện cấu trúc chữ ký số nhúng trong tệp PDF.',
    subFilter: subFilterMatch ? subFilterMatch[1] : null,
    isPdfA,
    signatureMode: hasSignatureStructure ? 'DIGITAL_PKI' : 'CERTIFIED_COPY_SAO_Y',
  };
}

/**
 * Xây dựng nội dung metadata.xml theo đúng cấu trúc chuẩn Phụ lục VI Nghị định 30/2020/NĐ-CP & Thông tư 02/2019/TT-BNV
 */
export function buildPhuLucViXml({ dossier, catalog, registryEntries = [], documents = [] }) {
  const organId = dossier.organ_id || catalog?.organ_id || process.env.ORGAN_ID || '000.00.00.G18';
  const year = new Date(dossier.completed_at || dossier.created_at || Date.now()).getUTCFullYear();
  const catalogCode = catalog?.catalog_code || 'KHCN.01';
  const seqTail = String(dossier.code || '').split('-').pop() || '0001';
  const fileNotation = `${catalogCode}.${seqTail}`;
  const fileCode = dossier.file_code || `${organId}.${year}.${fileNotation}`;
  const retentionPeriod = dossier.retention_period || catalog?.retention_period || '10 năm';
  const totalPages = Math.max(
    Number(dossier.page_amount || 0),
    documents.reduce((acc, doc) => acc + Number(doc.pageCount || 1), 0)
  );
  const startDate = String(dossier.created_at || new Date().toISOString()).slice(0, 10);
  const endDate = String(dossier.decision_date || dossier.completed_at || new Date().toISOString()).slice(0, 10);

  const docsXml = documents
    .map((doc, idx) => {
      const fullNum = String(doc.docNumber || dossier.decision_number || '').trim();
      const slashIdx = fullNum.indexOf('/');
      const codeNumber = slashIdx > 0 ? fullNum.slice(0, slashIdx) : fullNum;
      const codeNotation = slashIdx > 0 ? fullNum.slice(slashIdx + 1) : '';
      const ext = path.extname(doc.fileName || '').toLowerCase();
      const mimeFormat = ext === '.pdf' ? 'application/pdf' : ext === '.docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/octet-stream';
      return `    <Doc order="${idx + 1}">
      <DocCode>${escapeXml(`${fileCode}.VB${String(idx + 1).padStart(2, '0')}`)}</DocCode>
      <CodeNumber>${escapeXml(codeNumber)}</CodeNumber>
      <CodeNotation>${escapeXml(codeNotation)}</CodeNotation>
      <IssuedDate>${escapeXml(doc.issuedDate || endDate)}</IssuedDate>
      <TypeName>${escapeXml(doc.typeName || 'Văn bản hành chính')}</TypeName>
      <Subject>${escapeXml(doc.title || dossier.title)}</Subject>
      <OrganName>${escapeXml(doc.author || 'Trường Đại học Y Dược Cần Thơ')}</OrganName>
      <PageAmount>${Number(doc.pageCount || 1)}</PageAmount>
      <Autograph>${escapeXml(dossier.autograph_note || '')}</Autograph>
      <Mode>${escapeXml(dossier.signature_mode || 'CERTIFIED_COPY_SAO_Y')}</Mode>
      <ConfidenceLevel>${escapeXml(dossier.security_level || 'THUONG')}</ConfidenceLevel>
      <PriorityLevel>${escapeXml(dossier.priority_level || 'THUONG')}</PriorityLevel>
      <Format>${escapeXml(mimeFormat)}</Format>
      <FileName>${escapeXml(doc.fileName)}</FileName>
      <Sha256>${escapeXml(doc.sha256)}</Sha256>
    </Doc>`;
    })
    .join('\n');

  const regXml = registryEntries
    .map(
      (r) => `    <Entry>
      <DocNumber>${escapeXml(r.formatted_number || r.formattedNumber)}</DocNumber>
      <IssuedDate>${escapeXml(String(r.issued_date || r.issuedDate || '').slice(0, 10))}</IssuedDate>
      <Signer>${escapeXml(r.signer_name || r.signerName)} (${escapeXml(r.signer_position || r.signerPosition)})</Signer>
    </Entry>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ArchivalFile xmlns="urn:vn:gov:nd30-2020:phuluc-vi" version="2026.1">
  <FileInfo>
    <FileCode>${escapeXml(fileCode)}</FileCode>
    <OrganId>${escapeXml(organId)}</OrganId>
    <FileCatalog>${escapeXml(catalogCode)}</FileCatalog>
    <FileNotation>${escapeXml(fileNotation)}</FileNotation>
    <Year>${year}</Year>
    <Title>${escapeXml(dossier.title)}</Title>
    <Maintenance>${escapeXml(retentionPeriod)}</Maintenance>
    <Rights>Sử dụng nội bộ theo quy định pháp luật</Rights>
    <Language>${escapeXml(dossier.language_code || 'VN')}</Language>
    <StartDate>${escapeXml(startDate)}</StartDate>
    <EndDate>${escapeXml(endDate)}</EndDate>
    <TotalDoc>${documents.length}</TotalDoc>
    <PageNo>${totalPages}</PageNo>
    <Department>${escapeXml(dossier.department_name || 'Phòng KH&CN')}</Department>
    <SystemCode>${escapeXml(dossier.code)}</SystemCode>
    <ArchiveSha256>${escapeXml(dossier.archive_sha256 || '')}</ArchiveSha256>
  </FileInfo>
  <OutgoingRegistry>
${regXml}
  </OutgoingRegistry>
  <Documents>
${docsXml}
  </Documents>
</ArchivalFile>
`;
}

/**
 * Kết xuất PDF/A-2b từ tệp .docx qua LibreOffice Headless (khi máy chủ có cài đặt soffice/libreoffice)
 */
export async function convertDocxToPdfA2b(docxPath, outputPdfPath) {
  if (!fs.existsSync(docxPath)) {
    throw Object.assign(new Error('Không tìm thấy tệp Word nguồn để chuyển đổi PDF/A-2b.'), { statusCode: 404 });
  }
  const candidates =
    process.platform === 'win32'
      ? [
          process.env.LIBREOFFICE_BIN,
          'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
          'soffice',
        ].filter(Boolean)
      : [process.env.LIBREOFFICE_BIN, 'libreoffice', 'soffice'].filter(Boolean);

  const outDir = path.dirname(outputPdfPath);
  fs.mkdirSync(outDir, { recursive: true });
  const tempDir = path.join(outDir, `.pdfa-tmp-${Date.now()}-${randomUUID().slice(0, 6)}`);
  const profileDir = path.join(tempDir, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });

  const profileUrl = `file:///${profileDir.replace(/\\/g, '/')}`;
  const filterArg = 'pdf:writer_pdf_Export:{"SelectPdfVersion":{"type":"long","value":2}}';

  try {
    let lastError = null;
    for (const bin of candidates) {
      try {
        await execFileAsync(
          bin,
          [
            `-env:UserInstallation=${profileUrl}`,
            '--headless',
            '--norestore',
            '--nolockcheck',
            '--convert-to',
            filterArg,
            '--outdir',
            tempDir,
            docxPath,
          ],
          { timeout: 25000, windowsHide: true }
        );
        const generatedName = `${path.basename(docxPath, path.extname(docxPath))}.pdf`;
        const tempPdf = path.join(tempDir, generatedName);
        if (fs.existsSync(tempPdf)) {
          fs.copyFileSync(tempPdf, outputPdfPath);
          return { converted: true, engine: bin, outputPdfPath };
        }
      } catch (err) {
        lastError = err;
      }
    }
    return {
      converted: false,
      reason: lastError?.message || 'LibreOffice chưa được cài đặt trên máy chủ hiện tại.',
    };
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup errors
    }
  }
}

function formatRegistryRow(row) {
  return {
    id: row.id,
    dossierId: row.dossier_id,
    dossierCode: row.dossier_code || null,
    year: Number(row.year),
    docType: row.doc_type,
    organCode: row.organ_code,
    seqNumber: Number(row.seq_number),
    formattedNumber: row.formatted_number,
    issuedDate: row.issued_date ? new Date(row.issued_date).toISOString().slice(0, 10) : null,
    subject: row.subject,
    signerName: row.signer_name,
    signerPosition: row.signer_position,
    recipientPlaces: row.recipient_places || '',
    securityLevel: row.security_level || 'THUONG',
    priorityLevel: row.priority_level || 'THUONG',
    pageCount: Number(row.page_count || 1),
    registeredBy: row.registered_by,
    registeredByName: row.registered_by_name,
    notes: row.notes || '',
    registeredAt: row.registered_at ? new Date(row.registered_at).toISOString() : null,
  };
}

function formatCatalogRow(row) {
  return {
    id: row.id,
    organId: row.organ_id,
    year: Number(row.year),
    catalogCode: row.catalog_code,
    title: row.title,
    retentionPeriod: row.retention_period,
    departmentCode: row.department_code || null,
    isActive: Boolean(row.is_active),
  };
}

/**
 * Chứng thực Sao y điện tử theo Điều 25 khoản 1 điểm c & Phần II Phụ lục I Nghị định 30/2020/NĐ-CP:
 * Đóng thông tin ký số Sao y trực tiếp ở góc trên bên phải trang đầu của tệp PDF văn bản nguồn
 * (Times New Roman 10pt thường, màu đen, không đóng khung/hình dấu đỏ: SAO Y, tên cơ quan, thời điểm ISO 8601 +07:00).
 */
export async function generateSaoYCertificatePdf({
  outputPdfPath,
  sourcePdfPath = null,
  saoYNumber,
  issuedDate,
  dossier,
  sourceSha256,
  clerkUser,
}) {
  fs.mkdirSync(path.dirname(outputPdfPath), { recursive: true });

  let pdfDoc = null;
  let stampedOnSource = false;
  if (sourcePdfPath && fs.existsSync(sourcePdfPath)) {
    try {
      const sourceBytes = fs.readFileSync(sourcePdfPath);
      pdfDoc = await PDFDocument.load(sourceBytes, { ignoreEncryption: true });
      stampedOnSource = pdfDoc.getPageCount() > 0;
    } catch {
      pdfDoc = null;
      stampedOnSource = false;
    }
  }
  if (!pdfDoc) {
    pdfDoc = await PDFDocument.create();
    pdfDoc.addPage([595.28, 841.89]);
  }

  pdfDoc.registerFontkit(fontkit);
  pdfDoc.setTitle(`Ban Sao Y Dien Tu - ${saoYNumber}`);
  pdfDoc.setAuthor('Truong Dai hoc Y Duoc Can Tho (CTUMP)');
  pdfDoc.setSubject(`Sao y dien tu (${saoYNumber}) theo Dieu 25 & Phu luc I Nghi dinh 30/2020/ND-CP (${dossier.code})`);

  const fontDirs = [
    process.env.FONT_DIR,
    'C:/Windows/Fonts',
    '/usr/share/fonts/truetype/liberation2',
    '/usr/share/fonts/truetype/liberation',
  ].filter(Boolean);

  const findFont = (names) => {
    for (const dir of fontDirs) {
      for (const n of names) {
        const candidate = path.join(dir, n);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
    return null;
  };

  const regPath = findFont(['times.ttf', 'LiberationSerif-Regular.ttf']);
  const regularFont = regPath
    ? await pdfDoc.embedFont(fs.readFileSync(regPath))
    : await pdfDoc.embedFont(StandardFonts.TimesRoman);

  const black = rgb(0, 0, 0);
  const safeText = (text) => (regPath ? String(text ?? '') : String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''));

  const page = pdfDoc.getPages()[0];
  const { width, height } = page.getSize();
  const isoTimestamp = formatVietnamIso8601(Date.now());
  const stampLines = [
    'SAO Y',
    safeText('Trường Đại học Y Dược Cần Thơ'),
    isoTimestamp,
    safeText(`Số: ${saoYNumber}`),
  ];

  // Đóng dấu chữ Sao y điện tử ở góc trên bên phải trang 1: Times New Roman 10pt đứng màu đen, không viền/không hình dấu
  const fontSize = 10;
  const lineSpacing = 12;
  const maxTextWidth = Math.max(
    ...stampLines.map((line) => regularFont.widthOfTextAtSize(line, fontSize))
  );
  const startX = Math.max(24, width - maxTextWidth - 20);
  let curY = height - 20;

  for (const line of stampLines) {
    page.drawText(line, {
      x: startX,
      y: curY,
      size: fontSize,
      font: regularFont,
      color: black,
    });
    curY -= lineSpacing;
  }

  // Fallback tối giản nếu chưa có tệp PDF gốc trên đĩa
  if (!stampedOnSource) {
    const infoLines = [
      `Hồ sơ nguồn: ${dossier.code}`,
      `Trích yếu: ${String(dossier.title || '').slice(0, 85)}`,
      `Số, ký hiệu gốc: ${dossier.decision_number || '(Theo bản quét đính kèm)'}`,
      `Ngày phát hành: ${issuedDate || new Date().toISOString().slice(0, 10)}`,
      `Cán bộ Văn thư: ${clerkUser?.name || 'Văn thư cơ quan'}`,
      `SHA-256 tệp nguồn: ${sourceSha256 || 'Chưa có tệp PDF nguồn'}`,
    ];
    let bodyY = height - 110;
    for (const line of infoLines) {
      page.drawText(safeText(line), {
        x: 85,
        y: bodyY,
        size: 12,
        font: regularFont,
        color: black,
      });
      bodyY -= 20;
    }
  }

  const bytes = await pdfDoc.save();
  fs.writeFileSync(outputPdfPath, bytes);
  return { outputPdfPath, stampedOnSource };
}

export const registryService = {
  async listOutgoingRegistry({ year, docType } = {}) {
    const conditions = [];
    const params = [];
    if (year) {
      conditions.push('r.year = ?');
      params.push(Number(year));
    }
    if (docType && VALID_DOC_TYPES.includes(String(docType))) {
      conditions.push('r.doc_type = ?');
      params.push(String(docType));
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = await query(
      `SELECT r.*, d.code AS dossier_code
       FROM outgoing_document_registry r
       LEFT JOIN dossiers d ON d.id = r.dossier_id
       ${whereClause}
       ORDER BY r.year DESC, r.registered_at DESC, r.seq_number DESC`,
      params
    );
    return rows.map(formatRegistryRow);
  },

  async listFileCatalogs(year = null) {
    const rows = year
      ? await query('SELECT * FROM file_catalogs WHERE year = ? ORDER BY catalog_code ASC', [Number(year)])
      : await query('SELECT * FROM file_catalogs ORDER BY year DESC, catalog_code ASC');
    return rows.map(formatCatalogRow);
  },

  async createFileCatalog(payload = {}) {
    const organId = String(payload.organId || 'CTUMP').trim().toUpperCase();
    const year = Number(payload.year || new Date().getFullYear());
    const catalogCode = String(payload.catalogCode || '').trim().toUpperCase();
    const title = String(payload.title || '').trim();
    const retentionPeriod = String(payload.retentionPeriod || '10 năm').trim();
    if (!catalogCode || !title) {
      throw Object.assign(new Error('Vui lòng nhập Mã hồ sơ danh mục (ví dụ: KHCN.04) và Tiêu đề hồ sơ.'), {
        statusCode: 400,
      });
    }
    const id = `cat-${year}-${catalogCode.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${randomUUID().slice(0, 4)}`;
    await execute(
      `INSERT INTO file_catalogs (id, organ_id, year, catalog_code, title, retention_period, department_code, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
      [id, organId, year, catalogCode, title, retentionPeriod, payload.departmentCode || 'KHCN']
    );
    const [created] = await query('SELECT * FROM file_catalogs WHERE id = ?', [id]);
    return formatCatalogRow(created);
  },

  async issueDocumentNumber(actorUser, payload = {}) {
    const dossierId = String(payload.dossierId || '').trim();
    if (!dossierId) {
      throw Object.assign(new Error('Thiếu mã hồ sơ cần cấp số văn bản đi.'), { statusCode: 400 });
    }
    const dossier = await dossierRepository.findById(dossierId);
    if (!dossier) {
      throw Object.assign(new Error('Không tìm thấy hồ sơ.'), { statusCode: 404 });
    }

    const docType = String(payload.docType || 'QD').trim();
    if (!VALID_DOC_TYPES.includes(docType)) {
      throw Object.assign(new Error(`Loại văn bản đi không hợp lệ: ${docType}`), { statusCode: 400 });
    }
    if (BLOCKED_CLERICAL_STATUSES.has(dossier.status)) {
      throw Object.assign(
        new Error(`Hồ sơ ở trạng thái ${dossier.status} chưa đủ điều kiện cấp số văn bản đi.`),
        { statusCode: 409 }
      );
    }
    if (docType === 'QD' && !ELIGIBLE_QD_STATUSES.has(dossier.status)) {
      throw Object.assign(
        new Error('Chỉ được cấp số Quyết định (QĐ) cho hồ sơ đã trình Ban Giám hiệu hoặc đã ký ban hành.'),
        { statusCode: 409 }
      );
    }
    const organCode = String(payload.organCode || 'ĐHYDCT').trim().toUpperCase();
    const issuedDate = payload.issuedDate
      ? String(payload.issuedDate).slice(0, 10)
      : new Date().toISOString().slice(0, 10);
    const year = Number(issuedDate.slice(0, 4)) || new Date().getFullYear();
    const subject = String(payload.subject || dossier.title || `Văn bản hồ sơ ${dossier.code}`).trim();
    const signerName = String(payload.signerName || 'Ban Giám hiệu CTUMP').trim();
    const signerPosition = String(payload.signerPosition || 'HIỆU TRƯỞNG').trim().toUpperCase();
    const securityLevel = VALID_SECURITY_LEVELS.includes(payload.securityLevel)
      ? payload.securityLevel
      : 'THUONG';
    const priorityLevel = VALID_PRIORITY_LEVELS.includes(payload.priorityLevel)
      ? payload.priorityLevel
      : 'THUONG';

    const lockKey = `reg:${year}:${docType}:${organCode}`;
    const createdId = `reg-${randomUUID().slice(0, 12)}`;

    await transaction(async () => {
      const [lockRow] = await query('SELECT GET_LOCK(?, 10) AS locked', [lockKey]);
      if (Number(lockRow?.locked) !== 1) {
        throw Object.assign(new Error('Sổ văn bản đi đang bận cấp số, vui lòng thử lại.'), { statusCode: 409 });
      }
      try {
        const [maxRow] = await query(
          `SELECT COALESCE(MAX(seq_number), 0) AS max_seq
           FROM outgoing_document_registry
           WHERE year = ? AND doc_type = ? AND organ_code = ?
           FOR UPDATE`,
          [year, docType, organCode]
        );
        const seqNumber = Number(maxRow?.max_seq || 0) + 1;
        const formattedNumber = formatOutgoingDocumentNumber(seqNumber, docType, organCode);

        await execute(
          `INSERT INTO outgoing_document_registry
            (id, dossier_id, year, doc_type, organ_code, seq_number, formatted_number, issued_date,
             subject, signer_name, signer_position, recipient_places, security_level, priority_level,
             page_count, registered_by, registered_by_name, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            createdId,
            dossier.id,
            year,
            docType,
            organCode,
            seqNumber,
            formattedNumber,
            issuedDate,
            subject,
            signerName,
            signerPosition,
            payload.recipientPlaces ? String(payload.recipientPlaces).trim() : 'Lưu: VT, KHCN.',
            securityLevel,
            priorityLevel,
            Math.max(1, Number(payload.pageCount || dossier.page_amount || 1)),
            actorUser.id,
            actorUser.name || actorUser.email,
            payload.notes ? String(payload.notes).trim() : null,
          ]
        );

        if (docType === 'QD' && payload.syncDecision !== false) {
          await dossierRepository.update(dossier.id, {
            decision_number: formattedNumber,
            decision_date: issuedDate,
            security_level: securityLevel,
            priority_level: priorityLevel,
          });
        }
      } finally {
        await query('SELECT RELEASE_LOCK(?)', [lockKey]);
      }
    });

    const [created] = await query(
      `SELECT r.*, d.code AS dossier_code
       FROM outgoing_document_registry r
       LEFT JOIN dossiers d ON d.id = r.dossier_id
       WHERE r.id = ?`,
      [createdId]
    );
    return formatRegistryRow(created);
  },

  async createCertifiedSaoY(actorUser, dossierId, payload = {}) {
    const dossier = await dossierRepository.findById(dossierId);
    if (!dossier) {
      throw Object.assign(new Error('Không tìm thấy hồ sơ.'), { statusCode: 404 });
    }
    if (!ELIGIBLE_SAO_Y_STATUSES.has(dossier.status)) {
      throw Object.assign(
        new Error('Chỉ được chứng thực Sao y điện tử cho hồ sơ đã có bản ký đơn vị hoặc đã trình/ký Ban Giám hiệu.'),
        { statusCode: 409 }
      );
    }
    const sourceUrl =
      dossier.final_signed_pdf_path ||
      dossier.faculty_signed_pdf_url ||
      dossier.approved_pdf_path ||
      dossier.generated_pdf_path;
    const sourcePath = sourceUrl ? resolveUploadAbsolutePath(sourceUrl) : null;
    const sourceSha256 =
      sourcePath && fs.existsSync(sourcePath)
        ? createHash('sha256').update(fs.readFileSync(sourcePath)).digest('hex')
        : null;

    const regEntry = await this.issueDocumentNumber(actorUser, {
      dossierId: dossier.id,
      docType: 'SY',
      organCode: payload.organCode || 'ĐHYDCT',
      issuedDate: payload.issuedDate || new Date().toISOString().slice(0, 10),
      subject: `Sao y bản chính điện tử hồ sơ ${dossier.code}: ${dossier.title}`,
      signerName: actorUser.name || actorUser.email,
      signerPosition: 'TL. HIỆU TRƯỞNG - VĂN THƯ',
      syncDecision: false,
      notes: payload.notes || 'Chứng thực Sao y điện tử theo Điều 25 & Phần II Phụ lục I Nghị định 30/2020/NĐ-CP',
    });

    const saoYFileName = `${dossier.code}-sao-y-${regEntry.seqNumber}.pdf`;
    const saoYAbsPath = path.join(config.uploadDir, 'signed', saoYFileName);
    const saoYPublicUrl = `/uploads/signed/${saoYFileName}`;

    await generateSaoYCertificatePdf({
      outputPdfPath: saoYAbsPath,
      sourcePdfPath: sourcePath,
      saoYNumber: regEntry.formattedNumber,
      issuedDate: regEntry.issuedDate,
      dossier,
      sourceSha256,
      clerkUser: actorUser,
    });

    const updatedDossier = await dossierRepository.update(dossier.id, {
      signature_mode: 'CERTIFIED_COPY_SAO_Y',
      sao_y_pdf_url: saoYPublicUrl,
      archive_sha256: sourceSha256 || dossier.archive_sha256 || null,
    });

    return {
      registryEntry: regEntry,
      saoYPdfUrl: saoYPublicUrl,
      sourceSha256,
      dossier: updatedDossier,
    };
  },

  async updateArchivalMetadata(dossierId, payload = {}) {
    const dossier = await dossierRepository.findById(dossierId);
    if (!dossier) {
      throw Object.assign(new Error('Không tìm thấy hồ sơ.'), { statusCode: 404 });
    }
    let catalog = null;
    if (payload.fileCatalogId) {
      const [row] = await query('SELECT * FROM file_catalogs WHERE id = ?', [payload.fileCatalogId]);
      catalog = row || null;
    }

    const organId = String(payload.organId || catalog?.organ_id || dossier.organ_id || 'CTUMP').trim();
    const year = new Date(dossier.completed_at || dossier.created_at || Date.now()).getUTCFullYear();
    const seqTail = String(dossier.code || '').split('-').pop() || '0001';
    const catalogCode = catalog?.catalog_code || 'KHCN.01';
    const fileCode = String(
      payload.fileCode || dossier.file_code || `${organId}.${year}.${catalogCode}.${seqTail}`
    ).trim();

    return dossierRepository.update(dossier.id, {
      organ_id: organId,
      file_catalog_id: catalog ? catalog.id : dossier.file_catalog_id,
      file_code: fileCode,
      retention_period: String(
        payload.retentionPeriod || catalog?.retention_period || dossier.retention_period || '10 năm'
      ).trim(),
      security_level: VALID_SECURITY_LEVELS.includes(payload.securityLevel)
        ? payload.securityLevel
        : dossier.security_level || 'THUONG',
      priority_level: VALID_PRIORITY_LEVELS.includes(payload.priorityLevel)
        ? payload.priorityLevel
        : dossier.priority_level || 'THUONG',
      autograph_note:
        payload.autographNote !== undefined ? String(payload.autographNote).trim() : dossier.autograph_note,
    });
  },

  async generateArchivalSipPackage(dossierId, actorUser) {
    const dossier = await dossierRepository.findById(dossierId);
    if (!dossier) {
      throw Object.assign(new Error('Không tìm thấy hồ sơ.'), { statusCode: 404 });
    }
    if (!ELIGIBLE_SAO_Y_STATUSES.has(dossier.status)) {
      throw Object.assign(
        new Error('Chỉ được đóng gói nộp lưu SIP cho hồ sơ đã qua thẩm định và có bản ký.'),
        { statusCode: 409 }
      );
    }

    const [catalogRows, regRows] = await Promise.all([
      dossier.file_catalog_id
        ? query('SELECT * FROM file_catalogs WHERE id = ?', [dossier.file_catalog_id])
        : query('SELECT * FROM file_catalogs WHERE is_active = 1 ORDER BY year DESC, catalog_code ASC LIMIT 1'),
      query('SELECT * FROM outgoing_document_registry WHERE dossier_id = ? ORDER BY seq_number ASC', [dossier.id]),
    ]);
    const catalog = catalogRows[0] || null;

    const candidateFiles = [
      { role: 'Quyet_dinh_va_Ho_so_Da_ky_Chinh_thuc', typeName: 'Văn bản đã ký ban hành', url: dossier.final_signed_pdf_path || dossier.final_pdf_url },
      { role: 'Ban_Sao_Y_Dien_Tu', typeName: 'Bản sao y điện tử', url: dossier.sao_y_pdf_url },
      { role: 'Ban_Ky_Cap_Don_vi_Khoa_Phong', typeName: 'Bản ký cấp đơn vị', url: dossier.faculty_signed_pdf_url },
      { role: 'Ban_PDF_Tham_dinh_KHCN', typeName: 'Bản PDF thẩm định', url: dossier.approved_pdf_path },
      { role: 'Ban_Goc_Word_DOCX', typeName: 'Bản gốc định dạng Word', url: dossier.generated_docx_path },
    ];

    const zip = new PizZip();
    const seenPaths = new Set();
    const packagedDocs = [];
    const checksumLines = [];

    for (const item of candidateFiles) {
      if (!item.url) continue;
      const absPath = resolveUploadAbsolutePath(item.url);
      if (!absPath || !fs.existsSync(absPath) || seenPaths.has(absPath)) continue;
      seenPaths.add(absPath);

      const bytes = fs.readFileSync(absPath);
      const ext = path.extname(absPath);
      const safeDocName = `${dossier.code}_${item.role}${ext}`;
      const relZipPath = `documents/${safeDocName}`;
      zip.file(relZipPath, bytes);

      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const pdfSig = ext.toLowerCase() === '.pdf' ? inspectPdfSignature(bytes) : null;
      const accuratePages = ext.toLowerCase() === '.pdf' ? await countPdfPagesAccurate(bytes, pdfSig?.pageCount) : 1;
      checksumLines.push(`${sha256}  ${relZipPath}`);
      packagedDocs.push({
        fileName: relZipPath,
        typeName: item.typeName,
        title: `${item.role.replace(/_/g, ' ')} (${dossier.title})`,
        docNumber: dossier.decision_number || '',
        issuedDate: dossier.decision_date
          ? new Date(dossier.decision_date).toISOString().slice(0, 10)
          : new Date().toISOString().slice(0, 10),
        author: 'Trường Đại học Y Dược Cần Thơ',
        pageCount: accuratePages,
        sha256,
        isPdfA: Boolean(pdfSig?.isPdfA),
        hasDigitalSignature: Boolean(pdfSig?.hasDigitalSignature),
      });
    }

    const xmlContent = buildPhuLucViXml({
      dossier,
      catalog,
      registryEntries: regRows,
      documents: packagedDocs,
    });
    const xmlSha = createHash('sha256').update(xmlContent, 'utf8').digest('hex');
    zip.file('metadata.xml', xmlContent);
    checksumLines.push(`${xmlSha}  metadata.xml`);

    const jsonMeta = JSON.stringify(
      {
        standard: 'Phụ lục VI Nghị định 30/2020/NĐ-CP & Luật Lưu trữ 33/2024/QH15',
        packagedAt: new Date().toISOString(),
        packagedBy: actorUser ? { id: actorUser.id, name: actorUser.name, role: actorUser.role } : null,
        dossierCode: dossier.code,
        fileCode: dossier.file_code,
        retentionPeriod: dossier.retention_period || catalog?.retention_period || '10 năm',
        signatureMode: dossier.signature_mode || 'CERTIFIED_COPY_SAO_Y',
        signatureVerified: Boolean(dossier.signature_verified),
        documents: packagedDocs,
      },
      null,
      2
    );
    const jsonSha = createHash('sha256').update(jsonMeta, 'utf8').digest('hex');
    zip.file('metadata.json', jsonMeta);
    checksumLines.push(`${jsonSha}  metadata.json`);

    const mucLucMd = [
      '# MỤC LỤC VĂN BẢN TRONG HỒ SƠ LƯU TRỮ ĐIỆN TỬ',
      `- **Mã hồ sơ lưu trữ:** \`${dossier.file_code || dossier.code}\``,
      `- **Tiêu đề hồ sơ:** ${dossier.title}`,
      `- **Thời hạn bảo quản:** ${dossier.retention_period || catalog?.retention_period || '10 năm'}`,
      '',
      '| STT | Tên tệp trong gói SIP | Số trang | Mã băm toàn vẹn (SHA-256) |',
      '| --- | --- | --- | --- |',
      ...packagedDocs.map(
        (d, i) => `| ${i + 1} | \`${d.fileName}\` | ${d.pageCount} | \`${d.sha256}\` |`
      ),
      '',
    ].join('\n');
    const mucLucSha = createHash('sha256').update(mucLucMd, 'utf8').digest('hex');
    zip.file('muc_luc_van_ban.md', mucLucMd);
    checksumLines.push(`${mucLucSha}  muc_luc_van_ban.md`);

    const bienBanMd = [
      '# BIÊN BẢN GIAO NHẬN HỒ SƠ ĐIỆN TỬ NỘP LƯU VÀO LƯU TRỮ CƠ QUAN',
      '*(Theo Nghị định số 30/2020/NĐ-CP và Luật Lưu trữ số 33/2024/QH15)*',
      '',
      `- **Đơn vị giao nộp:** ${dossier.department_name || 'Phòng Khoa học Công nghệ & HTQT'}`,
      `- **Đơn vị tiếp nhận:** Bộ phận Văn thư - Lưu trữ Trường Đại học Y Dược Cần Thơ`,
      `- **Cán bộ đóng gói nộp lưu:** ${actorUser?.name || actorUser?.email || 'Hệ thống'}`,
      `- **Thời điểm đóng gói:** ${new Date().toISOString()}`,
      `- **Tổng số tệp tài liệu:** ${packagedDocs.length} tệp`,
      '',
    ].join('\n');
    const bienBanSha = createHash('sha256').update(bienBanMd, 'utf8').digest('hex');
    zip.file('bien_ban_nop_luu.md', bienBanMd);
    checksumLines.push(`${bienBanSha}  bien_ban_nop_luu.md`);

    zip.file('checksum.sha256', checksumLines.join('\n') + '\n');

    const archivesDir = path.join(config.uploadDir, 'archives');
    fs.mkdirSync(archivesDir, { recursive: true });
    const zipFileName = `${dossier.code}_SIP_PhuLucVI.zip`;
    const zipAbsPath = path.join(archivesDir, zipFileName);
    const zipPublicUrl = `/uploads/archives/${zipFileName}`;
    const zipBuffer = zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
    fs.writeFileSync(zipAbsPath, zipBuffer);

    const zipSha256 = createHash('sha256').update(zipBuffer).digest('hex');
    const totalPages = packagedDocs.reduce((acc, d) => acc + Number(d.pageCount || 1), 0);
    const organId = dossier.organ_id || catalog?.organ_id || 'CTUMP';
    const year = new Date(dossier.completed_at || dossier.created_at || Date.now()).getUTCFullYear();
    const seqTail = String(dossier.code || '').split('-').pop() || '0001';
    const finalFileCode =
      dossier.file_code || `${organId}.${year}.${catalog?.catalog_code || 'KHCN.01'}.${seqTail}`;

    const updatedDossier = await dossierRepository.update(dossier.id, {
      file_catalog_id: dossier.file_catalog_id || catalog?.id || null,
      file_code: finalFileCode,
      page_amount: totalPages,
      archived_package_path: zipPublicUrl,
      archive_sha256: dossier.archive_sha256 || packagedDocs[0]?.sha256 || zipSha256,
    });

    return {
      packageUrl: zipPublicUrl,
      packageSha256: zipSha256,
      fileCode: finalFileCode,
      documentCount: packagedDocs.length,
      totalPages,
      dossier: updatedDossier,
    };
  },
};
