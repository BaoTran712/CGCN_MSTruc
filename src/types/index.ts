// ==========================================
// CORE DOMAIN TYPES & INTERFACES FOR DOCUMENT WORKFLOW MANAGEMENT SYSTEM
// Hỗ trợ đầy đủ True Flow + False Flow (6 trạng thái) & Đồng bộ Tài liệu
// ==========================================

export type UserRole =
  | 'USER'
  | 'DEPT_HEAD'
  | 'KHCN_REVIEWER'
  | 'RECTOR'
  | 'CLERK'
  | 'SYSTEM_ADMIN'
  | 'ADMIN'
  | 'MANAGER'
  | 'SECRETARY'
  | 'employee'
  | 'manager'
  | 'secretary'
  | 'admin';

export type DossierStatus =
  // 6 Trạng thái chuẩn True Flow + False Flow:
  | 'SUBMITTED'                // Bước 1 / 2B: Đã gửi / Chờ duyệt (hoặc Đã nộp lại)
  | 'RETURNED_FOR_REVISION'    // Bước 2A [Luồng False]: Trả về sửa lỗi
  | 'VALIDATED'                // Bước 3 [Luồng True]: Đã hợp lệ / Hồ sơ đã được duyệt
  | 'PENDING_SIGNED_REVIEW'    // Bước 4: Chờ duyệt (Sau khi Thầy/Cô upload bản ký phòng ban)
  | 'WAITING_RECTOR_SIGNATURE' // Bước 5: Chờ ký Hiệu trưởng
  | 'SIGNED_ARCHIVED'          // Bước 6: Đã ký và lưu trữ
  // Aliases tương thích ngược:
  | 'WAITING_FOR_SUBMISSION'
  | 'SIGNED'
  | 'NEW'
  | 'NEEDS_REVISION'
  | 'PRECHECK_PASSED'
  | 'FACULTY_SIGNED'
  | 'SCHOOL_SIGNING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'DRAFT'
  | 'RETURNED'
  | 'APPROVED'
  | 'USER_SIGNED'
  | 'SECRETARY_RECEIVED';

export type ApplicationStatus = DossierStatus;

export type FieldType =
  | 'TEXT'
  | 'TEXTAREA'
  | 'NUMBER'
  | 'DATE'
  | 'SELECT'
  | 'CHECKBOX'
  | 'RADIO'
  | 'FILE'
  | 'TEL'
  | 'EMAIL'
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'select'
  | 'checkbox'
  | 'radio'
  | 'file'
  | 'tel'
  | 'email'
  | 'risk_table'
  | 'risk_control_table'
  | 'RISK_TABLE'
  | 'RISK_CONTROL_TABLE';

export interface User {
  id: string;
  name: string;
  title: string;
  jobTitle?: string;
  department: string;
  departmentId?: string;
  email: string;
  phone?: string;
  departmentHead?: string;
  officialEmail?: string;
  hasPassword?: boolean;
  anonymizedAt?: string | null;
  role: UserRole;
  avatarUrl?: string;
  avatar?: string;
  token?: string;
}

export type UserProfile = User;

export interface Department {
  id: string;
  code: string;
  name: string;
  managerId?: string;
  secretaryId?: string;
  managerName?: string;
  secretaryName?: string;
  driveFolderId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface TemplateField {
  id: string;
  key?: string;
  name?: string;
  label: string;
  fieldType?: FieldType;
  type?: FieldType;
  required: boolean;
  placeholder?: string;
  options?: string[];
  defaultValue?: string | number | boolean | any[];
  section?: string;
  helpText?: string;
  order?: number;
  wordPlaceholder?: string;
}

export type FormFieldConfig = TemplateField;

export interface DocumentTemplate {
  id: string;
  code: string;
  title: string;
  name?: string;
  category: 'Hành chính' | 'Tài chính - Kế toán' | 'Nhân sự' | 'Đào tạo' | 'Quản trị thiết bị' | 'Khoa học Công nghệ';
  description: string;
  departmentId?: string;
  driveFileId?: string;
  version: string;
  updatedAt: string;
  manager: string;
  active: boolean;
  fileName: string;
  fileSize: string;
  downloadsCount: number;
  sections: string[];
  fields: TemplateField[];
  bundleFiles?: Array<{ label: string; fileName: string; originalName?: string }>;
}

export type WordTemplate = DocumentTemplate;

export type AuditAction =
  | 'CREATE'
  | 'UPDATE_DATA'
  | 'SUBMIT'
  | 'RESUBMIT'
  | 'RETURN_FOR_REVISION'
  | 'APPROVE_VALIDATED'
  | 'UPLOAD_DEPARTMENT_SIGNED'
  | 'SUBMIT_TO_RECTOR'
  | 'SIGN_AND_ARCHIVE'
  | 'PRECHECK_APPROVE'
  | 'PRECHECK_REJECT'
  | 'UPLOAD_FACULTY_SIGN'
  | 'SCHOOL_SIGNING_STEP'
  | 'APPROVE'
  | 'RETURN'
  | 'UPLOAD_USER_SIGNATURE'
  | 'RECEIVE_SECRETARY'
  | 'COMPLETE'
  | 'CANCEL';

export interface AuditLog {
  id: string;
  dossierId: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: AuditAction;
  fromStatus?: DossierStatus;
  toStatus?: DossierStatus;
  notes?: string;
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface DossierVersion {
  id: string;
  dossierId: string;
  versionNumber: number;
  formData: Record<string, any>;
  generatedDocxPath?: string;
  generatedPdfPath?: string;
  driveFileId?: string;
  editedById: string;
  editedByName: string;
  changeSummary?: string;
  createdAt: string;
  isOfficial?: boolean;
  signatureConfig?: SignatureConfig;
  status1a?: 'PENDING' | 'APPROVED';
  status2a?: 'PENDING' | 'APPROVED';
  status?: string;
}

export interface Notification {
  id: string;
  userId: string;
  dossierId?: string;
  dossierCode?: string;
  title: string;
  message: string;
  type: 'INFO' | 'ACTION_REQUIRED' | 'SUCCESS' | 'WARNING';
  isRead: boolean;
  createdAt: string;
}

export interface SignedFileItem {
  name: string;
  url: string;
  size?: string;
  path?: string;
  type?: string;
  uploadedAt?: string;
}

export interface TimelineLogItem {
  step: number;
  status: string;
  title: string;
  timestamp: string;
  note?: string;
}

export interface ApplicationHistory {
  id: string;
  title: string;
  description?: string;
  actor: string;
  role: string;
  timestamp: string;
  status: DossierStatus;
  comment?: string;
  applicationId?: string;
  action?: string;
  fromStatus?: DossierStatus;
  toStatus?: DossierStatus;
  performedBy?: {
    id: string;
    name: string;
    role: string;
    department?: string;
    email?: string;
    title?: string;
  };
  performedAt?: string;
  comments?: string;
}

export type TimelineEvent = ApplicationHistory;

export interface GeneratedDocument {
  id?: string;
  applicationId: string;
  fileName: string;
  fileSize: string;
  format?: 'docx' | 'pdf';
  fileUrl?: string;
  downloadUrl?: string;
  driveFileId?: string;
  mimeType: string;
  generatedAt: string;
  version: number;
  isSigned: boolean;
}

export interface SignatureConfig {
  departments: string[];          // Danh sách phòng ban tham gia ký (ví dụ: ['Phòng KH&CN', 'Phòng TCKT'])
  departmentSigners?: Record<string, string>; // Họ tên người ký tương ứng theo từng phòng ban
  rectorRole: string;             // Chức danh BGH: 'HIỆU TRƯỞNG' | 'KT. HIỆU TRƯỞNG / PHÓ HIỆU TRƯỞNG' | custom
  rectorSignerName?: string;      // Tên cụ thể người ký BGH
  recipients: string[];           // Danh sách Nơi nhận (vd: ['Khoa Y', 'Phòng TCKT', 'TTDV&ĐTTNCXH', 'Lưu: VT, KHCN.'])
  unitRecipient?: string;         // Tên đơn vị người nộp nhận văn bản
}

export interface Application {
  id: string;
  code: string;
  title?: string;
  userId?: string;
  departmentId?: string;
  templateId: string;
  templateTitle: string;
  templateCode: string;
  createdBy: User;
  assignedManager?: {
    name: string;
    email: string;
    department: string;
  };
  createdAt: string;
  created_at?: string;
  updatedAt?: string;
  submittedAt?: string;
  submitted_at?: string;
  reviewedAt?: string;
  approvedAt?: string;
  signedAt?: string;
  completedAt?: string;
  status: DossierStatus;
  current_version?: number;
  currentVersion?: number;
  applicant_email?: string;
  applicantEmail?: string;
  formData: Record<string, any>;
  form_data?: Record<string, any>;
  generated_docx_path?: string;
  generatedDocxPath?: string;
  generated_pdf_path?: string;
  generatedPdfPath?: string;
  approved_pdf_path?: string;
  approvedPdfPath?: string;
  department_signed_files?: SignedFileItem[];
  departmentSignedFiles?: SignedFileItem[];
  resubmitted_signed_files?: SignedFileItem[];
  resubmittedSignedFiles?: SignedFileItem[];
  final_signed_pdf_path?: string;
  finalSignedPdfPath?: string;
  revision_note?: string;
  revisionNote?: string;
  revision_reason?: string;
  revisionReason?: string;
  returnReason?: string;
  reviewNotes?: string;
  review_notes?: string;
  timeline_logs?: TimelineLogItem[];
  timelineLogs?: TimelineLogItem[];
  department_name?: string;
  departmentName?: string;
  docx_file_url?: string;
  docxFileUrl?: string;
  precheck_pdf_url?: string;
  precheckPdfUrl?: string;
  faculty_signed_pdf_url?: string;
  facultySignedPdfUrl?: string;
  final_pdf_url?: string;
  finalPdfUrl?: string;
  decision_number?: string;
  decisionNumber?: string;
  decision_date?: string;
  decisionDate?: string;
  has_financial_implication?: boolean;
  hasFinancialImplication?: boolean;
  khcn_signed?: boolean;
  khcnSigned?: boolean;
  khtc_signed?: boolean;
  khtcSigned?: boolean;
  bgh_signed?: boolean;
  bghSigned?: boolean;
  evidence_files?: SignedFileItem[];
  evidenceFiles?: SignedFileItem[];
  drive_folder_url?: string;
  emailLogs?: any[];
  versions?: DossierVersion[];
  auditLogs?: AuditLog[];
  timeline?: ApplicationHistory[];
  docxFileName?: string;
  signature_config?: SignatureConfig;
  signatureConfig?: SignatureConfig;
  status_1a?: 'PENDING' | 'APPROVED' | 'RETURNED';
  status_2a?: 'PENDING' | 'APPROVED' | 'RETURNED';
  rejected_target?: '1a' | '2a' | 'both' | null;
  rejectedTarget?: '1a' | '2a' | 'both' | null;
  target_form?: '1a' | '2a' | 'both' | null;
  rejection_reason_1a?: string | null;
  rejectionReason1a?: string | null;
  rejection_reason_2a?: string | null;
  rejectionReason2a?: string | null;
  ten_de_tai?: string;
  truong_don_vi?: string;
  formData1a?: Record<string, any>;
  formData2a?: Record<string, any>;
  form_data_1a?: Record<string, any>;
  form_data_2a?: Record<string, any>;
  generatedDocument?: GeneratedDocument;
  version_type?: 'DRAFT' | 'OFFICIAL';
  is_official_locked?: boolean;
  locked_at?: string;
  locked_by?: string;
  official_version?: number;
  organ_id?: string;
  organId?: string;
  file_catalog_id?: string | null;
  fileCatalogId?: string | null;
  file_code?: string | null;
  fileCode?: string | null;
  retention_period?: string;
  retentionPeriod?: string;
  security_level?: string;
  securityLevel?: string;
  priority_level?: string;
  priorityLevel?: string;
  page_amount?: number;
  pageAmount?: number;
  autograph_note?: string | null;
  autographNote?: string | null;
  signature_mode?: string | null;
  signatureMode?: string | null;
  signature_verified?: boolean;
  signatureVerified?: boolean;
  archive_sha256?: string | null;
  archiveSha256?: string | null;
  archived_package_path?: string | null;
  archivedPackagePath?: string | null;
}

export type Dossier = Application;

export interface GoogleSheetRow {
  dossierCode: string;
  templateTitle: string;
  creatorName: string;
  department: string;
  createdAt: string;
  submittedAt: string;
  approvedAt: string;
  status: string;
  reviewerName: string;
  updatedAt: string;
  syncStatus: 'Đã đồng bộ' | 'Đang đồng bộ' | 'Lỗi kết nối' | 'Đã đồng bộ MySQL';
}

export type ActiveNavTab =
  | 'dashboard'
  | 'templates'
  | 'create_dossier'
  | 'my_dossiers'
  | 'archived_dossiers'
  | 'pending_approval'
  | 'clerical_registry'
  | 'privacy_center';

export type OutgoingDocType = 'QD' | 'TTr' | 'KH' | 'TB' | 'CV' | 'SY';

export interface OutgoingRegistryEntry {
  id: string;
  dossierId: string;
  dossierCode: string | null;
  year: number;
  docType: OutgoingDocType;
  organCode: string;
  seqNumber: number;
  formattedNumber: string;
  issuedDate: string | null;
  subject: string;
  signerName: string;
  signerPosition: string;
  recipientPlaces: string;
  securityLevel: string;
  priorityLevel: string;
  pageCount: number;
  registeredBy: string;
  registeredByName: string;
  notes: string;
  registeredAt: string | null;
}

export interface FileCatalogItem {
  id: string;
  organId: string;
  year: number;
  catalogCode: string;
  title: string;
  retentionPeriod: string;
  departmentCode: string | null;
  isActive: boolean;
}

export interface SignatureVerificationResult {
  fileUrl: string;
  isValidPdf: boolean;
  pageCount: number;
  sha256: string | null;
  hasDigitalSignature: boolean;
  hasSignatureStructure?: boolean;
  signatureValid: boolean;
  cryptographicallyVerified?: boolean;
  verificationNote?: string;
  subFilter: string | null;
  isPdfA: boolean;
  signatureMode: string;
}

export interface ArchivalSipResult {
  packageUrl: string;
  packageSha256: string;
  fileCode: string;
  documentCount: number;
  totalPages: number;
  dossier: Application;
}

export interface MfaStatus {
  enabled: boolean;
  verifiedAt: string | null;
}

export interface MfaSetupPayload {
  secret: string;
  otpauthUri: string;
  enabled: boolean;
}

export interface SecurityAuditLogItem {
  id: string;
  requestId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  actorId: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  eventType: string;
  resourceType: string | null;
  resourceId: string | null;
  outcome: 'SUCCESS' | 'FAILURE' | 'DENIED';
  metadata: Record<string, any> | null;
  prevHash: string;
  entryHash: string;
  createdAt: string | null;
}

export interface AuditChainVerificationResult {
  valid: boolean;
  totalChecked: number;
  brokenAtId: string | null;
  reason: string | null;
}

export type DsarRequestType =
  | 'ACCESS_EXPORT'
  | 'RECTIFY'
  | 'ERASURE'
  | 'RESTRICT'
  | 'WITHDRAW_CONSENT';

export type DsarStatus =
  | 'PENDING'
  | 'ACKNOWLEDGED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'REJECTED_LEGAL_HOLD';

export interface PrivacyPolicyInfo {
  id: string;
  version: string;
  title: string;
  contentMd: string;
  effectiveAt: string | null;
  isActive: boolean;
}

export interface PrivacyConsentStatus {
  purposeCode: string;
  title: string;
  description: string;
  required: boolean;
  granted: boolean;
  policyVersion: string | null;
  grantedAt: string | null;
  withdrawnAt: string | null;
}

export interface DataSubjectRequestItem {
  id: string;
  userId: string;
  requesterEmail: string;
  requesterName: string;
  requestType: DsarRequestType;
  status: DsarStatus;
  details: string;
  requestedAt: string;
  ackDueAt: string;
  resolveDueAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  handlerId: string | null;
  handlerName: string | null;
  resolutionNote: string;
  slaState: 'ON_TRACK' | 'DUE_SOON' | 'OVERDUE' | 'COMPLETED';
}

export interface PrivacySummary {
  activePolicy: PrivacyPolicyInfo;
  purposes: Array<{
    code: string;
    required: boolean;
    title: string;
    description: string;
  }>;
  consents: PrivacyConsentStatus[];
  hasRequiredConsents: boolean;
  consentHistory: Array<{
    id: string;
    policyVersion: string;
    purposeCode: string;
    granted: boolean;
    grantedAt: string | null;
    withdrawnAt: string | null;
    ipAddress: string | null;
  }>;
  requests: DataSubjectRequestItem[];
}

export interface SecurityIncidentItem {
  id: string;
  title: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  detectedAt: string;
  reportDeadlineAt: string;
  incidentNature: string;
  affectedDataTypes: string[];
  estimatedSubjects: number;
  consequences: string;
  containmentMeasures: string;
  contactPoint: string;
  reportedA05At: string | null;
  notifiedSubjectsAt: string | null;
  status: 'OPEN' | 'CONTAINED' | 'REPORTED' | 'CLOSED';
  createdBy: string;
  createdAt: string;
  isOverdue72h: boolean;
}

export interface Mau08ReportData {
  formCode: string;
  recipientAuthority: string;
  organization: string;
  incidentId: string;
  title: string;
  severity: string;
  status: string;
  detectedAt: string;
  reportDeadlineAt: string;
  reportedA05At: string | null;
  notifiedSubjectsAt: string | null;
  within72Hours: boolean;
  incidentNature: string;
  affectedDataTypes: string[];
  estimatedSubjects: number;
  contactPoint: string;
  consequences: string;
  containmentMeasures: string;
  markdown: string;
}
