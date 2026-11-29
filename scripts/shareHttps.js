import fs from 'node:fs';
import path from 'node:path';
import { ensureQuickTunnel, projectRoot as root } from './lib/quickTunnel.js';

const local=path.join(root,'.local');
const { url }=await ensureQuickTunnel();
const file=path.join(root,'server','.env');
let content=fs.readFileSync(file,'utf8');
const existing=content.match(/^APP_URL\s*=\s*(.*)$/m)?.[1]?.trim();
if(existing && !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(existing) && !/^https:\/\/[a-z0-9-]+\.trycloudflare\.com\/?$/.test(existing) && existing!==url)throw new Error('APP_URL đã dùng một tên miền khác. Không tự thay thế cấu hình đó.');
function setValue(key,value){
 const pattern=new RegExp('^'+key+'\\s*=.*$','m');
 if(pattern.test(content))content=content.replace(pattern,()=>key+'='+value);
 else content+='\n'+key+'='+value+'\n';
}
setValue('APP_URL',url);
const origins=new Set((content.match(/^ALLOWED_ORIGINS\s*=\s*(.*)$/m)?.[1]||'').split(',').map(value=>value.trim()).filter(Boolean));
for(const origin of origins)if(/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin)&&origin!==url)origins.delete(origin);
origins.add(url);setValue('ALLOWED_ORIGINS',[...origins].join(','));
fs.writeFileSync(file,content);
const clientId=content.match(/^GOOGLE_CLIENT_ID\s*=\s*(.*)$/m)?.[1]?.trim()||'';
fs.writeFileSync(path.join(local,'google-origins.txt'),[
 'Client ID: '+clientId,
 '',
 'Thêm các dòng sau vào Authorized JavaScript origins của đúng OAuth client:',
 'http://localhost',
 'http://localhost:5001',
 url,
 '',
 'Không xóa origin của project khác. Không thêm IP LAN. Không thêm đường dẫn /api.',
 'Sau khi lưu, mở cùng URL HTTPS trên cả hai máy. Khởi động lại backend sau khi APP_URL thay đổi.',
 'URL này là đường hầm kiểm thử tạm; thay đổi khi tạo một tunnel mới.',
].join('\n'));
console.log('URL HTTPS: '+url);
console.log('OAuth origin: '+url);
console.log('Hướng dẫn sao chép: '+path.join(local,'google-origins.txt'));
console.log('Đã cập nhật APP_URL/ALLOWED_ORIGINS. Backend cần được khởi động lại để nạp cấu hình.');
