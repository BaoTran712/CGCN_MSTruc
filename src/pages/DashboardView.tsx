import React from 'react';
import {
  FileText,
  Clock,
  AlertCircle,
  CheckCircle2,
  FileSignature,
  ArrowRight,
  Plus,
  Eye,
  Award,
} from 'lucide-react';
import { Dossier, WordTemplate, UserProfile, ActiveNavTab } from '../types';
import { StatusBadge } from '../components/common/StatusBadge';
import { normalizeStatus } from '../services/workflowEngine';
import { isAdminUser, isWorkflowStaffUser } from '../constants';
import { getDossierDate } from '../utils/statusHelpers';

interface DashboardViewProps {
  dossiers: Dossier[];
  templates?: WordTemplate[];
  currentUser: UserProfile;
  onNavigate: (tab: ActiveNavTab) => void;
  onSelectDossier: (dossier: Dossier) => void;
  onCreateWithTemplate?: (template: WordTemplate) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  dossiers = [],
  currentUser,
  onNavigate,
  onSelectDossier,
}) => {
  const safeDossiers = Array.isArray(dossiers) ? dossiers : [];
  const isStaff = isWorkflowStaffUser(currentUser);
  const isSysAdminOnly = isAdminUser(currentUser) && !isStaff;
  const isDeptHead = String(currentUser?.role || '').toUpperCase() === 'DEPT_HEAD';
  const myDept = (currentUser?.department || '').trim().toLowerCase();
  const isManager = isStaff;

  const userDossiers = isManager
    ? safeDossiers
    : safeDossiers.filter((d) => {
        const userEmail = (currentUser?.email || '').trim().toLowerCase();
        const creatorEmail = (
          d.createdBy?.email ||
          (d as any).applicant_email ||
          (d as any).applicantEmail ||
          ''
        )
          .trim()
          .toLowerCase();
        const userId = currentUser?.id;
        const creatorId = d.createdBy?.id || (d as any).user_id;
        const isMine =
          (userEmail && creatorEmail && userEmail === creatorEmail) ||
          (userId && creatorId && userId === creatorId);
        if (isMine) return true;
        if (isDeptHead && myDept) {
          const dosDept = (d.department_name || d.createdBy?.department || '').trim().toLowerCase();
          return dosDept === myDept;
        }
        return false;
      });

  const totalCount = userDossiers.length;

  const returnedCount = userDossiers.filter(
    (d) => normalizeStatus(d.status) === 'RETURNED_FOR_REVISION'
  ).length;

  const pendingActionCount = userDossiers.filter((d) => {
    const st = normalizeStatus(d.status);
    return st === 'SUBMITTED' || st === 'RETURNED_FOR_REVISION';
  }).length;

  const validatedCount = userDossiers.filter(
    (d) => normalizeStatus(d.status) === 'VALIDATED'
  ).length;

  const signingCount = userDossiers.filter((d) => {
    const st = normalizeStatus(d.status);
    return st === 'PENDING_SIGNED_REVIEW' || st === 'WAITING_RECTOR_SIGNATURE';
  }).length;

  const completedCount = userDossiers.filter(
    (d) => normalizeStatus(d.status) === 'SIGNED_ARCHIVED'
  ).length;

  const recentDossiers = userDossiers.slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            {isManager ? 'Tổng quan xét duyệt & trình ký' : 'Tổng quan hồ sơ của tôi'}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Theo dõi nhanh tiến trình xử lý hồ sơ chuyển giao công nghệ ({totalCount} hồ sơ)
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {isManager ? (
            <button
              type="button"
              onClick={() => onNavigate('pending_approval')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg shadow-2xs transition-colors cursor-pointer"
            >
              <Clock className="w-4 h-4" />
              <span>Mở danh sách chờ duyệt</span>
            </button>
          ) : isSysAdminOnly ? (
            <button
              type="button"
              onClick={() => onNavigate('clerical_registry')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg shadow-2xs transition-colors cursor-pointer"
            >
              <Clock className="w-4 h-4" />
              <span>Quản trị phân quyền</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('templates')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg shadow-2xs transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Tạo hồ sơ mới</span>
            </button>
          )}
        </div>
      </div>

      {/* Nhắc nhở nhẹ khi Giảng viên có hồ sơ cần chỉnh sửa */}
      {!isManager && returnedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-900">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>
              Thầy/Cô đang có <strong>{returnedCount} hồ sơ</strong> cần chỉnh sửa theo góp ý của Phòng KH&amp;CN.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('my_dossiers')}
            className="font-semibold text-rose-800 hover:underline cursor-pointer"
          >
            Xem và cập nhật ngay &rarr;
          </button>
        </div>
      )}

      {/* 4 Thẻ thống kê */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate(isManager ? 'pending_approval' : 'my_dossiers')}
          className="group p-4 bg-white rounded-lg border border-slate-200 hover:border-[#0F4C81]/50 shadow-2xs transition-all flex flex-col justify-between cursor-pointer text-left w-full"
        >
          <div className="flex items-center justify-between w-full">
            <span className="text-sm font-medium text-slate-600">
              Chờ duyệt / Cần sửa
            </span>
            <span className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <AlertCircle className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 flex items-baseline justify-between w-full">
            <span className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
              {pendingActionCount}
            </span>
            <span className="text-xs text-slate-500 group-hover:text-[#0F4C81] transition-colors">
              Xem danh sách &rarr;
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate(isManager ? 'pending_approval' : 'my_dossiers')}
          className="group p-4 bg-white rounded-lg border border-slate-200 hover:border-[#0F4C81]/50 shadow-2xs transition-all flex flex-col justify-between cursor-pointer text-left w-full"
        >
          <div className="flex items-center justify-between w-full">
            <span className="text-sm font-medium text-slate-600">
              Đã duyệt thể thức
            </span>
            <span className="w-8 h-8 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 flex items-baseline justify-between w-full">
            <span className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
              {validatedCount}
            </span>
            <span className="text-xs text-slate-500 group-hover:text-[#0F4C81] transition-colors">
              Tải PDF ký đơn vị &rarr;
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate(isManager ? 'pending_approval' : 'my_dossiers')}
          className="group p-4 bg-white rounded-lg border border-slate-200 hover:border-[#0F4C81]/50 shadow-2xs transition-all flex flex-col justify-between cursor-pointer text-left w-full"
        >
          <div className="flex items-center justify-between w-full">
            <span className="text-sm font-medium text-slate-600">
              Đang trình ký
            </span>
            <span className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <FileSignature className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 flex items-baseline justify-between w-full">
            <span className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
              {signingCount}
            </span>
            <span className="text-xs text-slate-500 group-hover:text-[#0F4C81] transition-colors">
              Theo dõi trình ký &rarr;
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('archived_dossiers')}
          className="group p-4 bg-white rounded-lg border border-slate-200 hover:border-[#0F4C81]/50 shadow-2xs transition-all flex flex-col justify-between cursor-pointer text-left w-full"
        >
          <div className="flex items-center justify-between w-full">
            <span className="text-sm font-medium text-slate-600">
              Đã ký &amp; Lưu trữ
            </span>
            <span className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <Award className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-3 flex items-baseline justify-between w-full">
            <span className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
              {completedCount}
            </span>
            <span className="text-xs text-slate-500 group-hover:text-[#0F4C81] transition-colors">
              Mở kho lưu trữ &rarr;
            </span>
          </div>
        </button>
      </div>

      {/* Bảng Hồ sơ gần đây */}
      <div className="bg-white rounded-lg border border-slate-200 shadow-2xs overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-bold text-slate-900 tracking-tight">
              Hồ sơ cập nhật gần đây
            </h2>
            <p className="text-sm text-slate-500 mt-0.5">
              6 bộ hồ sơ mới nhất vừa được khởi tạo hoặc cập nhật trạng thái
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigate(isManager ? 'pending_approval' : 'my_dossiers')}
            className="group inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#0F4C81] hover:bg-blue-50 border border-blue-200 rounded-lg transition-colors cursor-pointer self-start sm:self-auto"
          >
            <span>Xem toàn bộ danh sách</span>
            <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase text-xs tracking-wider">
              <tr>
                <th className="py-3 px-5">Mã hồ sơ</th>
                <th className="py-3 px-5">Tên đề tài / Biểu mẫu</th>
                <th className="py-3 px-5">Người nộp</th>
                <th className="py-3 px-5">Ngày gửi</th>
                <th className="py-3 px-5">Trạng thái</th>
                <th className="py-3 px-5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {recentDossiers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-14 px-6 text-center text-slate-500">
                    <div className="w-12 h-12 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-400 mx-auto mb-3">
                      <FileText className="w-6 h-6" />
                    </div>
                    <p className="font-bold text-slate-800 text-base">
                      Chưa có hồ sơ nào được ghi nhận
                    </p>
                    <p className="text-sm text-slate-500 max-w-md mx-auto mt-1 leading-relaxed">
                      Chọn biểu mẫu phù hợp trong Danh mục biểu mẫu để bắt đầu lập hồ sơ trực tuyến.
                    </p>
                    {!isManager && (
                      <button
                        type="button"
                        onClick={() => onNavigate('templates')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg transition-colors mt-4 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Chọn biểu mẫu để bắt đầu</span>
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                recentDossiers.map((d) => {
                  const ver = d.current_version || d.currentVersion || 1;
                  const primaryTitle = d.title || d.ten_de_tai || d.templateTitle;
                  const showSubTemplate =
                    d.templateTitle && d.templateTitle !== primaryTitle;

                  return (
                    <tr
                      key={d.id}
                      className="hover:bg-slate-50/80 transition-colors group"
                    >
                      <td className="py-3.5 px-5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-[#0F4C81] text-sm">
                            {d.code}
                          </span>
                          <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 tabular-nums">
                            v{ver}
                          </span>
                        </div>
                      </td>

                      <td className="py-3.5 px-5 max-w-sm">
                        <div className="font-semibold text-slate-900 text-sm truncate">
                          {primaryTitle}
                        </div>
                        {showSubTemplate && (
                          <div className="text-xs text-slate-500 truncate mt-0.5">
                            {d.templateTitle}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-5 whitespace-nowrap">
                        <div className="font-medium text-slate-800 text-sm">
                          {d.createdBy?.name || 'Giảng viên'}
                        </div>
                        <div className="text-xs text-slate-500 truncate max-w-[180px]">
                          {d.department_name || d.createdBy?.department || 'Trường ĐHYD Cần Thơ'}
                        </div>
                      </td>

                      <td className="py-3.5 px-5 tabular-nums text-xs text-slate-600 whitespace-nowrap">
                        {getDossierDate(d)}
                      </td>

                      <td className="py-3.5 px-5 whitespace-nowrap">
                        <StatusBadge status={d.status} dossier={d} />
                      </td>

                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onSelectDossier(d)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:text-[#0F4C81] bg-white hover:bg-blue-50 border border-slate-200 hover:border-blue-200 rounded-lg transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#0F4C81]" />
                          <span>Mở hồ sơ</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
