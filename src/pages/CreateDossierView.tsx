import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  WordTemplate,
  Dossier,
  UserProfile,
  ActiveNavTab,
} from '../types';
import {
  Check,
  ArrowRight,
  ArrowLeft,
  Save,
  Send,
  AlertCircle,
  ShieldCheck,
  Download,
  Plus,
  Trash2,
  Layers,
  FileText,
  Eye,
  Lock,
  Upload,
  X,
  Edit,
} from 'lucide-react';
import { WordDocumentPreview } from '../components/document/WordDocumentPreview';
import { TimeRangePicker, DocumentNumberInput, DepartmentSelect, LocationSelect } from '../components/common';
import { generateAndDownloadDocx } from '../utils/docxExport';
import { normalizeNFC } from '../utils/textUtils';
import { OFFICIAL_TEMPLATES } from '../constants';
import { isMau2aTemplateOrDossier, getPairedTemplate, getTemplateKey } from '../utils/templateUtils';
import { resubmitDossierWithFiles, MAX_TOTAL_UPLOAD_BYTES, formatUploadSize } from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { useDossiers } from '../contexts/DossierContext';

interface CreateDossierViewProps {
  selectedTemplate: WordTemplate | null;
  templates: WordTemplate[];
  currentUser: UserProfile;
  editingDossier?: Dossier | null;
  onSaveDraft: (dossier: Dossier) => void | Promise<Dossier | void>;
  onSubmitDossier: (dossier: Dossier) => void | Promise<void>;
  onCancel: () => void;
  onNavigate: (tab: ActiveNavTab) => void;
}

export const CreateDossierView: React.FC<CreateDossierViewProps> = ({
  selectedTemplate: initialTemplate,
  templates,
  currentUser,
  editingDossier,
  onSaveDraft,
  onSubmitDossier,
  onCancel,
  onNavigate,
}) => {
  const { showToast } = useToast();
  const { reloadAll } = useDossiers();
  const [revisionEditMode, setRevisionEditMode] = useState<'form' | 'upload'>('form');
  const [revisionUploadFiles, setRevisionUploadFiles] = useState<File[]>([]);
  const [revisionUploadNote, setRevisionUploadNote] = useState('');
  const [isUploadingRevision, setIsUploadingRevision] = useState(false);

  const isReturnedRevisionDossier = Boolean(
    editingDossier &&
    ['RETURNED_FOR_REVISION', 'NEEDS_REVISION'].includes(String(editingDossier.status || '').toUpperCase())
  );

  const safeTemplates = useMemo(() => {
    const list = Array.isArray(templates) && templates.length > 0 ? templates : OFFICIAL_TEMPLATES;
    return list.map((item) => {
      const fallback = OFFICIAL_TEMPLATES.find((t) => t.id === item.id || t.code === item.code);
      const baseFields = item.fields && item.fields.length > 0 ? [...item.fields] : [...(fallback?.fields || [])];
      const key = getTemplateKey(item) || getTemplateKey(fallback);
      const hasField = (name: string) => baseFields.some((f) => (f.name || f.key || f.id) === name);

      if (key && key.startsWith('1')) {
        if (!hasField('proposal_number')) {
          baseFields.push({
            id: `f-${key}-proposal-number`,
            name: 'proposal_number',
            label: 'Số tờ trình',
            type: 'text',
            required: true,
            placeholder: 'Ví dụ: 01/TTr-KY',
            wordPlaceholder: '{{so_to_trinh}}',
            section: 'Thông tin chung & Người trình',
            order: 0.7,
          });
        }
        if (!hasField('document_date')) {
          baseFields.push({
            id: `f-${key}-document-date`,
            name: 'document_date',
            label: 'Ngày tháng năm (biểu ngữ Tờ trình)',
            type: 'date',
            required: true,
            section: 'Thông tin chung & Người trình',
            order: 0.8,
          });
        }
      } else if (key && key.startsWith('2')) {
        if (!hasField('document_date')) {
          baseFields.push({
            id: `f-${key}-document-date`,
            name: 'document_date',
            label: 'Ngày tháng năm (biểu ngữ Kế hoạch)',
            type: 'date',
            required: true,
            section: 'Nội dung kế hoạch chuyển giao',
            order: 6.5,
          });
        }
      }

      return {
        ...fallback,
        ...item,
        fields: baseFields,
        sections: item.sections && item.sections.length > 0 ? item.sections : fallback?.sections || [],
      };
    });
  }, [templates]);

  const template1a = useMemo(() => {
    const paired = getPairedTemplate(editingDossier || initialTemplate, '1');
    return safeTemplates.find((t) => t.id === paired.id) || paired;
  }, [safeTemplates, editingDossier, initialTemplate]);

  const template2a = useMemo(() => {
    const paired = getPairedTemplate(editingDossier || initialTemplate, '2');
    return safeTemplates.find((t) => t.id === paired.id) || paired;
  }, [safeTemplates, editingDossier, initialTemplate]);

  const proposalKey = getTemplateKey(template1a)!;
  const planKey = getTemplateKey(template2a)!;

  const [currentStep, setCurrentStep] = useState<1 | 2 | 3>(1);
  const [previewTab, setPreviewTab] = useState<'1a' | '2a'>('1a');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const sessionIdentityRef = useRef<{ id: string; code: string; persisted: Dossier | null }>({
    id: editingDossier?.id || `hs-${Date.now()}`,
    code: editingDossier?.code || `CGCN-2026-${Math.floor(1000 + Math.random() * 9000)}`,
    persisted: editingDossier || null,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  const todayIsoDate = (() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  })();

  const buildInitialFormData1a = (): Record<string, any> => {
    const defaults: Record<string, any> = {
      full_name: currentUser.name || '',
      department: currentUser.department || '',
      truong_don_vi: '',
      phone: currentUser.phone || '',
      email: currentUser.email || '',
      position: currentUser.title || '',
      ten_de_tai: '',
      proposal_number: '',
      document_date: todayIsoDate,
    };

    const saved = {
      ...((editingDossier as any)?.form_data_1a || {}),
      ...(editingDossier?.formData1a || {}),
      ...((editingDossier as any)?.form_data || {}),
      ...(editingDossier?.formData || {}),
    };
    if (editingDossier?.ten_de_tai) defaults.ten_de_tai = editingDossier.ten_de_tai;
    if (editingDossier?.truong_don_vi && editingDossier.truong_don_vi !== 'PGS.TS. Nguyễn Văn A') {
      defaults.truong_don_vi = editingDossier.truong_don_vi;
    }

    const merged = { ...defaults, ...saved };
    if (merged.truong_don_vi === 'PGS.TS. Nguyễn Văn A') merged.truong_don_vi = '';
    return merged;
  };

  const buildInitialFormData2a = (inheritedFrom1a?: Record<string, any>): Record<string, any> => {
    const defaults: Record<string, any> = {
      full_name: currentUser.name || '',
      department: currentUser.department || '',
      truong_don_vi: '',
      phone: currentUser.phone || '',
      email: currentUser.email || '',
      position: currentUser.title || '',
      document_date: inheritedFrom1a?.document_date || todayIsoDate,
      ds_danh_gia_rui_ro: [],
      ds_kiem_soat_rui_ro: [],
    };

    const saved = {
      ...((editingDossier as any)?.form_data_2a || {}),
      ...(editingDossier?.formData2a || {}),
      ...((editingDossier as any)?.form_data || {}),
      ...(editingDossier?.formData || {}),
    };

    const hasExisting2a =
      Boolean((editingDossier as any)?.form_data_2a && Object.keys((editingDossier as any).form_data_2a).length > 0) ||
      Boolean(editingDossier?.formData2a && Object.keys(editingDossier.formData2a).length > 0);

    const merged = { ...defaults, ...saved };
    if (inheritedFrom1a && !hasExisting2a) {
      if (inheritedFrom1a.ten_de_tai) {
        merged.product_name = inheritedFrom1a.ten_de_tai;
        merged.ten_de_tai = inheritedFrom1a.ten_de_tai;
      }
      if (inheritedFrom1a.truong_don_vi) merged.truong_don_vi = inheritedFrom1a.truong_don_vi;
      if (inheritedFrom1a.department) merged.department = inheritedFrom1a.department;
      if (inheritedFrom1a.full_name) {
        merged.full_name = inheritedFrom1a.full_name;
        merged.authors_group = inheritedFrom1a.full_name;
      }
      if (inheritedFrom1a.phone) merged.phone = inheritedFrom1a.phone;
      if (inheritedFrom1a.email) merged.email = inheritedFrom1a.email;
      if (inheritedFrom1a.position) merged.position = inheritedFrom1a.position;
      if (inheritedFrom1a.transfer_location) merged.transfer_location = inheritedFrom1a.transfer_location;
    }
    if (merged.truong_don_vi === 'PGS.TS. Nguyễn Văn A') merged.truong_don_vi = '';
    return merged;
  };

  const [formData1a, setFormData1a] = useState<Record<string, any>>(() => buildInitialFormData1a());
  const [formData2a, setFormData2a] = useState<Record<string, any>>(() => buildInitialFormData2a(buildInitialFormData1a()));

  // Phân quyền Chỉnh sửa / Chỉ xem cho từng file (1a & 2a) khi hồ sơ bị trả về
  const status1a = editingDossier?.status_1a || 'PENDING';
  const status2a = editingDossier?.status_2a || 'PENDING';
  const rejectedTarget =
    editingDossier?.rejected_target ||
    editingDossier?.rejectedTarget ||
    editingDossier?.target_form ||
    null;
  const is1aReturned = status1a === 'RETURNED' || rejectedTarget === '1a' || rejectedTarget === 'both';
  const is2aReturned = status2a === 'RETURNED' || rejectedTarget === '2a' || rejectedTarget === 'both';
  const isOnly1aRejected = Boolean(
    editingDossier && (rejectedTarget === '1a' || (is1aReturned && !is2aReturned))
  );
  const isOnly2aRejected = Boolean(
    editingDossier && (rejectedTarget === '2a' || (is2aReturned && !is1aReturned))
  );
  const hasPartialReturn = Boolean(editingDossier && (is1aReturned || is2aReturned));

  // Nếu Admin yêu cầu trả về File 1a -> File 2a đã nộp (chưa duyệt hoặc đã duyệt) vẫn ở trạng thái Chỉ xem, không được sửa (và ngược lại)
  const isStep1ReadOnly = Boolean(
    editingDossier &&
    (isOnly2aRejected ||
      (hasPartialReturn && !is1aReturned) ||
      (!hasPartialReturn && status1a === 'APPROVED' && status2a !== 'APPROVED'))
  );
  const isStep2ReadOnly = Boolean(
    editingDossier &&
    (isOnly1aRejected ||
      (hasPartialReturn && !is2aReturned) ||
      (!hasPartialReturn && status2a === 'APPROVED' && status1a !== 'APPROVED'))
  );
  const isCurrentStepReadOnly =
    (currentStep === 1 && isStep1ReadOnly) || (currentStep === 2 && isStep2ReadOnly);

  useEffect(() => {
    if (editingDossier) {
      const f1 = buildInitialFormData1a();
      setFormData1a(f1);
      setFormData2a(buildInitialFormData2a(f1));
      if (isStep1ReadOnly && !isStep2ReadOnly) {
        setCurrentStep(2);
      } else if (!isStep1ReadOnly && isStep2ReadOnly) {
        setCurrentStep(1);
      }
    }
  }, [editingDossier]);

  const template = currentStep === 2 ? template2a : template1a;
  const formData = currentStep === 2 ? formData2a : formData1a;

  const baseRevisionNoteText =
    editingDossier?.review_notes ||
    editingDossier?.revision_reason ||
    editingDossier?.returnReason ||
    editingDossier?.reviewNotes ||
    '';

  const effectiveReason1a =
    editingDossier?.rejection_reason_1a ||
    editingDossier?.rejectionReason1a ||
    baseRevisionNoteText;
  const effectiveReason2a =
    editingDossier?.rejection_reason_2a ||
    editingDossier?.rejectionReason2a ||
    baseRevisionNoteText;

  // Khi lỗi chỉ thuộc về 1a, Bước 2 (2a) tuyệt đối không hiển thị thông báo trả về
  const revisionNoteText =
    currentStep === 1
      ? isStep1ReadOnly
        ? ''
        : effectiveReason1a
      : currentStep === 2
        ? isStep2ReadOnly || isOnly1aRejected
          ? ''
          : effectiveReason2a
        : baseRevisionNoteText;

  const nextVersionNumber = editingDossier
    ? (editingDossier.current_version || editingDossier.currentVersion || 1) + 1
    : 1;

  const handleInputChange = (fieldName: string, value: any) => {
    if (isCurrentStepReadOnly) return;

    if (currentStep === 1) {
      const prevFullName = formData1a.full_name;
      const prevDocDate = formData1a.document_date;
      setFormData1a((prev) => ({
        ...prev,
        [fieldName]: value,
      }));
      if (!isStep2ReadOnly) {
        setFormData2a((prev2) => {
          const next2 = { ...prev2 };
          if (fieldName === 'ten_de_tai') {
            next2.product_name = value;
            next2.ten_de_tai = value;
          } else if (fieldName === 'truong_don_vi') {
            next2.truong_don_vi = value;
          } else if (fieldName === 'department') {
            next2.department = value;
          } else if (fieldName === 'full_name') {
            next2.full_name = value;
            if (!next2.authors_group || next2.authors_group === prevFullName) {
              next2.authors_group = value;
            }
          } else if (fieldName === 'phone') {
            next2.phone = value;
          } else if (fieldName === 'email') {
            next2.email = value;
          } else if (fieldName === 'position') {
            next2.position = value;
          } else if (fieldName === 'transfer_location') {
            next2.transfer_location = value;
          } else if (fieldName === 'document_date') {
            if (!next2.document_date || next2.document_date === prevDocDate) {
              next2.document_date = value;
            }
          }
          return next2;
        });
      }
    } else {
      setFormData2a((prev) => ({
        ...prev,
        [fieldName]: value,
      }));
    }

    if (errors[fieldName]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[fieldName];
        return next;
      });
    }
  };

  const handleCheckboxToggle = (fieldName: string, option: string) => {
    const currentList: string[] = Array.isArray(formData[fieldName]) ? formData[fieldName] : [];
    const nextList = currentList.includes(option)
      ? currentList.filter((item) => item !== option)
      : [...currentList, option];
    handleInputChange(fieldName, nextList);
  };

  const isValidVietnamesePhone = (phoneStr: string): boolean => {
    if (!phoneStr) return true;
    const clean = phoneStr.replace(/[\s.\-()]/g, '');
    return clean.length >= 9 && /^[0-9+]+$/.test(clean);
  };

  const isValidCtumpEmail = (emailStr: string): boolean => {
    if (!emailStr) return true;
    const clean = emailStr.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(clean);
  };

  const validateForm = (stepToCheck: 1 | 2 = currentStep as (1 | 2)): boolean => {
    // Nếu bước này đang ở chế độ Chỉ xem (không được sửa), bỏ qua kiểm tra để cho phép chuyển bước
    if ((stepToCheck === 1 && isStep1ReadOnly) || (stepToCheck === 2 && isStep2ReadOnly)) {
      return true;
    }

    const activeTmpl = stepToCheck === 2 ? template2a : template1a;
    const activeData = stepToCheck === 2 ? formData2a : formData1a;
    const newErrors: Record<string, string> = {};

    if (activeTmpl && activeTmpl.fields) {
      for (const field of activeTmpl.fields) {
        const key = field.name || field.key || field.id;
        const val = activeData[key];

        // Step 1: ten_de_tai là bắt buộc
        if (stepToCheck === 1 && key === 'ten_de_tai') {
          if (!val || String(val).trim() === '') {
            newErrors[key] = 'Tên đề tài nghiên cứu chuyển giao tri thức là trường bắt buộc';
            continue;
          }
        }

        // Bỏ qua trường hội thảo khi không tích chọn hội thảo
        const isWorkshopHidden =
          (activeData.co_hoi_thao === false || activeData.has_workshop === false) &&
          (key.includes('workshop') || field.label.toLowerCase().includes('hội thảo'));
        if (isWorkshopHidden) continue;

        // Bỏ qua trường quản lý rủi ro khi không tích chọn hội thảo
        const isRiskHidden =
          (activeData.co_hoi_thao === false || activeData.has_workshop === false) &&
          (key.includes('rui_ro') ||
            key.includes('risk') ||
            field.label.toLowerCase().includes('rủi ro') ||
            (field.section && field.section.toLowerCase().includes('rủi ro')));
        if (isRiskHidden) continue;

        // Bỏ qua trường kinh phí khi chọn không phát sinh kinh phí
        const isFundingHidden =
          (activeData.co_kinh_phi === false || activeData.has_funding === false) &&
          (key === 'transfer_cost' || key === 'funding_source');
        if (isFundingHidden) continue;

        const isPhone =
          key === 'phone' ||
          field.type === 'tel' ||
          field.id?.includes('phone') ||
          /điện thoại/i.test(field.label);

        const isEmail =
          key === 'email' ||
          field.type === 'email' ||
          field.id?.includes('email') ||
          /email|thư điện tử/i.test(field.label);

        if (field.required) {
          if (val === undefined || val === null || val === '' || (Array.isArray(val) && val.length === 0)) {
            newErrors[key] = `${field.label} là trường bắt buộc`;
          }
        }

        if (isPhone && val && typeof val === 'string' && val.trim() !== '') {
          if (!isValidVietnamesePhone(val)) {
            newErrors[key] = 'Số điện thoại không hợp lệ (Ví dụ: 0912.345.678)';
          }
        }

        if (isEmail && val && typeof val === 'string' && val.trim() !== '') {
          if (!isValidCtumpEmail(val)) {
            newErrors[key] = 'Địa chỉ Email không đúng định dạng';
          }
        }
      }
    }
    setErrors(newErrors);

    const errorKeys = Object.keys(newErrors);
    if (errorKeys.length > 0) {
      const firstKey = errorKeys[0];
      setTimeout(() => {
        const el = document.getElementById(`field-${firstKey}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const input = el.querySelector('input, select, textarea') as HTMLElement;
          if (input) input.focus();
        }
      }, 50);
      return false;
    }
    return true;
  };

  const buildCurrentDossier = (status: Dossier['status']): Dossier => {
    const activeEditing = editingDossier || sessionIdentityRef.current.persisted;
    const code = activeEditing?.code || sessionIdentityRef.current.code;
    const id = activeEditing?.id || sessionIdentityRef.current.id;
    const nowStr = new Date().toISOString();
    const nowReadable = new Date().toLocaleString('vi-VN');
    const prevVer = Number(activeEditing?.current_version || activeEditing?.currentVersion || 1);
    const effectiveVersion = editingDossier ? prevVer + 1 : prevVer || 1;

    // Khi chỉ nộp lại 1a, bảo toàn 100% dữ liệu 2a của phiên bản đã nộp trước đó
    const preservedFormData2a =
      isOnly1aRejected && activeEditing
        ? activeEditing.formData2a || activeEditing.form_data_2a || formData2a
        : formData2a;
    const preservedFormData1a =
      isOnly2aRejected && activeEditing
        ? activeEditing.formData1a || activeEditing.form_data_1a || formData1a
        : formData1a;

    const topicTitle =
      preservedFormData1a.ten_de_tai ||
      preservedFormData2a.product_name ||
      'Hồ sơ chuyển giao tri thức và công nghệ';
    const effectiveTitle = `Bộ hồ sơ kép CGCN: “${topicTitle}” (Mẫu ${proposalKey} & ${planKey})`;

    return {
      ...activeEditing,
      id,
      code,
      title: effectiveTitle,
      ten_de_tai: preservedFormData1a.ten_de_tai || preservedFormData2a.product_name || '',
      truong_don_vi:
        preservedFormData1a.truong_don_vi || preservedFormData2a.truong_don_vi || '',
      templateId: template1a.id,
      templateTitle: template1a.title,
      templateCode: template1a.code,
      createdBy: activeEditing?.createdBy || currentUser,
      assignedManager: {
        name: template1a.manager || 'Phòng KH&CN',
        email: 'khcn@ctump.edu.vn',
        department: 'Phòng Khoa học & Công nghệ',
      },
      createdAt: activeEditing?.createdAt || nowStr,
      submittedAt: nowStr,
      status,
      target_form: isOnly1aRejected ? '1a' : isOnly2aRejected ? '2a' : editingDossier ? 'both' : undefined,
      rejected_target: null,
      rejectedTarget: null,
      rejection_reason_1a: isOnly1aRejected ? null : activeEditing?.rejection_reason_1a || null,
      status_1a:
        isOnly1aRejected || activeEditing?.status_1a === 'RETURNED'
          ? 'PENDING'
          : activeEditing?.status_1a || 'PENDING',
      status_2a: isOnly1aRejected
        ? activeEditing?.status_2a || 'PENDING'
        : activeEditing?.status_2a === 'RETURNED'
          ? 'PENDING'
          : activeEditing?.status_2a || 'PENDING',
      current_version: effectiveVersion,
      currentVersion: effectiveVersion,
      generated_docx_path: `/uploads/docx/${code}-v${effectiveVersion}.docx`,
      generated_pdf_path: `/uploads/pdf/${code}-v${effectiveVersion}.pdf`,
      docx_file_url: `/uploads/docx/${code}-v${effectiveVersion}.docx`,
      formData: { ...preservedFormData2a, ...preservedFormData1a },
      form_data: { ...preservedFormData2a, ...preservedFormData1a },
      formData1a: preservedFormData1a,
      form_data_1a: preservedFormData1a,
      formData2a: preservedFormData2a,
      form_data_2a: preservedFormData2a,
      signature_config: activeEditing?.signature_config || (activeEditing as any)?.signatureConfig || {
        departments: ['Phòng KH&CN', 'Phòng TCKT'],
        rectorRole: 'KT. HIỆU TRƯỞNG / PHÓ HIỆU TRƯỞNG',
        recipients: ['Như kính gửi;', 'Lưu: VT, KHCN.'],
      },
      docxFileName: `${code}_BoHoSoKep_${preservedFormData1a.full_name?.replace(/\s+/g, '') || 'GiangVien'}_v${effectiveVersion}.docx`,
      timeline: [
        ...(activeEditing?.timeline || []),
        {
          id: `tl-${Date.now()}`,
          title: editingDossier
            ? isOnly1aRejected
              ? `Cập nhật và nộp lại Biểu mẫu ${proposalKey} (v${effectiveVersion}) — Giữ nguyên Biểu mẫu ${planKey}`
              : isOnly2aRejected
                ? `Cập nhật và nộp lại Biểu mẫu ${planKey} (v${effectiveVersion}) — Giữ nguyên Biểu mẫu ${proposalKey}`
                : `Chỉnh sửa và nộp lại bộ hồ sơ kép (v${effectiveVersion})`
            : `Hoàn thành và gửi bộ hồ sơ kép trực tuyến (${proposalKey} & ${planKey})`,
          actor: currentUser.name,
          role: currentUser.title,
          timestamp: nowReadable,
          status,
        },
      ],
    };
  };

  const handleSaveDraft = async () => {
    if (isSubmittingRef.current || isSubmitting) return;
    try {
      isSubmittingRef.current = true;
      setIsSubmitting(true);
      const dossier = buildCurrentDossier('SUBMITTED');
      const saved = await onSaveDraft(dossier);
      if (saved && typeof saved === 'object' && 'id' in saved) {
        sessionIdentityRef.current = {
          id: saved.id,
          code: saved.code || sessionIdentityRef.current.code,
          persisted: saved,
        };
      }
      setSaveSuccessMsg('Đã lưu hồ sơ thành công! Bạn có thể xem lại tại mục "Hồ sơ của tôi".');
      setTimeout(() => setSaveSuccessMsg(null), 4000);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Chuyển từ Bước 1 (1a) sang Bước 2 (2a): Đồng bộ ngày tháng năm sang Bước 2 nếu chưa có
  const handleNextStep1To2 = () => {
    if (validateForm(1)) {
      if (!isStep2ReadOnly) {
        setFormData2a((prev2) => ({
          ...prev2,
          document_date: prev2.document_date || formData1a.document_date || todayIsoDate,
        }));
      }
      setCurrentStep(2);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Chuyển từ Bước 2 (2a) sang Bước 3 (Xem trước & Đóng gói): Chỉ kiểm tra hợp lệ và chuyển bước trên UI, KHÔNG gọi API tạo bản ghi thừa
  const handleNextStep2To3 = () => {
    if (validateForm(2)) {
      setCurrentStep(3);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleFinalSubmit = async () => {
    // Chặn tuyệt đối double-click / gọi API song song
    if (isSubmittingRef.current || isSubmitting) return;

    // Khi lỗi chỉ thuộc về Biểu mẫu 1a: Chỉ validate schema của Form 1a, tuyệt đối không trigger validate Form 2a
    if (isOnly1aRejected) {
      if (!validateForm(1)) {
        setCurrentStep(1);
        return;
      }
    } else if (isOnly2aRejected) {
      if (!validateForm(2)) {
        setCurrentStep(2);
        return;
      }
    } else {
      if (!validateForm(1)) {
        setCurrentStep(1);
        return;
      }
      if (!validateForm(2)) {
        setCurrentStep(2);
        return;
      }
    }
    try {
      isSubmittingRef.current = true;
      setIsSubmitting(true);
      const dossier = buildCurrentDossier('SUBMITTED');
      await onSubmitDossier(dossier);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const previewDossier = buildCurrentDossier('SUBMITTED');

  const previewDossier1a: Dossier = {
    ...previewDossier,
    templateId: template1a.id,
    templateTitle: template1a.title,
    templateCode: template1a.code,
    formData: formData1a,
    form_data: formData1a,
  };

  const previewDossier2a: Dossier = {
    ...previewDossier,
    templateId: template2a.id,
    templateTitle: template2a.title,
    templateCode: template2a.code,
    formData: formData2a,
    form_data: formData2a,
  };

  const sections =
    template.sections && template.sections.length > 0
      ? template.sections
      : ['Thông tin người đề nghị', 'Nội dung chi tiết'];

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      {/* Top Breadcrumb & Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={onCancel}
            className="text-xs text-slate-500 hover:text-slate-800 inline-flex items-center gap-1 mb-1 font-medium cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Quay lại</span>
          </button>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            {editingDossier
              ? isOnly1aRejected
                ? `Chỉnh sửa & Nộp lại Tờ trình (${proposalKey}): ${editingDossier.code}`
                : isOnly2aRejected
                  ? `Chỉnh sửa & Nộp lại Kế hoạch (${planKey}): ${editingDossier.code}`
                  : `Chỉnh sửa & Nộp lại hồ sơ: ${editingDossier.code}`
              : 'Lập hồ sơ mới'}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Bộ biểu mẫu: <span className="font-semibold text-slate-800">{template.title}</span> ({template.code})
          </p>
        </div>

        {/* Nút Lưu nháp / Nộp lại trên thanh tiêu đề */}
        <div className="flex items-center gap-2">
          {editingDossier || currentStep === 3 ? (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleFinalSubmit}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {isSubmitting
                  ? 'Đang gửi...'
                  : editingDossier
                    ? isOnly1aRejected
                      ? `Nộp lại biểu mẫu ${proposalKey} (v${nextVersionNumber})`
                      : isOnly2aRejected
                        ? `Nộp lại biểu mẫu ${planKey} (v${nextVersionNumber})`
                        : `Gửi lại hồ sơ (v${nextVersionNumber})`
                    : 'Gửi hồ sơ duyệt'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSaveDraft}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
            >
              <Save className="w-3.5 h-3.5 text-[#0F4C81]" />
              <span>Lưu nháp</span>
            </button>
          )}
        </div>
      </div>

      {saveSuccessMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{saveSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('my_dossiers')}
            className="font-semibold text-emerald-900 hover:underline cursor-pointer"
          >
            Đến Hồ sơ của tôi &rarr;
          </button>
        </div>
      )}

      {/* Thanh 3 bước: Quy trình Hồ sơ Kép (Multi-step Form) */}
      <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-2xs">
        <div className="grid grid-cols-3 gap-2">
          {[
            {
              step: 1,
              label: isStep1ReadOnly ? `1. Xem Tờ trình (${proposalKey})` : `1. Điền Tờ trình (${proposalKey})`,
              sub: 'Tờ trình chuyển giao tri thức',
              readOnly: isStep1ReadOnly,
              returned: is1aReturned,
            },
            {
              step: 2,
              label: isStep2ReadOnly ? `2. Xem Kế hoạch (${planKey})` : `2. Điền Kế hoạch (${planKey})`,
              sub: 'Kế hoạch tổ chức thực hiện',
              readOnly: isStep2ReadOnly,
              returned: is2aReturned,
            },
            {
              step: 3,
              label: '3. Kiểm tra & Gửi duyệt',
              sub: 'Xem trước văn bản & Nộp hồ sơ',
              readOnly: false,
              returned: false,
            },
          ].map((s) => {
            const isCompleted = currentStep > s.step;
            const isCurrent = currentStep === s.step;

            return (
              <div
                key={s.step}
                onClick={() => {
                  if (s.step === 1) {
                    setCurrentStep(1);
                  } else if (s.step === 2) {
                    if (validateForm(1)) {
                      setCurrentStep(2);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }
                  } else if (s.step === 3) {
                    if (validateForm(1) && validateForm(2)) {
                      setCurrentStep(3);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }
                  }
                }}
                className={`flex flex-col p-2.5 rounded-md border transition-colors cursor-pointer ${isCurrent
                    ? 'border-[#0F4C81] bg-blue-50/60 shadow-2xs'
                    : s.readOnly
                      ? 'border-slate-200 bg-slate-100/70'
                      : isCompleted
                        ? 'border-emerald-300 bg-emerald-50/40'
                        : 'border-slate-200 bg-slate-50 hover:border-blue-300 hover:bg-blue-50/30'
                  }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span
                    className={`w-4.5 h-4.5 rounded flex items-center justify-center text-[10px] font-bold ${s.readOnly
                        ? 'bg-slate-400 text-white'
                        : isCompleted
                          ? 'bg-emerald-700 text-white'
                          : isCurrent
                            ? 'bg-[#0F4C81] text-white'
                            : 'bg-slate-200 text-slate-700'
                      }`}
                  >
                    {s.readOnly ? (
                      <Lock className="w-2.5 h-2.5" />
                    ) : isCompleted ? (
                      <Check className="w-3 h-3" />
                    ) : (
                      s.step
                    )}
                  </span>
                  {s.readOnly ? (
                    <span className="text-[10px] text-slate-600 font-semibold bg-white px-1.5 py-0.5 rounded border border-slate-200">
                      Chỉ xem
                    </span>
                  ) : s.returned ? (
                    <span className="text-[10px] text-amber-800 font-semibold bg-amber-100 px-1.5 py-0.5 rounded border border-amber-200">
                      Cần sửa
                    </span>
                  ) : isCompleted ? (
                    <span className="text-[10px] text-emerald-800 font-medium">Hoàn tất</span>
                  ) : isCurrent ? (
                    <span className="text-[10px] text-blue-900 font-semibold">Đang chọn</span>
                  ) : null}
                </div>
                <span className="text-xs font-semibold text-slate-900 leading-tight truncate">{s.label}</span>
                <span className="text-[10px] text-slate-500 hidden sm:inline truncate">{s.sub}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* ================= STEP 1 & STEP 2: FORM INPUTS ================= */}
      {(currentStep === 1 || currentStep === 2) && (
        <div className="space-y-5">
          {/* Template Info Card (ẩn khi chỉnh sửa hồ sơ bị trả về để giao diện gọn hơn) */}
          {!isReturnedRevisionDossier && (
            <div className="bg-white p-3.5 rounded-lg border border-slate-200 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-blue-800 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                    {template.code}
                  </span>
                  <span className="text-xs text-slate-500 font-medium">
                    {currentStep === 1 ? `Bước 1/3: Biểu mẫu Tờ trình ${proposalKey}` : `Bước 2/3: Biểu mẫu Kế hoạch ${planKey}`}
                  </span>
                  {isCurrentStepReadOnly && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-300">
                      <Lock className="w-3 h-3 text-slate-500" />
                      <span>Chế độ Chỉ xem (Không được sửa)</span>
                    </span>
                  )}
                </div>
                <h2 className="text-sm font-bold text-slate-900">{template.title}</h2>
                <p className="text-xs text-slate-600 max-w-2xl">{template.description}</p>
              </div>
            </div>
          )}

          {/* Thông báo Khóa chỉnh sửa (View-only) đối với file đã đẩy lên nhưng không có yêu cầu trả về */}
          {isCurrentStepReadOnly && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-700">
              <div className="flex items-center gap-2.5">
                <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                <div>
                  <span className="font-semibold text-slate-900">
                    {currentStep === 1 ? `Biểu mẫu ${proposalKey} (Tờ trình)` : `Biểu mẫu ${planKey} (Kế hoạch)`}:
                  </span>{' '}
                  Giữ nguyên bản đã duyệt trước đó (Chỉ xem, không cần chỉnh sửa).
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCurrentStep(currentStep === 1 ? 2 : 1)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg shrink-0 cursor-pointer"
              >
                <span>Quay về {currentStep === 1 ? `Biểu mẫu ${planKey}` : `Biểu mẫu ${proposalKey}`}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Banner kế thừa thông tin ở Bước 2 */}
          {currentStep === 2 && !isStep2ReadOnly && (
            <div className="p-4 bg-blue-50/80 border border-blue-200 rounded-lg text-sm text-blue-900 flex items-start gap-2.5 shadow-2xs">
              <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-blue-950">
                  Thông tin chung đã được tự động điền sẵn từ Tờ trình ({proposalKey}) sang Kế hoạch ({planKey}):
                </p>
                <p className="mt-1 text-xs text-blue-900 leading-relaxed">
                  • Tên đề tài / sản phẩm: <span className="font-semibold text-blue-950">{formData1a.ten_de_tai || formData2a.product_name || '(Chưa nhập)'}</span><br />
                  • Trưởng đơn vị: <span className="font-semibold text-blue-950">{formData1a.truong_don_vi}</span> &bull; Đơn vị: <span className="font-semibold text-blue-950">{formData1a.department}</span> &bull; Chủ nhiệm: <span className="font-semibold text-blue-950">{formData1a.full_name}</span>
                </p>
                <p className="text-xs text-blue-700 mt-1">
                  Thầy/Cô vui lòng rà soát và bổ sung các nội dung chi tiết cho Kế hoạch bên dưới.
                </p>
              </div>
            </div>
          )}

          {/* Nội dung góp ý sửa lỗi khi hồ sơ được trả về */}
          {revisionNoteText && !isCurrentStepReadOnly && !(currentStep === 2 && isOnly1aRejected) && (
            <div className="p-4 bg-rose-50 border border-rose-300 rounded-lg space-y-1.5 text-sm text-rose-950">
              <div className="flex items-center gap-1.5 font-bold text-rose-800">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>
                  {isOnly1aRejected
                    ? `Yêu cầu chỉnh sửa Biểu mẫu ${proposalKey} (Phòng KH&CN):`
                    : isOnly2aRejected
                      ? `Yêu cầu chỉnh sửa Biểu mẫu ${planKey} (Phòng KH&CN):`
                      : 'Nội dung cần chỉnh sửa theo góp ý của Phòng KH&CN:'}
                </span>
              </div>
              <p className="pl-5 font-semibold text-rose-900 whitespace-pre-line">"{revisionNoteText}"</p>
              <p className="text-xs text-rose-700 pl-5">
                Thầy/Cô có thể chọn <strong>Chỉnh sửa trên Form</strong> hoặc <strong>Tải tệp đã sửa từ máy lên</strong>.
              </p>
            </div>
          )}

          {/* Chọn cách chỉnh sửa khi hồ sơ bị trả về: Sửa trên Form HOẶC Tải tệp từ máy lên */}
          {isReturnedRevisionDossier && !isCurrentStepReadOnly && (
            <div className="bg-white rounded-lg border border-slate-200 p-4 space-y-4 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  Chọn cách cập nhật hồ sơ trả về
                </span>
                <div className="inline-flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setRevisionEditMode('form')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-all cursor-pointer ${revisionEditMode === 'form'
                        ? 'bg-[#0F4C81] text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    <Edit className="w-3.5 h-3.5" />
                    <span>Chỉnh sửa trên Form</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRevisionEditMode('upload')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-all cursor-pointer ${revisionEditMode === 'upload'
                        ? 'bg-[#0F4C81] text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Tải tệp đã sửa từ máy</span>
                  </button>
                </div>
              </div>

              {revisionEditMode === 'upload' && editingDossier && (
                <div className="p-4 rounded-lg bg-blue-50/50 border border-blue-200 space-y-3">
                  <p className="text-xs text-slate-700 leading-relaxed">
                    Nếu Thầy/Cô đã tự chỉnh sửa văn bản trên máy tính, hãy tải trực tiếp tệp <strong>Word (.docx)</strong> hoặc <strong>PDF (.pdf)</strong> lên đây để nộp lại cho Phòng KH&amp;CN mà không cần nhập lại biểu mẫu.
                  </p>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F4C81] bg-white hover:bg-blue-50 border border-blue-300 rounded-lg cursor-pointer transition-colors">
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
                            setRevisionUploadFiles((prev) => {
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
                      {revisionUploadFiles.length > 0 && (
                        <>
                          {' '}• Đã chọn:{' '}
                          <strong className="text-[#0F4C81]">
                            {formatUploadSize(revisionUploadFiles.reduce((sum, f) => sum + f.size, 0))} / 1 GB
                          </strong>
                        </>
                      )}
                    </span>
                  </div>

                  {revisionUploadFiles.length > 0 && (
                    <div className="space-y-1.5">
                      {revisionUploadFiles.map((f, idx) => (
                        <div
                          key={`${f.name}-${idx}`}
                          className="flex items-center justify-between gap-2 px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs"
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
                              setRevisionUploadFiles((prev) => prev.filter((_, i) => i !== idx))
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
                      disabled={isUploadingRevision || revisionUploadFiles.length === 0}
                      onClick={async () => {
                        if (revisionUploadFiles.length === 0) return;
                        setIsUploadingRevision(true);
                        try {
                          const targetForm = isOnly1aRejected
                            ? '1a'
                            : isOnly2aRejected
                              ? '2a'
                              : 'both';
                          const updated = await resubmitDossierWithFiles(
                            editingDossier.id,
                            revisionUploadFiles,
                            { targetForm, note: revisionUploadNote }
                          );
                          await reloadAll();
                          setRevisionUploadFiles([]);
                          setRevisionUploadNote('');
                          showToast(
                            `Đã tải tệp chỉnh sửa và nộp lại hồ sơ ${updated.code} (v${updated.current_version || updated.currentVersion})!`
                          );
                          onCancel();
                        } catch (err: any) {
                          showToast(
                            err?.message || 'Không thể tải tệp chỉnh sửa lên. Vui lòng thử lại.',
                            'error'
                          );
                        } finally {
                          setIsUploadingRevision(false);
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {isUploadingRevision
                          ? 'Đang tải lên...'
                          : `Tải lên & Nộp lại (v${nextVersionNumber})`}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Form Groups by Section */}
          {(!isReturnedRevisionDossier || revisionEditMode === 'form' || isCurrentStepReadOnly) && (
            <fieldset
              disabled={isCurrentStepReadOnly}
              className={
                isCurrentStepReadOnly
                  ? 'opacity-70 pointer-events-none select-none space-y-4'
                  : 'space-y-4'
              }
            >
              {sections.map((sectionName) => {
                const isWorkshopDisabled =
                  formData.co_hoi_thao === false || formData.has_workshop === false;

                // Tự động ẩn hoàn toàn khối Quản lý rủi ro khi không tổ chức hội thảo
                if (isWorkshopDisabled && /rủi ro/i.test(sectionName)) {
                  return null;
                }

                const fieldsInSection = template.fields.filter((f) => {
                  const fSection = f.section || 'Nội dung chi tiết';
                  return (
                    fSection === sectionName ||
                    (!template.sections?.includes(fSection) && sectionName === 'Nội dung chi tiết')
                  );
                });

                if (fieldsInSection.length === 0) return null;

                return (
                  <div key={sectionName} className="bg-white rounded-lg border border-slate-200 shadow-2xs overflow-hidden">
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                        {sectionName}
                      </h3>
                      <span className="text-xs text-slate-600 font-medium">
                        {fieldsInSection.length} mục thông tin
                      </span>
                    </div>

                    <div className="p-4 sm:p-5 space-y-3">
                      {sectionName.includes('Hội thảo') && (
                        <div className="p-3 bg-blue-50/70 rounded-lg border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={formData.co_hoi_thao !== false && formData.has_workshop !== false}
                              onChange={(e) => {
                                const val = e.target.checked;
                                handleInputChange('co_hoi_thao', val);
                                handleInputChange('has_workshop', val);
                              }}
                              className="w-4 h-4 text-blue-600 rounded cursor-pointer"
                            />
                            <span className="text-xs font-bold text-blue-900">
                              Có tổ chức hội thảo kèm theo không?
                            </span>
                          </label>
                          <span className="text-[11px] font-medium text-blue-700">
                            {formData.co_hoi_thao === false || formData.has_workshop === false
                              ? '✓ Tự động ẩn Mục Hội thảo & Quản lý rủi ro trên bản xem trước và tệp Word/PDF'
                              : '• Mục Hội thảo & Quản lý rủi ro sẽ hiển thị đầy đủ'}
                          </span>
                        </div>
                      )}

                      {sectionName.includes('Kinh phí') && (
                        <div className="p-3 bg-blue-50/70 rounded-lg border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={formData.co_kinh_phi !== false && formData.has_funding !== false}
                              onChange={(e) => {
                                const val = e.target.checked;
                                handleInputChange('co_kinh_phi', val);
                                handleInputChange('has_funding', val);
                                if (!val) {
                                  handleInputChange('transfer_cost', "Không thu phí chuyển giao. Chi phí phát sinh (nếu có) thực hiện theo quy chế chi tiêu nội bộ của Trường.");
                                  handleInputChange('funding_source', 'Không thu phí (kinh phí hoạt động Nhà trường)');
                                }
                              }}
                              className="w-4 h-4 text-blue-600 rounded cursor-pointer"
                            />
                            <span className="text-xs font-bold text-blue-900">
                              Có phát sinh kinh phí chuyển giao không?
                            </span>
                          </label>
                          <span className="text-[11px] font-medium text-blue-700">
                            {formData.co_kinh_phi === false || formData.has_funding === false
                              ? '✓ Mặc định: Không thu phí (sử dụng kinh phí trường)'
                              : '• Có phát sinh kinh phí thực hiện'}
                          </span>
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                        {fieldsInSection.map((field) => {
                          const fKey = field.name || field.key || field.id;
                          const isWorkshopHidden =
                            (formData.co_hoi_thao === false || formData.has_workshop === false) &&
                            (fKey.includes('workshop') || field.label.toLowerCase().includes('hội thảo'));
                          if (isWorkshopHidden) return null;

                          const isRiskHidden =
                            (formData.co_hoi_thao === false || formData.has_workshop === false) &&
                            (fKey.includes('rui_ro') ||
                              fKey.includes('risk') ||
                              field.label.toLowerCase().includes('rủi ro') ||
                              (field.section && field.section.toLowerCase().includes('rủi ro')));
                          if (isRiskHidden) return null;

                          const isTimeRangeField =
                            fKey === 'transfer_time' ||
                            field.id === 'f-1a-transfer-time';

                          const isDocNumberField =
                            fKey === 'plan_code' ||
                            field.wordPlaceholder === '{{so_ke_hoach}}' ||
                            field.id === 'f-2a-plan-code';

                          const isDepartmentField =
                            fKey === 'department' ||
                            field.wordPlaceholder === '{{don_vi_uppercase}}' ||
                            field.id === 'f-1a-department' ||
                            field.id === 'f-2a-department';

                          const isLocationField =
                            fKey === 'transfer_location' ||
                            fKey === 'transfer_place' ||
                            field.wordPlaceholder === '{{dia_diem}}' ||
                            field.id === 'f-1a-transfer-location' ||
                            field.id === 'f-2a-transfer-location' ||
                            /địa điểm/i.test(field.label);

                          const isPhoneField =
                            fKey === 'phone' ||
                            field.type === 'tel' ||
                            field.id === 'f-1a-phone' ||
                            field.id === 'f-2a-phone' ||
                            /điện thoại/i.test(field.label);

                          const isEmailField =
                            fKey === 'email' ||
                            field.type === 'email' ||
                            field.id === 'f-1a-email' ||
                            field.id === 'f-2a-email' ||
                            /email|thư điện tử/i.test(field.label);

                          const isFullWidth =
                            field.type === 'textarea' ||
                            field.type === 'checkbox' ||
                            field.type === 'risk_table' ||
                            field.type === 'risk_control_table' ||
                            isTimeRangeField ||
                            isDocNumberField ||
                            isLocationField;
                          const hasError = !!errors[fKey];

                          return (
                            <div
                              key={field.id}
                              id={`field-${fKey}`}
                              className={`space-y-1 p-2 rounded-lg transition-colors ${hasError ? 'bg-rose-50/60 ring-1 ring-rose-300' : ''
                                } ${isFullWidth ? 'md:col-span-2' : ''}`}
                            >
                              <div className="flex items-center justify-between">
                                <label className="block text-sm font-semibold text-slate-700">
                                  {field.label}{' '}
                                  {field.required && <span className="text-rose-500">*</span>}
                                </label>
                              </div>

                              {(() => {
                                if (isTimeRangeField) {
                                  return (
                                    <TimeRangePicker
                                      value={formData[fKey] || ''}
                                      onChange={(val) => handleInputChange(fKey, val)}
                                      placeholder={field.placeholder || 'Ví dụ: Từ tháng 10/2026 đến tháng 12/2026'}
                                      hasError={hasError}
                                    />
                                  );
                                }
                                if (isDocNumberField) {
                                  return (
                                    <DocumentNumberInput
                                      value={formData[fKey] || ''}
                                      onChange={(val) => handleInputChange(fKey, val)}
                                      docType={
                                        fKey === 'plan_code' || field.wordPlaceholder === '{{so_ke_hoach}}'
                                          ? 'KH'
                                          : 'TTr'
                                      }
                                      currentDepartment={formData.department || currentUser.department || ''}
                                      hasError={hasError}
                                      placeholderNumber="15"
                                    />
                                  );
                                }
                                if (isDepartmentField) {
                                  return (
                                    <DepartmentSelect
                                      id={`field-input-${fKey}`}
                                      value={formData[fKey] || ''}
                                      onChange={(val) => handleInputChange(fKey, val)}
                                      hasError={hasError}
                                      placeholder="-- Chọn Đơn vị / Khoa / Bộ môn trình --"
                                    />
                                  );
                                }
                                if (isLocationField) {
                                  return (
                                    <LocationSelect
                                      id={`field-input-${fKey}`}
                                      value={formData[fKey] || ''}
                                      onChange={(val) => handleInputChange(fKey, val)}
                                      hasError={hasError}
                                      placeholder="-- Chọn địa điểm chuyển giao --"
                                    />
                                  );
                                }
                                if (isPhoneField) {
                                  return (
                                    <input
                                      type="tel"
                                      value={formData[fKey] || ''}
                                      onChange={(e) => {
                                        const sanitized = e.target.value.replace(/[^0-9+\s.\-()]/g, '');
                                        handleInputChange(fKey, sanitized);
                                      }}
                                      placeholder={field.placeholder || 'Ví dụ: 0912.345.678'}
                                      maxLength={15}
                                      className={`w-full px-3 py-2 text-sm border rounded-md text-slate-900 focus:outline-none focus:ring-1 ${hasError
                                          ? 'border-rose-400 focus:ring-rose-500 focus:border-rose-500 bg-rose-50/20'
                                          : 'border-slate-300 focus:ring-[#0F4C81] focus:border-[#0F4C81]'
                                        }`}
                                    />
                                  );
                                }
                                if (isEmailField) {
                                  return (
                                    <input
                                      type="email"
                                      value={formData[fKey] || ''}
                                      onChange={(e) => handleInputChange(fKey, e.target.value)}
                                      placeholder={field.placeholder || 'Ví dụ: canbo@ctump.edu.vn'}
                                      className={`w-full px-3 py-2 text-sm border rounded-md text-slate-900 focus:outline-none focus:ring-1 ${hasError
                                          ? 'border-rose-400 focus:ring-rose-500 focus:border-rose-500 bg-rose-50/20'
                                          : 'border-slate-300 focus:ring-[#0F4C81] focus:border-[#0F4C81]'
                                        }`}
                                    />
                                  );
                                }
                                if (field.type === 'number') {
                                  return (
                                    <input
                                      type="number"
                                      value={formData[fKey] ?? ''}
                                      onChange={(e) => handleInputChange(fKey, e.target.value)}
                                      placeholder={field.placeholder || '0'}
                                      className={`w-full px-3 py-1.5 text-xs font-mono border rounded-md text-slate-900 focus:outline-none focus:ring-1 ${hasError
                                          ? 'border-rose-400 focus:ring-rose-500 focus:border-rose-500'
                                          : 'border-slate-300 focus:ring-blue-600 focus:border-blue-600'
                                        }`}
                                    />
                                  );
                                }
                                if (field.type === 'date') {
                                  return (
                                    <input
                                      type="date"
                                      value={formData[fKey] || ''}
                                      onChange={(e) => handleInputChange(fKey, e.target.value)}
                                      className={`w-full px-3 py-1.5 text-xs font-mono border rounded-md text-slate-900 focus:outline-none focus:ring-1 ${hasError
                                          ? 'border-rose-400 focus:ring-rose-500 focus:border-rose-500'
                                          : 'border-slate-300 focus:ring-blue-600 focus:border-blue-600'
                                        }`}
                                    />
                                  );
                                }
                                if (field.type === 'select') {
                                  return (
                                    <select
                                      value={formData[fKey] || ''}
                                      onChange={(e) => handleInputChange(fKey, e.target.value)}
                                      className={`w-full px-3 py-1.5 text-xs border rounded-md bg-white text-slate-900 focus:outline-none focus:ring-1 ${hasError
                                          ? 'border-rose-400 focus:ring-rose-500 focus:border-rose-500'
                                          : 'border-slate-300 focus:ring-blue-600 focus:border-blue-600'
                                        }`}
                                    >
                                      <option value="">-- Chọn {field.label.toLowerCase()} --</option>
                                      {field.options?.map((opt) => (
                                        <option key={opt} value={opt}>
                                          {opt}
                                        </option>
                                      ))}
                                    </select>
                                  );
                                }
                                if (field.type === 'radio') {
                                  return (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                                      {field.options?.map((opt) => (
                                        <label
                                          key={opt}
                                          className={`flex items-center gap-2 p-2 rounded-md border text-xs cursor-pointer transition-colors ${formData[fKey] === opt
                                              ? 'border-blue-600 bg-blue-50/60 text-blue-900 font-medium'
                                              : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                                            }`}
                                        >
                                          <input
                                            type="radio"
                                            name={fKey}
                                            checked={formData[fKey] === opt}
                                            onChange={() => handleInputChange(fKey, opt)}
                                            className="text-blue-600"
                                          />
                                          <span>{opt}</span>
                                        </label>
                                      ))}
                                    </div>
                                  );
                                }
                                if (field.type === 'checkbox') {
                                  return (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                                      {field.options?.map((opt) => {
                                        const checked = Array.isArray(formData[fKey]) && formData[fKey].includes(opt);
                                        return (
                                          <label
                                            key={opt}
                                            className={`flex items-center gap-2 p-2 rounded-md border text-xs cursor-pointer transition-colors ${checked
                                                ? 'border-blue-600 bg-blue-50/60 text-blue-900 font-medium'
                                                : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                                              }`}
                                          >
                                            <input
                                              type="checkbox"
                                              checked={checked}
                                              onChange={() => handleCheckboxToggle(fKey, opt)}
                                              className="text-blue-600 rounded"
                                            />
                                            <span>{opt}</span>
                                          </label>
                                        );
                                      })}
                                    </div>
                                  );
                                }
                                if (field.type === 'risk_table') {
                                  const currentRisks = Array.isArray(formData[fKey]) && formData[fKey].length > 0
                                    ? formData[fKey]
                                    : [
                                      { stt: 1, yeu_to_rui_ro: '', p: 2, s: 2, r: 4, phan_loai: 'Thấp' },
                                    ];

                                  const handleRiskChange = (idx: number, key: string, val: any) => {
                                    const updated = currentRisks.map((row: any, i: number) => {
                                      if (i !== idx) return row;
                                      const newRow = { ...row, [key]: val };
                                      if (key === 'p' || key === 's') {
                                        const pNum = Number(key === 'p' ? val : newRow.p) || 1;
                                        const sNum = Number(key === 's' ? val : newRow.s) || 1;
                                        const rVal = pNum * sNum;
                                        newRow.r = rVal;
                                        newRow.phan_loai = rVal <= 4 ? 'Thấp' : rVal <= 9 ? 'Trung bình' : 'Cao';
                                      }
                                      return newRow;
                                    });
                                    handleInputChange(fKey, updated);
                                  };

                                  const handleAddRisk = () => {
                                    const newRow = {
                                      stt: currentRisks.length + 1,
                                      yeu_to_rui_ro: '',
                                      p: 2,
                                      s: 2,
                                      r: 4,
                                      phan_loai: 'Thấp',
                                    };
                                    handleInputChange(fKey, [...currentRisks, newRow]);
                                  };

                                  const handleRemoveRisk = (idx: number) => {
                                    if (currentRisks.length <= 1) return;
                                    const filtered = currentRisks.filter((_: any, i: number) => i !== idx).map((r: any, i: number) => ({ ...r, stt: i + 1 }));
                                    handleInputChange(fKey, filtered);
                                  };

                                  return (
                                    <div className="space-y-3 bg-slate-50/70 p-3.5 border border-slate-200 rounded-lg">
                                      <div className="overflow-x-auto">
                                        <table className="w-full text-xs border-collapse bg-white rounded-md overflow-hidden border border-slate-200">
                                          <thead>
                                            <tr className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                                              <th className="py-2 px-2 text-center w-12 border-r border-slate-200">STT</th>
                                              <th className="py-2 px-3 text-left border-r border-slate-200">Công việc / Yếu tố rủi ro</th>
                                              <th className="py-2 px-2 text-center w-28 border-r border-slate-200">Khả năng (P)</th>
                                              <th className="py-2 px-2 text-center w-28 border-r border-slate-200">Ảnh hưởng (S)</th>
                                              <th className="py-2 px-2 text-center w-24 border-r border-slate-200">R = P x S</th>
                                              <th className="py-2 px-2 text-center w-28 border-r border-slate-200">Phân loại</th>
                                              <th className="py-2 px-2 text-center w-12">Xóa</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-slate-100">
                                            {currentRisks.map((item: any, idx: number) => {
                                              const rVal = item.r !== undefined && item.r !== '' ? item.r : Number(item.p || 2) * Number(item.s || 2);
                                              const level = item.phan_loai || (rVal <= 4 ? 'Thấp' : rVal <= 9 ? 'Trung bình' : 'Cao');
                                              return (
                                                <tr key={idx} className="hover:bg-slate-50/50">
                                                  <td className="py-2 px-2 text-center font-mono text-slate-500 border-r border-slate-200">
                                                    {idx + 1}
                                                  </td>
                                                  <td className="py-1.5 px-2 border-r border-slate-200">
                                                    <input
                                                      type="text"
                                                      value={item.yeu_to_rui_ro || ''}
                                                      onChange={(e) => handleRiskChange(idx, 'yeu_to_rui_ro', e.target.value)}
                                                      placeholder="Nhập yếu tố rủi ro..."
                                                      className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                                                    />
                                                  </td>
                                                  <td className="py-1.5 px-2 border-r border-slate-200">
                                                    <select
                                                      value={item.p ?? 2}
                                                      onChange={(e) => handleRiskChange(idx, 'p', Number(e.target.value))}
                                                      className="w-full px-1.5 py-1 text-xs border border-slate-200 rounded bg-white text-center"
                                                    >
                                                      <option value={1}>1 - Rất thấp</option>
                                                      <option value={2}>2 - Thấp</option>
                                                      <option value={3}>3 - Trung bình</option>
                                                      <option value={4}>4 - Cao</option>
                                                      <option value={5}>5 - Rất cao</option>
                                                    </select>
                                                  </td>
                                                  <td className="py-1.5 px-2 border-r border-slate-200">
                                                    <select
                                                      value={item.s ?? 2}
                                                      onChange={(e) => handleRiskChange(idx, 's', Number(e.target.value))}
                                                      className="w-full px-1.5 py-1 text-xs border border-slate-200 rounded bg-white text-center"
                                                    >
                                                      <option value={1}>1 - Rất nhẹ</option>
                                                      <option value={2}>2 - Nhẹ</option>
                                                      <option value={3}>3 - Đáng kể</option>
                                                      <option value={4}>4 - Nghiêm trọng</option>
                                                      <option value={5}>5 - Rất nghiêm trọng</option>
                                                    </select>
                                                  </td>
                                                  <td className="py-2 px-2 text-center font-bold text-slate-900 border-r border-slate-200">
                                                    {rVal}
                                                  </td>
                                                  <td className="py-2 px-2 text-center border-r border-slate-200">
                                                    <span
                                                      className={`inline-block px-2 py-0.5 rounded text-[10.5px] font-bold ${level === 'Cao'
                                                          ? 'bg-rose-100 text-rose-800'
                                                          : level === 'Trung bình'
                                                            ? 'bg-amber-100 text-amber-800'
                                                            : 'bg-emerald-100 text-emerald-800'
                                                        }`}
                                                    >
                                                      {level}
                                                    </span>
                                                  </td>
                                                  <td className="py-1.5 px-2 text-center">
                                                    <button
                                                      type="button"
                                                      onClick={() => handleRemoveRisk(idx)}
                                                      disabled={currentRisks.length <= 1}
                                                      className="p-1 text-slate-400 hover:text-rose-600 transition-colors disabled:opacity-30 cursor-pointer"
                                                      title="Xóa dòng"
                                                    >
                                                      <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                  </td>
                                                </tr>
                                              );
                                            })}
                                          </tbody>
                                        </table>
                                      </div>

                                      <button
                                        type="button"
                                        onClick={handleAddRisk}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                        <span>Thêm yếu tố rủi ro</span>
                                      </button>
                                    </div>
                                  );
                                }

                                if (field.type === 'risk_control_table') {
                                  const currentControls = Array.isArray(formData[fKey]) && formData[fKey].length > 0
                                    ? formData[fKey]
                                    : [
                                      { stt: 1, yeu_to_rui_ro: '', bien_phap: '', don_vi_phu_trach: '', don_vi_phoi_hop: '', thoi_gian: '', san_pham: '' },
                                    ];

                                  const handleControlChange = (idx: number, key: string, val: any) => {
                                    const updated = currentControls.map((row: any, i: number) => {
                                      if (i !== idx) return row;
                                      return { ...row, [key]: val };
                                    });
                                    handleInputChange(fKey, updated);
                                  };

                                  const handleAddControl = () => {
                                    const newRow = {
                                      stt: currentControls.length + 1,
                                      yeu_to_rui_ro: '',
                                      bien_phap: '',
                                      don_vi_phu_trach: 'Chủ nhiệm đề tài',
                                      don_vi_phoi_hop: 'Đơn vị tiếp nhận',
                                      thoi_gian: 'Trước và trong đợt chuyển giao',
                                      san_pham: '',
                                    };
                                    handleInputChange(fKey, [...currentControls, newRow]);
                                  };

                                  const handleRemoveControl = (idx: number) => {
                                    if (currentControls.length <= 1) return;
                                    const filtered = currentControls.filter((_: any, i: number) => i !== idx).map((r: any, i: number) => ({ ...r, stt: i + 1 }));
                                    handleInputChange(fKey, filtered);
                                  };

                                  return (
                                    <div className="space-y-3 bg-slate-50/70 p-3.5 border border-slate-200 rounded-lg">
                                      <div className="overflow-x-auto">
                                        <table className="w-full text-xs border-collapse bg-white rounded-md overflow-hidden border border-slate-200">
                                          <thead>
                                            <tr className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                                              <th className="py-2 px-2 text-center w-10 border-r border-slate-200">Stt</th>
                                              <th className="py-2 px-2.5 text-left border-r border-slate-200">Yếu tố rủi ro</th>
                                              <th className="py-2 px-2.5 text-left border-r border-slate-200">Biện pháp kiểm soát</th>
                                              <th className="py-2 px-2 text-center w-28 border-r border-slate-200">Đơn vị phụ trách</th>
                                              <th className="py-2 px-2 text-center w-28 border-r border-slate-200">Đơn vị phối hợp</th>
                                              <th className="py-2 px-2 text-center w-32 border-r border-slate-200">Thời gian</th>
                                              <th className="py-2 px-2.5 text-left border-r border-slate-200">Sản phẩm</th>
                                              <th className="py-2 px-2 text-center w-10">Xóa</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-slate-100">
                                            {currentControls.map((item: any, idx: number) => (
                                              <tr key={idx} className="hover:bg-slate-50/50">
                                                <td className="py-2 px-2 text-center font-mono text-slate-500 border-r border-slate-200">
                                                  {idx + 1}
                                                </td>
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.yeu_to_rui_ro || ''}
                                                    onChange={(e) => handleControlChange(idx, 'yeu_to_rui_ro', e.target.value)}
                                                    placeholder="Yếu tố rủi ro..."
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.bien_phap || ''}
                                                    onChange={(e) => handleControlChange(idx, 'bien_phap', e.target.value)}
                                                    placeholder="Biện pháp khắc phục..."
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.don_vi_phu_trach || ''}
                                                    onChange={(e) => handleControlChange(idx, 'don_vi_phu_trach', e.target.value)}
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded text-center"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.don_vi_phoi_hop || ''}
                                                    onChange={(e) => handleControlChange(idx, 'don_vi_phoi_hop', e.target.value)}
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded text-center"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.thoi_gian || ''}
                                                    onChange={(e) => handleControlChange(idx, 'thoi_gian', e.target.value)}
                                                    placeholder="Trước / trong đợt CG..."
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded text-center"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.san_pham || ''}
                                                    onChange={(e) => handleControlChange(idx, 'san_pham', e.target.value)}
                                                    placeholder="Biên bản / Kết quả..."
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 text-center">
                                                  <button
                                                    type="button"
                                                    onClick={() => handleRemoveControl(idx)}
                                                    disabled={currentControls.length <= 1}
                                                    className="p-1 text-slate-400 hover:text-rose-600 transition-colors disabled:opacity-30 cursor-pointer"
                                                    title="Xóa dòng"
                                                  >
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                  </button>
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>

                                      <button
                                        type="button"
                                        onClick={handleAddControl}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                        <span>Thêm biện pháp kiểm soát</span>
                                      </button>
                                    </div>
                                  );
                                }

                                if (fKey === 'authors_group' || field.id === 'f-2a-authors-group') {
                                  const parseAuthorRows = () => {
                                    if (Array.isArray(formData.ds_nhom_tac_gia) && formData.ds_nhom_tac_gia.length > 0) {
                                      return formData.ds_nhom_tac_gia;
                                    }
                                    const rawStr = String(formData[fKey] || '').trim();
                                    const lines = rawStr.split('\n').map((s) => s.trim()).filter(Boolean);
                                    if (lines.length > 0) {
                                      return lines.map((line, idx) => {
                                        const clean = line.replace(/^\d+\.\s*/, '').replace(/[;.,]+$/, '').trim();
                                        const parenMatch = clean.match(/^(.*?)\s*\(([^)]+)\)$/);
                                        if (parenMatch) {
                                          const inside = parenMatch[2].split(',').map((s) => s.trim()).filter(Boolean);
                                          const rawRole = inside[0] || 'Thành viên';
                                          const rawUnit = inside.slice(1).join(', ') || (formData.department || 'Khoa Y');
                                          return {
                                            stt: idx + 1,
                                            ho_ten: parenMatch[1].trim(),
                                            chuc_vu: `Giảng viên ${rawUnit}`,
                                            vai_tro: /chủ nhiệm|tác giả chính/i.test(rawRole)
                                              ? 'Tác giả chính, chủ trì xây dựng nội dung và triển khai chuyển giao kỹ thuật'
                                              : 'Thành viên',
                                          };
                                        }
                                        const parts = clean.split(/\s+[-–]\s+/).map((s) => s.trim()).filter(Boolean);
                                        if (parts.length >= 3) {
                                          return {
                                            stt: idx + 1,
                                            ho_ten: parts[0],
                                            chuc_vu: parts[1],
                                            vai_tro: parts.slice(2).join(' – '),
                                          };
                                        }
                                        if (parts.length === 2) {
                                          return {
                                            stt: idx + 1,
                                            ho_ten: parts[0],
                                            chuc_vu: '',
                                            vai_tro: parts[1],
                                          };
                                        }
                                        return {
                                          stt: idx + 1,
                                          ho_ten: clean,
                                          chuc_vu: formData.department || 'Trường ĐHYD Cần Thơ',
                                          vai_tro: idx === 0 ? 'Tác giả chính, chủ trì xây dựng nội dung và triển khai chuyển giao kỹ thuật' : 'Thành viên',
                                        };
                                      });
                                    }
                                    return [
                                      {
                                        stt: 1,
                                        ho_ten: formData.full_name || 'TS. Nguyễn Văn Nam',
                                        chuc_vu: `Giảng viên ${formData.department || 'Khoa Công nghệ Thông tin'}`,
                                        vai_tro: 'Tác giả chính, chủ trì xây dựng nội dung và triển khai chuyển giao kỹ thuật',
                                      },
                                      {
                                        stt: 2,
                                        ho_ten: 'ThS.BS. Lê Thị Thu Hà',
                                        chuc_vu: 'Giảng viên Khoa Y',
                                        vai_tro: 'Thành viên',
                                      },
                                    ];
                                  };

                                  const authorRows = parseAuthorRows();
                                  const syncAuthorRows = (rows: any[]) => {
                                    const normalized = rows.map((r, i) => ({ ...r, stt: i + 1 }));
                                    handleInputChange('ds_nhom_tac_gia', normalized);
                                    const formattedLines = normalized
                                      .map((r, i) => {
                                        const parts = [r.ho_ten, r.chuc_vu, r.vai_tro]
                                          .map((x) => String(x || '').trim().replace(/[;.,]+$/, ''))
                                          .filter(Boolean);
                                        const punct = i === normalized.length - 1 ? '.' : ';';
                                        return `${i + 1}. ${parts.join(' – ')}${punct}`;
                                      })
                                      .join('\n');
                                    handleInputChange(fKey, formattedLines);
                                  };

                                  return (
                                    <div className="space-y-3 bg-slate-50/70 p-3.5 border border-slate-200 rounded-lg">
                                      <div className="overflow-x-auto">
                                        <table className="w-full text-xs border-collapse bg-white rounded-md overflow-hidden border border-slate-200">
                                          <thead>
                                            <tr className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                                              <th className="py-2 px-2 text-center w-12 border-r border-slate-200">STT</th>
                                              <th className="py-2 px-3 text-left w-56 border-r border-slate-200">Họ và tên / Học vị (hoặc Tập thể)</th>
                                              <th className="py-2 px-3 text-left w-56 border-r border-slate-200">Chức vụ / Đơn vị</th>
                                              <th className="py-2 px-3 text-left border-r border-slate-200">Vai trò trong chuyển giao</th>
                                              <th className="py-2 px-2 text-center w-12">Xóa</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-slate-100">
                                            {authorRows.map((item: any, idx: number) => (
                                              <tr key={idx} className="hover:bg-slate-50/50">
                                                <td className="py-2 px-2 text-center font-mono text-slate-500 border-r border-slate-200">
                                                  {idx + 1}
                                                </td>
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.ho_ten || ''}
                                                    onChange={(e) => {
                                                      const next = authorRows.map((r: any, i: number) =>
                                                        i === idx ? { ...r, ho_ten: e.target.value } : r
                                                      );
                                                      syncAuthorRows(next);
                                                    }}
                                                    placeholder="VD: ThS. Trần Thị Bích Phương"
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.chuc_vu || ''}
                                                    onChange={(e) => {
                                                      const next = authorRows.map((r: any, i: number) =>
                                                        i === idx ? { ...r, chuc_vu: e.target.value } : r
                                                      );
                                                      syncAuthorRows(next);
                                                    }}
                                                    placeholder="VD: Phó Chánh Văn phòng Trường"
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.vai_tro || ''}
                                                    onChange={(e) => {
                                                      const next = authorRows.map((r: any, i: number) =>
                                                        i === idx ? { ...r, vai_tro: e.target.value } : r
                                                      );
                                                      syncAuthorRows(next);
                                                    }}
                                                    placeholder="VD: Tác giả chính, chủ trì xây dựng nội dung... / Thành viên"
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 text-center">
                                                  <button
                                                    type="button"
                                                    onClick={() => {
                                                      if (authorRows.length <= 1) return;
                                                      syncAuthorRows(authorRows.filter((_: any, i: number) => i !== idx));
                                                    }}
                                                    disabled={authorRows.length <= 1}
                                                    className="p-1 text-slate-400 hover:text-rose-600 transition-colors disabled:opacity-30 cursor-pointer"
                                                  >
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                  </button>
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                      <div className="flex items-center justify-between gap-2">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            syncAuthorRows([
                                              ...authorRows,
                                              { stt: authorRows.length + 1, ho_ten: '', chuc_vu: '', vai_tro: 'Thành viên' },
                                            ])
                                          }
                                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
                                        >
                                          <Plus className="w-3.5 h-3.5" />
                                          <span>Thêm tác giả / thành viên</span>
                                        </button>
                                        <span className="text-[11px] text-slate-500 italic">
                                          Định dạng xuất chuẩn: 1. Họ tên – Chức vụ/Đơn vị – Vai trò; (dòng cuối kết thúc bằng dấu chấm .)
                                        </span>
                                      </div>
                                    </div>
                                  );
                                }

                                if (fKey === 'workshop_program' || field.id === 'f-2a-workshop-program') {
                                  const parseProgramRows = () => {
                                    if (Array.isArray(formData.ds_chuong_trinh_hoi_thao) && formData.ds_chuong_trinh_hoi_thao.length > 0) {
                                      return formData.ds_chuong_trinh_hoi_thao.map((r: any, idx: number) => {
                                        const tg = String(r.thoi_gian || '').trim();
                                        const nd = String(r.noi_dung || '').trim();
                                        const tp = String(r.thanh_phan || '').trim();
                                        if (!tg && nd.indexOf(':') > 0 && nd.indexOf(':') <= 25) {
                                          const cIdx = nd.indexOf(':');
                                          return {
                                            stt: idx + 1,
                                            thoi_gian: nd.slice(0, cIdx).trim(),
                                            noi_dung: nd.slice(cIdx + 1).trim(),
                                            thanh_phan: tp || 'Ban Tổ chức và đại biểu',
                                          };
                                        }
                                        return {
                                          stt: idx + 1,
                                          thoi_gian: tg,
                                          noi_dung: nd,
                                          thanh_phan: tp || 'Ban Tổ chức và đại biểu',
                                        };
                                      });
                                    }
                                    const rawStr = String(formData[fKey] || '');
                                    const lines = rawStr.split('\n').map((s) => s.trim()).filter(Boolean);
                                    if (lines.length > 0) {
                                      return lines.map((line, idx) => {
                                        if (line.includes('|')) {
                                          const parts = line.split('|').map((s) => s.trim());
                                          return { stt: idx + 1, thoi_gian: parts[0] || '', noi_dung: parts[1] || '', thanh_phan: parts[2] || 'Toàn thể đại biểu' };
                                        }
                                        const cIdx = line.indexOf(':');
                                        if (cIdx > 0 && cIdx <= 25) {
                                          return {
                                            stt: idx + 1,
                                            thoi_gian: line.slice(0, cIdx).trim(),
                                            noi_dung: line.slice(cIdx + 1).trim(),
                                            thanh_phan: 'Ban Tổ chức và đại biểu',
                                          };
                                        }
                                        return { stt: idx + 1, thoi_gian: '08h00 - 09h00', noi_dung: line, thanh_phan: 'Ban Tổ chức và đại biểu' };
                                      });
                                    }
                                    return [
                                      { stt: 1, thoi_gian: '', noi_dung: '', thanh_phan: '' },
                                    ];
                                  };

                                  const programRows = parseProgramRows();
                                  const syncProgramRows = (rows: any[]) => {
                                    const normalized = rows.map((r, i) => ({ ...r, stt: i + 1 }));
                                    handleInputChange('ds_chuong_trinh_hoi_thao', normalized);
                                    handleInputChange(
                                      fKey,
                                      normalized.map((r) => `${r.thoi_gian} | ${r.noi_dung} | ${r.thanh_phan}`).join('\n')
                                    );
                                  };

                                  return (
                                    <div className="space-y-3 bg-slate-50/70 p-3.5 border border-slate-200 rounded-lg">
                                      <div className="overflow-x-auto">
                                        <table className="w-full text-xs border-collapse bg-white rounded-md overflow-hidden border border-slate-200">
                                          <thead>
                                            <tr className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                                              <th className="py-2 px-3 text-center w-36 border-r border-slate-200">Thời gian</th>
                                              <th className="py-2 px-3 text-left border-r border-slate-200">Nội dung</th>
                                              <th className="py-2 px-3 text-left w-48 border-r border-slate-200">Thành phần</th>
                                              <th className="py-2 px-2 text-center w-12">Xóa</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-slate-100">
                                            {programRows.map((item: any, idx: number) => (
                                              <tr key={idx} className="hover:bg-slate-50/50">
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.thoi_gian || ''}
                                                    onChange={(e) => {
                                                      const next = programRows.map((r: any, i: number) =>
                                                        i === idx ? { ...r, thoi_gian: e.target.value } : r
                                                      );
                                                      syncProgramRows(next);
                                                    }}
                                                    placeholder="08h00 - 08h30"
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded text-center"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.noi_dung || ''}
                                                    onChange={(e) => {
                                                      const next = programRows.map((r: any, i: number) =>
                                                        i === idx ? { ...r, noi_dung: e.target.value } : r
                                                      );
                                                      syncProgramRows(next);
                                                    }}
                                                    placeholder="Nội dung chương trình..."
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.thanh_phan || ''}
                                                    onChange={(e) => {
                                                      const next = programRows.map((r: any, i: number) =>
                                                        i === idx ? { ...r, thanh_phan: e.target.value } : r
                                                      );
                                                      syncProgramRows(next);
                                                    }}
                                                    placeholder="Thành phần tham dự..."
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 text-center">
                                                  <button
                                                    type="button"
                                                    onClick={() => {
                                                      if (programRows.length <= 1) return;
                                                      syncProgramRows(programRows.filter((_: any, i: number) => i !== idx));
                                                    }}
                                                    disabled={programRows.length <= 1}
                                                    className="p-1 text-slate-400 hover:text-rose-600 transition-colors disabled:opacity-30 cursor-pointer"
                                                  >
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                  </button>
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          syncProgramRows([
                                            ...programRows,
                                            { stt: programRows.length + 1, thoi_gian: '', noi_dung: '', thanh_phan: 'Toàn thể đại biểu' },
                                          ])
                                        }
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                        <span>Thêm dòng chương trình</span>
                                      </button>
                                    </div>
                                  );
                                }

                                if (fKey === 'workshop_assignments' || field.id === 'f-2a-workshop-assignments') {
                                  const parseTaskRows = () => {
                                    if (Array.isArray(formData.ds_phan_cong_hoi_thao) && formData.ds_phan_cong_hoi_thao.length > 0) {
                                      return formData.ds_phan_cong_hoi_thao.map((r: any, idx: number) => {
                                        const nd = String(r.noi_dung || '').replace(/^\d+\.\s*/, '').trim();
                                        const pt = String(r.phu_trach || '').trim();
                                        if (!pt && nd.includes('|')) {
                                          const parts = nd.split('|').map((s) => s.trim());
                                          return { stt: idx + 1, noi_dung: parts[0] || '', phu_trach: parts[1] || 'Ban Tổ chức' };
                                        }
                                        return { stt: idx + 1, noi_dung: nd, phu_trach: pt || 'Nhóm tác giả & Ban Tổ chức' };
                                      });
                                    }
                                    const rawStr = String(formData[fKey] || '');
                                    const lines = rawStr.split('\n').map((s) => s.trim()).filter(Boolean);
                                    if (lines.length > 0) {
                                      return lines.map((line, idx) => {
                                        const clean = line.replace(/^\d+\.\s*/, '').trim();
                                        if (clean.includes('|')) {
                                          const parts = clean.split('|').map((s) => s.trim());
                                          return { stt: idx + 1, noi_dung: parts[0] || '', phu_trach: parts[1] || 'Ban Tổ chức' };
                                        }
                                        return { stt: idx + 1, noi_dung: clean, phu_trach: 'Nhóm tác giả & Ban Tổ chức' };
                                      });
                                    }
                                    return [
                                      { stt: 1, noi_dung: '', phu_trach: '' },
                                    ];
                                  };

                                  const taskRows = parseTaskRows();
                                  const syncTaskRows = (rows: any[]) => {
                                    const normalized = rows.map((r, i) => ({ ...r, stt: i + 1 }));
                                    handleInputChange('ds_phan_cong_hoi_thao', normalized);
                                    handleInputChange(
                                      fKey,
                                      normalized.map((r) => `${r.noi_dung} | ${r.phu_trach}`).join('\n')
                                    );
                                  };

                                  return (
                                    <div className="space-y-3 bg-slate-50/70 p-3.5 border border-slate-200 rounded-lg">
                                      <div className="overflow-x-auto">
                                        <table className="w-full text-xs border-collapse bg-white rounded-md overflow-hidden border border-slate-200">
                                          <thead>
                                            <tr className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                                              <th className="py-2 px-2 text-center w-12 border-r border-slate-200">STT</th>
                                              <th className="py-2 px-3 text-left border-r border-slate-200">Nội dung công việc</th>
                                              <th className="py-2 px-3 text-left w-56 border-r border-slate-200">Phụ trách</th>
                                              <th className="py-2 px-2 text-center w-12">Xóa</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-slate-100">
                                            {taskRows.map((item: any, idx: number) => (
                                              <tr key={idx} className="hover:bg-slate-50/50">
                                                <td className="py-2 px-2 text-center font-mono text-slate-500 border-r border-slate-200">
                                                  {idx + 1}
                                                </td>
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.noi_dung || ''}
                                                    onChange={(e) => {
                                                      const next = taskRows.map((r: any, i: number) =>
                                                        i === idx ? { ...r, noi_dung: e.target.value } : r
                                                      );
                                                      syncTaskRows(next);
                                                    }}
                                                    placeholder="Nội dung công việc..."
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 border-r border-slate-200">
                                                  <input
                                                    type="text"
                                                    value={item.phu_trach || ''}
                                                    onChange={(e) => {
                                                      const next = taskRows.map((r: any, i: number) =>
                                                        i === idx ? { ...r, phu_trach: e.target.value } : r
                                                      );
                                                      syncTaskRows(next);
                                                    }}
                                                    placeholder="Đơn vị / Cá nhân phụ trách..."
                                                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded"
                                                  />
                                                </td>
                                                <td className="py-1.5 px-2 text-center">
                                                  <button
                                                    type="button"
                                                    onClick={() => {
                                                      if (taskRows.length <= 1) return;
                                                      syncTaskRows(taskRows.filter((_: any, i: number) => i !== idx));
                                                    }}
                                                    disabled={taskRows.length <= 1}
                                                    className="p-1 text-slate-400 hover:text-rose-600 transition-colors disabled:opacity-30 cursor-pointer"
                                                  >
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                  </button>
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          syncTaskRows([
                                            ...taskRows,
                                            { stt: taskRows.length + 1, noi_dung: '', phu_trach: '' },
                                          ])
                                        }
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                        <span>Thêm công việc phân công</span>
                                      </button>
                                    </div>
                                  );
                                }

                                if (field.type === 'textarea') {
                                  return (
                                    <textarea
                                      rows={3}
                                      value={formData[fKey] || ''}
                                      onChange={(e) => handleInputChange(fKey, e.target.value)}
                                      placeholder={field.placeholder || `Nhập ${field.label.toLowerCase()}...`}
                                      className={`w-full px-3 py-2 text-sm border rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 ${hasError
                                          ? 'border-rose-400 focus:ring-rose-500 focus:border-rose-500'
                                          : 'border-slate-300 focus:ring-[#0F4C81] focus:border-[#0F4C81]'
                                        }`}
                                    />
                                  );
                                }
                                return (
                                  <input
                                    type="text"
                                    value={formData[fKey] || ''}
                                    onChange={(e) => handleInputChange(fKey, e.target.value)}
                                    placeholder={field.placeholder || `Nhập ${field.label.toLowerCase()}`}
                                    className={`w-full px-3 py-2 text-sm border rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 ${hasError
                                        ? 'border-rose-400 focus:ring-rose-500 focus:border-rose-500'
                                        : 'border-slate-300 focus:ring-[#0F4C81] focus:border-[#0F4C81]'
                                      }`}
                                  />
                                );
                              })()}

                              {field.helpText && <p className="text-[11px] text-slate-500">{field.helpText}</p>}

                              {hasError && (
                                <p className="text-[11px] text-rose-600 font-medium">{errors[fKey]}</p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </fieldset>
          )}

          {Object.keys(errors).length > 0 && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-lg flex items-start sm:items-center gap-2.5 text-xs text-rose-900 shadow-2xs">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
              <div>
                <p className="font-bold text-rose-950">
                  Còn {Object.keys(errors).length} trường thông tin bắt buộc chưa điền!
                </p>
                <p className="text-[11px] text-rose-700 mt-0.5">
                  Vui lòng điền đầy đủ các trường viền đỏ để gửi hồ sơ.
                </p>
              </div>
            </div>
          )}

          {/* Step 1 Actions Footer */}
          {/* Footer cho Bước 1 */}
          {currentStep === 1 && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-4 border-t border-slate-200">
              {!isStep1ReadOnly ? (
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Lưu nháp Tờ trình ({proposalKey})</span>
                </button>
              ) : (
                <span className="text-sm text-slate-500 flex items-center gap-1.5">
                  <Lock className="w-4 h-4 text-slate-400" />
                  <span>Tờ trình ({proposalKey}) đang ở chế độ Chỉ xem</span>
                </span>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {isOnly1aRejected && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleFinalSubmit}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {isSubmitting
                        ? `Đang nộp lại ${proposalKey}...`
                        : `Nộp lại biểu mẫu ${proposalKey} (v${nextVersionNumber})`}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleNextStep1To2}
                  className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold rounded-md transition-colors cursor-pointer ${isOnly1aRejected
                      ? 'text-slate-700 bg-white border border-slate-300 hover:bg-slate-50'
                      : 'text-white bg-[#0F4C81] hover:bg-[#0B3A63] shadow-xs'
                    }`}
                >
                  <span>
                    {isStep2ReadOnly
                      ? `Xem lại Kế hoạch (${planKey})`
                      : `Lưu & Tiếp tục sang Bước 2 (Kế hoạch ${planKey})`}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Footer cho Bước 2 */}
          {currentStep === 2 && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setCurrentStep(1);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{isStep1ReadOnly ? `Xem Tờ trình (${proposalKey})` : `Quay lại Bước 1 (Tờ trình ${proposalKey})`}</span>
              </button>

              <div className="flex items-center gap-2">
                {!isStep2ReadOnly && (
                  <button
                    type="button"
                    onClick={handleSaveDraft}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Lưu nháp</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleNextStep2To3}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md shadow-xs transition-colors cursor-pointer"
                >
                  <span>Tiếp tục sang Bước 3: Kiểm tra &amp; Gửi duyệt</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= STEP 3: WORD PREVIEWS & FINAL SUBMIT ================= */}
      {currentStep === 3 && (
        <div className="space-y-5">
          {/* Header tabs chuyển đổi 1a và 2a */}
          <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewTab('1a')}
                className={`px-3.5 py-2 rounded-md text-sm font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${previewTab === '1a'
                    ? 'bg-[#0F4C81] text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
              >
                <FileText className="w-4 h-4" />
                <span>Tờ trình ({proposalKey})</span>
                {isStep1ReadOnly && (
                  <span className="px-1.5 py-0.5 rounded bg-white/20 text-xs">Chỉ xem</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setPreviewTab('2a')}
                className={`px-3.5 py-2 rounded-md text-sm font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${previewTab === '2a'
                    ? 'bg-[#0F4C81] text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
              >
                <FileText className="w-4 h-4" />
                <span>Kế hoạch ({planKey})</span>
                {isStep2ReadOnly && (
                  <span className="px-1.5 py-0.5 rounded bg-white/20 text-xs">Chỉ xem</span>
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                generateAndDownloadDocx(
                  previewTab === '1a' ? previewDossier1a : previewDossier2a,
                  previewTab === '1a' ? template1a : template2a
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold text-[#0F4C81] bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Tải tệp Word ({(previewTab === '1a' ? proposalKey : planKey).toUpperCase()})</span>
            </button>
          </div>

          {/* Bản xem trước Word chuẩn A4 */}
          <WordDocumentPreview
            dossier={previewTab === '1a' ? previewDossier1a : previewDossier2a}
            template={previewTab === '1a' ? template1a : template2a}
            allowPdfDownload={false}
            allowDocxDownload={false}
          />

          {/* Thẻ đóng gói Bộ hồ sơ kép (Bundle Card) & Thông báo And-Join */}
          <div className="bg-white rounded-lg border border-slate-200 shadow-2xs p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-700 flex items-center justify-center shrink-0">
                <Layers className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Đóng gói Bộ hồ sơ (Tờ trình {proposalKey} &amp; Kế hoạch {planKey})
                </h3>
                <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                  Hệ thống sẽ đóng gói cả 2 văn bản vào một Bộ hồ sơ duy nhất với mã{' '}
                  <strong className="font-mono text-[#0F4C81]">{previewDossier.code}</strong>.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-slate-50 rounded-lg border border-slate-200 text-sm">
              <div>
                <span className="text-slate-500">Tờ trình ({proposalKey}):</span>
                <span className="font-semibold text-slate-900 ml-1.5">Tờ trình xin phê duyệt chuyển giao tri thức</span>
              </div>
              <div>
                <span className="text-slate-500">Kế hoạch ({planKey}):</span>
                <span className="font-semibold text-slate-900 ml-1.5">Kế hoạch tổ chức thực hiện</span>
              </div>
              <div>
                <span className="text-slate-500">Đơn vị trình:</span>
                <span className="font-semibold text-slate-900 ml-1.5">{formData1a.department}</span>
              </div>
              <div>
                <span className="text-slate-500">Cá nhân / Chủ nhiệm:</span>
                <span className="font-semibold text-slate-900 ml-1.5">{formData1a.full_name}</span>
              </div>
              <div className="sm:col-span-2">
                <span className="text-slate-500">Tên đề tài / sản phẩm:</span>
                <span className="font-bold text-blue-900 ml-1.5">{formData1a.ten_de_tai || formData2a.product_name}</span>
              </div>
            </div>

            <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-[#0F4C81] shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                <span className="font-bold">Quy trình xét duyệt đồng bộ: </span>
                Khi gửi hồ sơ, Phòng KH&amp;CN sẽ kiểm tra thể thức từng tệp ({proposalKey} và {planKey}). Khi cả 2 tệp đều đạt yêu cầu, bộ hồ sơ sẽ tự động mở khóa tải PDF để trình ký phòng ban và Ban Giám hiệu.
              </div>
            </div>
          </div>

          {/* Navigation Buttons */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-4 border-t border-slate-200">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setCurrentStep(1);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
              >
                {isStep1ReadOnly ? <Eye className="w-3.5 h-3.5 text-slate-500" /> : <ArrowLeft className="w-3.5 h-3.5" />}
                <span>{isStep1ReadOnly ? `Xem Tờ trình (${proposalKey})` : `Sửa Tờ trình (${proposalKey})`}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCurrentStep(2);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
              >
                {isStep2ReadOnly ? <Eye className="w-4 h-4 text-slate-500" /> : <ArrowLeft className="w-4 h-4" />}
                <span>{isStep2ReadOnly ? `Xem Kế hoạch (${planKey})` : `Sửa Kế hoạch (${planKey})`}</span>
              </button>
            </div>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleFinalSubmit}
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span>
                {isSubmitting
                  ? 'Đang gửi hồ sơ...'
                  : editingDossier
                    ? isOnly1aRejected
                      ? `Nộp lại Tờ trình ${proposalKey} (v${nextVersionNumber})`
                      : isOnly2aRejected
                        ? `Nộp lại Kế hoạch ${planKey} (v${nextVersionNumber})`
                        : `Gửi lại hồ sơ (v${nextVersionNumber})`
                    : 'Gửi hồ sơ duyệt'}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
