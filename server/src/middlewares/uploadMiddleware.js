import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import PizZip from 'pizzip';
import { config } from '../utils/config.js';

export const MAX_TOTAL_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1 GB tổng dung lượng các tệp gửi lên
export const MAX_ZIP_ENTRIES = 5000;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024; // 1 GB

export function enforceTotalUploadBudget(maxBytes = MAX_TOTAL_UPLOAD_BYTES) {
  return (req, _res, next) => {
    const contentLength = Number(req.headers?.['content-length'] || 0);
    // Cộng thêm 5 MB biên độ cho multipart headers/fields
    if (Number.isFinite(contentLength) && contentLength > maxBytes + 5 * 1024 * 1024) {
      const err = Object.assign(
        new Error('Tổng dung lượng các tệp gửi lên vượt quá giới hạn cho phép (tối đa 1 GB).'),
        { status: 413, statusCode: 413 }
      );
      return next(err);
    }
    return next();
  };
}

/**
 * Kiểm tra an toàn tệp nén ZIP / DOCX chống Zip-Bomb & Path Traversal (ISO 27034)
 */
export function validateZipArchiveSafety(buffer) {
  let zip;
  try {
    zip = new PizZip(buffer);
  } catch {
    throw new Error('Tệp nén Word/ZIP bị lỗi cấu trúc hoặc không hợp lệ.');
  }
  const names = Object.keys(zip.files || {});
  if (names.length > MAX_ZIP_ENTRIES) {
    throw new Error(`Tệp nén chứa quá nhiều mục (${names.length} > ${MAX_ZIP_ENTRIES}), nghi ngờ Zip-Bomb.`);
  }
  let totalUncompressed = 0;
  for (const name of names) {
    if (name.includes('..') || name.startsWith('/') || name.startsWith('\\')) {
      throw new Error('Phát hiện đường dẫn không an toàn (Path Traversal) bên trong tệp nén.');
    }
    const entry = zip.files[name];
    if (!entry || entry.dir) continue;
    const content = entry.asUint8Array();
    totalUncompressed += content.byteLength;
    if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error('Dung lượng giải nén vượt quá giới hạn an toàn 1 GB (chống Zip-Bomb).');
    }
  }
  return { entriesCount: names.length, totalUncompressed };
}

for (const name of ['pdf','signed','evidence','docx','templates']) fs.mkdirSync(path.join(config.uploadDir,name),{recursive:true});
const mimeExtensions = {
  'application/pdf':['.pdf'], 'image/jpeg':['.jpg','.jpeg'], 'image/png':['.png'], 'image/webp':['.webp'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':['.docx'],
};
function uploader(final=false) {
  return multer({
    storage:multer.diskStorage({
      destination:(_req,file,callback)=>callback(null,path.join(config.uploadDir,final?'pdf':file.mimetype==='application/pdf'?'signed':'evidence')),
      filename:(_req,file,callback)=>callback(null,randomUUID()+path.extname(file.originalname).toLowerCase()),
    }),
    limits:{fileSize:MAX_TOTAL_UPLOAD_BYTES,files:50,fields:30,fieldSize:2*1024*1024},
    fileFilter:(_req,file,callback)=>{
      const valid=mimeExtensions[file.mimetype]?.includes(path.extname(file.originalname).toLowerCase()) && (!final || file.mimetype==='application/pdf');
      const error = valid ? null : Object.assign(new Error('Định dạng tệp không hợp lệ.'),{status:400});
      callback(error,Boolean(valid));
    }
  });
}
export const uploadSignedAndEvidence=uploader();
export const uploadMulti=uploadSignedAndEvidence;
export const uploadFinalSignedPdf=uploader(true);

export const uploadRevisionFiles = multer({
  storage: multer.diskStorage({
    destination: (_req, file, callback) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      callback(null, path.join(config.uploadDir, ext === '.pdf' ? 'pdf' : 'docx'));
    },
    filename: (_req, file, callback) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const safeExt = ext === '.pdf' ? '.pdf' : '.docx';
      callback(null, `rev-${randomUUID()}${safeExt}`);
    },
  }),
  limits: { fileSize: MAX_TOTAL_UPLOAD_BYTES, files: 20, fields: 15, fieldSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    const isGenericMime = !mime || mime === 'application/octet-stream';
    const valid =
      (ext === '.docx' &&
        (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
          isGenericMime)) ||
      (ext === '.pdf' && (mime === 'application/pdf' || isGenericMime));
    const error = valid
      ? null
      : Object.assign(new Error('Vui lòng chỉ tải lên tệp Word (.docx) hoặc PDF (.pdf) đã chỉnh sửa.'), {
          status: 400,
          statusCode: 400,
        });
    callback(error, Boolean(valid));
  },
});

const ALLOWED_WORD_EXTS = new Set(['.docx', '.doc', '.dotx', '.dot', '.rtf', '.odt']);

const wordTemplateFilter = (_req, file, callback) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const valid = ALLOWED_WORD_EXTS.has(ext);
  const error = valid
    ? null
    : Object.assign(
        new Error('Vui lòng chỉ tải lên tệp Word không chứa macro (.docx, .doc, .dotx, .dot, .rtf, .odt).'),
        { status: 400 }
      );
  callback(error, Boolean(valid));
};

export const uploadTemplateDocx = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, path.join(config.uploadDir, 'templates')),
    filename: (_req, file, callback) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const safeExt = ALLOWED_WORD_EXTS.has(ext) ? ext : '.docx';
      callback(null, `tmpl-${randomUUID()}${safeExt}`);
    },
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: 10, fields: 40, fieldSize: 2 * 1024 * 1024 },
  fileFilter: wordTemplateFilter,
});

export const uploadTemplateDocxMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 10 },
  fileFilter: wordTemplateFilter,
});

export const uploadTemplatePairMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 2 },
  fileFilter: wordTemplateFilter,
});
export function verifyUploadedFiles(req,_res,next) {
  const files = req.file
    ? [req.file]
    : Array.isArray(req.files)
    ? req.files
    : Object.values(req.files || {}).flat();
  try {
    let totalUploadedBytes = 0;
    for (const file of files) {
      const fileBytes = Number(
        file?.size ??
          (Buffer.isBuffer(file?.buffer)
            ? file.buffer.byteLength
            : file?.path && fs.existsSync(file.path)
            ? fs.statSync(file.path).size
            : 0)
      );
      totalUploadedBytes += Number.isFinite(fileBytes) ? fileBytes : 0;
      if (totalUploadedBytes > MAX_TOTAL_UPLOAD_BYTES) {
        const overErr = new Error('Tổng dung lượng các tệp gửi lên vượt quá giới hạn cho phép (tối đa 1 GB).');
        overErr.status = 413;
        overErr.statusCode = 413;
        throw overErr;
      }
    }
    for(const file of files){
      let buffer;
      if (Buffer.isBuffer(file.buffer)) {
        buffer = file.buffer.subarray(0, 12);
      } else if (file.path) {
        const descriptor=fs.openSync(file.path,'r');
        buffer=Buffer.alloc(12);
        try{fs.readSync(descriptor,buffer,0,12,0);}finally{fs.closeSync(descriptor);}
      } else {
        throw new Error('Không đọc được nội dung tệp tải lên.');
      }
      const ext = path.extname(file.originalname || '').toLowerCase();
      const isZip = buffer[0] === 80 && buffer[1] === 75;
      const isOle2 = buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;
      const isRtf = buffer.subarray(0, 5).toString('ascii') === '{\\rtf';
      const isXml = buffer.subarray(0, 5).toString('ascii') === '<?xml';
      const valid =
        file.mimetype === 'application/pdf' || ext === '.pdf'
          ? buffer.subarray(0, 5).toString() === '%PDF-'
          : file.mimetype === 'image/png'
          ? buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          : file.mimetype === 'image/jpeg'
          ? buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255
          : file.mimetype === 'image/webp'
          ? buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP'
          : ALLOWED_WORD_EXTS.has(ext)
          ? isZip || isOle2 || isRtf || isXml
          : isZip;
      if(!valid)throw new Error('Nội dung tệp không khớp định dạng khai báo.');
      if (isZip && (ext === '.docx' || ext === '.dotx' || ext === '.odt')) {
        const fullBuf = Buffer.isBuffer(file.buffer) ? file.buffer : fs.readFileSync(file.path);
        validateZipArchiveSafety(fullBuf);
      }
    }
    next();
  }catch(error){for(const file of files){if(file?.path)fs.rmSync(file.path,{force:true});}if(!error.status)error.status=error.statusCode||400;next(error);}
}
