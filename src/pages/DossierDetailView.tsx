import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Download,
  Edit,
  CheckCircle2,
  AlertCircle,
  FileSignature,
  Clock,
  FileText,
  Upload,
  Award,
  Trash2,
  Send,
  Paperclip,
  Eye,
  FileEdit,
  History,
  Printer,
  RotateCcw,
  ExternalLink,
  X,
} from 'lucide-react';
import { Application, DocumentTemplate, User, ActiveNavTab, SignatureConfig } from '../types';
import {
  rollbackDossierVersion,
  API_BASE_URL,
  authorizedFetch,
  resubmitDossierWithFiles,
  downloadProtectedUpload,
  fetchRevisionFilePdfBlob,
  MAX_TOTAL_UPLOAD_BYTES,
  formatUploadSize,
  type EvidenceUpload,
  type FinalSignedUploadInput,
} from '../services/api';
import { StatusBadge } from '../components/common/StatusBadge';
import { WordDocumentPreview } from '../components/document/WordDocumentPreview';
import { SignatureConfigPanel } from '../components/dossiers';
import { generateAndDownloadDocx } from '../utils/docxExport';
import { generateAndDownloadPdf } from '../utils/pdfExport';
import { normalizeStatus } from '../services/workflowEngine';
import {
  isWorkflowStaffUser,
  canReviewDossierUser,
  canClericalArchiveUser,
} from '../constants';
import { isDynamicTemplate } from '../constants/templateVariables';
import { useToast } from '../contexts/ToastContext';
import { useDossiers } from '../contexts/DossierContext';
import {
  formatDateTimeVi,
  isReturnedForSignedReupload,
  getReturnedSignedReuploadNote,
} from '../utils/statusHelpers';
import { getEffectiveTemplate, getPairedTemplate, getTemplateKey } from '../utils/templateUtils';

interface DossierDetailViewProps {
  dossier: Application;
  template?: DocumentTemplate;
  currentUser: User;
  onBack: () => void;
  onEditDossier: (dossier: Application) => void;
  onResubmitDossier?: (
    dossierId: string,
    updatedFormData: Record<string, any>,
    fullPayload?: Partial<Application>
  ) => Promise<void | Application>;
  onAdminPrecheck?: (
    dossierId: string,
    isValid: boolean,
    reviewNotes?: string,
    targetForm?: '1a' | '2a' | 'both'
  ) => Promise<void>;
  onUploadFacultySignature?: (
    dossierId: string,
    pdfUrl: string,
    evidenceFiles: EvidenceUpload[]
  ) => Promise<void>;
  onUpdateSchoolSigning?: (
    dossierId: string,
    flags: { khcnSigned?: boolean; khtcSigned?: boolean; bghSigned?: boolean; note?: string }
  ) => Promise<void>;
  onCompleteDossier?: (
    dossierId: string,
    decisionNumber: string,
    decisionDate: string,
    finalPdfUrl: FinalSignedUploadInput | undefined
  ) => Promise<void>;
  onApproveDossier?: (dossierId: string, comment?: string) => Promise<void>;
  onReturnDossier?: (dossierId: string, reason: string) => Promise<void>;
  onUpdateDossier?: (dossierId: string, partial: Partial<Application>) => Promise<Application | void>;
  onNavigate?: (tab: ActiveNavTab) => void;
}

export const DossierDetailView: React.FC<DossierDetailViewProps> = ({
  dossier,
  template,
  currentUser,
  onBack,
  onEditDossier,
  onResubmitDossier,
  onAdminPrecheck,
  onUploadFacultySignature,
  onUpdateSchoolSigning,
  onCompleteDossier,
  onUpdateDossier,
}) => {
  const { showToast } = useToast();
  const { reloadAll } = useDossiers();
  const [currentDossier, setCurrentDossier] = useState<Application>(dossier);

  // Admin state
  const [revisionNoteInput, setRevisionNoteInput] = useState<string>('');
  const [showRevisionBox, setShowRevisionBox] = useState<boolean>(false);
  const [isProcessingPrecheck, setIsProcessingPrecheck] = useState<boolean>(false);
  const [isMovingToRector, setIsMovingToRector] = useState<boolean>(false);
  const [isReturningToUpload, setIsReturningToUpload] = useState<boolean>(false);
  const [showReturnUploadBox, setShowReturnUploadBox] = useState<boolean>(false);
  const [returnUploadNote, setReturnUploadNote] = useState<string>('');
  const [isCompletingSign, setIsCompletingSign] = useState<boolean>(false);
  const [finalSignedPdfFile, setFinalSignedPdfFile] = useState<File | null>(null);
  const [finalSignedPdfFile2a, setFinalSignedPdfFile2a] = useState<File | null>(null);

  // State cho luồng hồ sơ kép (1a & 2a) và cấu hình chữ ký động
  const [selectedPreviewTab, setSelectedPreviewTab] = useState<'1a' | '2a'>('1a');
  const [status1a, setStatus1a] = useState<'PENDING' | 'APPROVED' | 'RETURNED'>(
    (dossier as any).status_1a || 'PENDING'
  );
  const [status2a, setStatus2a] = useState<'PENDING' | 'APPROVED' | 'RETURNED'>(
    (dossier as any).status_2a || 'PENDING'
  );
  const [returnTarget, setReturnTarget] = useState<'1a' | '2a' | 'both'>('1a');

  // State cho Xem thử bản in (Print Preview) & Quản lý Version (Draft vs Approved)
  const [showPrintPreviewModal, setShowPrintPreviewModal] = useState<boolean>(false);
  const [printPreviewTab, setPrintPreviewTab] = useState<'1a' | '2a'>('1a');
  const [showVersionHistoryModal, setShowVersionHistoryModal] = useState<boolean>(false);
  const [confirmRollbackVer, setConfirmRollbackVer] = useState<number | null>(null);
  const [isRollingBack, setIsRollingBack] = useState<boolean>(false);

  // Lecturer state (Upload bản ký phòng ban + minh chứng)
  const [signedPdfName, setSignedPdfName] = useState<string>('');
  const [evidenceList, setEvidenceList] = useState<
    Array<{ name: string; url: string; size: string; byteSize?: number; file?: File; dataUrl?: string; mimeType?: string }>
  >([]);
  const [isUploadingSign, setIsUploadingSign] = useState<boolean>(false);

  // Lecturer state (Tải tệp tự chỉnh sửa lên khi hồ sơ bị trả về)
  const [showRevisionFileUpload, setShowRevisionFileUpload] = useState<boolean>(false);
  const [revisionFiles, setRevisionFiles] = useState<File[]>([]);
  const [revisionUploadNote, setRevisionUploadNote] = useState<string>('');
  const [isUploadingRevisionFiles, setIsUploadingRevisionFiles] = useState<boolean>(false);
  const [revisionPdfBusyUrl, setRevisionPdfBusyUrl] = useState<string | null>(null);
  const [previewUploadedFile, setPreviewUploadedFile] = useState<{
    name: string;
    url: string;
    blobUrl?: string;
    isImage?: boolean;
    isLoading?: boolean;
  } | null>(null);

  useEffect(() => {
    setCurrentDossier(dossier);
    const s1 = (dossier as any).status_1a || 'PENDING';
    const s2 = (dossier as any).status_2a || 'PENDING';
    setStatus1a(s1);
    setStatus2a(s2);
    if (
      normalizeStatus(dossier.status) === 'RETURNED_FOR_REVISION' &&
      ((dossier as any).rejected_target === '2a' || (s2 === 'RETURNED' && s1 !== 'RETURNED'))
    ) {
      setSelectedPreviewTab('2a');
    }
    setFinalSignedPdfFile(null);
    setFinalSignedPdfFile2a(null);
  }, [dossier]);

  const normalizedStatus = normalizeStatus(currentDossier.status);
  const isReturnedForRevision = normalizedStatus === 'RETURNED_FOR_REVISION';
  const canReview = canReviewDossierUser(currentUser);
  const canClerical = canClericalArchiveUser(currentUser);
  const isWorkflowStaff = isWorkflowStaffUser(currentUser);
  const isOwner = (() => {
    const userEmail = String(currentUser?.email || '').trim().toLowerCase();
    const creatorEmail = String(
      currentDossier.createdBy?.email ||
      (currentDossier as any).applicant_email ||
      (currentDossier as any).applicantEmail ||
      ''
    )
      .trim()
      .toLowerCase();
    const creatorId = currentDossier.createdBy?.id || (currentDossier as any).user_id;
    return Boolean(
      (currentUser?.id && creatorId && String(currentUser.id) === String(creatorId)) ||
      (userEmail && creatorEmail && userEmail === creatorEmail)
    );
  })();
  const isStaffWorkspace = isWorkflowStaff;
  const showLecturerWorkspace = !isWorkflowStaff && isOwner;
  const currentVersion = currentDossier.current_version || currentDossier.currentVersion || 1;
  const effectiveTemplate = getEffectiveTemplate(currentDossier, template);
  const isDynamic = isDynamicTemplate(effectiveTemplate);

  const template1a = getPairedTemplate(currentDossier, '1');
  const template2a = getPairedTemplate(currentDossier, '2');
  const proposalKey = getTemplateKey(template1a)!;
  const planKey = getTemplateKey(template2a)!;
  const activePreviewTemplate = isDynamic
    ? effectiveTemplate
    : selectedPreviewTab === '1a'
      ? template1a
      : template2a;

  const previewDossierForTab = isDynamic
    ? {
      ...currentDossier,
      formData: {
        ...((currentDossier as any).form_data || {}),
        ...(currentDossier.formData || {}),
      },
      templateId: effectiveTemplate.id,
      templateCode: effectiveTemplate.code,
    }
    : {
      ...currentDossier,
      formData: {
        ...(currentDossier.formData || {}),
        ...(selectedPreviewTab === '1a'
          ? ((currentDossier as any).formData1a || {})
          : ((currentDossier as any).formData2a || {})),
      },
      templateId: selectedPreviewTab === '1a' ? template1a.id : template2a.id,
      templateCode: selectedPreviewTab === '1a' ? template1a.code : template2a.code,
    };

  const handleRollbackVersion = async (targetVer: number) => {
    try {
      setIsRollingBack(true);
      const updated = await rollbackDossierVersion(currentDossier.id, targetVer, currentUser);
      if (updated) {
        setCurrentDossier(updated);
      }
      setConfirmRollbackVer(null);
      setShowVersionHistoryModal(false);
      showToast(`Đã khôi phục dữ liệu từ Bản cứng v${targetVer}!`);
    } catch (err: any) {
      showToast(err.message || 'Lỗi khi khôi phục phiên bản', 'error');
    } finally {
      setIsRollingBack(false);
    }
  };

  // Trạng thái Bản nháp (Draft Mode - Lưu đè lên tệp nháp hiện tại, không phình dung lượng)
  const handleSaveSignatureConfig = async (cfg: SignatureConfig) => {
    const updatedFields: Partial<Application> = {
      signature_config: cfg,
      signatureConfig: cfg,
      version_type: 'DRAFT',
      is_official_locked: false,
      updatedAt: new Date().toISOString(),
    };

    if (onUpdateDossier) {
      await onUpdateDossier(currentDossier.id, updatedFields);
    }
  };

  const handleApprove1a = async () => {


    if (status2a === 'APPROVED') {
      await handleAdminAction(true);
    } else if (onUpdateDossier) {
      const updated = await onUpdateDossier(currentDossier.id, { status_1a: 'APPROVED' });
      if (updated) setCurrentDossier(updated);
    }
  };

  const handleApprove2a = async () => {


    if (status1a === 'APPROVED') {
      await handleAdminAction(true);
    } else if (onUpdateDossier) {
      const updated = await onUpdateDossier(currentDossier.id, { status_2a: 'APPROVED' });
      if (updated) setCurrentDossier(updated);
    }
  };

  const handleApproveBoth = async () => {



    await handleAdminAction(true);
  };
  const revisionMessage =
    currentDossier.revision_note ||
    currentDossier.revisionNote ||
    currentDossier.reviewNotes ||
    currentDossier.review_notes ||
    currentDossier.returnReason ||
    '';

  const rejectedTarget =
    currentDossier.rejected_target ||
    currentDossier.rejectedTarget ||
    currentDossier.target_form ||
    null;

  const isOnly1aRejected =
    isReturnedForRevision &&
    (rejectedTarget === '1a' || (status1a === 'RETURNED' && status2a !== 'RETURNED'));

  const isOnly2aRejected =
    isReturnedForRevision &&
    (rejectedTarget === '2a' || (status2a === 'RETURNED' && status1a !== 'RETURNED'));

  const effectiveReason1a =
    currentDossier.rejection_reason_1a ||
    currentDossier.rejectionReason1a ||
    revisionMessage;

  const rawUploadedDepartmentFiles =
    currentDossier.department_signed_files ||
    currentDossier.departmentSignedFiles ||
    currentDossier.resubmitted_signed_files ||
    currentDossier.resubmittedSignedFiles ||
    currentDossier.evidenceFiles ||
    currentDossier.evidence_files ||
    [];

  // Loại bỏ bản ghi ảo "{code}_Ban_Ky_Phong_Ban.pdf" nếu đã có các file thực tế do Giảng viên nộp lên
  const uploadedDepartmentFiles =
    rawUploadedDepartmentFiles.length > 1
      ? rawUploadedDepartmentFiles.filter(
        (f: any) => !String(f?.name || '').endsWith('_Ban_Ky_Phong_Ban.pdf')
      )
      : rawUploadedDepartmentFiles;

  // Handlers
  const [isResubmittingQuick, setIsResubmittingQuick] = useState(false);

  const handleQuickResubmit = async () => {
    if (!onResubmitDossier) {
      onEditDossier(currentDossier);
      return;
    }
    try {
      setIsResubmittingQuick(true);
      if (isOnly1aRejected) {
        const data1aOnly = {
          ...((currentDossier as any).form_data_1a || {}),
          ...(currentDossier.formData1a || {}),
        };
        const fallback1a =
          Object.keys(data1aOnly).length > 0
            ? data1aOnly
            : {
              ...((currentDossier as any).form_data || {}),
              ...(currentDossier.formData || {}),
            };
        const updated = await onResubmitDossier(currentDossier.id, fallback1a, {
          target_form: '1a',
          formData1a: fallback1a,
          form_data_1a: fallback1a,
          ten_de_tai: fallback1a.ten_de_tai || currentDossier.ten_de_tai,
          truong_don_vi: fallback1a.truong_don_vi || currentDossier.truong_don_vi,
        });
        if (updated) {
          setCurrentDossier(updated as Application);
        }
        return;
      }

      if (isOnly2aRejected) {
        const data2aOnly = {
          ...((currentDossier as any).form_data_2a || {}),
          ...(currentDossier.formData2a || {}),
        };
        const fallback2a =
          Object.keys(data2aOnly).length > 0
            ? data2aOnly
            : {
              ...((currentDossier as any).form_data || {}),
              ...(currentDossier.formData || {}),
            };
        const updated = await onResubmitDossier(currentDossier.id, fallback2a, {
          target_form: '2a',
          formData2a: fallback2a,
          form_data_2a: fallback2a,
        });
        if (updated) {
          setCurrentDossier(updated as Application);
        }
        return;
      }

      const dataToSubmit = {
        ...((currentDossier as any).form_data || {}),
        ...(currentDossier.formData || {}),
      };
      const updated = await onResubmitDossier(currentDossier.id, dataToSubmit);
      if (updated) {
        setCurrentDossier(updated as Application);
      }
    } finally {
      setIsResubmittingQuick(false);
    }
  };

  const handleAdminAction = async (isValid: boolean) => {
    if (!onAdminPrecheck) return;
    if (!isValid && !revisionNoteInput.trim()) {
      showToast('Vui lòng nhập nội dung góp ý cần chỉnh sửa trước khi trả về.', 'error');
      return;
    }

    try {
      setIsProcessingPrecheck(true);
      if (!isValid) {
        const cleanReason = revisionNoteInput.trim();
        await onAdminPrecheck(
          currentDossier.id,
          false,
          cleanReason,
          isDynamic ? 'both' : returnTarget
        );
      } else {
        await onAdminPrecheck(
          currentDossier.id,
          true,
          'Hồ sơ hợp lệ.'
        );
      }
      setShowRevisionBox(false);
      setRevisionNoteInput('');
    } finally {
      setIsProcessingPrecheck(false);
    }
  };

  const handleSelectSignedAndEvidenceFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    let firstPdf = signedPdfName;
    const fileArray = Array.from(files);

    setEvidenceList((prev) => {
      let runningBytes = prev.reduce((sum, item) => sum + Number(item.byteSize || item.file?.size || 0), 0);
      const existingKeys = new Set(
        prev.map((item) =>
          item.file ? `${item.file.name}|${item.file.size}|${item.file.lastModified}` : `${item.name}|${item.size}`
        )
      );
      const next = [...prev];

      for (const f of fileArray) {
        const key = `${f.name}|${f.size}|${f.lastModified}`;
        if (existingKeys.has(key)) continue;
        if (next.length >= 50) {
          showToast('Chỉ được đính kèm tối đa 50 tệp trong một lần gửi.', 'error');
          break;
        }
        if (runningBytes + f.size > MAX_TOTAL_UPLOAD_BYTES) {
          showToast(
            `Không thể thêm "${f.name}" vì tổng dung lượng các tệp gửi lên vượt quá giới hạn 1 GB.`,
            'error'
          );
          continue;
        }
        runningBytes += f.size;
        existingKeys.add(key);
        if (f.name.toLowerCase().endsWith('.pdf') && !firstPdf) {
          firstPdf = f.name;
        }
        next.push({
          name: f.name,
          url: `/uploads/signed/${encodeURIComponent(f.name)}`,
          size: formatUploadSize(f.size),
          byteSize: f.size,
          file: f,
          mimeType: f.type || undefined,
        });
      }

      if (firstPdf && firstPdf !== signedPdfName) {
        setSignedPdfName(firstPdf);
      }
      return next;
    });
    e.target.value = '';
  };

  const resolveUploadedFileBlobUrl = async (fileItem: {
    name: string;
    url?: string;
    file?: File;
    dataUrl?: string;
  }): Promise<{ blobUrl: string; isImage: boolean }> => {
    const lowerName = String(fileItem.name || '').toLowerCase();
    const isImage =
      lowerName.endsWith('.png') ||
      lowerName.endsWith('.jpg') ||
      lowerName.endsWith('.jpeg') ||
      lowerName.endsWith('.webp');

    // 1. Nếu có đối tượng File trực tiếp (không cần nạp toàn bộ vào base64 RAM)
    if (fileItem.file instanceof File) {
      return { blobUrl: URL.createObjectURL(fileItem.file), isImage };
    }

    // 1b. Nếu có sẵn dataUrl (tương thích ngược)
    if (fileItem.dataUrl && fileItem.dataUrl.startsWith('data:')) {
      const res = await fetch(fileItem.dataUrl);
      const blob = await res.blob();
      return { blobUrl: URL.createObjectURL(blob), isImage };
    }

    // 2. Thử tải trực tiếp từ đường dẫn file trên Backend (/uploads/signed/... hoặc /uploads/pdf/...)
    if (fileItem.url) {
      const serverBase = API_BASE_URL.replace(/\/api$/, '');
      const fullUrl = fileItem.url.startsWith('http')
        ? fileItem.url
        : `${serverBase}${fileItem.url.startsWith('/') ? '' : '/'}${fileItem.url}`;
      try {
        const res = await authorizedFetch(fullUrl);
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && !contentType.includes('text/html')) {
          const blob = await res.blob();
          return {
            blobUrl: URL.createObjectURL(
              new Blob([blob], { type: isImage ? blob.type || 'image/png' : 'application/pdf' })
            ),
            isImage,
          };
        }
      } catch {
        // fallback bên dưới
      }
    }

    if (fileItem.url && (/\/uploads\/(signed|evidence)\//.test(fileItem.url) || fileItem.url === currentDossier.faculty_signed_pdf_url || fileItem.url === currentDossier.final_signed_pdf_path || fileItem.url === currentDossier.final_pdf_url)) throw new Error('Tệp đã tải lên không còn trên máy chủ. Vui lòng kiểm tra bản sao lưu; không thể tạo lại chữ ký từ biểu mẫu.');

    // 3. Fallback thông minh cho các bản ghi đã nộp trước đó: kết xuất trực tiếp PDF 1a hoặc 2a của hồ sơ
    const isFile2a =
      lowerName.includes('2a') ||
      lowerName.includes('ke_hoach') ||
      lowerName.includes('kế hoạch');
    const specificFormData = isFile2a
      ? { ...(currentDossier.formData || {}), ...((currentDossier as any).formData2a || {}) }
      : { ...(currentDossier.formData || {}), ...((currentDossier as any).formData1a || {}) };

    const exportRes = await authorizedFetch(
      `${API_BASE_URL}/applications/${encodeURIComponent(currentDossier.id)}/export-pdf`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: currentDossier.code,
          version: currentVersion,
          formTarget: isFile2a ? '2a' : '1a',
          formData: specificFormData,
          signatureConfig: currentDossier.signature_config || currentDossier.signatureConfig || null,
          templateId: isFile2a ? template2a.id : template1a.id,
          templateCode: isFile2a ? template2a.code : template1a.code,
        }),
      }
    );

    if (exportRes.ok) {
      const blob = await exportRes.blob();
      return {
        blobUrl: URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })),
        isImage: false,
      };
    }

    throw new Error('Không thể tải nội dung tệp đính kèm.');
  };

  const handlePreviewUploadedFile = async (fileItem: {
    name: string;
    url?: string;
    dataUrl?: string;
  }) => {
    setPreviewUploadedFile({
      name: fileItem.name,
      url: fileItem.url || '',
      isLoading: true,
    });
    try {
      const { blobUrl, isImage } = await resolveUploadedFileBlobUrl(fileItem);
      setPreviewUploadedFile({
        name: fileItem.name,
        url: fileItem.url || '',
        blobUrl,
        isImage,
        isLoading: false,
      });
    } catch (err: any) {
      setPreviewUploadedFile(null);
      showToast(err.message || 'Không thể mở xem tệp này.', 'error');
    }
  };

  const handleDownloadUploadedFile = async (fileItem: {
    name: string;
    url?: string;
    dataUrl?: string;
  }) => {
    try {
      const { blobUrl } = await resolveUploadedFileBlobUrl(fileItem);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fileItem.name || `${currentDossier.code}_file_dinh_kem.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } catch (err: any) {
      showToast(err.message || 'Không thể tải tệp này.', 'error');
    }
  };

  const handleSubmitSignedUpload = async () => {
    if (!onUploadFacultySignature) return;
    if (!signedPdfName && evidenceList.length === 0) {
      showToast('Vui lòng chọn tệp PDF đã ký phòng ban (kèm minh chứng nếu có) trước khi nhấn Gửi.', 'error');
      return;
    }

    try {
      setIsUploadingSign(true);
      const pdfUrl = `/uploads/signed/${currentDossier.code}-${encodeURIComponent(
        signedPdfName || 'department-signed.pdf'
      )}`;

      await onUploadFacultySignature(currentDossier.id, pdfUrl, evidenceList);
    } finally {
      setIsUploadingSign(false);
    }
  };

  const handleMoveToRectorSignature = async () => {
    if (!onUpdateSchoolSigning) return;
    try {
      setIsMovingToRector(true);

      await onUpdateSchoolSigning(currentDossier.id, {
        khcnSigned: true,
        note: 'Chuyển trình Hiệu trưởng ký duyệt.',
      });
    } finally {
      setIsMovingToRector(false);
    }
  };

  const handleReturnToUploadStep = async () => {
    if (!onUpdateDossier) return;
    const cleanMessage = returnUploadNote.trim();
    try {
      setIsReturningToUpload(true);
      const updated = await onUpdateDossier(currentDossier.id, {
        status: 'VALIDATED',
        revision_note: cleanMessage || undefined,
        review_notes: cleanMessage || undefined,
      } as Partial<Application>);
      if (updated) {
        setCurrentDossier(updated);
      }
      setShowReturnUploadBox(false);
      setReturnUploadNote('');
      showToast('Đã trả hồ sơ về bước tải lại bản ký & minh chứng.');
    } catch (err: any) {
      showToast(err.message || 'Không thể trả hồ sơ về bước trước.', 'error');
    } finally {
      setIsReturningToUpload(false);
    }
  };

  const handleConfirmSignedAndArchive = async () => {
    if (!onCompleteDossier) return;
    try {
      setIsCompletingSign(true);
      const existingPdfUrl =
        currentDossier.final_signed_pdf_path ||
        currentDossier.final_pdf_url ||
        currentDossier.faculty_signed_pdf_url ||
        '';
      const f1a = (currentDossier as any).formData1a || (currentDossier as any).form_data_1a || {};
      const fBase = currentDossier.formData || (currentDossier as any).form_data || {};
      const existingNumber = String(
        currentDossier.decisionNumber ||
        currentDossier.decision_number ||
        f1a?.proposal_number ||
        fBase?.proposal_number ||
        fBase?.so_to_trinh ||
        ''
      ).trim();
      const resolvedDate = String(
        (currentDossier as any).decision_date || currentDossier.decisionDate || new Date().toISOString().slice(0, 10)
      ).slice(0, 10);

      const finalUploadPayload: FinalSignedUploadInput = isDynamic
        ? finalSignedPdfFile || existingPdfUrl
        : finalSignedPdfFile || finalSignedPdfFile2a
          ? {
            file1a: finalSignedPdfFile,
            file2a: finalSignedPdfFile2a,
            fallbackUrl: existingPdfUrl,
          }
          : existingPdfUrl;

      await onCompleteDossier(
        currentDossier.id,
        existingNumber,
        resolvedDate,
        finalUploadPayload
      );
      setFinalSignedPdfFile(null);
      setFinalSignedPdfFile2a(null);
    } finally {
      setIsCompletingSign(false);
    }
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto pb-12">
      {/* =====================================================================
          1. HEADER TINH GỌN (CLEAN DASHBOARD)
      ===================================================================== */}
      <div className="bg-white rounded-lg border border-slate-200 p-5 shadow-2xs space-y-4">
        {/* Hàng 1: Nút Quay lại + Mã hồ sơ + Badge trạng thái trên cùng 1 hàng ngang */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/70 px-3 py-1.5 rounded-md transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Quay lại</span>
            </button>

            <div className="h-4 w-px bg-slate-200 hidden sm:block" />

            <span className="font-mono text-sm font-bold text-[#0F4C81] tracking-tight">
              {currentDossier.code}
            </span>

            {isReturnedForRevision ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                <span>Cần chỉnh sửa (v{currentVersion + 1})</span>
              </span>
            ) : (
              <div className="flex items-center gap-2">
                <StatusBadge status={currentDossier.status} dossier={currentDossier} />
                <span className="text-xs font-mono font-medium text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                  v{currentVersion}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {((currentDossier.versions && currentDossier.versions.length > 0) || isStaffWorkspace) && (
              <button
                type="button"
                onClick={() => setShowVersionHistoryModal(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-50 px-3 py-1.5 rounded-md border border-slate-200 transition-colors cursor-pointer"
                title="Xem lịch sử các phiên bản và khôi phục dữ liệu"
              >
                <History className="w-3.5 h-3.5 text-slate-400" />
                <span>Lịch sử {currentDossier.versions?.length ? `(${currentDossier.versions.length})` : ''}</span>
              </button>
            )}

            {!isStaffWorkspace && (['VALIDATED', 'PENDING_SIGNED_REVIEW', 'WAITING_RECTOR_SIGNATURE', 'SIGNED_ARCHIVED'].includes(
              normalizedStatus
            ) ||
              (!isDynamic && selectedPreviewTab === '1a' && status1a === 'APPROVED') ||
              (!isDynamic && selectedPreviewTab === '2a' && status2a === 'APPROVED')) && (
                <button
                  type="button"
                  onClick={() =>
                    generateAndDownloadPdf(
                      previewDossierForTab as any,
                      activePreviewTemplate,
                      isDynamic
                        ? `${currentDossier.code}_v${currentVersion}.pdf`
                        : `${currentDossier.code}_Mau_${selectedPreviewTab}_v${currentVersion}.pdf`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>Tải PDF</span>
                </button>
              )}

            {!isStaffWorkspace && (
              <button
                type="button"
                onClick={async () => {
                  const activeRevSlot = isDynamic ? '1a' : selectedPreviewTab;
                  const activeRevEntry = (currentDossier.formData || (currentDossier as any).form_data)
                    ?._activeRevisionFiles?.[activeRevSlot];
                  if (activeRevEntry?.docxUrl) {
                    try {
                      await downloadProtectedUpload(
                        activeRevEntry.docxUrl,
                        activeRevEntry.name || `${currentDossier.code}_v${currentVersion}.docx`
                      );
                      return;
                    } catch (err: any) {
                      showToast(err?.message || 'Không thể tải tệp Word đã chỉnh sửa.', 'error');
                      return;
                    }
                  }
                  generateAndDownloadDocx(previewDossierForTab as any, activePreviewTemplate);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5 text-[#0F4C81] shrink-0" />
                <span>
                  {isDynamic && effectiveTemplate.bundleFiles && effectiveTemplate.bundleFiles.length > 1
                    ? `Tải bộ Word (${effectiveTemplate.bundleFiles.length} tệp)`
                    : 'Tải Word'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Hàng 2: Khu vực thông tin Người nộp & Góp ý sửa lỗi của Admin (Grid gọn gàng) */}
        {(() => {
          const shouldHideRevisionBannerForTab =
            (isOnly1aRejected && selectedPreviewTab === '2a') ||
            (isOnly2aRejected && selectedPreviewTab === '1a');
          const activeBannerReason = isOnly1aRejected
            ? effectiveReason1a
            : revisionMessage;
          const showRevisionBanner =
            isReturnedForRevision && Boolean(activeBannerReason) && !shouldHideRevisionBannerForTab;

          return (
            <div className="pt-3.5 border-t border-slate-100 space-y-3">
              <div
                className={
                  showRevisionBanner
                    ? 'grid grid-cols-1 lg:grid-cols-12 gap-4 items-center'
                    : 'flex flex-wrap items-center justify-between gap-3'
                }
              >
                {/* Thông tin Người nộp */}
                <div className={showRevisionBanner ? 'lg:col-span-5 flex items-center gap-3' : 'flex items-center gap-3'}>
                  <div className="w-9 h-9 rounded-xl bg-slate-100 border border-slate-200/70 flex items-center justify-center text-xs font-bold text-slate-700 shrink-0">
                    {(currentDossier.createdBy?.name || 'GV').trim().charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-slate-400">
                      Người nộp hồ sơ
                    </div>
                    <div className="text-xs font-semibold text-slate-800 truncate">
                      {currentDossier.createdBy?.name || 'Giảng viên'}
                      <span className="font-normal text-slate-500">
                        {' '}• {currentDossier.department_name || currentDossier.createdBy?.department || 'Khoa Y'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Khung góp ý sửa lỗi của Admin (ẩn khi người dùng đang xem biểu mẫu không bị trả về) */}
                {showRevisionBanner && (
                  <div className="lg:col-span-7 flex items-start gap-3 px-4 py-3 rounded-xl bg-red-50/60 border border-red-200/80">
                    <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1 text-sm leading-relaxed">
                      <span className="font-semibold text-red-800">
                        {isOnly1aRejected
                          ? `Yêu cầu chỉnh sửa Biểu mẫu ${proposalKey}: `
                          : isOnly2aRejected
                            ? `Yêu cầu chỉnh sửa Biểu mẫu ${planKey}: `
                            : 'Yêu cầu chỉnh sửa từ Phòng KH&CN: '}
                      </span>
                      <span className="text-red-700/90 font-medium whitespace-pre-line">
                        {activeBannerReason}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Thanh thao tác nhanh cho Giảng viên (USER) ngay khi có yêu cầu sửa lỗi */}
              {showLecturerWorkspace && isReturnedForRevision && (
                <div className="pt-3 border-t border-slate-100 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {isDynamic ? (
                      <div className="text-xs font-medium text-amber-800 bg-amber-50/80 border border-amber-200/80 px-2.5 py-1 rounded-lg">
                        Hồ sơ đang mở khóa chỉnh sửa — nhập lại trên Form hoặc tải tệp đã sửa từ máy
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-medium ${(status1a as string) === 'RETURNED' || ((status1a as string) !== 'RETURNED' && (status2a as string) !== 'RETURNED')
                            ? 'bg-red-50/80 text-red-700 border-red-200/80'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                        >
                          <strong>Mẫu {proposalKey}:</strong>{' '}
                          {(status1a as string) === 'RETURNED' || ((status1a as string) !== 'RETURNED' && (status2a as string) !== 'RETURNED')
                            ? 'Mở khóa sửa'
                            : 'Chỉ xem'}
                        </span>

                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-medium ${(status2a as string) === 'RETURNED' || ((status1a as string) !== 'RETURNED' && (status2a as string) !== 'RETURNED')
                            ? 'bg-red-50/80 text-red-700 border-red-200/80'
                            : 'bg-emerald-50/80 text-emerald-700 border-emerald-200/80'
                            }`}
                        >
                          <strong>Mẫu {planKey}:</strong>{' '}
                          {(status2a as string) === 'RETURNED' || ((status1a as string) !== 'RETURNED' && (status2a as string) !== 'RETURNED')
                            ? 'Mở khóa sửa'
                            : 'Hợp lệ (Chỉ xem)'}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onEditDossier(currentDossier)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl transition-colors cursor-pointer"
                      >
                        <Edit className="w-3.5 h-3.5 text-amber-600" />
                        <span>
                          {isOnly1aRejected
                            ? `Sửa Mẫu ${proposalKey} trên Form`
                            : isOnly2aRejected
                              ? `Sửa Mẫu ${planKey} trên Form`
                              : 'Sửa trực tiếp trên Form'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowRevisionFileUpload((prev) => !prev)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border transition-colors cursor-pointer ${showRevisionFileUpload
                          ? 'bg-blue-50 text-[#0F4C81] border-[#0F4C81]/40'
                          : 'bg-white hover:bg-slate-50 text-[#0F4C81] border-blue-200'
                          }`}
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Tải tệp đã sửa từ máy</span>
                      </button>

                      <button
                        type="button"
                        disabled={isResubmittingQuick}
                        onClick={handleQuickResubmit}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl shadow-2xs transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>
                          {isResubmittingQuick
                            ? 'Đang nộp lại...'
                            : isOnly1aRejected
                              ? `Nộp lại Mẫu ${proposalKey} (v${currentVersion + 1})`
                              : isOnly2aRejected
                                ? `Nộp lại Mẫu ${planKey} (v${currentVersion + 1})`
                                : `Nộp lại hồ sơ (v${currentVersion + 1})`}
                        </span>
                      </button>
                    </div>
                  </div>

                  {showRevisionFileUpload && (
                    <div className="p-4 rounded-xl bg-blue-50/50 border border-blue-200 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-[#0F4C81]">
                            Tải lên tệp đã tự chỉnh sửa (.docx hoặc .pdf)
                          </div>
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            Nếu Thầy/Cô đã tải tệp Word về chỉnh sửa trực tiếp trên máy tính, chọn tệp tại đây để nộp lại cho Phòng KH&amp;CN mà không cần nhập lại biểu mẫu.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setShowRevisionFileUpload(false);
                            setRevisionFiles([]);
                            setRevisionUploadNote('');
                          }}
                          className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                          title="Đóng"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#0F4C81] bg-white hover:bg-blue-50 border border-blue-300 rounded-lg cursor-pointer transition-colors">
                          <Upload className="w-3.5 h-3.5" />
                          <span>Chọn tệp Word (.docx) / PDF</span>
                          <input
                            type="file"
                            accept=".docx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf"
                            multiple
                            className="hidden"
                            onChange={(e) => {
                              const picked = Array.from(e.target.files || []);
                              const validPicked: File[] = [];
                              for (const file of picked) {
                                const lower = file.name.toLowerCase();
                                if (!lower.endsWith('.docx') && !lower.endsWith('.pdf')) {
                                  showToast(`Tệp "${file.name}" không hợp lệ. Vui lòng chỉ chọn tệp .docx hoặc .pdf.`, 'error');
                                  continue;
                                }
                                validPicked.push(file);
                              }
                              if (validPicked.length > 0) {
                                setRevisionFiles((prev) => {
                                  const existingKeys = new Set(prev.map((f) => `${f.name}|${f.size}|${f.lastModified}`));
                                  let runningBytes = prev.reduce((sum, f) => sum + f.size, 0);
                                  const merged = [...prev];
                                  for (const f of validPicked) {
                                    const key = `${f.name}|${f.size}|${f.lastModified}`;
                                    if (existingKeys.has(key)) continue;
                                    if (merged.length >= 20) {
                                      showToast('Chỉ được chọn tối đa 20 tệp trong một lần nộp.', 'error');
                                      break;
                                    }
                                    if (runningBytes + f.size > MAX_TOTAL_UPLOAD_BYTES) {
                                      showToast(
                                        `Không thể thêm "${f.name}" vì tổng dung lượng các tệp gửi lên vượt quá giới hạn 1 GB.`,
                                        'error'
                                      );
                                      continue;
                                    }
                                    runningBytes += f.size;
                                    merged.push(f);
                                    existingKeys.add(key);
                                  }
                                  return merged;
                                });
                              }
                              e.target.value = '';
                            }}
                          />
                        </label>
                        <span className="text-[11px] text-slate-500">
                          Tổng dung lượng các tệp tối đa 1 GB
                          {revisionFiles.length > 0 && (
                            <>
                              {' '}• Đã chọn:{' '}
                              <strong className="text-[#0F4C81]">
                                {formatUploadSize(revisionFiles.reduce((sum, f) => sum + f.size, 0))} / 1 GB
                              </strong>
                            </>
                          )}
                        </span>
                      </div>

                      {revisionFiles.length > 0 && (
                        <div className="space-y-1.5">
                          {revisionFiles.map((f, idx) => (
                            <div
                              key={`${f.name}-${idx}`}
                              className="flex items-center justify-between gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <FileText className="w-3.5 h-3.5 text-[#0F4C81] shrink-0" />
                                <span className="font-medium text-slate-800 truncate">{f.name}</span>
                                <span className="text-[11px] text-slate-400 shrink-0">
                                  ({formatUploadSize(f.size)})
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setRevisionFiles((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-slate-400 hover:text-rose-600 p-0.5 cursor-pointer"
                                title="Bỏ tệp này"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={revisionUploadNote}
                          onChange={(e) => setRevisionUploadNote(e.target.value)}
                          placeholder="Ghi chú ngắn phần đã chỉnh sửa (không bắt buộc)..."
                          className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F4C81]"
                        />
                        <button
                          type="button"
                          disabled={isUploadingRevisionFiles || revisionFiles.length === 0}
                          onClick={async () => {
                            if (revisionFiles.length === 0) return;
                            setIsUploadingRevisionFiles(true);
                            try {
                              const targetForm = isOnly1aRejected
                                ? '1a'
                                : isOnly2aRejected
                                  ? '2a'
                                  : 'both';
                              const updated = await resubmitDossierWithFiles(
                                currentDossier.id,
                                revisionFiles,
                                { targetForm, note: revisionUploadNote }
                              );
                              setCurrentDossier(updated);
                              setStatus1a(((updated as any).status_1a || 'PENDING') as 'PENDING' | 'APPROVED' | 'RETURNED');
                              setStatus2a(((updated as any).status_2a || 'PENDING') as 'PENDING' | 'APPROVED' | 'RETURNED');
                              void reloadAll();
                              setShowRevisionFileUpload(false);
                              setRevisionFiles([]);
                              setRevisionUploadNote('');
                              showToast(
                                `Đã tải lên tệp chỉnh sửa và nộp lại hồ sơ ${updated.code} (v${updated.current_version || updated.currentVersion})!`
                              );
                            } catch (err: any) {
                              showToast(
                                err?.message || 'Không thể tải tệp chỉnh sửa lên. Vui lòng thử lại.',
                                'error'
                              );
                            } finally {
                              setIsUploadingRevisionFiles(false);
                            }
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>
                            {isUploadingRevisionFiles
                              ? 'Đang tải lên...'
                              : `Tải lên & Nộp lại (v${currentVersion + 1})`}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Chỉ hiển thị tệp tự chỉnh sửa Giảng viên đã tải lên khi đang ở bước chờ duyệt / cần chỉnh sửa */}
              {(normalizedStatus === 'SUBMITTED' || normalizedStatus === 'RETURNED_FOR_REVISION') &&
                Array.isArray((currentDossier.formData || (currentDossier as any).form_data)?._uploadedRevisionFiles) &&
                (currentDossier.formData || (currentDossier as any).form_data)._uploadedRevisionFiles.length > 0 && (() => {
                  const fd = currentDossier.formData || (currentDossier as any).form_data;
                  const activeMap = fd?._activeRevisionFiles || {};
                  const hasActiveManualFile = Boolean(activeMap['1a'] || activeMap['2a']);
                  return (
                    <div className="pt-3 border-t border-slate-100">
                      <div className={`p-3 rounded-lg border space-y-2 ${hasActiveManualFile ? 'bg-blue-50/60 border-blue-200' : 'bg-slate-50 border-slate-200'}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                            <FileText className="w-3.5 h-3.5 text-[#0F4C81]" />
                            <span>Tệp chỉnh sửa Giảng viên đã tải lên từ máy:</span>
                          </div>
                          {hasActiveManualFile && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-blue-100 text-[#0F4C81] border border-blue-200">
                              Đang dùng làm bản chính để duyệt &amp; xuất PDF
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {fd._uploadedRevisionFiles.map(
                            (rf: any, idx: number) => {
                              const lowerUrl = String(rf.url || '').toLowerCase();
                              const docxUrl = rf.docxUrl || (lowerUrl.endsWith('.docx') ? rf.url : null);
                              const baseName = String(rf.name || `${currentDossier.code}_chinh_sua`).replace(/\.(docx|pdf)$/i, '');
                              const pdfName = `${baseName}.pdf`;
                              const busy = revisionPdfBusyUrl === rf.url;
                              return (
                                <div
                                  key={`${rf.url}-${idx}`}
                                  className="inline-flex flex-wrap items-center gap-1 bg-white border border-blue-200 rounded-lg p-1"
                                >
                                  <span className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-semibold text-slate-800">
                                    <FileText className="w-3.5 h-3.5 text-[#0F4C81] shrink-0" />
                                    <span className="max-w-[220px] truncate" title={rf.name}>{rf.name}</span>
                                    {rf.version && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                        v{rf.version}
                                      </span>
                                    )}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={async () => {
                                      try {
                                        setRevisionPdfBusyUrl(rf.url);
                                        setPreviewUploadedFile({ name: pdfName, url: '', isLoading: true });
                                        const blob = await fetchRevisionFilePdfBlob(currentDossier.id, rf.url);
                                        setPreviewUploadedFile({
                                          name: pdfName,
                                          url: '',
                                          blobUrl: URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })),
                                          isImage: false,
                                          isLoading: false,
                                        });
                                      } catch (err: any) {
                                        setPreviewUploadedFile(null);
                                        showToast(err?.message || 'Không thể mở bản PDF.', 'error');
                                      } finally {
                                        setRevisionPdfBusyUrl(null);
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#0F4C81] bg-blue-50 hover:bg-blue-100 rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                                    title="Xem trực tiếp bản PDF"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Xem</span>
                                  </button>
                                  {docxUrl && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        try {
                                          await downloadProtectedUpload(docxUrl, `${baseName}.docx`);
                                        } catch (err: any) {
                                          showToast(err?.message || 'Không thể tải tệp Word.', 'error');
                                        }
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-md transition-colors cursor-pointer"
                                      title="Tải bản Word (.docx)"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                      <span>Word</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={async () => {
                                      try {
                                        setRevisionPdfBusyUrl(rf.url);
                                        const blob = await fetchRevisionFilePdfBlob(currentDossier.id, rf.url);
                                        const href = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
                                        const a = document.createElement('a');
                                        a.href = href;
                                        a.download = pdfName;
                                        document.body.appendChild(a);
                                        a.click();
                                        document.body.removeChild(a);
                                        setTimeout(() => URL.revokeObjectURL(href), 5000);
                                      } catch (err: any) {
                                        showToast(err?.message || 'Không thể tải bản PDF.', 'error');
                                      } finally {
                                        setRevisionPdfBusyUrl(null);
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                                    title="Tải bản PDF"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    <span>{busy ? 'Đang xử lý...' : 'PDF'}</span>
                                  </button>
                                </div>
                              );
                            }
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}
            </div>
          );
        })()}
      </div>

      {/* =====================================================================
          2. KHU VỰC THAO TÁC NGHIỆP VỤ (ĐẶT NGAY TRÊN BẢN XEM TRƯỚC ĐỂ THAO TÁC TỨC THÌ)
      ===================================================================== */}
      {canReview && !isReturnedForRevision && normalizedStatus !== 'SIGNED_ARCHIVED' && (
        <SignatureConfigPanel
          dossier={currentDossier}
          onSaveConfig={handleSaveSignatureConfig}
        />
      )}

      {/* TRƯỜNG HỢP 1: GIẢNG VIÊN / CHỦ HỒ SƠ */}
      {showLecturerWorkspace && !isReturnedForRevision && (
        <div className="bg-white rounded-lg border border-slate-200 p-5 shadow-2xs space-y-4">
          <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2.5">
            Tiến trình &amp; Thao tác hồ sơ
          </h2>

          {/* Bước 1: Đã gửi / Chờ duyệt */}
          {normalizedStatus === 'SUBMITTED' && (
            <div className="p-4 rounded-lg bg-blue-50 border border-blue-200 space-y-1.5">
              <div className="flex items-center gap-2 text-[#0F4C81] font-bold text-xs">
                <Clock className="w-4 h-4 text-[#0F4C81] shrink-0" />
                <span>Đang chờ Phòng KH&amp;CN kiểm tra &amp; duyệt thể thức</span>
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">
                Khi hồ sơ được duyệt hợp lệ, hệ thống sẽ gửi thông báo qua email và mở khóa mục tải tệp PDF / nộp bản ký phòng ban ngay tại đây.
              </p>
            </div>
          )}

          {/* Bước 2: Đã hợp lệ -> Tải PDF chuẩn & Upload lại sau khi ký */}
          {normalizedStatus === 'VALIDATED' && (
            <div className="space-y-4">
              {isReturnedForSignedReupload(currentDossier) && (
                <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1">
                  <div className="font-bold flex items-center gap-1.5 text-rose-800">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>Trả về yêu cầu tải lại bản ký phòng ban &amp; minh chứng</span>
                  </div>
                  {getReturnedSignedReuploadNote(currentDossier) && (
                    <p className="whitespace-pre-line pl-5.5 text-rose-800">
                      {getReturnedSignedReuploadNote(currentDossier)}
                    </p>
                  )}
                </div>
              )}

              {isDynamic ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      generateAndDownloadPdf(
                        previewDossierForTab as any,
                        effectiveTemplate,
                        `${currentDossier.code}_v${currentVersion}.pdf`
                      )
                    }
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md shadow-xs transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>1. Tải PDF chuẩn để trình ký ({effectiveTemplate.code})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => generateAndDownloadDocx(previewDossierForTab as any, effectiveTemplate)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
                  >
                    <FileText className="w-4 h-4 text-[#0F4C81]" />
                    <span>
                      {effectiveTemplate.bundleFiles && effectiveTemplate.bundleFiles.length > 1
                        ? `Tải bộ Word (${effectiveTemplate.bundleFiles.length} tệp)`
                        : 'Tải bản Word (.docx)'}
                    </span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      generateAndDownloadPdf(
                        {
                          ...currentDossier,
                          formData: {
                            ...(currentDossier.formData || {}),
                            ...((currentDossier as any).formData1a || {}),
                          },
                          templateId: template1a.id,
                          templateCode: template1a.code,
                        } as any,
                        template1a,
                        `${currentDossier.code}_Mau_${proposalKey}_v${currentVersion}.pdf`
                      )
                    }
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md shadow-xs transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>1a. Tải PDF Tờ trình (Mẫu {proposalKey})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      generateAndDownloadPdf(
                        {
                          ...currentDossier,
                          formData: {
                            ...(currentDossier.formData || {}),
                            ...((currentDossier as any).formData2a || {}),
                          },
                          templateId: template2a.id,
                          templateCode: template2a.code,
                        } as any,
                        template2a,
                        `${currentDossier.code}_Mau_${planKey}_v${currentVersion}.pdf`
                      )
                    }
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-[#0F4C81] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>2a. Tải PDF Kế hoạch (Mẫu {planKey})</span>
                  </button>
                </div>
              )}

              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3">
                <div className="text-xs font-bold text-slate-900">
                  2. Nộp lại bản đã ký phòng ban &amp; minh chứng
                </div>
                <p className="text-[11px] text-slate-600">
                  Tải lên tệp PDF đã có chữ ký các phòng ban kèm ảnh/PDF minh chứng:
                </p>

                <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 hover:border-[#0F4C81] bg-white rounded-lg p-4 text-center cursor-pointer transition-colors">
                  <Upload className="w-5 h-5 text-[#0F4C81] mb-1" />
                  <span className="text-xs font-semibold text-slate-800">
                    Bấm chọn tệp PDF đã ký + Minh chứng
                  </span>
                  <span className="text-[11px] text-slate-500 mt-0.5">
                    Tổng dung lượng các tệp gửi lên tối đa 1 GB
                    {evidenceList.length > 0 && (
                      <>
                        {' '}• Đã chọn:{' '}
                        <strong className="text-[#0F4C81]">
                          {formatUploadSize(
                            evidenceList.reduce(
                              (sum, item) => sum + Number(item.byteSize || item.file?.size || 0),
                              0
                            )
                          )}{' '}
                          / 1 GB
                        </strong>
                      </>
                    )}
                  </span>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.jpg,.jpeg,.png,.webp"
                    onChange={handleSelectSignedAndEvidenceFiles}
                    className="hidden"
                  />
                </label>

                {evidenceList.length > 0 && (
                  <div className="space-y-1.5">
                    {evidenceList.map((item, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 bg-white px-3 py-2 rounded-md border border-slate-200 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => handlePreviewUploadedFile(item)}
                          className="truncate text-slate-800 hover:text-[#0F4C81] font-medium flex items-center gap-1.5 cursor-pointer text-left"
                          title="Nhấn để xem trước tệp"
                        >
                          <Paperclip className="w-3.5 h-3.5 text-[#0F4C81] shrink-0" />
                          <span className="truncate">{item.name}</span>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handlePreviewUploadedFile(item)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#0F4C81] bg-blue-50 hover:bg-blue-100 rounded transition-colors cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Xem</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setEvidenceList((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="text-rose-500 hover:text-rose-700 p-1 cursor-pointer"
                            title="Xóa tệp"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  disabled={isUploadingSign}
                  onClick={handleSubmitSignedUpload}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{isUploadingSign ? 'Đang gửi...' : 'Gửi bản ký phòng ban'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Bước 3 & 4: Chờ duyệt / Chờ ký Hiệu trưởng */}
          {(normalizedStatus === 'PENDING_SIGNED_REVIEW' ||
            normalizedStatus === 'WAITING_RECTOR_SIGNATURE') && (
              <div className="space-y-3">
                <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-1.5">
                  <div className="text-xs font-bold text-amber-900">
                    {normalizedStatus === 'WAITING_RECTOR_SIGNATURE'
                      ? 'Đang chờ ký Hiệu trưởng'
                      : 'Đã nộp bản ký phòng ban • Chờ Phòng KH&CN kiểm tra'}
                  </div>
                  <p className="text-xs text-amber-800">
                    Ngay khi có chữ ký Hiệu trưởng, hệ thống sẽ gửi email kèm bản PDF hoàn tất cho Thầy/Cô.
                  </p>
                </div>

                {uploadedDepartmentFiles.length > 0 && (
                  <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                    <div className="text-xs font-bold text-slate-800">
                      Tệp bản ký phòng ban &amp; minh chứng đã nộp:
                    </div>
                    <div className="space-y-2">
                      {uploadedDepartmentFiles.map((f: any, i: number) => (
                        <div
                          key={i}
                          className="text-xs bg-white border border-slate-200 hover:border-blue-300 rounded-md px-3.5 py-2.5 text-slate-800 flex items-center justify-between gap-3 transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => handlePreviewUploadedFile(f)}
                            className="flex items-center gap-2 min-w-0 text-left hover:text-[#0F4C81] font-medium cursor-pointer"
                          >
                            <Paperclip className="w-3.5 h-3.5 text-[#0F4C81] shrink-0" />
                            <span className="truncate">{f.name}</span>
                            {f.size && (
                              <span className="text-[10.5px] text-slate-400 font-mono shrink-0">
                                ({f.size})
                              </span>
                            )}
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handlePreviewUploadedFile(f)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#0F4C81] bg-blue-50 hover:bg-blue-100 border border-blue-200/80 rounded transition-colors cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Xem tệp</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadUploadedFile(f)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Tải về</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

          {/* Bước 5: Đã ký và lưu trữ */}
          {normalizedStatus === 'SIGNED_ARCHIVED' && (() => {
            const finalMap = (currentDossier.formData || (currentDossier as any).form_data)?._finalSignedFiles || {};
            const final1a = finalMap['1a'] || null;
            const final2a = finalMap['2a'] || null;
            const download1a = async () => {
              const fileName = `${currentDossier.code}_Mau_${proposalKey}_Da_Ky_Luu_Tru.pdf`;
              if (final1a?.url) {
                try {
                  await downloadProtectedUpload(final1a.url, final1a.name || fileName);
                  return;
                } catch { }
              }
              await generateAndDownloadPdf(
                {
                  ...currentDossier,
                  formData: { ...(currentDossier.formData || {}), ...((currentDossier as any).formData1a || {}) },
                  templateId: template1a.id,
                  templateCode: template1a.code,
                } as any,
                template1a,
                fileName
              );
            };
            const download2a = async () => {
              const fileName = `${currentDossier.code}_Mau_${planKey}_Da_Ky_Luu_Tru.pdf`;
              if (final2a?.url) {
                try {
                  await downloadProtectedUpload(final2a.url, final2a.name || fileName);
                  return;
                } catch { }
              }
              await generateAndDownloadPdf(
                {
                  ...currentDossier,
                  formData: { ...(currentDossier.formData || {}), ...((currentDossier as any).formData2a || {}) },
                  templateId: template2a.id,
                  templateCode: template2a.code,
                } as any,
                template2a,
                fileName
              );
            };
            return (
              <div className="space-y-3">
                <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
                  Hồ sơ đã được Hiệu trưởng ký duyệt hoàn tất và lưu trữ.
                </div>
                {isDynamic ? (
                  <button
                    type="button"
                    onClick={() =>
                      final1a?.url
                        ? downloadProtectedUpload(final1a.url, final1a.name || `${currentDossier.code}_Da_Ky_Luu_Tru.pdf`)
                        : generateAndDownloadPdf(
                          previewDossierForTab as any,
                          effectiveTemplate,
                          `${currentDossier.code}_Da_Ky_Luu_Tru.pdf`
                        )
                    }
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md shadow-xs transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Tải PDF Đã ký &amp; Lưu trữ</span>
                  </button>
                ) : (
                  <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800">
                        Bộ 2 tệp PDF đã ký Hiệu trưởng &amp; lưu trữ:
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await download1a();
                          setTimeout(() => { void download2a(); }, 350);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Tải cả 2 tệp</span>
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="bg-white border border-emerald-200 rounded-md p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-emerald-900">1. Tờ trình (Mẫu {proposalKey})</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {final1a?.name || `${currentDossier.code}_Mau_${proposalKey}_Da_Ky_Luu_Tru.pdf`}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {final1a?.url && (
                            <button
                              type="button"
                              onClick={() => handlePreviewUploadedFile({ name: final1a.name || `Mau_${proposalKey}.pdf`, url: final1a.url })}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#0F4C81] bg-blue-50 hover:bg-blue-100 rounded cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Xem</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={download1a}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Tải PDF</span>
                          </button>
                        </div>
                      </div>

                      <div className="bg-white border border-emerald-200 rounded-md p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-emerald-900">2. Kế hoạch (Mẫu {planKey})</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {final2a?.name || `${currentDossier.code}_Mau_${planKey}_Da_Ky_Luu_Tru.pdf`}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {final2a?.url && (
                            <button
                              type="button"
                              onClick={() => handlePreviewUploadedFile({ name: final2a.name || `Mau_${planKey}.pdf`, url: final2a.url })}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#0F4C81] bg-blue-50 hover:bg-blue-100 rounded cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Xem</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={download2a}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Tải PDF</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* TRƯỜNG HỢP 2: CÁN BỘ THẨM ĐỊNH / VĂN THƯ / BAN GIÁM HIỆU (6-ROLE SoD) */}
      {isStaffWorkspace && (
        <div className="bg-white rounded-lg border border-slate-200 p-5 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <h2 className="text-sm font-bold text-slate-900">
              Xét duyệt &amp; Trình ký Hồ sơ
            </h2>

            {isReturnedForRevision && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                <Clock className="w-3.5 h-3.5 text-amber-600" />
                <span>Chờ Giảng viên nộp lại bản v{currentVersion + 1}</span>
              </span>
            )}
          </div>

          {isReturnedForRevision && (
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
              {isDynamic ? (
                <span className="text-amber-800 font-semibold">
                  Đã gửi yêu cầu chỉnh sửa • Đang chờ Giảng viên cập nhật và nộp lại.
                </span>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium ${(status1a as string) === 'RETURNED' || ((status1a as string) !== 'RETURNED' && (status2a as string) !== 'RETURNED')
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-white text-slate-600 border-slate-200'
                      }`}
                  >
                    <strong>Mẫu {proposalKey}:</strong>{' '}
                    {(status1a as string) === 'RETURNED' || ((status1a as string) !== 'RETURNED' && (status2a as string) !== 'RETURNED')
                      ? 'Đã trả về yêu cầu sửa'
                      : `Khóa chỉ xem (${status1a === 'APPROVED' ? 'Đã duyệt' : 'Chưa duyệt'})`}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium ${(status2a as string) === 'RETURNED' || ((status1a as string) !== 'RETURNED' && (status2a as string) !== 'RETURNED')
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-white text-slate-600 border-slate-200'
                      }`}
                  >
                    <strong>Mẫu {planKey}:</strong>{' '}
                    {(status2a as string) === 'RETURNED' || ((status1a as string) !== 'RETURNED' && (status2a as string) !== 'RETURNED')
                      ? 'Đã trả về yêu cầu sửa'
                      : `Khóa chỉ xem (${status2a === 'APPROVED' ? 'Đã duyệt' : 'Chưa duyệt'})`}
                  </span>
                </div>
              )}
              <span className="text-slate-500">
                Tự động mở lại xét duyệt khi Giảng viên gửi bản <strong>v{currentVersion + 1}</strong>
              </span>
            </div>
          )}

          {/* Khi đơn ở SUBMITTED — Chỉ Chuyên viên KH&CN (canReview) được duyệt/trả về */}
          {normalizedStatus === 'SUBMITTED' && canReview && (
            <div className="space-y-4">
              {!isDynamic && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Nhánh A: File 1a */}
                  <div className="flex items-center justify-between gap-2 p-3.5 rounded-lg bg-slate-50/70 border border-slate-200 text-xs">
                    <div>
                      <div className="font-bold text-slate-900">Biểu mẫu {proposalKey} (Tờ trình)</div>
                      <div className="text-[11px] mt-0.5">
                        {status1a === 'APPROVED' ? (
                          <span className="text-emerald-700 font-semibold">✓ Đã duyệt {status2a !== 'APPROVED' && `(Chờ Mẫu ${planKey})`}</span>
                        ) : (
                          <span className="text-slate-500">Chờ kiểm tra thể thức</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isProcessingPrecheck}
                        onClick={() => {
                          setReturnTarget('1a');
                          setShowRevisionBox(true);
                        }}
                        className="px-2.5 py-1.5 text-xs font-semibold text-amber-700 bg-white hover:bg-amber-50 border border-amber-200 rounded-md transition-colors cursor-pointer"
                      >
                        Trả về {proposalKey}
                      </button>
                      {status1a === 'APPROVED' ? (
                        <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1.5 rounded-md border border-emerald-200">
                          Đã duyệt
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={isProcessingPrecheck}
                          onClick={handleApprove1a}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md transition-colors cursor-pointer"
                        >
                          Duyệt {proposalKey}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Nhánh B: File 2a */}
                  <div className="flex items-center justify-between gap-2 p-3.5 rounded-lg bg-slate-50/70 border border-slate-200 text-xs">
                    <div>
                      <div className="font-bold text-slate-900">Biểu mẫu {planKey} (Kế hoạch)</div>
                      <div className="text-[11px] mt-0.5">
                        {status2a === 'APPROVED' ? (
                          <span className="text-emerald-700 font-semibold">✓ Đã duyệt {status1a !== 'APPROVED' && `(Chờ Mẫu ${proposalKey})`}</span>
                        ) : (
                          <span className="text-slate-500">Chờ kiểm tra thể thức</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isProcessingPrecheck}
                        onClick={() => {
                          setReturnTarget('2a');
                          setShowRevisionBox(true);
                        }}
                        className="px-2.5 py-1.5 text-xs font-semibold text-amber-700 bg-white hover:bg-amber-50 border border-amber-200 rounded-md transition-colors cursor-pointer"
                      >
                        Trả về {planKey}
                      </button>
                      {status2a === 'APPROVED' ? (
                        <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1.5 rounded-md border border-emerald-200">
                          Đã duyệt
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={isProcessingPrecheck}
                          onClick={handleApprove2a}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md transition-colors cursor-pointer"
                        >
                          Duyệt {planKey}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Hàng nút thao tác duyệt & trả về */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={isProcessingPrecheck}
                  onClick={handleApproveBoth}
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md shadow-2xs transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {isProcessingPrecheck
                      ? 'Đang duyệt...'
                      : isDynamic
                        ? 'Duyệt thể thức hồ sơ'
                        : `Duyệt cả bộ hồ sơ (${proposalKey} & ${planKey})`}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowRevisionBox(!showRevisionBox)}
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-amber-700 bg-amber-50 hover:bg-amber-100/80 border border-amber-200 rounded-md transition-colors cursor-pointer"
                >
                  <FileEdit className="w-4 h-4" />
                  <span>Yêu cầu chỉnh sửa (Trả về)</span>
                </button>
              </div>

              {showRevisionBox && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3.5">
                  {!isDynamic && (
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        Chọn tệp yêu cầu chỉnh sửa (tệp không bị trả về sẽ giữ nguyên ở chế độ Chỉ xem):
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => setReturnTarget('1a')}
                          className={`px-3 py-2 rounded-md text-xs font-semibold border text-left transition-all cursor-pointer ${returnTarget === '1a'
                            ? 'bg-amber-50 border-amber-400 text-amber-900 shadow-2xs'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                            }`}
                        >
                          <div>Trả về Tệp {proposalKey} (Tờ trình)</div>
                          <div className="text-[10px] font-normal text-slate-500 mt-0.5">
                            Tệp {planKey} giữ nguyên (Chỉ xem)
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setReturnTarget('2a')}
                          className={`px-3 py-2 rounded-md text-xs font-semibold border text-left transition-all cursor-pointer ${returnTarget === '2a'
                            ? 'bg-amber-50 border-amber-400 text-amber-900 shadow-2xs'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                            }`}
                        >
                          <div>Trả về Tệp {planKey} (Kế hoạch)</div>
                          <div className="text-[10px] font-normal text-slate-500 mt-0.5">
                            Tệp {proposalKey} giữ nguyên (Chỉ xem)
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setReturnTarget('both')}
                          className={`px-3 py-2 rounded-md text-xs font-semibold border text-left transition-all cursor-pointer ${returnTarget === 'both'
                            ? 'bg-amber-50 border-amber-400 text-amber-900 shadow-2xs'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                            }`}
                        >
                          <div>Trả về cả 2 tệp ({proposalKey} &amp; {planKey})</div>
                          <div className="text-[10px] font-normal text-slate-500 mt-0.5">
                            Mở khóa sửa cả 2 tệp
                          </div>
                        </button>
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Nội dung góp ý chỉnh sửa gửi cho Giảng viên:
                    </label>
                    <textarea
                      rows={3}
                      value={revisionNoteInput}
                      onChange={(e) => setRevisionNoteInput(e.target.value)}
                      placeholder="Nhập nội dung cần Thầy/Cô chỉnh sửa..."
                      className="w-full px-3.5 py-2.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500 text-slate-900"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowRevisionBox(false)}
                      className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-800 bg-white border border-slate-200 rounded-md transition-colors cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      disabled={isProcessingPrecheck}
                      onClick={() => handleAdminAction(false)}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-md shadow-2xs transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {isDynamic
                          ? 'Gửi yêu cầu chỉnh sửa'
                          : `Gửi yêu cầu trả về ${returnTarget === '1a'
                            ? `Tệp ${proposalKey}`
                            : returnTarget === '2a'
                              ? `Tệp ${planKey}`
                              : 'cả 2 tệp'
                          }`}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Khi đơn ở SUBMITTED nhưng người xem là CLERK / RECTOR */}
          {normalizedStatus === 'SUBMITTED' && !canReview && (
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
              Hồ sơ đang ở bước thẩm định thể thức của Phòng KH&amp;CN.
            </div>
          )}

          {/* Khi đơn ở VALIDATED */}
          {normalizedStatus === 'VALIDATED' &&
            (isReturnedForSignedReupload(currentDossier) ? (
              <div className="p-4 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1.5">
                <div className="font-bold flex items-center gap-1.5 text-rose-800">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>Đã trả về yêu cầu tải lại bản ký phòng ban &amp; minh chứng</span>
                </div>
                {getReturnedSignedReuploadNote(currentDossier) && (
                  <p className="whitespace-pre-line text-rose-800">
                    {getReturnedSignedReuploadNote(currentDossier)}
                  </p>
                )}
                <p className="text-rose-700">
                  Đang chờ Thầy/Cô tải lại bản ký phòng ban và minh chứng lên hệ thống.
                </p>
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-sky-50 border border-sky-200 text-xs text-sky-900 space-y-1">
                <div className="font-bold">Đã duyệt thể thức &amp; gửi PDF chuẩn</div>
                <p>Đang chờ Thầy/Cô xin chữ ký phòng ban và nộp lại bản ký lên hệ thống.</p>
              </div>
            ))}

          {/* Hiển thị tệp đã ký phòng ban của Thầy/Cô */}
          {uploadedDepartmentFiles.length > 0 && (
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="text-sm font-bold text-slate-800">
                  Tệp ký phòng ban &amp; minh chứng đã nộp ({uploadedDepartmentFiles.length} tệp):
                </div>
                <span className="text-xs text-slate-500">
                  Nhấn vào tên tệp hoặc nút Xem tệp để kiểm tra trực tiếp
                </span>
              </div>
              <div className="space-y-2">
                {uploadedDepartmentFiles.map((f: any, i: number) => (
                  <div
                    key={i}
                    className="text-xs bg-white border border-slate-200 hover:border-blue-300 rounded-md px-3.5 py-2.5 text-slate-800 flex items-center justify-between gap-3 transition-colors shadow-2xs"
                  >
                    <button
                      type="button"
                      onClick={() => handlePreviewUploadedFile(f)}
                      className="flex items-center gap-2 min-w-0 text-left hover:text-[#0F4C81] font-medium cursor-pointer"
                      title="Nhấn để mở xem trực tiếp nội dung tệp"
                    >
                      <Paperclip className="w-3.5 h-3.5 text-[#0F4C81] shrink-0" />
                      <span className="truncate">{f.name}</span>
                      {f.size && (
                        <span className="text-[10.5px] text-slate-400 font-mono shrink-0">
                          ({f.size})
                        </span>
                      )}
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handlePreviewUploadedFile(f)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#0F4C81] bg-blue-50 hover:bg-blue-100 border border-blue-200/80 rounded transition-colors cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Xem tệp</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadUploadedFile(f)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Tải về</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Khi đơn ở PENDING_SIGNED_REVIEW — Chuyên viên KH&CN kiểm tra bản ký phòng ban */}
          {normalizedStatus === 'PENDING_SIGNED_REVIEW' && canReview && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={isMovingToRector || isReturningToUpload}
                  onClick={handleMoveToRectorSignature}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <FileSignature className="w-4 h-4" />
                  <span>
                    {isMovingToRector ? 'Đang chuyển...' : 'Chuyển sang Chờ ký Hiệu trưởng'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isReturningToUpload || isMovingToRector}
                  onClick={() => setShowReturnUploadBox((v) => !v)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Trả về tải lại minh chứng</span>
                </button>
              </div>

              {showReturnUploadBox && (
                <div className="p-3.5 rounded-lg bg-rose-50/60 border border-rose-200 space-y-2.5">
                  <label className="block text-xs font-semibold text-rose-900">
                    Lý do / ghi chú để Giảng viên tải lại bản ký phòng ban &amp; minh chứng:
                  </label>
                  <textarea
                    rows={2}
                    value={returnUploadNote}
                    onChange={(e) => setReturnUploadNote(e.target.value)}
                    placeholder="Ví dụ: Thiếu chữ ký Phòng TCKT hoặc ảnh minh chứng bị mờ..."
                    className="w-full px-3 py-2 text-xs bg-white border border-rose-300 rounded-md focus:outline-none focus:border-rose-500"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowReturnUploadBox(false)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      disabled={isReturningToUpload}
                      onClick={handleReturnToUploadStep}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md disabled:opacity-50 cursor-pointer"
                    >
                      {isReturningToUpload ? 'Đang trả về...' : 'Xác nhận trả về'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Chỉ hiển thị xác nhận ký & lưu trữ khi hồ sơ đã chuyển sang WAITING_RECTOR_SIGNATURE (Chờ ký Hiệu trưởng) */}
          {normalizedStatus === 'WAITING_RECTOR_SIGNATURE' && canClerical && (
            <div className="pt-3 border-t border-slate-100 space-y-3">
              <div className="text-xs text-slate-600">
                Xác nhận hoàn tất ký ban hành &amp; lưu trữ hồ sơ (đính kèm bản PDF đã ký Hiệu trưởng).
              </div>
              {isDynamic ? (
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                  <div className="space-y-1 flex-1">
                    <label className="block text-[11px] font-semibold text-slate-700">
                      PDF đã ký Hiệu trưởng cuối cùng (tùy chọn)
                    </label>
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        if (f && f.size > MAX_TOTAL_UPLOAD_BYTES) {
                          showToast(`Tệp "${f.name}" vượt quá giới hạn dung lượng 1 GB.`, 'error');
                          e.target.value = '';
                          return;
                        }
                        setFinalSignedPdfFile(f);
                      }}
                      className="w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-slate-100 file:text-slate-700 hover:file:bg-slate-200 cursor-pointer"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={isCompletingSign}
                    onClick={handleConfirmSignedAndArchive}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md shadow-xs transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <Award className="w-4 h-4" />
                    <span>
                      {isCompletingSign ? 'Đang hoàn tất...' : 'Xác nhận Đã ký & Lưu trữ'}
                    </span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                      <label className="block text-xs font-bold text-slate-800">
                        1. PDF Tờ trình đã ký (Mẫu {proposalKey})
                      </label>
                      <input
                        type="file"
                        accept="application/pdf,.pdf"
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          const otherSize = Number(finalSignedPdfFile2a?.size || 0);
                          if (f && f.size + otherSize > MAX_TOTAL_UPLOAD_BYTES) {
                            showToast('Tổng dung lượng 2 tệp gửi lên vượt quá giới hạn 1 GB.', 'error');
                            e.target.value = '';
                            return;
                          }
                          setFinalSignedPdfFile(f);
                        }}
                        className="w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-white file:text-[#0F4C81] file:border file:border-slate-300 hover:file:bg-blue-50 cursor-pointer"
                      />
                      {finalSignedPdfFile && (
                        <div className="text-[11px] text-emerald-700 font-medium truncate">
                          ✓ {finalSignedPdfFile.name} ({formatUploadSize(finalSignedPdfFile.size)})
                        </div>
                      )}
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                      <label className="block text-xs font-bold text-slate-800">
                        2. PDF Kế hoạch đã ký (Mẫu {planKey})
                      </label>
                      <input
                        type="file"
                        accept="application/pdf,.pdf"
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          const otherSize = Number(finalSignedPdfFile?.size || 0);
                          if (f && f.size + otherSize > MAX_TOTAL_UPLOAD_BYTES) {
                            showToast('Tổng dung lượng 2 tệp gửi lên vượt quá giới hạn 1 GB.', 'error');
                            e.target.value = '';
                            return;
                          }
                          setFinalSignedPdfFile2a(f);
                        }}
                        className="w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-white file:text-[#0F4C81] file:border file:border-slate-300 hover:file:bg-blue-50 cursor-pointer"
                      />
                      {finalSignedPdfFile2a && (
                        <div className="text-[11px] text-emerald-700 font-medium truncate">
                          ✓ {finalSignedPdfFile2a.name} ({formatUploadSize(finalSignedPdfFile2a.size)})
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={isCompletingSign}
                      onClick={handleConfirmSignedAndArchive}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md shadow-xs transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      <Award className="w-4 h-4" />
                      <span>
                        {isCompletingSign ? 'Đang hoàn tất...' : 'Xác nhận Đã ký & Lưu trữ'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Khi đơn đã SIGNED_ARCHIVED */}
          {normalizedStatus === 'SIGNED_ARCHIVED' && (() => {
            const finalMap = (currentDossier.formData || (currentDossier as any).form_data)?._finalSignedFiles || {};
            const final1a = finalMap['1a'] || null;
            const final2a = finalMap['2a'] || null;
            return (
              <div className="space-y-3">
                <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
                  Hồ sơ đã hoàn tất ký Hiệu trưởng và khóa lưu trữ.
                </div>
                {!isDynamic && (final1a?.url || final2a?.url) ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {final1a?.url && (
                      <div className="bg-white border border-emerald-200 rounded-md p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-emerald-900">1. Tờ trình (Mẫu {proposalKey})</div>
                          <div className="text-[11px] text-slate-500 truncate">{final1a.name}</div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handlePreviewUploadedFile({ name: final1a.name, url: final1a.url })}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#0F4C81] bg-blue-50 hover:bg-blue-100 rounded cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Xem</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadProtectedUpload(final1a.url, final1a.name || `${currentDossier.code}_Mau_${proposalKey}_Da_Ky_Luu_Tru.pdf`)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Tải PDF</span>
                          </button>
                        </div>
                      </div>
                    )}
                    {final2a?.url && (
                      <div className="bg-white border border-emerald-200 rounded-md p-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-emerald-900">2. Kế hoạch (Mẫu {planKey})</div>
                          <div className="text-[11px] text-slate-500 truncate">{final2a.name}</div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handlePreviewUploadedFile({ name: final2a.name, url: final2a.url })}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#0F4C81] bg-blue-50 hover:bg-blue-100 rounded cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Xem</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadProtectedUpload(final2a.url, final2a.name || `${currentDossier.code}_Mau_${planKey}_Da_Ky_Luu_Tru.pdf`)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Tải PDF</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      generateAndDownloadPdf(
                        currentDossier,
                        effectiveTemplate,
                        `${currentDossier.code}_Da_Ky_Luu_Tru.pdf`
                      )
                    }
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Tải tệp PDF đã ký và lưu trữ</span>
                  </button>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* =====================================================================
          3. KHUNG XEM TRƯỚC VĂN BẢN (FULL-WIDTH 1 CỘT DỌC CHUẨN A4)
      ===================================================================== */}
      <div className="bg-white rounded-lg border border-slate-200 shadow-2xs overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-3 flex flex-wrap items-center justify-between gap-3 bg-white">
          {isDynamic ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="font-mono font-bold text-[#0F4C81] bg-blue-50 px-2.5 py-1 rounded border border-blue-200">
                {effectiveTemplate.code}
              </span>
              <span className="font-bold text-slate-900">{effectiveTemplate.title}</span>
            </div>
          ) : (
            <div className="flex items-center bg-slate-100 p-1 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setSelectedPreviewTab('1a')}
                className={`px-3.5 py-1.5 font-semibold rounded-md transition-all cursor-pointer flex items-center gap-1.5 ${selectedPreviewTab === '1a'
                  ? 'bg-white text-[#0F4C81] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                <span>Tờ trình (Mẫu {proposalKey})</span>
                {status1a === 'APPROVED' ? (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-semibold">
                    ✓ Đã duyệt
                  </span>
                ) : status1a === 'RETURNED' ? (
                  <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 text-[10px] font-semibold">
                    Cần sửa
                  </span>
                ) : isReturnedForRevision && status2a === 'RETURNED' ? (
                  <span className="px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-600 text-[10px] font-medium">
                    Chỉ xem
                  </span>
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setSelectedPreviewTab('2a')}
                className={`px-3.5 py-1.5 font-semibold rounded-md transition-all cursor-pointer flex items-center gap-1.5 ${selectedPreviewTab === '2a'
                  ? 'bg-white text-[#0F4C81] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                <span>Kế hoạch (Mẫu {planKey})</span>
                {status2a === 'APPROVED' ? (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-semibold">
                    ✓ Đã duyệt
                  </span>
                ) : status2a === 'RETURNED' ? (
                  <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 text-[10px] font-semibold">
                    Cần sửa
                  </span>
                ) : isReturnedForRevision && status1a === 'RETURNED' ? (
                  <span className="px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-600 text-[10px] font-medium">
                    Chỉ xem
                  </span>
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                )}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setPrintPreviewTab(selectedPreviewTab);
              setShowPrintPreviewModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0F4C81] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors cursor-pointer"
            title="Nhấn để mở xem thử văn bản chuẩn A4"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Xem thử bản in A4</span>
          </button>
        </div>

        {/* Thông báo trạng thái Chỉ xem đối với file không bị trả về */}
        {!isDynamic &&
          isReturnedForRevision &&
          ((selectedPreviewTab === '2a' && status1a === 'RETURNED' && status2a !== 'RETURNED') ||
            (selectedPreviewTab === '1a' && status2a === 'RETURNED' && status1a !== 'RETURNED')) && (
            <div className="px-5 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-600">
              <div className="flex items-center gap-2">
                <Eye className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>
                  Biểu mẫu {selectedPreviewTab} không có yêu cầu chỉnh sửa và đang ở chế độ{' '}
                  <strong className="text-slate-800">Chỉ xem (Khóa chỉnh sửa)</strong>.
                </span>
              </div>
              <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-medium text-slate-600 shrink-0">
                Chỉ xem
              </span>
            </div>
          )}
      </div>


      {/* =====================================================================
          MODAL XEM THỬ BẢN IN (PRINT PREVIEW MODAL A4)
      ===================================================================== */}
      {showPrintPreviewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-6 overflow-y-auto">
          <div className="bg-slate-100 rounded-2xl shadow-2xl border border-slate-300 w-full max-w-5xl my-auto max-h-[92vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-indigo-100 text-indigo-800 flex items-center justify-center">
                  <Printer className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Bản xem thử trước khi in (Print Preview A4)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Mô phỏng bản in thật đã tự động cập nhật theo cấu hình chữ ký &amp; nơi nhận mới nhất
                  </p>
                </div>
              </div>

              {/* Tabs 1a vs 2a & Actions */}
              <div className="flex items-center gap-2">
                {!isDynamic && (
                  <div className="flex items-center bg-slate-100 p-0.5 rounded-lg text-xs">
                    <button
                      type="button"
                      onClick={() => setPrintPreviewTab('1a')}
                      className={`px-3 py-1 font-bold rounded-md transition-all cursor-pointer ${printPreviewTab === '1a'
                        ? 'bg-white text-[#0F4C81] shadow-2xs'
                        : 'text-slate-600'
                        }`}
                    >
                      Tệp {proposalKey}: Tờ trình
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintPreviewTab('2a')}
                      className={`px-3 py-1 font-bold rounded-md transition-all cursor-pointer ${printPreviewTab === '2a'
                        ? 'bg-white text-[#0F4C81] shadow-2xs'
                        : 'text-slate-600'
                        }`}
                    >
                      Tệp {planKey}: Kế hoạch
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() =>
                    generateAndDownloadPdf(
                      isDynamic
                        ? previewDossierForTab
                        : printPreviewTab === '1a'
                          ? { ...currentDossier, formData: (currentDossier as any).formData1a || currentDossier.formData }
                          : { ...currentDossier, formData: (currentDossier as any).formData2a || currentDossier.formData },
                      isDynamic ? effectiveTemplate : printPreviewTab === '1a' ? template1a : template2a,
                      isDynamic
                        ? `${currentDossier.code}_v${currentVersion}_XEM_THU.pdf`
                        : `${currentDossier.code}_v${currentVersion}_XEM_THU_${printPreviewTab.toUpperCase()}.pdf`
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Tải PDF xem thử</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowPrintPreviewModal(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Body: A4 Paper Preview */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-200/70 flex justify-center">
              <div className="w-full max-w-4xl bg-white shadow-xl rounded-lg p-6 sm:p-10 border border-slate-300 min-h-[850px]">
                <WordDocumentPreview
                  allowPdfDownload={false}
                  allowDocxDownload={false}
                  dossier={
                    isDynamic
                      ? previewDossierForTab
                      : {
                        ...currentDossier,
                        formData: {
                          ...(currentDossier.formData || {}),
                          ...(printPreviewTab === '1a'
                            ? ((currentDossier as any).formData1a || {})
                            : ((currentDossier as any).formData2a || {})),
                        },
                        templateId: printPreviewTab === '1a' ? template1a.id : template2a.id,
                        templateCode: printPreviewTab === '1a' ? template1a.code : template2a.code,
                      }
                  }
                  template={isDynamic ? effectiveTemplate : printPreviewTab === '1a' ? template1a : template2a}
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
              <div className="text-slate-600 flex items-center gap-1.5">
                <span className="font-bold text-slate-800">Cơ chế lưu trữ:</span>
                <span>
                  Đang ở chế độ <strong>bản đang soạn</strong>. Khi Phòng KH&amp;CN bấm <em>"Duyệt"</em>, hệ thống sẽ tự động lưu chốt thành <strong>phiên bản chính thức</strong>.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowPrintPreviewModal(false)}
                className="px-4 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                Đóng xem thử
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL LỊCH SỬ PHIÊN BẢN & ĐỐI CHIẾU / ROLLBACK
      ===================================================================== */}
      {showVersionHistoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden space-y-4 p-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-800 flex items-center justify-center">
                  <History className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Lịch sử Phiên bản Hồ sơ ({currentDossier.code})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Đối chiếu các phiên bản đã lưu hoặc khôi phục lại dữ liệu khi cần thiết
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowVersionHistoryModal(false)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Phiên bản hiện tại */}
            <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/60 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-blue-950 flex items-center gap-1.5">
                  <span>Phiên bản đang thao tác: v{currentVersion}</span>
                  {currentDossier.version_type === 'OFFICIAL' || currentDossier.is_official_locked ? (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold border border-emerald-300">
                      Bản cứng chính thức (Đã khóa)
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold border border-amber-300">
                      Bản nháp (Đang sửa đổi lưu đè)
                    </span>
                  )}
                </span>
                <span className="text-[11px] text-blue-700">Mới nhất</span>
              </div>
              <p className="text-xs text-blue-900 leading-relaxed">
                Mọi tùy chỉnh thành phần chữ ký và nơi nhận sẽ được cập nhật trực tiếp vào phiên bản hiện tại.
              </p>
            </div>

            {/* Danh sách các phiên bản đã lưu */}
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500 pt-1">
                Các phiên bản đã lưu trong lịch sử:
              </div>

              {(!currentDossier.versions || currentDossier.versions.length === 0) ? (
                <div className="p-4 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  Chưa có phiên bản lịch sử nào được lưu. Khi Phòng KH&amp;CN xét duyệt hoặc yêu cầu chỉnh sửa, hệ thống sẽ tự động lưu lại bản đối chiếu tại đây.
                </div>
              ) : (
                currentDossier.versions.map((ver: any, idx: number) => (
                  <div
                    key={idx}
                    className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 font-mono">v{ver.versionNumber}</span>
                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold border border-emerald-200">
                          Bản cứng lưu vết
                        </span>
                        <span className="text-slate-400 text-[11px]">
                          • {formatDateTimeVi(ver.createdAt || (ver as any).created_at)}
                        </span>
                      </div>
                      <div className="text-slate-700 font-medium">
                        {ver.changeSummary || 'Chốt bản cứng chính thức'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Người chốt: {ver.editedByName}
                      </div>
                    </div>

                    {canReview && (
                      confirmRollbackVer === ver.versionNumber ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isRollingBack}
                            onClick={() => setConfirmRollbackVer(null)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-md cursor-pointer"
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            disabled={isRollingBack}
                            onClick={() => handleRollbackVersion(ver.versionNumber)}
                            className="px-2.5 py-1 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md cursor-pointer disabled:opacity-50"
                          >
                            {isRollingBack ? 'Đang khôi phục...' : 'Xác nhận'}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isRollingBack}
                          onClick={() => setConfirmRollbackVer(ver.versionNumber)}
                          className="px-3 py-1.5 text-xs font-semibold text-[#0F4C81] hover:text-white bg-blue-50 hover:bg-[#0F4C81] border border-blue-200 rounded-md transition-colors cursor-pointer flex items-center gap-1 shrink-0 shadow-2xs disabled:opacity-50"
                          title="Khôi phục lại dữ liệu của phiên bản này"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Khôi phục bản này</span>
                        </button>
                      )
                    )}
                  </div>
                ))
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowVersionHistoryModal(false)}
                className="px-4 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL XEM TRỰC TIẾP TỆP ĐÍNH KÈM / BẢN KÝ PHÒNG BAN & MINH CHỨNG
      ===================================================================== */}
      {previewUploadedFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-6">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
            {/* Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-white shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-700 border border-blue-200/80 flex items-center justify-center shrink-0">
                  <FileText className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 truncate">
                    {previewUploadedFile.name}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Xem trực tiếp tệp ký phòng ban &amp; minh chứng đã nộp ({currentDossier.code})
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {previewUploadedFile.blobUrl && (
                  <>
                    <a
                      href={previewUploadedFile.blobUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Mở tab mới</span>
                    </a>
                    <a
                      href={previewUploadedFile.blobUrl}
                      download={previewUploadedFile.name}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Tải về</span>
                    </a>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (previewUploadedFile.blobUrl) {
                      URL.revokeObjectURL(previewUploadedFile.blobUrl);
                    }
                    setPreviewUploadedFile(null);
                  }}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-100 transition-colors cursor-pointer"
                  title="Đóng"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 bg-slate-100 p-3 sm:p-5 overflow-auto flex items-center justify-center min-h-[75vh]">
              {previewUploadedFile.isLoading ? (
                <div className="text-xs font-medium text-slate-500 py-12">
                  Đang tải nội dung tệp đính kèm...
                </div>
              ) : previewUploadedFile.blobUrl ? (
                previewUploadedFile.isImage ? (
                  <img
                    src={previewUploadedFile.blobUrl}
                    alt={previewUploadedFile.name}
                    className="max-w-full max-h-[75vh] object-contain rounded-xl shadow-md bg-white"
                  />
                ) : (
                  <iframe
                    src={previewUploadedFile.blobUrl}
                    title={previewUploadedFile.name}
                    className="w-full h-[75vh] rounded-xl border border-slate-200 bg-white shadow-sm"
                  />
                )
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
