import React, { useState, useMemo, useRef } from 'react';
import {
  ArrowLeft,
  Save,
  Send,
  Download,
  AlertCircle,
  Check,
  UserCheck,
  Copy,
  Files,
  Upload,
  FileText,
  Edit,
  X,
} from 'lucide-react';
import { WordTemplate, Dossier, UserProfile, ActiveNavTab } from '../types';
import { DepartmentSelect } from '../components/common';
import { loadPersonalProfile } from '../utils/personalProfile';
import { generateAndDownloadDocx } from '../utils/docxExport';
import { useToast } from '../contexts/ToastContext';
import { useDossiers } from '../contexts/DossierContext';
import { resubmitDossierWithFiles, MAX_TOTAL_UPLOAD_BYTES, formatUploadSize } from '../services/api';

interface DynamicDossierFormViewProps {
  template: WordTemplate;
  currentUser: UserProfile;
  editingDossier?: Dossier | null;
  existingDossiers?: Dossier[];
  onSaveDraft: (dossier: Dossier) => void | Promise<Dossier | void>;
  onSubmitDossier: (dossier: Dossier) => void | Promise<void>;
  onCancel: () => void;
  onNavigate: (tab: ActiveNavTab) => void;
}

export const DynamicDossierFormView: React.FC<DynamicDossierFormViewProps> = ({
  template,
  currentUser,
  editingDossier,
  existingDossiers = [],
  onSaveDraft,
  onSubmitDossier,
  onCancel,
  onNavigate,
}) => {
  const { showToast } = useToast();
  const { reloadAll } = useDossiers();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [revisionEditMode, setRevisionEditMode] = useState<'form' | 'upload'>('form');
  const [revisionUploadFiles, setRevisionUploadFiles] = useState<File[]>([]);
  const [revisionUploadNote, setRevisionUploadNote] = useState('');
  const [isUploadingRevision, setIsUploadingRevision] = useState(false);
  const isSubmittingRef = useRef(false);
  const isReturnedRevisionDossier = Boolean(
    editingDossier &&
      ['RETURNED_FOR_REVISION', 'NEEDS_REVISION'].includes(String(editingDossier.status || '').toUpperCase())
  );
  const revisionNoteText =
    (editingDossier as any)?.revision_note ||
    editingDossier?.revisionNote ||
    (editingDossier as any)?.review_notes ||
    editingDossier?.reviewNotes ||
    '';
  const nextVersionNumber = Number(editingDossier?.current_version || editingDossier?.currentVersion || 1) + 1;
  const sessionIdentityRef = useRef<{ id: string; code: string; persisted: Dossier | null }>({
    id: editingDossier?.id || `hs-${Date.now()}`,
    code: editingDossier?.code || `CGCN-2026-${Math.floor(1000 + Math.random() * 9000)}`,
    persisted: editingDossier || null,
  });

  const todayIsoDate = (() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  })();

  const [formData, setFormData] = useState<Record<string, any>>(() => {
    const profile = loadPersonalProfile(currentUser);
    const officialEmail =
      profile?.officialEmail ||
      (currentUser.email?.toLowerCase().endsWith('@ctump.edu.vn') ? currentUser.email : '');
    const defaults: Record<string, any> = {
      department: profile?.department || currentUser.department || 'Khoa Y',
      document_date: todayIsoDate,
      ho_ten: profile?.fullName || currentUser.name || '',
      full_name: profile?.fullName || currentUser.name || '',
      truong_don_vi: profile?.departmentHead || '',
      chuc_danh: profile?.position || currentUser.title || '',
      dien_thoai: profile?.phone || currentUser.phone || '',
      phone: profile?.phone || currentUser.phone || '',
      email: officialEmail,
    };
    const rawSaved = {
      ...((editingDossier as any)?.form_data || {}),
      ...(editingDossier?.formData || {}),
    };
    const saved = Object.fromEntries(
      Object.entries(rawSaved).filter(([, v]) => v !== undefined && v !== null && v !== '')
    );
    return { ...defaults, ...saved };
  });

  const groupedSections = useMemo(() => {
    const map = new Map<string, typeof template.fields>();
    const sorted = [...(template.fields || [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    for (const field of sorted) {
      const sec = field.section || 'Thông tin biểu mẫu';
      if (!map.has(sec)) map.set(sec, []);
      map.get(sec)!.push(field);
    }
    return Array.from(map.entries());
  }, [template.fields]);

  const inheritableDossiers = useMemo(() => {
    const email = (currentUser.email || '').toLowerCase();
    return existingDossiers
      .filter((d) => {
        if (editingDossier && d.id === editingDossier.id) return false;
        const ownerEmail = (d.createdBy?.email || (d as any).applicant_email || '').toLowerCase();
        return !email || !ownerEmail || ownerEmail === email || currentUser.role === 'ADMIN';
      })
      .slice(0, 30);
  }, [existingDossiers, editingDossier, currentUser]);

  const handleInheritFromDossier = (dossierId: string) => {
    if (!dossierId) return;
    const src = inheritableDossiers.find((d) => d.id === dossierId);
    if (!src) return;

    const mergedSrc: Record<string, any> = {
      ...((src as any).form_data_2a || src.formData2a || {}),
      ...((src as any).form_data_1a || src.formData1a || {}),
      ...((src as any).form_data || {}),
      ...(src.formData || {}),
    };

    const aliasMap: Record<string, string[]> = {
      ten_de_tai: ['ten_de_tai', 'research_title', 'product_name', 'ten_san_pham'],
      ho_ten: ['ho_ten', 'full_name', 'applicant_name'],
      department: ['department', 'department_name', 'don_vi'],
      don_vi_uppercase: ['department', 'department_name', 'don_vi', 'don_vi_uppercase'],
      truong_don_vi: ['truong_don_vi', 'department_head'],
      dien_thoai: ['dien_thoai', 'phone'],
      email: ['email'],
      muc_dich: ['muc_dich', 'purpose'],
      nhu_cau_tiep_nhan: ['nhu_cau_tiep_nhan', 'receiving_unit_need'],
      dap_ung_thuc_hien: ['dap_ung_thuc_hien', 'transfer_capability'],
      muc_tieu: ['muc_tieu', 'transfer_objective'],
      doi_tuong: ['doi_tuong', 'transfer_object'],
      phuong_thuc: ['phuong_thuc', 'transfer_method'],
      hinh_thuc: ['hinh_thuc', 'transfer_form'],
      quyen_chuyen_giao: ['quyen_chuyen_giao', 'transfer_rights'],
      thoi_gian: ['thoi_gian', 'transfer_date', 'transfer_time'],
      dia_diem: ['dia_diem', 'transfer_location'],
      thanh_phan: ['thanh_phan', 'participants'],
      kinh_phi: ['kinh_phi', 'budget', 'transfer_cost'],
      ben_nhan_chuyen_giao: ['ben_nhan_chuyen_giao', 'receiving_party'],
      nhom_tac_gia: ['nhom_tac_gia', 'authors_group'],
      loai_hinh_san_pham: ['loai_hinh_san_pham', 'product_type'],
    };

    let copiedCount = 0;
    const patch: Record<string, any> = {};

    for (const field of template.fields || []) {
      const key = field.name || field.id;
      const candidates = [key, ...(aliasMap[key] || [])];
      for (const c of candidates) {
        const val = mergedSrc[c];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          patch[key] = typeof val === 'string' ? val : String(val);
          copiedCount += 1;
          break;
        }
      }
    }

    if (copiedCount > 0) {
      setFormData((prev) => ({ ...prev, ...patch }));
      showToast(`Đã kế thừa tự động ${copiedCount} mục từ hồ sơ ${src.code}!`);
    } else {
      showToast(`Hồ sơ ${src.code} không có mục trùng khớp với biểu mẫu này.`, 'error');
    }
  };

  const handleFieldChange = (key: string, val: any) => {
    setFormData((prev) => ({ ...prev, [key]: val }));
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleApplyProfile = () => {
    const profile = loadPersonalProfile(currentUser);
    if (!profile) {
      showToast(
        'Chưa có Hồ sơ cá nhân. Mở menu tài khoản góc phải → "Hồ sơ cá nhân" để thiết lập.',
        'error'
      );
      return;
    }
    setFormData((prev) => ({
      ...prev,
      ...(profile.fullName ? { ho_ten: profile.fullName, full_name: profile.fullName } : {}),
      ...(profile.department ? { department: profile.department } : {}),
      ...(profile.departmentHead ? { truong_don_vi: profile.departmentHead } : {}),
      ...(profile.position ? { chuc_danh: profile.position } : {}),
      ...(profile.phone ? { dien_thoai: profile.phone, phone: profile.phone } : {}),
      ...(profile.officialEmail ? { email: profile.officialEmail } : {}),
    }));
    showToast('Đã tự động điền thông tin từ Hồ sơ cá nhân!');
  };

  const validate = (): boolean => {
    const nextErrors: Record<string, string> = {};
    for (const field of template.fields || []) {
      const key = field.name || field.key || field.id;
      const val = formData[key];
      if (field.required && (val === undefined || val === null || String(val).trim() === '')) {
        nextErrors[key] = `${field.label} là trường bắt buộc`;
      }
    }
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const buildDossierPayload = (status: Dossier['status']): Dossier => {
    const active = editingDossier || sessionIdentityRef.current.persisted;
    const id = active?.id || sessionIdentityRef.current.id;
    const code = active?.code || sessionIdentityRef.current.code;
    const nowIso = new Date().toISOString();
    const topicTitle = formData.ten_de_tai || formData.title || template.title;

    return {
      ...active,
      id,
      code,
      title: `${template.title}: ${topicTitle}`,
      ten_de_tai: formData.ten_de_tai || '',
      truong_don_vi: formData.truong_don_vi || '',
      templateId: template.id,
      templateTitle: template.title,
      templateCode: template.code,
      createdBy: active?.createdBy || currentUser,
      assignedManager: {
        name: 'Phòng KH&CN',
        email: 'khcn@ctump.edu.vn',
        department: 'Phòng Khoa học & Công nghệ',
      },
      createdAt: active?.createdAt || nowIso,
      submittedAt: status === 'DRAFT' ? undefined : nowIso,
      status,
      current_version: active?.current_version || 1,
      currentVersion: active?.currentVersion || 1,
      formData,
      form_data: formData,
      timeline: active?.timeline || [],
    };
  };

  const handleDownloadPreviewDocx = async () => {
    try {
      setIsDownloading(true);
      const previewDossier = buildDossierPayload('DRAFT');
      await generateAndDownloadDocx(previewDossier, template);
    } catch (err: any) {
      showToast(err.message || 'Không thể xuất file Word xem thử.', 'error');
    } finally {
      setIsDownloading(false);
    }
  };

  const handleSaveDraftClick = async () => {
    if (isSubmittingRef.current || isSubmitting) return;
    try {
      isSubmittingRef.current = true;
      setIsSubmitting(true);
      const payload = buildDossierPayload('DRAFT');
      const saved = await onSaveDraft(payload);
      if (saved && typeof saved === 'object' && 'id' in saved) {
        sessionIdentityRef.current = {
          id: saved.id,
          code: saved.code || sessionIdentityRef.current.code,
          persisted: saved,
        };
      }
      setSaveSuccessMsg('Đã lưu bản nháp thành công! Bạn có thể mở lại trong "Hồ sơ của tôi".');
      setTimeout(() => setSaveSuccessMsg(null), 4000);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSubmitClick = async () => {
    if (isSubmittingRef.current || isSubmitting) return;
    if (!validate()) {
      showToast('Vui lòng điền đầy đủ các trường bắt buộc.', 'error');
      return;
    }
    try {
      isSubmittingRef.current = true;
      setIsSubmitting(true);
      const payload = buildDossierPayload('SUBMITTED');
      await onSubmitDossier(payload);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 w-full pt-1 pb-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={onCancel}
            className="text-sm text-slate-600 hover:text-slate-900 inline-flex items-center gap-1.5 py-1 mb-0.5 font-medium transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Quay lại</span>
          </button>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            {editingDossier ? `Chỉnh sửa hồ sơ: ${editingDossier.code}` : 'Lập hồ sơ mới'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isDownloading}
            onClick={handleDownloadPreviewDocx}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>
              {isDownloading
                ? 'Đang xuất...'
                : template.bundleFiles && template.bundleFiles.length > 1
                ? `Tải bộ Word (${template.bundleFiles.length} tệp)`
                : 'Tải Word xem trước'}
            </span>
          </button>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleSubmitClick}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span>{isSubmitting ? 'Đang gửi...' : 'Gửi hồ sơ duyệt'}</span>
          </button>
        </div>
      </div>

      {/* Template Banner */}
      <div className="bg-white px-4 py-3.5 rounded-lg border border-slate-200 shadow-2xs space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="font-mono text-xs font-bold text-[#0F4C81] bg-blue-50/80 px-2.5 py-0.5 rounded-md border border-blue-200">
              {template.code}
            </span>
            <h2 className="text-base font-bold text-slate-900 truncate">{template.title}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {inheritableDossiers.length > 0 && (
              <div className="inline-flex items-center gap-1.5 bg-blue-50 border border-blue-200 rounded-md px-2.5 py-1.5">
                <Copy className="w-3.5 h-3.5 text-[#0F4C81] shrink-0" />
                <select
                  defaultValue=""
                  onChange={(e) => {
                    handleInheritFromDossier(e.target.value);
                    e.target.value = '';
                  }}
                  className="text-xs font-semibold text-[#0F4C81] bg-transparent focus:outline-none cursor-pointer max-w-[240px]"
                >
                  <option value="">Kế thừa dữ liệu từ hồ sơ cũ...</option>
                  {inheritableDossiers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {d.title || d.ten_de_tai || d.templateTitle}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button
              type="button"
              onClick={handleApplyProfile}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer"
            >
              <UserCheck className="w-3.5 h-3.5 text-[#0F4C81]" />
              <span>Điền từ thông tin cá nhân</span>
            </button>
          </div>
        </div>

        {template.bundleFiles && template.bundleFiles.length > 1 && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
            <span className="font-semibold text-[#0F4C81] inline-flex items-center gap-1">
              <Files className="w-3.5 h-3.5" />
              Điền 1 lần, tự động xuất {template.bundleFiles.length} tệp Word:
            </span>
            {template.bundleFiles.map((bf, i) => (
              <span
                key={`${bf.fileName}-${i}`}
                className="px-2 py-0.5 rounded bg-slate-50 border border-slate-200 text-slate-700"
              >
                {i + 1}. {bf.label || bf.originalName || bf.fileName}
              </span>
            ))}
          </div>
        )}
      </div>

      {saveSuccessMsg && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800 flex items-center justify-between">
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

      {/* Nội dung góp ý & Chọn cách cập nhật khi hồ sơ bị trả về */}
      {isReturnedRevisionDossier && editingDossier && (
        <div className="space-y-3">
          {revisionNoteText && (
            <div className="p-4 bg-rose-50 border border-rose-300 rounded-lg space-y-1.5 text-sm text-rose-950">
              <div className="flex items-center gap-1.5 font-bold text-rose-800">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Nội dung cần chỉnh sửa theo góp ý của Phòng KH&amp;CN:</span>
              </div>
              <p className="pl-5 font-semibold text-rose-900 whitespace-pre-line">"{revisionNoteText}"</p>
              <p className="text-xs text-rose-700 pl-5">
                Thầy/Cô có thể chọn <strong>Chỉnh sửa trên Form</strong> hoặc <strong>Tải tệp đã sửa từ máy lên</strong>.
              </p>
            </div>
          )}

          <div className="bg-white rounded-lg border border-slate-200 p-4 space-y-4 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Chọn cách cập nhật hồ sơ trả về
              </span>
              <div className="inline-flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => setRevisionEditMode('form')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                    revisionEditMode === 'form'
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
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                    revisionEditMode === 'upload'
                      ? 'bg-[#0F4C81] text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Tải tệp đã sửa từ máy</span>
                </button>
              </div>
            </div>

            {revisionEditMode === 'upload' && (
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
                          onClick={() => setRevisionUploadFiles((prev) => prev.filter((_, i) => i !== idx))}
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
                        const updated = await resubmitDossierWithFiles(
                          editingDossier.id,
                          revisionUploadFiles,
                          { targetForm: '1a', note: revisionUploadNote }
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
        </div>
      )}

      {/* Dynamic Sections */}
      {(!isReturnedRevisionDossier || revisionEditMode === 'form') && groupedSections.map(([sectionName, sectionFields]) => (
        <div key={sectionName} className="bg-white rounded-lg border border-slate-200 shadow-2xs overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
              {sectionName}
            </h3>
            <span className="text-xs text-slate-600 bg-white border border-slate-200 px-2.5 py-0.5 rounded-md font-medium">
              {sectionFields.length} mục thông tin
            </span>
          </div>

          <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
            {sectionFields.map((field) => {
              const key = field.name || field.key || field.id;
              const isFullWidth = field.type === 'textarea' || key === 'ten_de_tai';
              const hasError = Boolean(errors[key]);

              return (
                <div
                  key={field.id || key}
                  className={`space-y-1.5 ${isFullWidth ? 'md:col-span-2' : ''}`}
                >
                  <label className="block text-sm font-semibold text-slate-700">
                    {field.label} {field.required && <span className="text-rose-500">*</span>}
                  </label>

                  {key === 'department' || field.type === 'select' ? (
                    <DepartmentSelect
                      value={formData[key] || ''}
                      onChange={(val) => handleFieldChange(key, val)}
                      hasError={hasError}
                    />
                  ) : field.type === 'textarea' ? (
                    <textarea
                      rows={3}
                      value={formData[key] || ''}
                      onChange={(e) => handleFieldChange(key, e.target.value)}
                      placeholder={field.placeholder || `Nhập ${field.label.toLowerCase()}...`}
                      className={`w-full px-3 py-2 text-sm border rounded-md text-slate-900 focus:outline-none focus:ring-1 ${
                        hasError
                          ? 'border-rose-400 focus:ring-rose-500 focus:border-rose-500'
                          : 'border-slate-300 focus:ring-[#0F4C81] focus:border-[#0F4C81]'
                      }`}
                    />
                  ) : (
                    <input
                      type={
                        field.type === 'date'
                          ? 'date'
                          : field.type === 'number'
                          ? 'number'
                          : field.type === 'email'
                          ? 'email'
                          : field.type === 'tel'
                          ? 'tel'
                          : 'text'
                      }
                      value={formData[key] ?? ''}
                      onChange={(e) => handleFieldChange(key, e.target.value)}
                      placeholder={field.placeholder || `Nhập ${field.label.toLowerCase()}...`}
                      className={`w-full px-3 py-2 text-sm border rounded-md text-slate-900 focus:outline-none focus:ring-1 ${
                        hasError
                          ? 'border-rose-400 focus:ring-rose-500 focus:border-rose-500'
                          : 'border-slate-300 focus:ring-[#0F4C81] focus:border-[#0F4C81]'
                      }`}
                    />
                  )}

                  {hasError && <p className="text-xs text-rose-600 font-medium">{errors[key]}</p>}
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {Object.keys(errors).length > 0 && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-lg flex items-center gap-2 text-sm text-rose-800">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>Vui lòng điền đầy đủ {Object.keys(errors).length} mục bắt buộc còn thiếu.</span>
        </div>
      )}

      {/* Footer Actions */}
      {(!isReturnedRevisionDossier || revisionEditMode === 'form') && (
      <div className="bg-white border border-slate-200 rounded-lg shadow-2xs px-4 py-3 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <button
          type="button"
          disabled={isSubmitting}
          onClick={handleSaveDraftClick}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors disabled:opacity-50 cursor-pointer"
        >
          <Save className="w-4 h-4" />
          <span>{isSubmitting ? 'Đang lưu nháp...' : 'Lưu nháp'}</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isDownloading}
            onClick={handleDownloadPreviewDocx}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>
              {template.bundleFiles && template.bundleFiles.length > 1
                ? `Tải bộ Word (${template.bundleFiles.length} tệp)`
                : 'Tải Word xem trước'}
            </span>
          </button>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleSubmitClick}
            className="inline-flex items-center justify-center gap-1.5 px-5 py-2 text-sm font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span>{isSubmitting ? 'Đang gửi...' : 'Gửi hồ sơ duyệt'}</span>
          </button>
        </div>
      </div>
      )}
    </div>
  );
};
