import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { hashPassword,verifyPassword,validateStrongPassword } from '../src/utils/passwords.js';
import {
  generateTotpSecret,
  generateTotpCode,
  verifyTotpCode,
  findMatchingTotpStep,
  buildOtpAuthUri,
  encryptTotpSecret,
  decryptTotpSecret,
} from '../src/services/totpService.js';
import {
  GENESIS_AUDIT_HASH,
  computeAuditEntryHash,
  verifyAuditChain,
} from '../src/services/securityAuditService.js';
import { redactSensitive } from '../src/utils/logger.js';
import { validateZipArchiveSafety, uploadRevisionFiles, verifyUploadedFiles, MAX_TOTAL_UPLOAD_BYTES, enforceTotalUploadBudget } from '../src/middlewares/uploadMiddleware.js';
import { parseCookies } from '../src/services/sessionService.js';
import {
  formatDecree30Day,
  formatDecree30Month as sharedFormatMonth,
  formatDecree30DateLine,
  formatDecree30DocNumber,
  normalizeOfficialTitleCase,
} from '../../shared/decree30Formatters.js';
import { transitions,assertWorkflowTransition } from '../src/services/workflowPolicy.js';
import { resolveUploadAbsolutePath } from '../src/utils/cleanupGarbageData.js';
import { config } from '../src/utils/config.js';
import { schemaTables } from '../src/config/schema.js';
import { publicUploadUrl } from '../src/utils/storagePaths.js';
import { isEffectiveAdmin } from '../src/middlewares/authMiddleware.js';
import { isAllowedGoogleRegistration } from '../src/services/userService.js';
import { sanitizeFormPayload } from '../src/utils/sanitizer.js';
import { escapeHtml } from '../src/services/emailService.js';
import { formatDecree30Month, prepareRenderData, renderDocxBuffer } from '../src/services/documentService.js';
import { DOMParser } from '@xmldom/xmldom';
import {
  addWorkingDays,
  calculateDsarDeadlines,
  computeDsarSlaState,
  calculateBreachDeadline,
  buildMau08Report,
  buildMau08DocxBuffer,
} from '../src/services/privacyService.js';
import { encryptBackupContent, decryptBackupContent } from '../src/db/maintenance.js';
import {
  formatOutgoingDocumentNumber,
  inspectPdfSignature,
  buildPhuLucViXml,
  generateSaoYCertificatePdf,
} from '../src/services/registryService.js';
import { isDepartmentHeadForDossier } from '../src/middlewares/dossierAccess.js';
import { PDFDocument } from 'pdf-lib';
import os from 'node:os';
import {
  canReviewDossier,
  canIssueAndArchiveDossier,
  canViewInstitutionalDossiers,
} from '../src/middlewares/authMiddleware.js';
import PizZip from 'pizzip';

const root=path.resolve(import.meta.dirname,'../..');
async function frontend(entry='src/services/api.ts'){
 const values=new Map(),events=[],calls=[],transport={response:null,error:null};
 const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};
 const context=vm.createContext({
  console,URL,Headers,Response,FormData,Blob,AbortController,AbortSignal,Event,TypeError,setTimeout,clearTimeout,
  localStorage:storage,window:{location:{hostname:'example.test',origin:'https://example.test'},dispatchEvent:event=>events.push(event.type)},
  fetch:async(url,options={})=>{calls.push({url,...options});if(transport.error)throw transport.error;return transport.response?.clone()||new Response(JSON.stringify({success:true,data:[]}),{headers:{'Content-Type':'application/json'}});}
 });
 const cache=new Map();
 function load(file){
  if(cache.has(file))return cache.get(file);
  let source=fs.readFileSync(file,'utf8').replace(/import\s+\{[^}]*\}\s+from\s+['"][^'"]*\/types['"];?/g,'');
  source=stripTypeScriptTypes(source,{mode:'transform'});
  const module=new vm.SourceTextModule(source,{context,identifier:pathToFileURL(file).href,initializeImportMeta:meta=>{meta.env={VITE_API_BASE_URL:'/api'};}});
  cache.set(file,module);return module;
 }
 const module=load(path.join(root,entry));
 await module.link((specifier,parent)=>{
  const base=path.resolve(path.dirname(fileURLToPath(parent.identifier)),specifier);
  const file=[base+'.ts',path.join(base,'index.ts'),base].find(file=>fs.existsSync(file)&&fs.statSync(file).isFile());
  if(!file)throw new Error('Missing import '+specifier);
  return load(file);
 });
 await module.evaluate();
 return {api:module.namespace,storage,values,events,calls,transport};
}

test('all four template pairs reuse the original form fields and sections',async()=>{
 const {api}=await frontend('src/constants/templates.ts');
 const templates=api.OFFICIAL_TEMPLATES;
 assert.equal(templates.length,8);
 for(const variant of ['b','c','d'])for(const kind of ['1','2']){
  const baseline=templates.find(template=>template.id===`tmpl-cgcn-${kind}a`);
  const additional=templates.find(template=>template.id===`tmpl-cgcn-${kind}${variant}`);
  assert.equal(additional.fields,baseline.fields);
  assert.equal(additional.sections,baseline.sections);
 }
});

test('selecting either document retains its transfer pair and document kind',async()=>{
 const {api}=await frontend('src/utils/templateUtils.ts');
 for(const variant of ['a','b','c','d'])for(const kind of ['1','2']){
  const dossier={templateId:`tmpl-cgcn-${kind}${variant}`,formData:{product_name:'Sản phẩm',receiver_needs:'Nhu cầu'}};
  assert.equal(api.isMau2aTemplateOrDossier(dossier),kind==='2');
  assert.equal(api.getEffectiveTemplate(dossier).id,dossier.templateId);
  assert.equal(api.getPairedTemplate(dossier,'1').id,`tmpl-cgcn-1${variant}`);
  assert.equal(api.getPairedTemplate(dossier,'2').id,`tmpl-cgcn-2${variant}`);
 }
});
test('password hashing uses unique salts, verifies correctly and rejects invalid inputs',async()=>{
 const one=await hashPassword('A-strong-password-123');
 const two=await hashPassword('A-strong-password-123');
 assert.notEqual(one,two);
 assert.ok(await verifyPassword('A-strong-password-123',one));
 assert.equal(await verifyPassword('wrong',one),false);
 assert.equal(await verifyPassword('anything','dev-token-admin'),false);
 await assert.rejects(hashPassword('123456'));
});
test('server enforces exactly the existing frontend workflow matrix',async()=>{
 const {api}=await frontend('src/services/workflowEngine.ts');
 const statuses=Object.keys(transitions);
 for(const from of statuses)for(const to of statuses)for(const role of ['USER','ADMIN']){
  const allowed=api.canTransition(from,to,role);
  if(allowed)assert.doesNotThrow(()=>assertWorkflowTransition(from,to,role),from+' -> '+to+' '+role);
  else assert.throws(()=>assertWorkflowTransition(from,to,role),from+' -> '+to+' '+role);
 }
 assert.equal(api.normalizeStatus('EVIDENCE_UPLOADED'),'PENDING_SIGNED_REVIEW');
 assert.equal(api.normalizeStatus('SCHOOL_PROCESSING'),'WAITING_RECTOR_SIGNATURE');
});
test('schema verifier includes the numbered 1a/2a columns',()=>{
 const dossiers=schemaTables().find(table=>table.name==='dossiers');
 for(const key of ['status_1a','status_2a','form_data_1a','form_data_2a','rejection_reason_1a','rejection_reason_2a'])assert.ok(dossiers.columns.includes(key));
});
test('Google origin validation distinguishes localhost, LAN IP and HTTPS domain',async()=>{
 const {api}=await frontend('src/utils/googleAuth.ts');
 for(const origin of ['http://localhost:5001','http://127.0.0.1:5001','https://cgcn.example.com','https://temporary-cgcn.trycloudflare.com'])assert.equal(api.getGoogleOriginIssue(origin),null);
 for(const origin of ['http://192.168.2.2:5001','https://192.168.2.2:5001','http://cgcn.example.com','https://server.local','invalid'])assert.ok(api.getGoogleOriginIssue(origin));
});
test('upload paths cannot escape persistent storage',()=>{
 assert.equal(publicUploadUrl('server/uploads/pdf/old.pdf'),'/uploads/pdf/old.pdf');
 assert.equal(publicUploadUrl('uploads/pdf/old.pdf'),'/uploads/pdf/old.pdf');
 assert.equal(resolveUploadAbsolutePath('../../outside.txt'),null);
 assert.equal(resolveUploadAbsolutePath('C:/Windows/win.ini'),null);
 assert.equal(resolveUploadAbsolutePath('/uploads/../../outside.txt'),null);
 assert.equal(resolveUploadAbsolutePath('/uploads/pdf/valid.pdf'),path.join(config.uploadDir,'pdf','valid.pdf'));
});
test('API failure cannot create a local successful dossier or a demo login',async()=>{
 const client=await frontend();
 client.storage.setItem('ctump_dossiers_cache_v3','[{"id":"old-local-only-data"}]');
 client.transport.error=new TypeError('Network down');
 await assert.rejects(client.api.createApplication({formData:{full_name:'Audit'}}),/kiểm tra danh sách hồ sơ/);
 await assert.rejects(client.api.login('admin@example.test',{password:'bad'}));
 await assert.rejects(client.api.getAllApplications());
 assert.equal(client.storage.getItem('ctump_dossiers_cache_v3'),'[{"id":"old-local-only-data"}]');
 assert.equal(client.api.getAuthToken(),null);
});
test('HTTP authorization and storage errors propagate instead of local fallback',async()=>{
 for(const status of [401,403,500,503]){
  const client=await frontend();
  client.transport.response=new Response(JSON.stringify({success:false,message:'Expected error'}),{status});
  await assert.rejects(client.api.updateDossierFields('dossier',{title:'Changed'}),error=>error.status===status);
  assert.equal(client.storage.getItem('ctump_dossiers_cache_v3'),null);
 }
});
test('tokens are sent only to the configured API origin',async()=>{
 const client=await frontend();client.api.setAuthToken('test-token');
 await client.api.authorizedFetch('https://unrelated.invalid/file.pdf');
 assert.equal(client.calls[0].headers.has('Authorization'),false);
 await client.api.authorizedFetch('/uploads/pdf/file.pdf');
 assert.equal(client.calls[1].headers.get('Authorization'),'Bearer test-token');
});
test('expired sessions clear the token and notify the auth provider',async()=>{
 const client=await frontend();client.api.setAuthToken('expired-token');
 client.transport.response=new Response(JSON.stringify({success:false}),{status:401});
 await client.api.authorizedFetch('/api/applications');
 assert.equal(client.api.getAuthToken(),null);
 assert.deepEqual(client.events,['ctump-auth-expired']);
});
test('multipart upload preserves browser boundary and transmits actual file bytes',async()=>{
 const client=await frontend();
 client.transport.response=new Response(JSON.stringify({success:true,data:{id:'saved'}}));
 // Data URLs are resolved by the native fetch in the browser; use an already uploaded reference here.
 const data=new FormData();data.append('file',new Blob(['%PDF-fixture'],{type:'application/pdf'}),'signed.pdf');
 await client.api.request('/api/applications/id/confirm-signed',{method:'POST',body:data});
 assert.equal(client.calls[0].headers.has('Content-Type'),false);
 assert.equal(client.calls[0].body,data);
});
test('server data remains authoritative when there is stale local browser data',async()=>{
 const client=await frontend();
 client.storage.setItem('ctump_dossiers_cache_v3','[{"id":"stale"}]');
 const result=await client.api.getAllApplications();
 assert.equal(result.length,0);
 assert.equal(client.storage.getItem('ctump_dossiers_cache_v3'),'[{"id":"stale"}]');
});

test('RBAC is fail-closed across all NODE_ENV values and frontend role checks',async()=>{
 const prev=process.env.NODE_ENV;
 try{
  process.env.NODE_ENV='development';
  assert.equal(isEffectiveAdmin({id:'u1',role:'USER',email:'admin-like@ctump.edu.vn'}),false);
  assert.equal(isEffectiveAdmin({id:'u2',role:'ADMIN',email:'user@ctump.edu.vn'}),true);
  const {api}=await frontend('src/constants/index.ts');
  assert.equal(api.isAdminUser({role:'USER',email:'myadmin@gmail.com'}),false);
  assert.equal(api.isAdminUser({role:'ADMIN',email:'staff@ctump.edu.vn'}),true);
 }finally{
  process.env.NODE_ENV=prev;
 }
});

test('Google auto-registration restricts external domains while allowing @ctump.edu.vn and admin whitelist',()=>{
 const opts={adminEmails:['admin@ctump.edu.vn'],allowedDomains:['ctump.edu.vn']};
 assert.equal(isAllowedGoogleRegistration('giangvien@ctump.edu.vn',opts),true);
 assert.equal(isAllowedGoogleRegistration('admin@ctump.edu.vn',opts),true);
 assert.equal(isAllowedGoogleRegistration('stranger@gmail.com',opts),false);
 assert.equal(isAllowedGoogleRegistration('spoof@fake-ctump.edu.vn',opts),false);
});

test('logoutSession revokes server token and purges client personal storage',async()=>{
 const client=await frontend();
 client.api.setAuthToken('live-jwt-token');
 client.storage.setItem('ctump_auth_user','{"email":"gv@ctump.edu.vn"}');
 client.storage.setItem('ctump_remembered_email','gv@ctump.edu.vn');
 await client.api.logoutSession();
 assert.equal(client.calls.some(c=>c.url==='/api/users/logout'&&c.method==='POST'),true);
 assert.equal(client.api.getAuthToken(),null);
 assert.equal(client.storage.getItem('ctump_auth_user'),null);
 assert.equal(client.storage.getItem('ctump_remembered_email'),null);
});

test('sanitizer blocks prototype pollution, preserves medical inequalities and escapes email HTML',()=>{
 const polluted=JSON.parse('{"__proto__":{"polluted":true},"purpose":"Ý nghĩa thống kê p < 0.05 và nồng độ > 10 mg/L <b>in đậm</b><script>alert(1)</script>"}');
 const cleaned=sanitizeFormPayload(polluted);
 assert.equal(({}).polluted,undefined);
 assert.equal(Object.prototype.hasOwnProperty.call(cleaned,'__proto__'),false);
 assert.match(cleaned.purpose,/p < 0\.05 và nồng độ > 10 mg\/L in đậm/);
 assert.doesNotMatch(cleaned.purpose,/<script>|<b>/i);
 assert.equal(escapeHtml('<img src=x onerror="alert(1)">'),'&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
});

test('Decree 30 month formatting pads only January and February and mau_1a has page numbering header',()=>{
 assert.equal(formatDecree30Month(1),'01');
 assert.equal(formatDecree30Month('2'),'02');
 for(let m=3;m<=9;m++)assert.equal(formatDecree30Month(m),String(m));
 assert.equal(formatDecree30Month(12),'12');
 const renderedMarch=prepareRenderData('CGCN-2026-0001',{document_date:'2026-03-05'},true);
 assert.equal(renderedMarch.ngay,'05');
 assert.equal(renderedMarch.thang,'3');
 const renderedFeb=prepareRenderData('CGCN-2026-0001',{document_date:'2026-02-09'},true);
 assert.equal(renderedFeb.ngay,'09');
 assert.equal(renderedFeb.thang,'02');
 const zip1a=new PizZip(fs.readFileSync(path.join(root,'server/templates/mau_1a_chuan.docx')));
 assert.match(zip1a.file('word/document.xml').asText(),/<w:titlePg\/>/);
 assert.match(zip1a.file('word/header1.xml').asText(),/PAGE/);
});

test('Decree 356 DSAR SLA deadlines skip weekends for 2-day ack and distinguish 10-day vs 20-day erasure',()=>{
 // Friday 2026-12-04T08:00:00Z -> +2 working days skips Sat Dec 5 & Sun Dec 6 -> Tue Dec 8
 const friday=new Date('2026-12-04T08:00:00.000Z');
 assert.equal(addWorkingDays(friday,2).toISOString(),'2026-12-08T08:00:00.000Z');

 const accessSla=calculateDsarDeadlines('ACCESS_EXPORT',friday);
 assert.equal(accessSla.resolveCalendarDays,10);
 assert.equal(accessSla.ackDueAt.toISOString(),'2026-12-08T08:00:00.000Z');
 assert.equal(accessSla.resolveDueAt.toISOString(),'2026-12-14T08:00:00.000Z');

 const erasureSla=calculateDsarDeadlines('ERASURE',friday);
 assert.equal(erasureSla.resolveCalendarDays,20);
 assert.equal(erasureSla.resolveDueAt.toISOString(),'2026-12-24T08:00:00.000Z');

 assert.equal(
  computeDsarSlaState({status:'PENDING',ack_due_at:'2026-12-08T08:00:00.000Z',resolve_due_at:'2026-12-14T08:00:00.000Z'},new Date('2026-12-09T00:00:00.000Z')),
  'OVERDUE'
 );
 assert.equal(
  computeDsarSlaState({status:'COMPLETED',ack_due_at:'2026-12-08T08:00:00.000Z',resolve_due_at:'2026-12-14T08:00:00.000Z'},new Date('2026-12-20T00:00:00.000Z')),
  'COMPLETED'
 );
});

test('Decree 356 72-hour breach deadline and Mau 08 report generation include all statutory sections',()=>{
 const detected=new Date('2026-12-05T01:00:00.000Z');
 const deadline=calculateBreachDeadline(detected);
 assert.equal(deadline.toISOString(),'2026-12-08T01:00:00.000Z');

 const report=buildMau08Report({
  id:'inc-test-001',
  title:'Rò rỉ phiên truy cập thử nghiệm',
  severity:'HIGH',
  status:'REPORTED',
  detected_at:detected.toISOString(),
  report_deadline_at:deadline.toISOString(),
  reported_a05_at:'2026-12-06T05:00:00.000Z',
  incident_nature:'Phát hiện truy cập trái phép từ IP lạ',
  affected_data_types:['Họ tên','Email công vụ'],
  estimated_subjects:12,
  consequences:'Nguy cơ lộ thông tin liên hệ công vụ',
  containment_measures:'Thu hồi toàn bộ token_version và đặt lại mật khẩu',
 });
 assert.equal(report.within72Hours,true);
 assert.equal(report.estimatedSubjects,12);
 assert.match(report.markdown,/MẪU SỐ 08/);
 assert.match(report.markdown,/Cục An ninh mạng và phòng, chống tội phạm sử dụng công nghệ cao \(A05\)/);
 assert.match(report.markdown,/Thu hồi toàn bộ token_version/);
});

test('AES-256-GCM backup encryption round-trips cleanly and rejects wrong keys or tampered ciphertext',()=>{
 const secret='ctump-super-secret-backup-key-2026';
 const sampleJson=JSON.stringify({schema:'ctump_docugov',tables:{users:[{id:'u1',email:'gv@ctump.edu.vn'}]}});
 const encrypted=encryptBackupContent(sampleJson,secret);
 assert.doesNotMatch(encrypted,/gv@ctump\.edu\.vn/);
 assert.equal(decryptBackupContent(encrypted,secret),sampleJson);

 assert.throws(()=>decryptBackupContent(encrypted,'wrong-backup-secret-key-9999'));
 const tampered=JSON.parse(encrypted);
 tampered.ciphertext=Buffer.from('tampered-payload').toString('base64');
 assert.throws(()=>decryptBackupContent(JSON.stringify(tampered),secret));
});

test('Sprint 2 PDP schema tables, local font hardening and privacy API client endpoints work cleanly',async()=>{
 const tables=schemaTables();
 for(const tbl of ['privacy_policies','user_consents','data_subject_requests','security_incidents']){
  assert.ok(tables.find(t=>t.name===tbl),`Missing PDP table ${tbl}`);
 }
 const userTable=tables.find(t=>t.name==='users');
 for(const col of ['department_head','official_email','anonymized_at']){
  assert.ok(userTable.columns.includes(col),`Missing users column ${col}`);
 }
 const indexHtml=fs.readFileSync(path.join(root,'index.html'),'utf8');
 assert.doesNotMatch(indexHtml,/fonts\.googleapis\.com|fonts\.gstatic\.com/);

 const client=await frontend();
 client.api.setAuthToken('jwt-sprint2');
 await client.api.saveMyConsents({policyVersion:'2026.1',consents:{ACCOUNT_AUTH:true,DOSSIER_PROCESSING:true,EMAIL_NOTIFICATION:false}});
 await client.api.createPrivacyRequest({requestType:'ACCESS_EXPORT',details:'Kiểm tra DSAR'});
 await client.api.updateMyProfile({fullName:'TS. Cán Bộ',department:'Khoa Y'});

 assert.equal(client.calls.some(c=>c.url==='/api/privacy/consents'&&c.method==='POST'),true);
 assert.equal(client.calls.some(c=>c.url==='/api/privacy/requests'&&c.method==='POST'),true);
 assert.equal(client.calls.some(c=>c.url==='/api/users/me/profile'&&c.method==='PATCH'),true);
});

test('Decree 30 outgoing document number formatting pads 1..9 and handles CV without doc type prefix',()=>{
 assert.equal(formatOutgoingDocumentNumber(1,'QD','ĐHYDCT'),'01/QĐ-ĐHYDCT');
 assert.equal(formatOutgoingDocumentNumber(9,'TTr','KY'),'09/TTr-KY');
 assert.equal(formatOutgoingDocumentNumber(10,'SY','ĐHYDCT'),'10/SY-ĐHYDCT');
 assert.equal(formatOutgoingDocumentNumber(5,'CV','ĐHYDCT-KHCN'),'05/ĐHYDCT-KHCN');
 assert.throws(()=>formatOutgoingDocumentNumber(0,'QD','ĐHYDCT'));
 assert.throws(()=>formatOutgoingDocumentNumber(1,'INVALID','ĐHYDCT'));
});

test('PDF signature inspector computes SHA-256, counts pages and distinguishes PKI PAdES vs unsigned scan',()=>{
 assert.equal(inspectPdfSignature(Buffer.from('not a pdf')).isValidPdf,false);

 const plainPdf=Buffer.from('%PDF-1.7\n1 0 obj<< /Type /Page >>endobj\n2 0 obj<< /Type /Page >>endobj\n%%EOF\n','latin1');
 const plainInfo=inspectPdfSignature(plainPdf);
 assert.equal(plainInfo.isValidPdf,true);
 assert.equal(plainInfo.pageCount,2);
 assert.equal(plainInfo.hasDigitalSignature,false);
 assert.equal(plainInfo.signatureValid,false);
 assert.equal(plainInfo.signatureMode,'CERTIFIED_COPY_SAO_Y');
 assert.match(plainInfo.sha256,/^[a-f0-9]{64}$/);

 const pkiBody='%PDF-1.7\n1 0 obj<< /Type /Page >>endobj\n2 0 obj<< /Type /Sig /SubFilter /ETSI.CAdES.detached /ByteRange [0 40 60 ';
 const tail=' ] /Contents <0011223344> >>endobj\n%%EOF';
 const totalLen=pkiBody.length+String(tail.length+2).length+tail.length;
 const len2=totalLen-60;
 const signedPdf=Buffer.from(`${pkiBody}${len2}${tail}`,'latin1');
 const signedInfo=inspectPdfSignature(signedPdf);
 assert.equal(signedInfo.isValidPdf,true);
 assert.equal(signedInfo.hasDigitalSignature,true);
 assert.equal(signedInfo.hasSignatureStructure,true);
 assert.equal(signedInfo.signatureValid,true);
 assert.equal(signedInfo.cryptographicallyVerified,false);
 assert.match(signedInfo.verificationNote,/ByteRange\/SubFilter/);
 assert.equal(signedInfo.subFilter,'ETSI.CAdES.detached');
 assert.equal(signedInfo.signatureMode,'DIGITAL_PKI');
});

test('Phu Luc VI XML generator produces valid archival metadata with XML escaping',()=>{
 const xml=buildPhuLucViXml({
  dossier:{
   code:'CGCN-2026-0042',
   title:'Chuyển giao kỹ thuật A & B <chuẩn>',
   organ_id:'CTUMP',
   file_code:'CTUMP.2026.KHCN.01.0042',
   retention_period:'20 năm',
   department_name:'Khoa Y',
   decision_number:'05/QĐ-ĐHYDCT',
   decision_date:'2026-12-05',
   signature_verified:true,
   archive_sha256:'abc123',
  },
  catalog:{catalog_code:'KHCN.01',retention_period:'20 năm'},
  registryEntries:[{formatted_number:'05/QĐ-ĐHYDCT',issued_date:'2026-12-05',signer_name:'Hiệu trưởng',signer_position:'HIỆU TRƯỞNG'}],
  documents:[{fileName:'documents/CGCN-2026-0042.pdf',pageCount:4,sha256:'deadbeef'}],
 });
 assert.match(xml,/<ArchivalFile xmlns="urn:vn:gov:nd30-2020:phuluc-vi"/);
 assert.match(xml,/<FileCode>CTUMP\.2026\.KHCN\.01\.0042<\/FileCode>/);
 assert.match(xml,/<OrganId>CTUMP<\/OrganId>/);
 assert.match(xml,/<Title>Chuyển giao kỹ thuật A &amp; B &lt;chuẩn&gt;<\/Title>/);
 assert.match(xml,/<PageNo>4<\/PageNo>/);
 assert.match(xml,/<DocCode>CTUMP\.2026\.KHCN\.01\.0042\.VB01<\/DocCode>/);
 assert.match(xml,/<Sha256>deadbeef<\/Sha256>/);
});

test('6-role Separation of Duties (ISO 27001 A.5.3) blocks SYSTEM_ADMIN from workflow approvals and routes CLERK/REVIEWER properly',async()=>{
 assert.equal(isEffectiveAdmin({role:'SYSTEM_ADMIN'}),true);
 assert.equal(canReviewDossier({role:'SYSTEM_ADMIN'}),false);
 assert.equal(canIssueAndArchiveDossier({role:'SYSTEM_ADMIN'}),false);
 assert.equal(canViewInstitutionalDossiers({role:'SYSTEM_ADMIN'}),false);

 assert.equal(canReviewDossier({role:'KHCN_REVIEWER'}),true);
 assert.equal(canIssueAndArchiveDossier({role:'KHCN_REVIEWER'}),false);

 assert.equal(canReviewDossier({role:'CLERK'}),false);
 assert.equal(canIssueAndArchiveDossier({role:'CLERK'}),true);

 assert.throws(()=>assertWorkflowTransition('SUBMITTED','VALIDATED','SYSTEM_ADMIN'));
 assert.throws(()=>assertWorkflowTransition('WAITING_RECTOR_SIGNATURE','SIGNED_ARCHIVED','SYSTEM_ADMIN'));
 assert.doesNotThrow(()=>assertWorkflowTransition('SUBMITTED','VALIDATED','KHCN_REVIEWER'));
 assert.throws(()=>assertWorkflowTransition('WAITING_RECTOR_SIGNATURE','SIGNED_ARCHIVED','KHCN_REVIEWER'));
 assert.doesNotThrow(()=>assertWorkflowTransition('WAITING_RECTOR_SIGNATURE','SIGNED_ARCHIVED','CLERK'));
 assert.doesNotThrow(()=>assertWorkflowTransition('WAITING_RECTOR_SIGNATURE','SIGNED_ARCHIVED','RECTOR'));

 const tables=schemaTables();
 assert.ok(tables.find(t=>t.name==='outgoing_document_registry'));
 assert.ok(tables.find(t=>t.name==='file_catalogs'));
 const dossierCols=tables.find(t=>t.name==='dossiers').columns;
 for(const col of ['file_code','retention_period','archive_sha256','archived_package_path','signature_mode']){
  assert.ok(dossierCols.includes(col),`Missing dossiers archival column ${col}`);
 }

 const client=await frontend();
 client.api.setAuthToken('jwt-sprint3');
 await client.api.issueOutgoingDocumentNumber({dossierId:'dos-1',docType:'QD',organCode:'ĐHYDCT'});
 await client.api.createCertifiedSaoY('dos-1');
 await client.api.buildArchivalSipPackage('dos-1');
 await client.api.assignUserRole('usr-2','CLERK');

 assert.equal(client.calls.some(c=>c.url==='/api/registry/outgoing'&&c.method==='POST'),true);
 assert.equal(client.calls.some(c=>c.url==='/api/registry/dossiers/dos-1/sao-y'&&c.method==='POST'),true);
 assert.equal(client.calls.some(c=>c.url==='/api/registry/dossiers/dos-1/sip-package'&&c.method==='POST'),true);
 assert.equal(client.calls.some(c=>c.url==='/api/registry/roles/usr-2'&&c.method==='PATCH'),true);
});

test('Sprint 4 hardened scrypt2, RFC 6238 TOTP MFA and secret encryption work cleanly',async()=>{
 const hash=await hashPassword('StrongPass2026!');
 assert.match(hash,/^scrypt2\$32768\$8\$1\$/);
 assert.equal(await verifyPassword('StrongPass2026!',hash),true);
 assert.throws(()=>validateStrongPassword('alllowercase1234'));
 assert.throws(()=>validateStrongPassword('Short1A'));

 const secret=generateTotpSecret();
 const fixedTime=1796600000000;
 const code=generateTotpCode(secret,fixedTime);
 assert.match(code,/^\d{6}$/);
 assert.equal(verifyTotpCode(secret,code,{nowMs:fixedTime}),true);
 assert.equal(verifyTotpCode(secret,'000000',{nowMs:fixedTime}),false);
 assert.match(buildOtpAuthUri({secret,email:'admin@ctump.edu.vn'}),/^otpauth:\/\/totp\//);

 const enc=encryptTotpSecret(secret);
 assert.notEqual(enc,secret);
 assert.equal(decryptTotpSecret(enc),secret);
});

test('Sprint 4 immutable security audit hash-chain detects tampering and logger redacts secrets',()=>{
 const row1={id:'sec-1',event_type:'LOGIN_SUCCESS',outcome:'SUCCESS',actor_id:'u1',actor_email:'a@ctump.edu.vn',resource_type:'auth',resource_id:'s1',ip_address:'127.0.0.1',prev_hash:GENESIS_AUDIT_HASH};
 row1.entry_hash=computeAuditEntryHash(GENESIS_AUDIT_HASH,row1);
 const row2={id:'sec-2',event_type:'LOGOUT',outcome:'SUCCESS',actor_id:'u1',actor_email:'a@ctump.edu.vn',resource_type:'auth',resource_id:'s1',ip_address:'127.0.0.1',prev_hash:row1.entry_hash};
 row2.entry_hash=computeAuditEntryHash(row1.entry_hash,row2);

 const validRes=verifyAuditChain([row1,row2]);
 assert.equal(validRes.valid,true);
 assert.equal(validRes.totalChecked,2);

 const tampered={...row1,outcome:'FAILURE'};
 const brokenRes=verifyAuditChain([tampered,row2]);
 assert.equal(brokenRes.valid,false);
 assert.equal(brokenRes.brokenAtId,'sec-1');

 const redacted=redactSensitive({password:'secret123',nested:{authorization:'Bearer xyz',safe:'ok'}});
 assert.equal(redacted.password,'[REDACTED]');
 assert.equal(redacted.nested.authorization,'[REDACTED]');
 assert.equal(redacted.nested.safe,'ok');
});

test('Sprint 4 Zip-Bomb/Path Traversal guard, cookie parser, schema tables and security API endpoints work cleanly',async()=>{
 const goodZip=new PizZip();
 goodZip.file('word/document.xml','<w:document/>');
 const safeStats=validateZipArchiveSafety(goodZip.generate({type:'nodebuffer'}));
 assert.equal(safeStats.entriesCount,1);

 const evilZip=new PizZip();
 evilZip.file('../escape.txt','malicious');
 assert.throws(()=>validateZipArchiveSafety(evilZip.generate({type:'nodebuffer'})));

 const parsed=parseCookies('ctump_access=abc123; ctump_refresh=ref456');
 assert.equal(parsed.ctump_access,'abc123');
 assert.equal(parsed.ctump_refresh,'ref456');

 const tables=schemaTables();
 for(const tbl of ['security_audit_logs','auth_sessions','user_mfa']){
  assert.ok(tables.find(t=>t.name===tbl),`Missing security table ${tbl}`);
 }

 const client=await frontend();
 client.api.setAuthToken('jwt-sprint4');
 await client.api.setupMfa();
 await client.api.verifyEnableMfa('123456');
 await client.api.verifySecurityAuditChain();
 await client.api.changeMyPassword({currentPassword:'OldPass123456',newPassword:'NewStrongPass123'});

 assert.equal(client.calls.some(c=>c.url==='/api/security/mfa/setup'&&c.method==='POST'),true);
 assert.equal(client.calls.some(c=>c.url==='/api/security/mfa/verify'&&c.method==='POST'),true);
 assert.equal(client.calls.some(c=>c.url==='/api/security/audit-logs/verify'),true);
 assert.equal(client.calls.some(c=>c.url==='/api/users/me/change-password'&&c.method==='POST'),true);
});

test('Sprint 5 ISO 25010 shared Decree 30 formatters, SQL composite indexes, ErrorBoundary and CI workflow exist',()=>{
 assert.equal(formatDecree30Day(5),'05');
 assert.equal(sharedFormatMonth(2),'02');
 assert.equal(sharedFormatMonth(3),'3');
 assert.equal(formatDecree30DateLine(new Date(2026,2,5)),'Cần Thơ, ngày 05 tháng 3 năm 2026');
 assert.equal(formatDecree30DocNumber(7,'QĐ','ĐHYDCT'),'07/QĐ-ĐHYDCT');
 assert.equal(normalizeOfficialTitleCase('Kính gửi Ban giám hiệu'),'Kính gửi Ban Giám hiệu');

 const schemaSql=fs.readFileSync(path.join(root,'server/schema.sql'),'utf8');
 assert.match(schemaSql,/idx_dossier_user_created/);
 assert.match(schemaSql,/idx_dossier_email_created/);
 assert.match(schemaSql,/idx_dossier_status_created/);

 assert.equal(fs.existsSync(path.join(root,'src/components/common/ErrorBoundary.tsx')),true);
 assert.equal(fs.existsSync(path.join(root,'.github/workflows/ci-security.yml')),true);
 const emailViewer=fs.readFileSync(path.join(root,'src/components/dossiers/EmailLogViewer.tsx'),'utf8');
 assert.match(emailViewer,/stripEmailHtmlToText/);
});

test('Decree 30 DOCX export enforces compact 1-page A4 margins, borderless fixed signature tables (42%/58%), 1.10 line spacing, black Times New Roman and variables sync',()=>{
 const form={
  document_date:'2026-02-05',
  proposal_number:'12',
  plan_code:'15',
  department:'Khoa Y',
  don_vi_chu_quan:'TRƯỜNG ĐH Y DƯỢC CẦN THƠ',
  full_name:'TS. Nguyễn Văn A',
  truong_don_vi:'PGS.TS. Lê Thị B',
  receiver_manager:'BSCKII. Trần Thị Bảo Trân',
  ten_de_tai:'Ứng dụng AI trong giảng dạy',
  product_name:'Hệ thống hỗ trợ lâm sàng',
  purpose:'Trình bày mục đích nghiên cứu chi tiết phục vụ chuyển giao tri thức vào giảng dạy đại học và sau đại học tại Trường.',
  _signatureConfig:{
   departments:['Phòng KH&CN','Phòng TCKT'],
   departmentSigners:{'Phòng KH&CN':'TS. Phạm Văn C','Phòng TCKT':'ThS. Võ Thị D'},
   rectorRole:'KT. HIỆU TRƯỞNG / PHÓ HIỆU TRƯỞNG',
   rectorSignerName:'PGS.TS. Nguyễn Minh',
   recipients:['Khoa Y','Lưu: VT, KHCN.'],
  },
 };

 for(const tplId of ['tmpl-cgcn-1a','tmpl-cgcn-2a']){
  const {buffer,renderData}=renderDocxBuffer(form,tplId,'CGCN-2026-0999');
  assert.equal(renderData.don_vi_chu_quan,'TRƯỜNG ĐH Y DƯỢC CẦN THƠ');
  assert.equal(renderData.truong_don_vi_nhan,'BSCKII. Trần Thị Bảo Trân');
  const zip=new PizZip(buffer);
  const xml=zip.file('word/document.xml').asText();
  const doc=new DOMParser().parseFromString(xml,'text/xml');

  const pgSz=doc.getElementsByTagName('w:pgSz')[0];
  const pgMar=doc.getElementsByTagName('w:pgMar')[0];
  assert.equal(pgSz.getAttribute('w:w'),'11906');
  assert.equal(pgSz.getAttribute('w:h'),'16838');
  assert.equal(pgMar.getAttribute('w:left'),'1701');
  assert.equal(pgMar.getAttribute('w:right'),'850');
  assert.equal(pgMar.getAttribute('w:top'),'1134');
  assert.equal(pgMar.getAttribute('w:bottom'),'1134');

  const tbls=Array.from(doc.getElementsByTagName('w:tbl'));
  const upperSig=tbls[tbls.length-2];
  const recipSig=tbls[tbls.length-1];

  for(const sigTbl of [upperSig,recipSig]){
   assert.equal(sigTbl.getElementsByTagName('w:tblLayout')[0]?.getAttribute('w:type'),'fixed');
   assert.ok(sigTbl.getElementsByTagName('w:cantSplit').length>0);
   assert.equal(sigTbl.getElementsByTagName('w:tab').length,0);
   assert.equal((sigTbl.textContent||'').includes('\u00A0'),false);
   const topBorder=sigTbl.getElementsByTagName('w:top')[0];
   assert.equal(topBorder?.getAttribute('w:val'),'none');
  }

  const recipGridCols=Array.from(recipSig.getElementsByTagName('w:gridCol')).map(g=>g.getAttribute('w:w'));
  assert.deepEqual(recipGridCols,['3929','5426']);

  const recipTxt=recipSig.textContent||'';
  assert.match(recipTxt,/Nơi nhận:/);
  assert.match(recipTxt,/- Khoa Y;/);
  assert.match(recipTxt,/- Lưu: VT, KHCN\./);
  assert.equal(recipTxt.includes('- -'),false);
  assert.match(recipTxt,/KT\. HIỆU TRƯỞNG/);
  assert.match(recipTxt,/PHÓ HIỆU TRƯỞNG/);
  assert.match(recipTxt,/PGS\.TS\. Nguyễn Minh/);

  const upperTxt=upperSig.textContent||'';
  assert.match(upperTxt,/TS\. Phạm Văn C/);
  assert.match(upperTxt,/ThS\. Võ Thị D/);
  assert.match(upperTxt,/TS\. Nguyễn Văn A/);

  assert.match(xml,/w:line="276"/);
  assert.match(xml,/w:after="120"/);
  assert.match(xml,/w:color w:val="000000"/);
 }
});

test('Form templates convert sample suggestions to placeholders with no pre-filled defaultValue prose',async()=>{
 const {api}=await frontend('src/constants/templates.ts');
 const t1a=api.OFFICIAL_TEMPLATES.find(t=>t.id==='tmpl-cgcn-1a');
 const t2a=api.OFFICIAL_TEMPLATES.find(t=>t.id==='tmpl-cgcn-2a');
 for(const tpl of [t1a,t2a]){
  for(const field of tpl.fields){
   assert.equal(field.defaultValue===undefined||field.defaultValue==='',true,`Field ${field.name} should not have pre-filled defaultValue`);
  }
 }
 assert.ok((t1a.fields.find(f=>f.name==='purpose')?.placeholder||'').length>10);
 assert.ok((t1a.fields.find(f=>f.name==='funding_source')?.placeholder||'').length>10);
});

test('stripDuplicateResearchPrefix removes redundant leading research prefix for Mau 1a',async()=>{
 const {api}=await frontend('src/utils/textUtils.ts');
 assert.equal(api.stripDuplicateResearchPrefix('nghiên cứu abc'),'abc');
 assert.equal(api.stripDuplicateResearchPrefix('Nghiên cứu nghiên cứu abc'),'abc');
 assert.equal(api.stripDuplicateResearchPrefix('Đề tài nghiên cứu: Ứng dụng AI'),'Ứng dụng AI');
 assert.equal(api.stripDuplicateResearchPrefix('nghiên cứu'),'');
 assert.equal(api.stripDuplicateResearchPrefix('Ứng dụng AI trong giảng dạy'),'Ứng dụng AI trong giảng dạy');

 const rendered1a=prepareRenderData('CGCN-2026-0001',{ten_de_tai:'Nghiên cứu abc'},true);
 assert.equal(rendered1a.ten_de_tai,'abc');
 const renderedRepeated=prepareRenderData('CGCN-2026-0001',{ten_de_tai:'Đề tài nghiên cứu: Xây dựng hệ thống'},true);
 assert.equal(renderedRepeated.ten_de_tai,'Xây dựng hệ thống');
});

test('Sprint 6 Decree 356 Điều 5 SLAs distinguish 10/15/20 days and 3rd-party extensions + VN holidays',()=>{
 const base=new Date('2026-04-29T02:00:00.000Z'); // Wed Apr 29 VN; Apr 30 & May 1 are holidays, May 2-3 weekend -> +1 working day = Mon May 4
 assert.equal(addWorkingDays(base,1).toISOString(),'2026-05-04T02:00:00.000Z');

 assert.equal(calculateDsarDeadlines('ACCESS_EXPORT',base).resolveCalendarDays,10);
 assert.equal(calculateDsarDeadlines('ACCESS_EXPORT',base,{hasThirdParty:true}).resolveCalendarDays,15);
 assert.equal(calculateDsarDeadlines('RESTRICT',base).resolveCalendarDays,15);
 assert.equal(calculateDsarDeadlines('WITHDRAW_CONSENT',base).resolveCalendarDays,15);
 assert.equal(calculateDsarDeadlines('OBJECT',base).resolveCalendarDays,15);
 assert.equal(calculateDsarDeadlines('OBJECT',base,{hasThirdParty:true}).resolveCalendarDays,20);
 assert.equal(calculateDsarDeadlines('ERASURE',base).resolveCalendarDays,20);
 assert.equal(calculateDsarDeadlines('ERASURE',base,{hasThirdParty:true}).resolveCalendarDays,30);

 const docxBuf=buildMau08DocxBuffer({
  id:'inc-docx-1',
  title:'Sự cố kiểm thử Mẫu 08',
  severity:'HIGH',
  status:'OPEN',
  detected_at:'2026-12-07T08:00:00.000Z',
  occurred_at:'2026-12-07T07:30:00.000Z',
  incident_location:'Máy chủ ứng dụng CTUMP',
  data_category:'MIXED',
  report_deadline_at:'2026-12-10T08:00:00.000Z',
  incident_nature:'Kiểm thử kết xuất Mẫu số 08 DOCX',
  affected_data_types:['Họ tên','Email công vụ'],
  estimated_subjects:3,
  legal_representative:'GS.TS. Hiệu trưởng CTUMP',
 });
 const zip=new PizZip(docxBuf);
 const docXml=zip.file('word/document.xml').asText();
 assert.match(docXml,/MẪU SỐ 08/);
 assert.match(docXml,/w:left="1701"/);
 assert.match(docXml,/w:right="850"/);
 assert.match(docXml,/GS\.TS\. Hiệu trưởng CTUMP/);
});

test('Sprint 6 Electronic Sao Y stamps directly onto page 1 of source PDF without losing pages',async()=>{
 const tmpDir=fs.mkdtempSync(path.join(os.tmpdir(),'ctump-saoy-'));
 try{
  const srcPdf=await PDFDocument.create();
  srcPdf.addPage([595.28,841.89]);
  srcPdf.addPage([595.28,841.89]);
  const srcPath=path.join(tmpDir,'source.pdf');
  const outPath=path.join(tmpDir,'saoy.pdf');
  fs.writeFileSync(srcPath,await srcPdf.save());

  const res=await generateSaoYCertificatePdf({
   outputPdfPath:outPath,
   sourcePdfPath:srcPath,
   saoYNumber:'01/SY-ĐHYDCT',
   issuedDate:'2026-12-07',
   dossier:{code:'CGCN-2026-0001',title:'Hồ sơ thử nghiệm'},
   sourceSha256:'abc123',
   clerkUser:{name:'Văn thư CTUMP'},
  });
  assert.equal(res.stampedOnSource,true);
  const outDoc=await PDFDocument.load(fs.readFileSync(outPath));
  assert.equal(outDoc.getPageCount(),2);
 }finally{
  fs.rmSync(tmpDir,{recursive:true,force:true});
 }
});

test('Sprint 6 DEPT_HEAD visibility, TOTP step replay guard, and real DRAFT save work properly',async()=>{
 assert.equal(isDepartmentHeadForDossier({role:'DEPT_HEAD',department:'Khoa Y'},{department_name:'Khoa Y'}),true);
 assert.equal(isDepartmentHeadForDossier({role:'DEPT_HEAD',department:'Khoa Y'},{department_name:'Khoa Dược'}),false);
 assert.equal(isDepartmentHeadForDossier({role:'USER',department:'Khoa Y'},{department_name:'Khoa Y'}),false);

 const secret=generateTotpSecret();
 const fixedMs=1_765_000_000_000;
 const code=generateTotpCode(secret,fixedMs);
 const step=findMatchingTotpStep(secret,code,{nowMs:fixedMs});
 assert.equal(step,Math.floor(fixedMs/1000/30));

 const client=await frontend();
 client.api.setAuthToken('jwt-draft');
 await client.api.saveApplicationDraft('dos-temp-1',{templateId:'tmpl-cgcn-1a',formData:{ten_de_tai:'Nháp thử nghiệm'}});
 const postCall=client.calls.find(c=>c.url==='/api/applications'&&c.method==='POST');
 assert.ok(postCall);
 assert.equal(JSON.parse(postCall.body).status,'DRAFT');
});

test('Returned dossier file upload validates extensions/magic bytes with HTTP 400 and unifies active revision files',async()=>{
 // 1. fileFilter rejects invalid extension with HTTP 400 (status + statusCode)
 const runFilter=(file)=>new Promise(resolve=>uploadRevisionFiles.fileFilter({},file,(err,ok)=>resolve({err,ok})));
 const badExt=await runFilter({originalname:'edited.doc',mimetype:'application/msword'});
 assert.equal(badExt.ok,false);
 assert.equal(badExt.err?.status,400);
 assert.equal(badExt.err?.statusCode,400);

 // 2. fileFilter accepts .pdf and .docx even with application/octet-stream
 const pdfOctet=await runFilter({originalname:'to_trinh_sua.pdf',mimetype:'application/octet-stream'});
 assert.equal(pdfOctet.ok,true);
 assert.equal(pdfOctet.err,null);
 const docxOctet=await runFilter({originalname:'to_trinh_sua.docx',mimetype:'application/octet-stream'});
 assert.equal(docxOctet.ok,true);
 assert.equal(docxOctet.err,null);

 // 3. verifyUploadedFiles checks %PDF- magic bytes for .pdf even when mimetype is application/octet-stream
 const validPdfErr=await new Promise(resolve=>verifyUploadedFiles({files:[{originalname:'ok.pdf',mimetype:'application/octet-stream',buffer:Buffer.from('%PDF-1.7\n1 0 obj\n')}]},{},resolve));
 assert.equal(validPdfErr,undefined);
 const spoofedPdfErr=await new Promise(resolve=>verifyUploadedFiles({files:[{originalname:'fake.pdf',mimetype:'application/octet-stream',buffer:Buffer.from('NOT-A-PDF-HEADER')}]},{},resolve));
 assert.equal(spoofedPdfErr?.status,400);

 // 4. Frontend resubmitDossierWithFiles sends multipart FormData to /resubmit-file
 const client=await frontend();
 client.api.setAuthToken('jwt-resubmit');
 client.transport.response=new Response(JSON.stringify({success:true,data:{id:'dos-1',code:'CGCN-2026-0001',status:'SUBMITTED',current_version:2}}),{headers:{'Content-Type':'application/json'}});
 const fakePdf=new Blob(['%PDF-1.7\n'],{type:'application/pdf'});
 Object.defineProperty(fakePdf,'name',{value:'mau_1a_da_sua.pdf'});
 const updated=await client.api.resubmitDossierWithFiles('dos-1',[fakePdf],{targetForm:'1a',note:'Đã sửa mục 2'});
 assert.equal(updated.status,'SUBMITTED');
 const uploadCall=client.calls.find(c=>c.url==='/api/applications/dos-1/resubmit-file'&&c.method==='POST');
 assert.ok(uploadCall);
 assert.ok(uploadCall.body instanceof FormData);
 assert.equal(uploadCall.body.get('targetForm'),'1a');
 assert.equal(uploadCall.body.get('note'),'Đã sửa mục 2');

 // 5. Backend approveApplication & exportPdf honor _activeRevisionFiles and controller cleans up files on error
 const serviceSrc=fs.readFileSync(path.join(root,'server/src/services/dossierService.js'),'utf8');
 assert.match(serviceSrc,/resolveActiveRevisionSlot\(dossier,\s*slot\)/);
 assert.match(serviceSrc,/clearActiveRevisionSlots\(/);
 const controllerSrc=fs.readFileSync(path.join(root,'server/src/controllers/dossierController.js'),'utf8');
 assert.match(controllerSrc,/cleanupUploadedFiles\(\)/);

 // 6. Total upload data budget is 1 GB across files on both backend and frontend
 assert.equal(MAX_TOTAL_UPLOAD_BYTES,1024*1024*1024);
 assert.equal(client.api.MAX_TOTAL_UPLOAD_BYTES,1024*1024*1024);
 const budgetGuard=enforceTotalUploadBudget();
 const overHeaderErr=await new Promise(resolve=>budgetGuard({headers:{'content-length':String(MAX_TOTAL_UPLOAD_BYTES+10*1024*1024)}},{},resolve));
 assert.equal(overHeaderErr?.status,413);
 const overSumErr=await new Promise(resolve=>verifyUploadedFiles({files:[
  {originalname:'a.pdf',mimetype:'application/pdf',size:600*1024*1024,buffer:Buffer.from('%PDF-1.7\n')},
  {originalname:'b.pdf',mimetype:'application/pdf',size:500*1024*1024,buffer:Buffer.from('%PDF-1.7\n')},
 ]},{},resolve));
 assert.equal(overSumErr?.status,413);

 // 7. uploadFacultySignature streams File/Blob directly without base64 dataUrl OOM
 const signedBlob=new Blob(['%PDF-1.7 signed'],{type:'application/pdf'});
 await client.api.uploadFacultySignature('dos-1','/uploads/signed/test.pdf',[{name:'signed.pdf',url:'/uploads/signed/signed.pdf',file:signedBlob}]);
 const signedCall=client.calls.find(c=>c.url==='/api/applications/dos-1/reupload-signed'&&c.method==='POST');
 assert.ok(signedCall);
 assert.ok(signedCall.body instanceof FormData);
 assert.ok(signedCall.body.get('files'));
});
