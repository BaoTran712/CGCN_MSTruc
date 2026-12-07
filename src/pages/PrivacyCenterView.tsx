import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Download,
  FileText,
  Send,
  Clock,
  AlertTriangle,
  CheckCircle2,
  UserX,
  KeyRound,
  Lock,
  Activity,
  Bell,
  X,
} from 'lucide-react';
import type {
  User,
  PrivacySummary,
  DsarRequestType,
  DsarStatus,
  DataSubjectRequestItem,
  SecurityIncidentItem,
  MfaStatus,
  MfaSetupPayload,
  SecurityAuditLogItem,
  AuditChainVerificationResult,
} from '../types';
import { isAdminUser } from '../constants';
import * as api from '../services/api';
import { useToast } from '../contexts/ToastContext';
import { PrivacyPolicyModal } from '../components/modals/PrivacyPolicyModal';

interface PrivacyCenterViewProps {
  currentUser: User;
  onSummaryUpdated?: (summary: PrivacySummary) => void;
}

const REQUEST_TYPE_LABELS: Record<DsarRequestType, string> = {
  RECTIFY: 'Cập nhật / đính chính thông tin tài khoản',
  RESTRICT: 'Hạn chế sử dụng thông tin cá nhân',
  WITHDRAW_CONSENT: 'Ngừng nhận thông báo tự động',
  ACCESS_EXPORT: 'Yêu cầu cung cấp bản sao thông tin tài khoản',
  ERASURE: 'Đóng và xóa / ẩn danh hóa tài khoản',
};

const REQUEST_STATUS_LABELS: Record<DsarStatus, string> = {
  PENDING: 'Đang chờ tiếp nhận',
  ACKNOWLEDGED: 'Đã tiếp nhận',
  IN_PROGRESS: 'Đang xử lý',
  COMPLETED: 'Đã hoàn tất',
  REJECTED_LEGAL_HOLD: 'Bảo lưu hồ sơ công vụ theo quy định',
};

function formatDateTimeVi(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const PrivacyCenterView: React.FC<PrivacyCenterViewProps> = ({
  currentUser,
  onSummaryUpdated,
}) => {
  const { showToast } = useToast();
  const isAdmin = isAdminUser(currentUser);

  const [subTab, setSubTab] = useState<
    'personal' | 'admin_dsar' | 'admin_incidents' | 'admin_sec_audit'
  >('personal');
  const [summary, setSummary] = useState<PrivacySummary | null>(null);
  const [adminRequests, setAdminRequests] = useState<DataSubjectRequestItem[]>([]);
  const [incidents, setIncidents] = useState<SecurityIncidentItem[]>([]);
  const [mfaStatus, setMfaStatus] = useState<MfaStatus>({ enabled: false, verifiedAt: null });
  const [mfaSetup, setMfaSetup] = useState<MfaSetupPayload | null>(null);
  const [mfaCodeInput, setMfaCodeInput] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [secLogs, setSecLogs] = useState<SecurityAuditLogItem[]>([]);
  const [chainVerification, setChainVerification] = useState<AuditChainVerificationResult | null>(null);
  const [showPolicyModal, setShowPolicyModal] = useState(false);
  const [showSupportModal, setShowSupportModal] = useState(false);

  // Simple instant toggle for email notification consent
  const [emailConsentChecked, setEmailConsentChecked] = useState(false);
  const [isSavingConsent, setIsSavingConsent] = useState(false);

  // Compact user support request modal state
  const [requestType, setRequestType] = useState<DsarRequestType>('RECTIFY');
  const [requestDetails, setRequestDetails] = useState('');
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);

  // Admin DSAR state + 2-step confirmation for account anonymization
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});
  const [confirmAnonymizeItem, setConfirmAnonymizeItem] = useState<DataSubjectRequestItem | null>(null);

  // Admin Incident form state (full fields including consequences & occurrence time)
  const [incTitle, setIncTitle] = useState('');
  const [incSeverity, setIncSeverity] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('HIGH');
  const [incNature, setIncNature] = useState('');
  const [incDataTypes, setIncDataTypes] = useState('Họ tên, Email công vụ, Đơn vị công tác');
  const [incSubjects, setIncSubjects] = useState(1);
  const [incConsequences, setIncConsequences] = useState('');
  const [incMeasures, setIncMeasures] = useState('');
  const [isCreatingIncident, setIsCreatingIncident] = useState(false);

  const loadPrivacyData = async () => {
    try {
      const [myData, mfaInfo] = await Promise.all([
        api.getMyPrivacySummary(),
        api.getMfaStatus().catch(() => ({ enabled: false, verifiedAt: null })),
      ]);
      setSummary(myData);
      setMfaStatus(mfaInfo);
      onSummaryUpdated?.(myData);
      const emailStatus = myData.consents.find((c) => c.purposeCode === 'EMAIL_NOTIFICATION');
      setEmailConsentChecked(Boolean(emailStatus?.granted));

      if (isAdmin) {
        const [reqList, incList, auditList] = await Promise.all([
          api.getAdminPrivacyRequests(),
          api.getSecurityIncidents(),
          api.getSecurityAuditLogs(100).catch(() => []),
        ]);
        setAdminRequests(reqList);
        setIncidents(incList);
        setSecLogs(auditList);
      }
    } catch (err: any) {
      showToast(err.message || 'Không thể tải cài đặt tài khoản.', 'error');
    }
  };

  useEffect(() => {
    loadPrivacyData();
  }, [currentUser.id, isAdmin]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowSupportModal(false);
        setConfirmAnonymizeItem(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleToggleEmailNotification = async () => {
    if (!summary || isSavingConsent) return;
    const nextValue = !emailConsentChecked;
    setEmailConsentChecked(nextValue);
    setIsSavingConsent(true);
    try {
      const updated = await api.saveMyConsents({
        policyVersion: summary.activePolicy.version,
        consents: {
          ACCOUNT_AUTH: true,
          DOSSIER_PROCESSING: true,
          EMAIL_NOTIFICATION: nextValue,
        },
      });
      setSummary(updated);
      onSummaryUpdated?.(updated);
      showToast(
        nextValue
          ? 'Đã bật thông báo tiến trình hồ sơ qua Email.'
          : 'Đã tắt thông báo tiến trình hồ sơ qua Email.'
      );
    } catch (err: any) {
      setEmailConsentChecked(!nextValue);
      showToast(err.message || 'Không thể lưu tùy chọn thông báo.', 'error');
    } finally {
      setIsSavingConsent(false);
    }
  };

  const handleSubmitSupportRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmittingRequest(true);
    try {
      await api.createPrivacyRequest({
        requestType,
        details: requestDetails.trim(),
      });
      setRequestDetails('');
      await loadPrivacyData();
      showToast('Đã gửi yêu cầu hỗ trợ tài khoản thành công.');
    } catch (err: any) {
      showToast(err.message || 'Không thể gửi yêu cầu.', 'error');
    } finally {
      setIsSubmittingRequest(false);
    }
  };

  const handleAdminResolveDsar = async (
    item: DataSubjectRequestItem,
    status: DsarStatus,
    executeAnonymize = false
  ) => {
    try {
      const note = adminNotes[item.id] ?? item.resolutionNote ?? '';
      await api.updateAdminPrivacyRequest(item.id, {
        status,
        resolutionNote: note,
        executeAnonymize,
      });
      setConfirmAnonymizeItem(null);
      await loadPrivacyData();
      showToast(
        executeAnonymize
          ? 'Đã ẩn danh hóa tài khoản cá nhân và bảo lưu hồ sơ công vụ đã ký duyệt.'
          : 'Đã cập nhật trạng thái xử lý yêu cầu.'
      );
    } catch (err: any) {
      showToast(err.message || 'Lỗi khi xử lý yêu cầu.', 'error');
    }
  };

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsCreatingIncident(true);
    try {
      await api.createSecurityIncident({
        title: incTitle,
        severity: incSeverity,
        incidentNature: incNature,
        affectedDataTypes: incDataTypes,
        estimatedSubjects: incSubjects,
        consequences: incConsequences,
        containmentMeasures: incMeasures,
      });
      setIncTitle('');
      setIncNature('');
      setIncConsequences('');
      setIncMeasures('');
      await loadPrivacyData();
      showToast('Đã ghi nhận hồ sơ sự cố và bắt đầu tính hạn 72 giờ.');
    } catch (err: any) {
      showToast(err.message || 'Không thể ghi nhận hồ sơ sự cố.', 'error');
    } finally {
      setIsCreatingIncident(false);
    }
  };

  const handleExportMau08 = async (incidentId: string) => {
    try {
      const report = await api.getIncidentMau08(incidentId);
      downloadTextFile(
        `Mau-08-A05-${incidentId}.md`,
        report.markdown,
        'text/markdown;charset=utf-8'
      );
      showToast('Đã tải xuống báo cáo Mẫu số 08!');
    } catch (err: any) {
      showToast(err.message || 'Không thể kết xuất Mẫu số 08.', 'error');
    }
  };

  const handleAdminExportUserData = async (item: DataSubjectRequestItem) => {
    try {
      const payload = await api.exportUserPersonalDataByAdmin(item.userId);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `CTUMP-DuLieuCaNhan-${item.userId}-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast(`Đã xuất bản sao dữ liệu cho ${item.requesterName}.`);
    } catch (err: any) {
      showToast(err.message || 'Không thể xuất dữ liệu người dùng.', 'error');
    }
  };

  const handleExportMau08Docx = async (incidentId: string) => {
    try {
      await api.downloadIncidentMau08Docx(incidentId);
      showToast('Đã tải tệp Word Mẫu số 08 (.docx) chuẩn NĐ 356/2025/NĐ-CP.');
    } catch (err: any) {
      showToast(err.message || 'Không thể xuất file Word Mẫu số 08.', 'error');
    }
  };

  const handleMarkIncidentProgress = async (
    incident: SecurityIncidentItem,
    patch: Parameters<typeof api.updateSecurityIncident>[1]
  ) => {
    try {
      await api.updateSecurityIncident(incident.id, patch);
      await loadPrivacyData();
      showToast('Đã cập nhật trạng thái sự cố.');
    } catch (err: any) {
      showToast(err.message || 'Không thể cập nhật sự cố.', 'error');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.changeMyPassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      showToast('Đã cập nhật mật khẩu thành công!');
    } catch (err: any) {
      showToast(err.message || 'Không thể đổi mật khẩu.', 'error');
    }
  };

  const handleStartMfaSetup = async () => {
    try {
      const data = await api.setupMfa();
      setMfaSetup(data);
      setMfaCodeInput('');
      showToast('Đã tạo khóa bí mật 2FA. Nhập vào ứng dụng Authenticator và xác nhận mã 6 số.');
    } catch (err: any) {
      showToast(err.message || 'Không thể khởi tạo 2FA.', 'error');
    }
  };

  const handleVerifyEnableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.verifyEnableMfa(mfaCodeInput);
      setMfaSetup(null);
      setMfaCodeInput('');
      await loadPrivacyData();
      showToast('Đã bật Xác thực 2 lớp (2FA) thành công!');
    } catch (err: any) {
      showToast(err.message || 'Mã xác thực 6 số không đúng.', 'error');
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.disableMfa(mfaCodeInput);
      setMfaCodeInput('');
      await loadPrivacyData();
      showToast('Đã tắt Xác thực 2 lớp (2FA).');
    } catch (err: any) {
      showToast(err.message || 'Không thể tắt 2FA.', 'error');
    }
  };

  const handleVerifyHashChain = async () => {
    try {
      const res = await api.verifySecurityAuditChain();
      setChainVerification(res);
      showToast(
        res.valid
          ? `Toàn vẹn 100%: ${res.totalChecked} bản ghi nhật ký an ninh hợp lệ!`
          : `CẢNH BÁO: ${res.reason}`,
        res.valid ? 'success' : 'error'
      );
    } catch (err: any) {
      showToast(err.message || 'Lỗi khi kiểm tra nhật ký.', 'error');
    }
  };

  const renderSlaBadge = (slaState: DataSubjectRequestItem['slaState']) => {
    switch (slaState) {
      case 'OVERDUE':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800">
            <AlertTriangle className="w-3 h-3" /> Quá hạn
          </span>
        );
      case 'DUE_SOON':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900">
            <Clock className="w-3 h-3" /> Sắp đến hạn
          </span>
        );
      case 'COMPLETED':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">
            <CheckCircle2 className="w-3 h-3" /> Đã hoàn tất
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-100 text-sky-800">
            <Clock className="w-3 h-3" /> Trong hạn
          </span>
        );
    }
  };

  const hasPassword = currentUser.hasPassword !== false;

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12">
      {/* Header gọn gàng */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-0.5">
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Cài đặt cá nhân &amp; Bảo mật
          </h1>
          <p className="text-sm text-slate-500">
            Quản lý thông báo email, mật khẩu và xác thực 2 lớp cho tài khoản của bạn.
          </p>
        </div>
      </div>

      {/* Thanh chuyển tab chỉ hiện cho Quản trị viên */}
      {isAdmin && (
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
          <button
            type="button"
            onClick={() => setSubTab('personal')}
            className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
              subTab === 'personal'
                ? 'bg-[#0F4C81] text-white'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            Cài đặt cá nhân
          </button>
          <button
            type="button"
            onClick={() => setSubTab('admin_dsar')}
            className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
              subTab === 'admin_dsar'
                ? 'bg-[#0F4C81] text-white'
                : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            Yêu cầu dữ liệu ({adminRequests.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('admin_incidents')}
            className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
              subTab === 'admin_incidents'
                ? 'bg-rose-700 text-white'
                : 'bg-rose-50 text-rose-900 hover:bg-rose-100 border border-rose-200'
            }`}
          >
            Sự cố bảo mật 72h ({incidents.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('admin_sec_audit')}
            className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer ${
              subTab === 'admin_sec_audit'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-800 hover:bg-slate-200 border border-slate-300'
            }`}
          >
            Nhật ký an ninh ({secLogs.length})
          </button>
        </div>
      )}

      {/* TAB CÁ NHÂN: TỐI GIẢN BẬT/TẮT + MẬT KHẨU + 2FA */}
      {subTab === 'personal' && (
        <div className="space-y-5">
          {/* Công tắc bật/tắt Email đơn giản */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-blue-50 text-[#0F4C81] flex items-center justify-center shrink-0 mt-0.5">
                <Bell className="w-4 h-4" />
              </div>
              <div className="space-y-0.5">
                <p className="font-bold text-sm text-slate-900">
                  Thông báo tiến trình hồ sơ qua Email
                </p>
                <p className="text-xs text-slate-500">
                  Tự động gửi email khi hồ sơ được duyệt, yêu cầu bổ sung hoặc hoàn tất ký ban hành.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={emailConsentChecked}
              aria-label="Bật hoặc tắt thông báo tiến trình hồ sơ qua Email"
              disabled={isSavingConsent || !summary}
              onClick={handleToggleEmailNotification}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                emailConsentChecked ? 'bg-[#0F4C81]' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                  emailConsentChecked ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Mật khẩu & Xác thực 2 lớp (Mở cho tất cả vai trò) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form
              onSubmit={handleChangePassword}
              className="bg-white rounded-xl border border-slate-200 p-5 space-y-4"
            >
              <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
                <KeyRound className="w-5 h-5 text-[#0F4C81]" />
                <span>{hasPassword ? 'Đổi mật khẩu' : 'Tạo mật khẩu đăng nhập'}</span>
              </div>
              <p className="text-xs text-slate-500">
                Mật khẩu tối thiểu <strong>12 ký tự</strong>, gồm chữ hoa, chữ thường và chữ số.
              </p>
              {hasPassword && (
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Mật khẩu hiện tại
                  </label>
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full px-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg"
                    required
                  />
                </div>
              )}
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">Mật khẩu mới</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Tối thiểu 12 ký tự (Chữ hoa + chữ thường + số)"
                  className="w-full px-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg cursor-pointer"
              >
                Cập nhật mật khẩu
              </button>
            </form>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
                  <Lock className="w-5 h-5 text-emerald-700" />
                  <span>Xác thực 2 lớp (2FA)</span>
                </div>
                <span
                  className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                    mfaStatus.enabled
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {mfaStatus.enabled ? 'ĐANG BẬT' : 'CHƯA BẬT'}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Tăng cường bảo vệ tài khoản bằng mã xác thực 6 chữ số từ ứng dụng Google Authenticator hoặc Microsoft Authenticator.
              </p>

              {!mfaStatus.enabled && !mfaSetup && (
                <button
                  type="button"
                  onClick={handleStartMfaSetup}
                  className="px-4 py-2 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg cursor-pointer"
                >
                  Bật xác thực 2 lớp
                </button>
              )}

              {mfaSetup && (
                <form
                  onSubmit={handleVerifyEnableMfa}
                  className="space-y-3 p-4 rounded-lg bg-slate-50 border border-slate-200"
                >
                  <div className="text-xs space-y-1">
                    <p className="font-semibold text-slate-800">
                      1. Nhập khóa bí mật vào ứng dụng Authenticator:
                    </p>
                    <code className="block p-2 bg-white border rounded font-mono text-sm font-bold text-[#0F4C81] select-all">
                      {mfaSetup.secret}
                    </code>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-700">
                      2. Nhập mã 6 chữ số hiển thị trên ứng dụng:
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={mfaCodeInput}
                      onChange={(e) => setMfaCodeInput(e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder="000000"
                      className="w-full px-3 py-2 text-sm font-mono tracking-widest border border-slate-300 rounded-lg bg-white"
                      required
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                    >
                      Xác nhận kích hoạt
                    </button>
                    <button
                      type="button"
                      onClick={() => setMfaSetup(null)}
                      className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Hủy
                    </button>
                  </div>
                </form>
              )}

              {mfaStatus.enabled && (
                <form onSubmit={handleDisableMfa} className="space-y-2.5 pt-2 border-t border-slate-100">
                  <label className="block text-xs font-semibold text-slate-700">
                    Nhập mã 6 số hiện tại nếu muốn tắt xác thực 2 lớp:
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={mfaCodeInput}
                      onChange={(e) => setMfaCodeInput(e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder="Mã 6 chữ số"
                      className="flex-1 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                      required
                    />
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer"
                    >
                      Tắt 2FA
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>

          {/* Dòng chân trang kín đáo — chỉ mở hộp thoại khi người dùng thực sự cần */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1 text-xs text-slate-500">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setShowPolicyModal(true)}
                className="inline-flex items-center gap-1 hover:text-[#0F4C81] hover:underline cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Chính sách bảo mật</span>
              </button>
              <span className="text-slate-300">•</span>
              <button
                type="button"
                onClick={() => setShowSupportModal(true)}
                className="hover:text-[#0F4C81] hover:underline cursor-pointer"
              >
                Yêu cầu hỗ trợ dữ liệu / đóng tài khoản
                {(summary?.requests?.length || 0) > 0 && ` (${summary?.requests.length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB QUẢN TRỊ 1: XỬ LÝ YÊU CẦU DỮ LIỆU */}
      {isAdmin && subTab === 'admin_dsar' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900">
              Xử lý Yêu cầu Dữ liệu Cá nhân &amp; Ẩn danh hóa Tài khoản
            </h2>
            <p className="text-xs text-slate-600">
              Phản hồi tiếp nhận trong 02 ngày làm việc; cung cấp/chỉnh sửa trong 10 ngày; rút đồng ý/hạn chế/phản đối trong 15 ngày; xóa/ẩn danh trong 20 ngày (bảo lưu hồ sơ đã ký duyệt theo Luật Lưu trữ).
            </p>
          </div>

          {adminRequests.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              Hiện chưa có yêu cầu nào từ người dùng.
            </p>
          ) : (
            <div className="space-y-4">
              {adminRequests.map((item) => (
                <div
                  key={item.id}
                  className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-sm text-slate-900">
                        [{REQUEST_TYPE_LABELS[item.requestType] || item.requestType}] {item.requesterName} ({item.requesterEmail})
                      </span>
                      <div className="text-[11px] text-slate-500">
                        Mã: {item.id} • Gửi lúc: {formatDateTimeVi(item.requestedAt)} • Hạn tiếp nhận:{' '}
                        {formatDateTimeVi(item.ackDueAt)} • Hạn hoàn tất:{' '}
                        {formatDateTimeVi(item.resolveDueAt)}
                      </div>
                    </div>
                    {renderSlaBadge(item.slaState)}
                  </div>

                  <p className="text-xs text-slate-700 bg-white p-2.5 rounded border border-slate-200">
                    {item.details || '(Không có mô tả chi tiết)'}
                  </p>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={adminNotes[item.id] ?? item.resolutionNote ?? ''}
                      onChange={(e) =>
                        setAdminNotes((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      placeholder="Nhập phản hồi / căn cứ xử lý..."
                      className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAdminResolveDsar(item, 'ACKNOWLEDGED', false)}
                        className="px-2.5 py-2 text-xs font-semibold bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 rounded-lg cursor-pointer"
                      >
                        Tiếp nhận
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdminResolveDsar(item, 'IN_PROGRESS', false)}
                        className="px-2.5 py-2 text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg cursor-pointer"
                      >
                        Đang xử lý
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdminResolveDsar(item, 'COMPLETED', false)}
                        className="px-2.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer"
                      >
                        Hoàn tất
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdminResolveDsar(item, 'REJECTED_LEGAL_HOLD', false)}
                        className="px-2.5 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
                      >
                        Bảo lưu
                      </button>
                      {item.requestType === 'ACCESS_EXPORT' && (
                        <button
                          type="button"
                          onClick={() => handleAdminExportUserData(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold bg-blue-50 hover:bg-blue-100 text-[#0F4C81] border border-blue-200 rounded-lg cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Xuất dữ liệu</span>
                        </button>
                      )}
                      {item.requestType === 'ERASURE' && item.userId !== currentUser.id && (
                        <button
                          type="button"
                          onClick={() => setConfirmAnonymizeItem(item)}
                          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white rounded-lg cursor-pointer"
                        >
                          <UserX className="w-3.5 h-3.5" />
                          <span>Ẩn danh hóa</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB QUẢN TRỊ 2: SỰ CỐ BẢO MẬT 72H & MẪU SỐ 08 */}
      {isAdmin && subTab === 'admin_incidents' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form
            onSubmit={handleCreateIncident}
            className="bg-white rounded-xl border border-slate-200 p-5 space-y-3.5 h-fit"
          >
            <h2 className="text-base font-bold text-slate-900">
              Ghi nhận Sự cố Bảo mật (Hạn 72 giờ)
            </h2>
            <p className="text-xs text-slate-600">
              Lập hồ sơ sự cố vi phạm dữ liệu cá nhân và kết xuất báo cáo theo <strong>Mẫu số 08</strong> trong thời hạn 72 giờ kể từ khi phát hiện.
            </p>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">Tiêu đề sự cố</label>
              <input
                type="text"
                value={incTitle}
                onChange={(e) => setIncTitle(e.target.value)}
                placeholder="VD: Phát hiện truy cập trái phép tài khoản..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">Mức độ</label>
                <select
                  value={incSeverity}
                  onChange={(e) => setIncSeverity(e.target.value as any)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="LOW">Thấp (LOW)</option>
                  <option value="MEDIUM">Trung bình (MEDIUM)</option>
                  <option value="HIGH">Cao (HIGH)</option>
                  <option value="CRITICAL">Nghiêm trọng (CRITICAL)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Số người ảnh hưởng
                </label>
                <input
                  type="number"
                  min={0}
                  value={incSubjects}
                  onChange={(e) => setIncSubjects(Number(e.target.value))}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Loại dữ liệu liên quan (phân tách dấu phẩy)
              </label>
              <input
                type="text"
                value={incDataTypes}
                onChange={(e) => setIncDataTypes(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Mô tả bản chất sự cố
              </label>
              <textarea
                rows={3}
                value={incNature}
                onChange={(e) => setIncNature(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Hậu quả, thiệt hại có thể xảy ra
              </label>
              <textarea
                rows={2}
                value={incConsequences}
                onChange={(e) => setIncConsequences(e.target.value)}
                placeholder="VD: Nguy cơ lộ địa chỉ email và thông tin liên hệ công vụ..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Biện pháp xử lý &amp; khắc phục ban đầu
              </label>
              <textarea
                rows={2}
                value={incMeasures}
                onChange={(e) => setIncMeasures(e.target.value)}
                placeholder="VD: Thu hồi toàn bộ phiên đăng nhập, khóa tài khoản bất thường..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              disabled={isCreatingIncident}
              className="w-full py-2.5 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-lg transition-colors cursor-pointer"
            >
              {isCreatingIncident ? 'Đang ghi nhận...' : 'Khai báo sự cố & Tính hạn 72 giờ'}
            </button>
          </form>

          <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <h2 className="text-base font-bold text-slate-900">
              Danh sách Hồ sơ Sự cố &amp; Kết xuất Mẫu số 08
            </h2>

            {incidents.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                Hệ thống an toàn — chưa ghi nhận sự cố nào.
              </p>
            ) : (
              <div className="space-y-3">
                {incidents.map((inc) => (
                  <div
                    key={inc.id}
                    className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-sm text-slate-900">
                        [{inc.severity}] {inc.title}
                      </span>
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                          inc.isOverdue72h
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {inc.isOverdue72h ? 'Quá hạn 72h!' : `Trạng thái: ${inc.status}`}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700">{inc.incidentNature}</p>
                    {inc.consequences && (
                      <p className="text-xs text-slate-600">
                        <strong>Hậu quả dự kiến:</strong> {inc.consequences}
                      </p>
                    )}
                    <div className="text-[11px] text-slate-600 grid grid-cols-1 sm:grid-cols-2 gap-1">
                      <div>
                        <strong>Phát hiện lúc:</strong> {formatDateTimeVi(inc.detectedAt)}
                      </div>
                      <div>
                        <strong>Hạn 72h báo cáo A05:</strong>{' '}
                        <span className="font-semibold text-rose-700">
                          {formatDateTimeVi(inc.reportDeadlineAt)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/80">
                      <button
                        type="button"
                        onClick={() => handleExportMau08Docx(inc.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Xuất Mẫu 08 (.docx)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportMau08(inc.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Bản Markdown</span>
                      </button>
                      {!inc.reportedA05At && (
                        <button
                          type="button"
                          onClick={() =>
                            handleMarkIncidentProgress(inc, {
                              status: 'REPORTED',
                              markReportedA05: true,
                            })
                          }
                          className="px-3 py-1.5 text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg cursor-pointer"
                        >
                          Đánh dấu đã báo cáo A05
                        </button>
                      )}
                      {inc.status !== 'CLOSED' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleMarkIncidentProgress(inc, {
                              status: 'CLOSED',
                              markNotifiedSubjects: true,
                            })
                          }
                          className="px-3 py-1.5 text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 rounded-lg cursor-pointer"
                        >
                          Đóng hồ sơ sự cố
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB QUẢN TRỊ 3: NHẬT KÝ AN NINH */}
      {isAdmin && subTab === 'admin_sec_audit' && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-slate-900 font-bold text-base">
                <Activity className="w-5 h-5 text-[#0F4C81]" />
                <span>Nhật ký An ninh Hệ thống</span>
              </div>
              <p className="text-xs text-slate-600">
                Ghi nhận sự kiện đăng nhập, đổi mật khẩu, thay đổi phân quyền nối chuỗi băm SHA-256 chống chỉnh sửa.
              </p>
            </div>
            <button
              type="button"
              onClick={handleVerifyHashChain}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer shrink-0"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Kiểm tra toàn vẹn chuỗi băm</span>
            </button>
          </div>

          {chainVerification && (
            <div
              className={`p-3 rounded-lg border text-xs font-semibold ${
                chainVerification.valid
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              {chainVerification.valid
                ? `✓ Toàn vẹn 100%: Đã kiểm chứng ${chainVerification.totalChecked} bản ghi hợp lệ.`
                : `✗ CẢNH BÁO: ${chainVerification.reason}`}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 font-bold text-slate-600 uppercase">
                  <th className="py-2.5 px-3">Thời gian</th>
                  <th className="py-2.5 px-3">Sự kiện</th>
                  <th className="py-2.5 px-3">Kết quả</th>
                  <th className="py-2.5 px-3">Tác nhân &amp; IP</th>
                  <th className="py-2.5 px-3">Mã băm</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {secLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-2 px-3 whitespace-nowrap text-slate-600">
                      {formatDateTimeVi(log.createdAt)}
                    </td>
                    <td className="py-2 px-3 font-mono font-bold text-slate-800">{log.eventType}</td>
                    <td className="py-2 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          log.outcome === 'SUCCESS'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {log.outcome}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-slate-700">
                      <div>{log.actorEmail || log.actorId || 'Ẩn danh'}</div>
                      <div className="text-[10px] text-slate-500">IP: {log.ipAddress || '—'}</div>
                    </td>
                    <td className="py-2 px-3 font-mono text-[10px] text-slate-500">
                      {log.entryHash.slice(0, 16)}...
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal gọn nhẹ cho Yêu cầu hỗ trợ dữ liệu / tài khoản (chỉ mở khi người dùng bấm link nhỏ) */}
      {showSupportModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-lg bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden max-h-[88vh] flex flex-col">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Yêu cầu hỗ trợ dữ liệu / tài khoản
              </h3>
              <button
                type="button"
                onClick={() => setShowSupportModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                title="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              <form onSubmit={handleSubmitSupportRequest} className="space-y-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">Nội dung cần hỗ trợ</label>
                  <select
                    value={requestType}
                    onChange={(e) => setRequestType(e.target.value as DsarRequestType)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
                  >
                    {(Object.keys(REQUEST_TYPE_LABELS) as DsarRequestType[]).map((key) => (
                      <option key={key} value={key}>
                        {REQUEST_TYPE_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">Chi tiết yêu cầu</label>
                  <textarea
                    rows={3}
                    value={requestDetails}
                    onChange={(e) => setRequestDetails(e.target.value)}
                    placeholder="Nhập nội dung cần hỗ trợ..."
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg text-slate-900"
                    required
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isSubmittingRequest}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isSubmittingRequest ? 'Đang gửi...' : 'Gửi yêu cầu'}</span>
                  </button>
                </div>
              </form>

              {(summary?.requests || []).length > 0 && (
                <div className="space-y-2 pt-3 border-t border-slate-100">
                  <h4 className="text-xs font-bold text-slate-700">Yêu cầu đã gửi</h4>
                  {summary?.requests.map((req) => (
                    <div
                      key={req.id}
                      className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {REQUEST_TYPE_LABELS[req.requestType] || req.requestType}
                        </span>
                        <span className="text-[11px] font-semibold text-[#0F4C81]">
                          {REQUEST_STATUS_LABELS[req.status] || req.status}
                        </span>
                      </div>
                      <p className="text-slate-600">{req.details}</p>
                      <p className="text-[11px] text-slate-500">
                        Dự kiến xử lý trước: {formatDateTimeVi(req.resolveDueAt)}
                      </p>
                      {req.resolutionNote && (
                        <p className="text-[11px] text-emerald-800 pt-1">
                          Phản hồi: {req.resolutionNote}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal xác nhận 2 bước trước khi ẩn danh hóa tài khoản */}
      {confirmAnonymizeItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-md bg-white rounded-xl shadow-2xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900">
                  Xác nhận ẩn danh hóa tài khoản
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Thao tác này sẽ thu hồi vĩnh viễn phiên đăng nhập, xóa hồ sơ nháp và ẩn danh thông tin cá nhân của tài khoản{' '}
                  <strong>{confirmAnonymizeItem.requesterEmail}</strong> (vẫn bảo lưu hồ sơ công vụ đã ký duyệt). Không thể hoàn tác.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConfirmAnonymizeItem(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => handleAdminResolveDsar(confirmAnonymizeItem, 'COMPLETED', true)}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-lg cursor-pointer"
              >
                Xác nhận ẩn danh hóa
              </button>
            </div>
          </div>
        </div>
      )}

      <PrivacyPolicyModal
        isOpen={showPolicyModal}
        mode="view"
        initialSummary={summary}
        onClose={() => setShowPolicyModal(false)}
      />
    </div>
  );
};
