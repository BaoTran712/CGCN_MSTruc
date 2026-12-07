import type {
  DocumentTemplate,
  Application,
  ApplicationHistory,
  User,
  UserRole,
  Notification as NotificationItem,
  PrivacyPolicyInfo,
  PrivacySummary,
  DsarRequestType,
  DsarStatus,
  DataSubjectRequestItem,
  SecurityIncidentItem,
  Mau08ReportData,
  OutgoingDocType,
  OutgoingRegistryEntry,
  FileCatalogItem,
  SignatureVerificationResult,
  ArchivalSipResult,
  MfaStatus,
  MfaSetupPayload,
  SecurityAuditLogItem,
  AuditChainVerificationResult,
} from '../types';
import { API_BASE_URL, API_ENDPOINTS } from '../config/api.config';
import { OFFICIAL_TEMPLATES, AUTH_TOKEN_KEY } from '../constants';

export { API_BASE_URL };
export const MAX_TOTAL_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1 GB

export function formatUploadSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}
export const getAuthToken = (): string | null => {
  try { return localStorage.getItem(AUTH_TOKEN_KEY); } catch { return null; }
};
export const setAuthToken = (token?: string | null): void => {
  try { if (token) localStorage.setItem(AUTH_TOKEN_KEY,token); else localStorage.removeItem(AUTH_TOKEN_KEY); } catch {}
};
export const clearClientSessionStorage = (): void => {
  try {
    if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && k.startsWith('ctump_')) keysToRemove.push(k);
      }
      for (const k of keysToRemove) localStorage.removeItem(k);
    }
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem('ctump_auth_user');
    localStorage.removeItem('ctump_remembered_email');
  } catch {}
};
export class ApiError extends Error {
  public mfaRequired?: boolean;
  constructor(message: string, public status: number, mfaRequired = false) {
    super(message);
    if (mfaRequired) this.mfaRequired = true;
  }
}
let inflightRefreshPromise: Promise<string | null> | null = null;

async function attemptSilentRefresh(): Promise<string | null> {
  if (inflightRefreshPromise) return inflightRefreshPromise;
  inflightRefreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        credentials: 'include',
      });
      if (!res.ok) return null;
      const json = await res.json().catch(() => null);
      const nextToken = json?.data?.token || json?.token || null;
      if (typeof nextToken === 'string' && nextToken) {
        setAuthToken(nextToken);
        return nextToken;
      }
      return null;
    } catch {
      return null;
    } finally {
      inflightRefreshPromise = null;
    }
  })();
  return inflightRefreshPromise;
}

export async function authorizedFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(options.headers);
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
  const sameApiOrigin = new URL(url,origin).origin === new URL(API_BASE_URL,origin).origin;
  if (sameApiOrigin && token) headers.set('Authorization','Bearer ' + token);
  const response = await fetch(url,{ ...options,headers,...(sameApiOrigin ? { credentials: 'include' as RequestCredentials } : {}) });
  const isAuthEndpoint = /\/(?:auth|users)\/(?:login|logout|refresh)(?:\?|$)/i.test(url);
  if (response.status === 401 && sameApiOrigin && !isAuthEndpoint) {
    const refreshedToken = await attemptSilentRefresh();
    if (refreshedToken) {
      const retryHeaders = new Headers(options.headers);
      retryHeaders.set('Authorization', 'Bearer ' + refreshedToken);
      const retryResp = await fetch(url, { ...options, headers: retryHeaders, credentials: 'include' });
      if (retryResp.status !== 401) return retryResp;
    }
    if (token) {
      setAuthToken(null);
      window.dispatchEvent(new Event('ctump-auth-expired'));
    }
  }
  return response;
}
export async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const isMultipart = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const timer = setTimeout(() => controller.abort(), isMultipart ? 30 * 60 * 1000 : 90000);
  try {
    const headers = new Headers(options.headers);
    headers.set('Accept','application/json');
    if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type','application/json');
    const response = await authorizedFetch(url,{ ...options,headers,signal:controller.signal });
    const json = await response.json().catch(() => null);
    if (!response.ok || json?.success === false) throw new ApiError(json?.message || 'Không thể xử lý yêu cầu (' + response.status + ').',response.status,Boolean(json?.mfaRequired));
    if (!json) throw new Error('Máy chủ trả về dữ liệu không hợp lệ.');
    return ('data' in json ? json.data : json) as T;
  } catch (error: any) {
    if (error.name === 'AbortError') throw new Error('Yêu cầu quá thời gian chờ. Vui lòng kiểm tra danh sách hồ sơ trước khi thử lại.');
    if (error instanceof TypeError) throw new Error('Không kết nối được máy chủ. Vui lòng kiểm tra danh sách hồ sơ trước khi gửi lại để tránh tạo trùng.');
    throw error;
  } finally { clearTimeout(timer); }
}
export interface BackendHealthStatus { online: boolean; message?: string; databaseConnected?: boolean; }
export async function checkBackendHealth(): Promise<BackendHealthStatus> {
  try {
    const response = await fetch(API_ENDPOINTS.STATUS,{signal:AbortSignal.timeout(5000)});
    const json = await response.json();
    return {online:response.ok,databaseConnected:json.databaseConnected,message:json.message};
  } catch { return {online:false,databaseConnected:false}; }
}
const enrichTemplate = (item: DocumentTemplate): DocumentTemplate => {
  const fallback = OFFICIAL_TEMPLATES.find(template => template.id === item.id || template.code === item.code);
  return {...fallback,...item,fields:item.fields?.length ? item.fields : fallback?.fields || [],sections:item.sections?.length ? item.sections : fallback?.sections || []};
};
export async function getTemplates(): Promise<DocumentTemplate[]> {
  return (await request<DocumentTemplate[]>(API_ENDPOINTS.GET_TEMPLATES)).map(enrichTemplate);
}
export async function getTemplateById(id: string): Promise<DocumentTemplate | null> {
  const item = await request<DocumentTemplate>(API_ENDPOINTS.GET_TEMPLATE_DETAIL(encodeURIComponent(id)));
  return item ? enrichTemplate(item) : null;
}
export interface DocxParagraphBlock {
  index: number;
  text: string;
  align: string;
  bold: boolean;
  inTable: boolean;
  diffStatus?: 'matched' | 'changed';
  matchedBaselineText?: string;
  suggestedVars?: string[];
}
export interface DocxComparisonSummary {
  baselineKey: string;
  baselineLabel: string;
  matchedCount: number;
  changedCount: number;
}
export interface DocxPlaceholderReplacement {
  paragraphIndex: number;
  mode?: 'replace' | 'append' | 'after';
  start: number;
  end: number;
  originalText: string;
  variableKey: string;
}
export interface TemplateBundleFileSummary {
  index: number;
  originalName: string;
  label: string;
  size: number;
  variables: string[];
  paragraphs?: DocxParagraphBlock[];
  autoMarks?: AutoDiffMark[];
  autoFields?: any[];
  suggestedTitle?: string;
}
export async function extractTemplateVariables(
  fileOrFiles: File | File[],
  baseline: string = 'auto'
): Promise<{
  variables: string[];
  filesSummary?: TemplateBundleFileSummary[];
  paragraphs: DocxParagraphBlock[];
  autoMarks?: AutoDiffMark[];
  autoFields?: any[];
  suggestedTitle?: string;
  comparison?: DocxComparisonSummary;
  originalName: string;
  size: number;
}> {
  const body = new FormData();
  const list = Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles];
  for (const f of list) {
    body.append('files', f);
  }
  if (baseline) body.append('baseline', baseline);
  return request<{
    variables: string[];
    filesSummary?: TemplateBundleFileSummary[];
    paragraphs: DocxParagraphBlock[];
    autoMarks?: AutoDiffMark[];
    autoFields?: any[];
    suggestedTitle?: string;
    comparison?: DocxComparisonSummary;
    originalName: string;
    size: number;
  }>(
    `${API_BASE_URL}/templates/extract-variables`,
    { method: 'POST', body }
  );
}
export interface AutoDiffMark {
  id: string;
  paragraphIndex: number;
  mode: 'replace' | 'append' | 'after';
  start: number;
  end: number;
  originalText: string;
  variableKey: string;
  label: string;
  filledExample?: string;
}
export async function autoDiffTemplateFiles(
  blankFile: File,
  filledFile: File
): Promise<{
  paragraphs: DocxParagraphBlock[];
  marks: AutoDiffMark[];
  fields: any[];
  sampleData: Record<string, string>;
  comparison: DocxComparisonSummary;
  originalName: string;
  size: number;
}> {
  const body = new FormData();
  body.append('blankFile', blankFile);
  body.append('filledFile', filledFile);
  return request(`${API_BASE_URL}/templates/auto-diff`, {
    method: 'POST',
    body,
  });
}
export async function previewDynamicTemplateDocx(
  file: File,
  replacements: DocxPlaceholderReplacement[],
  sampleData: Record<string, any>
): Promise<Blob> {
  const body = new FormData();
  body.append('file', file);
  body.append('replacements', JSON.stringify(replacements || []));
  body.append('sampleData', JSON.stringify(sampleData || {}));
  const response = await authorizedFetch(`${API_BASE_URL}/templates/preview-docx`, {
    method: 'POST',
    body,
  });
  if (!response.ok) {
    let errMsg = `Không thể tạo file Word xem thử (HTTP ${response.status})`;
    try {
      const data = await response.json();
      if (data?.message) errMsg = data.message;
    } catch {}
    throw new Error(errMsg);
  }
  return response.blob();
}
export async function injectTemplateVariablesDocx(
  file: File,
  replacements: DocxPlaceholderReplacement[]
): Promise<Blob> {
  const body = new FormData();
  body.append('file', file);
  body.append('replacements', JSON.stringify(replacements || []));
  const response = await authorizedFetch(`${API_BASE_URL}/templates/inject-variables`, {
    method: 'POST',
    body,
  });
  if (!response.ok) {
    let errMsg = `Không thể xuất tệp Word đã chèn biến (HTTP ${response.status})`;
    try {
      const data = await response.json();
      if (data?.message) errMsg = data.message;
    } catch {}
    throw new Error(errMsg);
  }
  return response.blob();
}
export async function uploadDynamicTemplate(payload: {
  id?: string;
  code: string;
  title: string;
  category?: string;
  description?: string;
  version?: string;
  fields: any[];
  replacements?: DocxPlaceholderReplacement[];
  file?: File | null;
  files?: File[];
  fileLabels?: string[];
  fileName?: string;
}): Promise<DocumentTemplate> {
  const body = new FormData();
  if (payload.id) body.append('id', payload.id);
  body.append('code', payload.code);
  body.append('title', payload.title);
  if (payload.category) body.append('category', payload.category);
  if (payload.description) body.append('description', payload.description);
  if (payload.version) body.append('version', payload.version);
  if (payload.fileName) body.append('fileName', payload.fileName);
  body.append('fields', JSON.stringify(payload.fields || []));
  if (payload.replacements && payload.replacements.length > 0) {
    body.append('replacements', JSON.stringify(payload.replacements));
  }
  if (payload.fileLabels && payload.fileLabels.length > 0) {
    body.append('fileLabels', JSON.stringify(payload.fileLabels));
  }
  if (payload.files && payload.files.length > 0) {
    for (const f of payload.files) {
      body.append('files', f);
    }
  } else if (payload.file) {
    body.append('file', payload.file);
  }
  return request<DocumentTemplate>(`${API_BASE_URL}/templates/upload`, {
    method: 'POST',
    body,
  });
}
export async function deleteCustomTemplate(id: string): Promise<void> {
  await request(`${API_BASE_URL}/templates/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
export async function fetchTemplateFileBuffer(id: string, fileIndex?: number): Promise<ArrayBuffer> {
  const qs = fileIndex !== undefined ? `?index=${encodeURIComponent(String(fileIndex))}` : '';
  const response = await authorizedFetch(`${API_BASE_URL}/templates/${encodeURIComponent(id)}/file${qs}`);
  if (!response.ok) {
    throw new Error(`Không thể tải tệp biểu mẫu (HTTP ${response.status})`);
  }
  return response.arrayBuffer();
}
export async function downloadTemplateFile(id: string, downloadName: string, fileIndex?: number): Promise<void> {
  const qs = fileIndex !== undefined ? `?index=${encodeURIComponent(String(fileIndex))}` : '';
  const response = await authorizedFetch(`${API_BASE_URL}/templates/${encodeURIComponent(id)}/file${qs}`);
  if (!response.ok) {
    throw new Error(`Không thể tải tệp biểu mẫu (HTTP ${response.status})`);
  }
  const blob = await response.blob();
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = downloadName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(blobUrl);
}
export const getAllApplications = () => request<Application[]>(API_ENDPOINTS.GET_ALL_DOSSIERS);
export async function getApplicationById(id: string): Promise<Application | null> {
  try { return await request<Application>(API_ENDPOINTS.GET_DOSSIER_DETAIL(encodeURIComponent(id))); }
  catch(error) { if(error instanceof ApiError && error.status === 404) return null; throw error; }
}
export async function createApplication(payload: Partial<Application>, creator?: User): Promise<Application> {
  const chosenTemplateId = payload.templateId || 'tmpl-cgcn-1a';
  const template = OFFICIAL_TEMPLATES.find(item => item.id === chosenTemplateId || item.code === chosenTemplateId || item.code === payload.templateCode);
  return request<Application>(API_ENDPOINTS.CREATE_DOSSIER,{method:'POST',body:JSON.stringify({
    templateId:chosenTemplateId,templateTitle:template?.title || payload.templateTitle,templateCode:template?.code || payload.templateCode,
    formData:payload.formData || payload.form_data || {},formData1a:payload.formData1a || payload.form_data_1a,formData2a:payload.formData2a || payload.form_data_2a,
    status_1a:payload.status_1a || 'PENDING',status_2a:payload.status_2a || 'PENDING',
    ten_de_tai:payload.ten_de_tai || payload.formData?.ten_de_tai,truong_don_vi:payload.truong_don_vi || payload.formData?.truong_don_vi,
    signature_config:payload.signature_config || payload.signatureConfig,user:creator || payload.createdBy,
    status: payload.status === 'DRAFT' ? 'DRAFT' : 'SUBMITTED',
  })});
}
export async function saveApplicationDraft(id: string, payload: Partial<Application>, actor?: User): Promise<Application> {
  const existing = id && !id.startsWith('hs-') && !id.startsWith('dos-temp-') ? await getApplicationById(id) : null;
  if (!existing) {
    return createApplication({ ...(payload || {}), status: 'DRAFT' }, actor);
  }
  return request<Application>(API_ENDPOINTS.UPDATE_DOSSIER(encodeURIComponent(id)), {
    method: 'PUT',
    body: JSON.stringify({ ...(payload || {}), isDraftSave: true }),
  });
}
export async function submitApplication(id: string,payload?: Partial<Application>,actor?: User): Promise<Application> {
  const existing = id && !id.startsWith('hs-') && !id.startsWith('dos-temp-') ? await getApplicationById(id) : null;
  if (!existing) return createApplication(payload || {},actor);
  return resubmitApplication(id,payload?.formData || payload?.form_data || {},actor,payload);
}
export const resubmitForm1a = (id: string,formData1a: Record<string,any>,user?: User,extra?: Partial<Application>) =>
  request<Application>(API_ENDPOINTS.RESUBMIT_1A(encodeURIComponent(id)),{method:'PATCH',body:JSON.stringify({formData1a,form_data_1a:formData1a,ten_de_tai:extra?.ten_de_tai || formData1a.ten_de_tai,truong_don_vi:extra?.truong_don_vi || formData1a.truong_don_vi,target_form:'1a',user})});
export async function resubmitApplication(id: string,formData: Record<string,any>,user?: User,fullPayload?: Partial<Application>): Promise<Application> {
  const existing = await getApplicationById(id);
  const only1a = fullPayload?.target_form === '1a' || fullPayload?.rejected_target === '1a' || existing?.rejected_target === '1a' || (existing?.status_1a === 'RETURNED' && existing?.status_2a !== 'RETURNED');
  if (only1a) return resubmitForm1a(id,fullPayload?.formData1a || fullPayload?.form_data_1a || formData,user,fullPayload);
  return request<Application>(API_ENDPOINTS.RESUBMIT_APPLICATION(encodeURIComponent(id)),{method:'PUT',body:JSON.stringify({
    formData,form_data:formData,formData1a:fullPayload?.formData1a || fullPayload?.form_data_1a,
    formData2a:fullPayload?.formData2a || fullPayload?.form_data_2a,target_form:fullPayload?.target_form || fullPayload?.rejected_target,
    ten_de_tai:fullPayload?.ten_de_tai,truong_don_vi:fullPayload?.truong_don_vi,user
  })});
}
export async function resubmitDossierWithFiles(
  id: string,
  files: File[],
  options?: { targetForm?: '1a' | '2a' | 'both'; note?: string }
): Promise<Application> {
  const totalBytes = files.reduce((sum, f) => sum + Number(f?.size || 0), 0);
  if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
    throw new Error('Tổng dung lượng các tệp gửi lên vượt quá giới hạn cho phép (tối đa 1 GB).');
  }
  const body = new FormData();
  for (const f of files) {
    body.append('files', f, f.name);
  }
  if (options?.targetForm) body.set('targetForm', options.targetForm);
  if (options?.note?.trim()) body.set('note', options.note.trim());
  return request<Application>(
    `${API_BASE_URL}/applications/${encodeURIComponent(id)}/resubmit-file`,
    { method: 'POST', body }
  );
}
export const updateDossierFields = (id: string,fields: Partial<Application>) =>
  request<Application>(API_ENDPOINTS.UPDATE_DOSSIER(encodeURIComponent(id)),{method:'PUT',body:JSON.stringify(fields)});
export async function adminPrecheck(id: string,isValid: boolean,reviewNotes?: string,adminUser?: User,targetForm?: '1a'|'2a'|'both'): Promise<Application> {
  const before = await getApplicationById(id);
  const target = targetForm || (before?.status_1a === 'RETURNED' && before?.status_2a !== 'RETURNED' ? '1a' : before?.status_2a === 'RETURNED' && before?.status_1a !== 'RETURNED' ? '2a' : '1a');
  return request<Application>(isValid ? API_ENDPOINTS.APPROVE_APPLICATION_TRUE(encodeURIComponent(id)) : API_ENDPOINTS.RETURN_REVISION(encodeURIComponent(id)),{
    method:'PATCH',body:JSON.stringify({isValid,reviewNotes,revisionNote:reviewNotes,rejection_reason:reviewNotes,adminUser,
      target_form:isValid ? null : target,rejected_target:isValid ? null : target,
      status_1a:isValid ? 'APPROVED' : target === '1a' || target === 'both' ? 'RETURNED' : before?.status_1a === 'APPROVED' ? 'APPROVED' : 'PENDING',
      status_2a:isValid ? 'APPROVED' : target === '2a' || target === 'both' ? 'RETURNED' : before?.status_2a === 'APPROVED' ? 'APPROVED' : 'PENDING'
    })
  });
}
export const rollbackDossierVersion = (id: string,targetVersionNumber: number,_user?: User) =>
  request<Application>(API_ENDPOINTS.GET_DOSSIER_DETAIL(encodeURIComponent(id)) + '/rollback',{method:'POST',body:JSON.stringify({targetVersionNumber})});
export interface EvidenceUpload { name:string; url:string; size?:string; byteSize?:number; file?:File|Blob; dataUrl?:string; mimeType?:string; }
export async function uploadFacultySignature(id: string,facultySignedPdfUrl?: string,evidenceFiles: EvidenceUpload[] = [],_user?: User): Promise<Application> {
  const body = new FormData();
  const retained = [];
  let totalBytes = 0;
  let hasBinaryUpload = false;
  for (const item of evidenceFiles) {
    if (item.file && typeof (item.file as Blob).size === 'number') {
      totalBytes += (item.file as Blob).size;
      if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
        throw new Error('Tổng dung lượng các tệp gửi lên vượt quá giới hạn cho phép (tối đa 1 GB).');
      }
      body.append('files', item.file as Blob, item.name);
      hasBinaryUpload = true;
    } else if (item.dataUrl?.startsWith('data:')) {
      const blob = await fetch(item.dataUrl).then(response => response.blob());
      totalBytes += blob.size;
      if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
        throw new Error('Tổng dung lượng các tệp gửi lên vượt quá giới hạn cho phép (tối đa 1 GB).');
      }
      body.append('files',blob,item.name);
      hasBinaryUpload = true;
    } else retained.push({name:item.name,url:item.url,size:item.size});
  }
  if (facultySignedPdfUrl && !hasBinaryUpload) body.set('facultySignedPdfUrl',facultySignedPdfUrl);
  body.set('evidenceFiles',JSON.stringify(retained));
  return request<Application>(API_ENDPOINTS.REUPLOAD_SIGNED(encodeURIComponent(id)),{method:'POST',body});
}
export const updateSchoolSigning = (id: string,flags: {khcnSigned?:boolean;khtcSigned?:boolean;bghSigned?:boolean;note?:string},_adminUser?:User) =>
  request<Application>(API_ENDPOINTS.SUBMIT_TO_RECTOR(encodeURIComponent(id)),{method:'PATCH',body:JSON.stringify(flags)});
export type FinalSignedUploadInput =
  | string
  | File
  | { file1a?: File | null; file2a?: File | null; fallbackUrl?: string };

export async function completeDossier(id:string,decisionNumber?:string,decisionDate?:string,finalPdfUrl?:FinalSignedUploadInput,_adminUser?:User): Promise<Application> {
  const body = new FormData();
  if (decisionNumber) body.set('decisionNumber',decisionNumber);
  if (decisionDate) body.set('decisionDate',decisionDate);
  if (typeof finalPdfUrl === 'string') {
    body.set('finalPdfUrl',finalPdfUrl);
  } else if (typeof File !== 'undefined' && finalPdfUrl instanceof File) {
    if (finalPdfUrl.size > MAX_TOTAL_UPLOAD_BYTES) {
      throw new Error('Tổng dung lượng tệp gửi lên vượt quá giới hạn cho phép (tối đa 1 GB).');
    }
    body.set('file',finalPdfUrl,finalPdfUrl.name);
  } else if (finalPdfUrl && typeof finalPdfUrl === 'object') {
    const f1a = (finalPdfUrl as { file1a?: File | null }).file1a || null;
    const f2a = (finalPdfUrl as { file2a?: File | null }).file2a || null;
    const fallbackUrl = (finalPdfUrl as { fallbackUrl?: string }).fallbackUrl || '';
    const totalBytes = Number(f1a?.size || 0) + Number(f2a?.size || 0);
    if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
      throw new Error('Tổng dung lượng các tệp gửi lên vượt quá giới hạn cho phép (tối đa 1 GB).');
    }
    if (f1a) body.append('file1a', f1a, f1a.name);
    if (f2a) body.append('file2a', f2a, f2a.name);
    if (!f1a && !f2a && fallbackUrl) body.set('finalPdfUrl', fallbackUrl);
  }
  return request<Application>(API_ENDPOINTS.CONFIRM_SIGNED(encodeURIComponent(id)),{method:'PATCH',body});
}
export async function login(email:string,credentials?:{password?:string;credential?:string;totpCode?:string;name?:string;avatar?:string;googleId?:string}):Promise<User> {
  const user = await request<User>(API_BASE_URL + '/users/login',{method:'POST',body:JSON.stringify({email:email.trim().toLowerCase(),password:credentials?.password,credential:credentials?.credential,totpCode:credentials?.totpCode})});
  if (!user.token) throw new Error('Máy chủ không trả về phiên đăng nhập.');
  setAuthToken(user.token);
  return user;
}
export async function logoutSession(): Promise<void> {
  const token = getAuthToken();
  try {
    if (token) {
      await authorizedFetch(API_BASE_URL + '/users/logout', { method: 'POST' });
    }
  } catch {
    // Luôn dọn sạch phiên cục bộ ngay cả khi mất mạng tạm thời
  } finally {
    clearClientSessionStorage();
  }
}
export const getCurrentUser = () => request<User>(API_BASE_URL + '/users/me');
export const getUsers = () => request<User[]>(API_ENDPOINTS.GET_USERS);
export const getAuditLogs = (dossierId?:string) => request<any[]>(API_ENDPOINTS.GET_AUDIT_LOGS + (dossierId ? '?dossierId=' + encodeURIComponent(dossierId) : ''));
export const getEmailLogs = (dossierId?:string) => request<any[]>(API_ENDPOINTS.GET_EMAIL_LOGS + (dossierId ? '?dossierId=' + encodeURIComponent(dossierId) : ''));
export const approveApplication = (id:string,note?:string,reviewer?:string|User) => adminPrecheck(id,true,note,typeof reviewer === 'object' ? reviewer : undefined);
export const returnApplication = (id:string,reason:string,manager?:User) => adminPrecheck(id,false,reason,manager);
export async function getApplicationHistory(id:string):Promise<ApplicationHistory[]> {
  return (await getAuditLogs(id)).map(log => ({
    id:log.id,applicationId:id,title:log.action || 'Nhật ký xử lý',actor:log.actorName || 'Hệ thống',role:log.actorRole || 'SYSTEM',
    timestamp:log.createdAt,status:log.toStatus || 'SUBMITTED',action:log.action,fromStatus:log.fromStatus,toStatus:log.toStatus,performedAt:log.createdAt,comments:log.notes,comment:log.notes,description:log.notes
  }));
}
export async function getNotifications(userId:string):Promise<NotificationItem[]> {
  return (await getEmailLogs()).map((log,index) => ({
    id:'notif-' + (log.id || index),userId,dossierId:log.dossierId || log.dossier_id || '',dossierCode:log.dossier_code || '',
    title:log.subject || 'Thông báo hệ thống',message:log.stepName || log.step_name || '',type:'INFO',isRead:false,createdAt:log.sentAt || log.sent_at
  }));
}
export async function markNotificationAsRead(_id:string):Promise<void> {}

export const updateMyProfile = (payload: {
  fullName?: string;
  name?: string;
  position?: string;
  title?: string;
  department?: string;
  departmentHead?: string;
  phone?: string;
  officialEmail?: string;
}) =>
  request<User>(`${API_BASE_URL}/users/me/profile`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });

export const getPublicPrivacyPolicy = () =>
  request<PrivacyPolicyInfo>(`${API_BASE_URL}/privacy/policy`);

export const getMyPrivacySummary = () =>
  request<PrivacySummary>(`${API_BASE_URL}/privacy/me`);

export const saveMyConsents = (payload: {
  policyVersion?: string;
  consents: Record<string, boolean>;
}) =>
  request<PrivacySummary>(`${API_BASE_URL}/privacy/consents`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const exportMyPersonalData = () =>
  request<Record<string, any>>(`${API_BASE_URL}/privacy/export`);

export const createPrivacyRequest = (payload: {
  requestType: DsarRequestType;
  details?: string;
}) =>
  request<DataSubjectRequestItem>(`${API_BASE_URL}/privacy/requests`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const getAdminPrivacyRequests = () =>
  request<DataSubjectRequestItem[]>(`${API_BASE_URL}/privacy/admin/requests`);

export const updateAdminPrivacyRequest = (
  id: string,
  payload: {
    status?: DsarStatus;
    resolutionNote?: string;
    executeAnonymize?: boolean;
  }
) =>
  request<DataSubjectRequestItem>(
    `${API_BASE_URL}/privacy/admin/requests/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );

export const getSecurityIncidents = () =>
  request<SecurityIncidentItem[]>(`${API_BASE_URL}/privacy/admin/incidents`);

export const createSecurityIncident = (payload: {
  title: string;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  detectedAt?: string;
  incidentNature: string;
  affectedDataTypes?: string[] | string;
  estimatedSubjects?: number;
  consequences?: string;
  containmentMeasures?: string;
  contactPoint?: string;
}) =>
  request<SecurityIncidentItem>(`${API_BASE_URL}/privacy/admin/incidents`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const updateSecurityIncident = (
  id: string,
  payload: {
    status?: 'OPEN' | 'CONTAINED' | 'REPORTED' | 'CLOSED';
    consequences?: string;
    containmentMeasures?: string;
    contactPoint?: string;
    estimatedSubjects?: number;
    markReportedA05?: boolean;
    markNotifiedSubjects?: boolean;
  }
) =>
  request<SecurityIncidentItem>(
    `${API_BASE_URL}/privacy/admin/incidents/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );

export const exportUserPersonalDataByAdmin = (userId: string) =>
  request<Record<string, any>>(`${API_BASE_URL}/privacy/admin/users/${encodeURIComponent(userId)}/export`);

export const extendAdminPrivacyRequest = (id: string, reason: string) =>
  request<DataSubjectRequestItem>(
    `${API_BASE_URL}/privacy/admin/requests/${encodeURIComponent(id)}/extend`,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }
  );

export const getIncidentMau08 = (id: string) =>
  request<Mau08ReportData>(
    `${API_BASE_URL}/privacy/admin/incidents/${encodeURIComponent(id)}/mau-08`
  );

export async function downloadIncidentMau08Docx(id: string): Promise<void> {
  const response = await authorizedFetch(
    `${API_BASE_URL}/privacy/admin/incidents/${encodeURIComponent(id)}/mau-08?format=docx`
  );
  if (!response.ok) {
    throw new Error(`Không thể kết xuất tệp Word Mẫu 08 (HTTP ${response.status}).`);
  }
  const blob = await response.blob();
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = `Mau-08-ND356-${id}.docx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(blobUrl);
}

export const getOutgoingRegistry = (params?: { year?: number; docType?: string }) => {
  const qs = new URLSearchParams();
  if (params?.year) qs.set('year', String(params.year));
  if (params?.docType) qs.set('docType', params.docType);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return request<OutgoingRegistryEntry[]>(`${API_BASE_URL}/registry/outgoing${suffix}`);
};

export const issueOutgoingDocumentNumber = (payload: {
  dossierId: string;
  docType: OutgoingDocType;
  organCode?: string;
  issuedDate?: string;
  subject?: string;
  signerName?: string;
  signerPosition?: string;
  recipientPlaces?: string;
  securityLevel?: string;
  priorityLevel?: string;
  notes?: string;
  syncDecision?: boolean;
}) =>
  request<OutgoingRegistryEntry>(`${API_BASE_URL}/registry/outgoing`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const getFileCatalogs = (year?: number) =>
  request<FileCatalogItem[]>(
    `${API_BASE_URL}/registry/catalogs${year ? `?year=${encodeURIComponent(String(year))}` : ''}`
  );

export const createFileCatalog = (payload: {
  organId?: string;
  year?: number;
  catalogCode: string;
  title: string;
  retentionPeriod: string;
  departmentCode?: string;
}) =>
  request<FileCatalogItem>(`${API_BASE_URL}/registry/catalogs`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const createCertifiedSaoY = (
  dossierId: string,
  payload?: { organCode?: string; issuedDate?: string; notes?: string }
) =>
  request<{
    registryEntry: OutgoingRegistryEntry;
    saoYPdfUrl: string;
    sourceSha256: string | null;
    dossier: Application;
  }>(`${API_BASE_URL}/registry/dossiers/${encodeURIComponent(dossierId)}/sao-y`, {
    method: 'POST',
    body: JSON.stringify(payload || {}),
  });

export const updateDossierArchivalMetadata = (
  dossierId: string,
  payload: {
    organId?: string;
    fileCatalogId?: string;
    fileCode?: string;
    retentionPeriod?: string;
    securityLevel?: string;
    priorityLevel?: string;
    autographNote?: string;
  }
) =>
  request<Application>(
    `${API_BASE_URL}/registry/dossiers/${encodeURIComponent(dossierId)}/metadata`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );

export const verifyDossierSignature = (dossierId: string) =>
  request<SignatureVerificationResult>(
    `${API_BASE_URL}/registry/dossiers/${encodeURIComponent(dossierId)}/verify-signature`
  );

export const convertDossierToPdfA = (dossierId: string) =>
  request<{ converted: boolean; engine?: string; outputPdfPath?: string; fileUrl?: string | null; reason?: string }>(
    `${API_BASE_URL}/registry/dossiers/${encodeURIComponent(dossierId)}/convert-pdfa`,
    { method: 'POST' }
  );

export const buildArchivalSipPackage = (dossierId: string) =>
  request<ArchivalSipResult>(
    `${API_BASE_URL}/registry/dossiers/${encodeURIComponent(dossierId)}/sip-package`,
    { method: 'POST' }
  );

export async function fetchRevisionFilePdfBlob(dossierId: string, fileUrl: string): Promise<Blob> {
  const response = await authorizedFetch(
    `${API_BASE_URL}/applications/${encodeURIComponent(dossierId)}/revision-file-pdf`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: fileUrl }) }
  );
  if (!response.ok) {
    let message = `Không thể tải bản PDF (HTTP ${response.status}).`;
    try { const json = await response.json(); if (json?.message) message = json.message; } catch {}
    throw new Error(message);
  }
  return response.blob();
}

export async function downloadProtectedUpload(fileUrl: string, downloadName: string): Promise<void> {
  const serverBase = API_BASE_URL.replace(/\/api$/, '');
  const resolvedUrl = fileUrl.startsWith('http')
    ? fileUrl
    : `${serverBase}${fileUrl.startsWith('/') ? '' : '/'}${fileUrl}`;
  const response = await authorizedFetch(resolvedUrl);
  if (!response.ok) {
    throw new Error(`Không thể tải tệp lưu trữ (HTTP ${response.status}).`);
  }
  const blob = await response.blob();
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = downloadName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(blobUrl);
}

export const assignUserRole = (userId: string, role: UserRole) =>
  request<User>(`${API_BASE_URL}/registry/roles/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ role }),
  });

export const refreshSession = () =>
  request<User>(`${API_BASE_URL}/auth/refresh`, { method: 'POST' });

export const requestPasswordResetOtp = (email: string) =>
  request<{ sent: boolean; expiresInMinutes: number; message: string }>(
    `${API_BASE_URL}/auth/forgot-password`,
    {
      method: 'POST',
      body: JSON.stringify({ email: email.trim().toLowerCase() }),
    }
  );

export const confirmPasswordReset = (payload: {
  email: string;
  otpCode: string;
  newPassword: string;
}) =>
  request<{ reset: boolean }>(`${API_BASE_URL}/auth/reset-password`, {
    method: 'POST',
    body: JSON.stringify({
      email: payload.email.trim().toLowerCase(),
      otpCode: payload.otpCode.trim(),
      newPassword: payload.newPassword,
    }),
  });

export async function changeMyPassword(payload: {
  currentPassword: string;
  newPassword: string;
}): Promise<User> {
  const updated = await request<User>(`${API_BASE_URL}/users/me/change-password`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (updated?.token) setAuthToken(updated.token);
  return updated;
}

export async function completeAccountSetup(payload: {
  name: string;
  notificationEmail: string;
  newPassword: string;
}): Promise<User> {
  const updated = await request<User>(`${API_BASE_URL}/users/me/complete-setup`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (updated?.token) setAuthToken(updated.token);
  return updated;
}

export const getMfaStatus = () =>
  request<MfaStatus>(`${API_BASE_URL}/security/mfa/status`);

export const setupMfa = () =>
  request<MfaSetupPayload>(`${API_BASE_URL}/security/mfa/setup`, { method: 'POST' });

export const verifyEnableMfa = (code: string) =>
  request<MfaStatus>(`${API_BASE_URL}/security/mfa/verify`, {
    method: 'POST',
    body: JSON.stringify({ code }),
  });

export const disableMfa = (code: string) =>
  request<MfaStatus>(`${API_BASE_URL}/security/mfa/disable`, {
    method: 'POST',
    body: JSON.stringify({ code }),
  });

export const getSecurityAuditLogs = (limit = 100) =>
  request<SecurityAuditLogItem[]>(`${API_BASE_URL}/security/audit-logs?limit=${limit}`);

export const verifySecurityAuditChain = () =>
  request<AuditChainVerificationResult>(`${API_BASE_URL}/security/audit-logs/verify`);
