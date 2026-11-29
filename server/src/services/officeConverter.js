import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

const execute = promisify(execFile);
let queue = Promise.resolve();
export function convertOffice(input, output, format) {
  if (!['pdf','docx'].includes(format)) throw new Error('Định dạng chuyển đổi không hợp lệ.');
  const task = queue.then(async () => {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'cgcn-office-'));
    try {
      const converter = process.env.OFFICE_CONVERTER || (process.platform === 'win32' ? 'word' : 'libreoffice');
      if (converter === 'word') {
        if (process.platform !== 'win32') throw new Error('Microsoft Word chỉ hỗ trợ trên Windows.');
        await execute('powershell.exe', ['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.resolve(import.meta.dirname,'../../scripts/convertOffice.ps1'),'-InputFile',path.resolve(input),'-OutputFile',path.resolve(output),'-Format',format], { windowsHide:true, timeout:90000, maxBuffer:1024*1024 });
      } else if (converter === 'libreoffice') {
        const executable = process.env.LIBREOFFICE_BIN || 'soffice';
        await execute(executable, ['-env:UserInstallation='+pathToFileURL(path.join(temp,'profile')).href,'--headless','--convert-to',format === 'docx' ? 'docx:Office Open XML Text' : 'pdf:writer_pdf_Export','--outdir',temp,path.resolve(input)], {windowsHide:true,timeout:90000,maxBuffer:1024*1024});
        const generated = path.join(temp,path.basename(input,path.extname(input))+'.'+format);
        await fs.copyFile(generated,output);
      } else throw new Error('OFFICE_CONVERTER phải là word hoặc libreoffice.');
      const stat = await fs.stat(output);
      if (!stat.size) throw new Error('Bộ chuyển đổi trả về file rỗng.');
    } catch (cause) {
      await fs.rm(output,{force:true}).catch(()=>{});
      const error = new Error('Không chuyển đổi được tài liệu Office. Windows cần Microsoft Word; máy chủ Linux cần LibreOffice (OFFICE_CONVERTER=libreoffice, LIBREOFFICE_BIN). Kiểm tra dịch vụ chuyển đổi trước khi phát hành mẫu.', {cause});
      error.statusCode = 503;
      throw error;
    } finally { await fs.rm(temp,{recursive:true,force:true}); }
  });
  queue = task.catch(()=>{});
  return task;
}
