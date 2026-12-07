import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import PizZip from 'pizzip';
import { officialTemplates, pairedTemplate, templateKey } from '../src/utils/templateIdentity.js';
import { renderDocxBuffer } from '../src/services/documentService.js';

const form = {
  ten_de_tai:'Đề tài thử nghiệm',product_name:'Sản phẩm thử nghiệm',department:'Khoa Y',full_name:'TS. Nguyễn An',
  purpose:'Mục đích thử nghiệm',receiver_needs:'Nhu cầu tiếp nhận',provider_capacity:'Năng lực thực hiện',
  transfer_goals:'Mục tiêu chuyển giao',transfer_target:'Bác sĩ',transfer_method:'Tập huấn',transfer_form:'Theo hợp đồng',
  transfer_rights:'Quyền sử dụng',transfer_time:'Tháng 12/2026',transfer_location:'Bệnh viện Trường',
  attendees:'Đại diện đơn vị',funding_source:'Kinh phí đơn vị',receiving_party:'Bệnh viện Trường',
  authors_group:[{ho_ten:'TS. Nguyễn An',don_vi:'Khoa Y',vai_tro:'Chủ nhiệm'}],product_type:'Quy trình kỹ thuật',
  transfer_cost:1000000,steering_committee:'TS. Nguyễn Bình - Trưởng ban',organizing_committee:'ThS. Trần Chi - Phụ trách',
  implementing_staff:'ThS. Lê Dung - Thực hiện',co_hoi_thao:true,workshop_chair:'TS. Nguyễn Nam - Chủ tọa',
  workshop_speaker:'TS. Phạm Lan - Báo cáo viên',workshop_program:[{thoi_gian:'08:00',noi_dung:'Khai mạc',thanh_phan:'Đại biểu'}],
  workshop_assignments:[{noi_dung:'Chuẩn bị hội trường',phu_trach:'Khoa Y'}],workshop_budget:'Một triệu đồng',
  risks:[{yeu_to_rui_ro:'Trễ tiến độ',p:2,s:3}],risk_controls:[{yeu_to_rui_ro:'Trễ tiến độ',bien_phap:'Giám sát tiến độ',don_vi_phu_trach:'Khoa Y'}],
};

test('server resolves every official identity and keeps legacy form slots',()=>{
 for(const template of officialTemplates){
  assert.equal(templateKey(template.id),template.key);
  assert.equal(templateKey(template.code),template.key);
  assert.equal(pairedTemplate({template_id:template.id},'1').key,'1'+template.key[1]);
  assert.equal(pairedTemplate({templateId:template.id},'2').key,'2'+template.key[1]);
 }
 assert.equal(templateKey('tmpl-cgcn-1banana'),null);
});

for(const template of officialTemplates.filter(item=>!item.key.endsWith('a'))){
 test(`${template.key}: renders the supplied Word file with existing form data`,()=>{
  const serverFile=new URL(`../templates/${template.fileName}`,import.meta.url);
  const publicFile=new URL(`../../public/templates/${template.fileName}`,import.meta.url);
  assert.deepEqual(fs.readFileSync(publicFile),fs.readFileSync(serverFile));
  const {buffer,templatePath,renderData}=renderDocxBuffer(form,template.id,'CGCN-TEST');
  assert.ok(templatePath.endsWith(template.fileName));
  const xml=new PizZip(buffer).file('word/document.xml').asText();
  assert.doesNotMatch(xml,/\{[^{}]+\}|\[object Object\]|undefined|null/);
  assert.match(xml,/Mục đích thử nghiệm/);
  assert.match(xml,/Tháng 12\/2026/);
  assert.match(xml,/Bệnh viện Trường/);
  if(template.key[0]==='2'){
   assert.match(xml,/TS\. Nguyễn An/);
   assert.match(xml,/Giám sát tiến độ/);
   assert.equal(renderData.ds_danh_gia_rui_ro[0].phan_loai,'Trung bình');
   if(template.key!=='2c')assert.match(xml,/Khai mạc/);
  }
  // The renderer must enforce A4 page size and Decree 30/2020/NĐ-CP margins (20/15/20/30mm).
  const sourceXml=new PizZip(fs.readFileSync(serverFile)).file('word/document.xml').asText();
  assert.equal(xml.match(/<w:pgSz[^>]*>/)[0],sourceXml.match(/<w:pgSz[^>]*>/)[0]);
  const pgMarTag=xml.match(/<w:pgMar[^>]*>/)[0];
  assert.match(pgMarTag,/w:top="1134"/);
  assert.match(pgMarTag,/w:right="850"/);
  assert.match(pgMarTag,/w:bottom="1134"/);
  assert.match(pgMarTag,/w:left="1701"/);
 });
}

test('workshop and risk sections follow the existing form visibility switch',()=>{
 for(const key of ['2b','2c','2d']){
  const {buffer}=renderDocxBuffer({...form,co_hoi_thao:false},`tmpl-cgcn-${key}`,'CGCN-TEST');
  const xml=new PizZip(buffer).file('word/document.xml').asText();
  assert.doesNotMatch(xml,/Khai mạc|Chương trình chi tiết của hội thảo/);
  assert.doesNotMatch(xml,/Giám sát tiến độ|Quản lý rủi ro/);
 }
});

test('additional documents retain administrator signature settings',()=>{
 for(const key of ['1b','2b','1c','2c','1d','2d']){
  const {buffer}=renderDocxBuffer({...form,_signatureConfig:{departments:['Phòng Đào tạo'],rectorRole:'PHÓ HIỆU TRƯỞNG',rectorSignerName:'PGS.TS. Nguyễn Minh',recipients:['- Đơn vị tiếp nhận;','Lưu: VT.']}},`tmpl-cgcn-${key}`,'CGCN-TEST');
  const xml=new PizZip(buffer).file('word/document.xml').asText();
  assert.match(xml,/Phòng Đào tạo/);
  assert.match(xml,/PHÓ HIỆU TRƯỞNG/);
  assert.match(xml,/PGS.TS. Nguyễn Minh/);
  assert.match(xml,/- Đơn vị tiếp nhận;/);
  assert.doesNotMatch(xml,/- -/);
 }
});
