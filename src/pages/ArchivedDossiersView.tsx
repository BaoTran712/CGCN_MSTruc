import React, { useState, useMemo } from 'react';
import {
  Search,
  Eye,
  Archive,
  Download,
  FolderArchive,
} from 'lucide-react';
import { Dossier, UserProfile, ActiveNavTab } from '../types';
import { StatusBadge } from '../components/common/StatusBadge';
import { normalizeStatus } from '../services/workflowEngine';
import { generateAndDownloadPdf } from '../utils/pdfExport';
import { isWorkflowStaffUser } from '../constants';
import { formatDateVi, getDossierDate } from '../utils/statusHelpers';
import * as api from '../services/api';
import { useToast } from '../contexts/ToastContext';

interface ArchivedDossiersViewProps {
  dossiers: Dossier[];
  currentUser: UserProfile;
  onSelectDossier: (dossier: Dossier) => void;
  onNavigate: (tab: ActiveNavTab) => void;
}

export const ArchivedDossiersView: React.FC<ArchivedDossiersViewProps> = ({
  dossiers = [],
  currentUser,
  onSelectDossier,
}) => {
  const { showToast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const safeDossiers = Array.isArray(dossiers) ? dossiers : [];
  const isAdmin = isWorkflowStaffUser(currentUser);

  const isDeptHead = String(currentUser?.role || '').toUpperCase() === 'DEPT_HEAD';
  const myDept = (currentUser?.department || '').trim().toLowerCase();

  const archivedDossiers = safeDossiers.filter((d) => {
    if (normalizeStatus(d.status) !== 'SIGNED_ARCHIVED') return false;
    if (isAdmin) return true;
    const userEmail = (currentUser.email || '').trim().toLowerCase();
    const userId = (currentUser.id || '').trim();
    const creatorEmail = ((d as any).applicant_email || d.createdBy?.email || '').trim().toLowerCase();
    const creatorId = ((d as any).user_id || d.userId || d.createdBy?.id || '').trim();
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

  const departmentOptions = useMemo(() => {
    const set = new Set<string>();
    for (const d of archivedDossiers) {
      const dept = (d.department_name || d.createdBy?.department || '').trim();
      if (dept) set.add(dept);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [archivedDossiers]);

  const filtered = archivedDossiers.filter((d) => {
    if (departmentFilter !== 'all') {
      const dept = (d.department_name || d.createdBy?.department || '').trim();
      if (dept !== departmentFilter) return false;
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      (d.code || '').toLowerCase().includes(q) ||
      (d.title || d.templateTitle || '').toLowerCase().includes(q) ||
      (d.decision_number || d.decisionNumber || '').toLowerCase().includes(q) ||
      (d.createdBy?.name || '').toLowerCase().includes(q) ||
      (d.department_name || d.createdBy?.department || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            Đã ký &amp; Lưu trữ
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Kho lưu trữ các hồ sơ đã được Hiệu trưởng ký duyệt hoàn tất
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 text-xs text-emerald-800 bg-emerald-50 px-3 py-1.5 rounded-lg border border-emerald-200 font-semibold self-start sm:self-auto">
          <Archive className="w-4 h-4 text-emerald-600" />
          <span>{archivedDossiers.length} hồ sơ đã lưu trữ</span>
        </span>
      </div>

      <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-2xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isAdmin
                ? 'Tìm mã hồ sơ, số QĐ, tên đề tài, giảng viên, đơn vị...'
                : 'Tìm mã hồ sơ, số quyết định, tên đề tài...'
            }
            className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50/70 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81] text-slate-900 transition-all"
          />
        </div>

        {isAdmin && departmentOptions.length > 0 && (
          <div className="flex items-center gap-2">
            <label htmlFor="archive-dept-filter" className="text-sm text-slate-600 font-medium shrink-0">
              Đơn vị:
            </label>
            <select
              id="archive-dept-filter"
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-[#0F4C81]"
            >
              <option value="all">Tất cả đơn vị ({archivedDossiers.length})</option>
              {departmentOptions.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="bg-white rounded-lg border border-slate-200 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase tracking-wider">
                <th className="py-3.5 px-5">Mã hồ sơ</th>
                <th className="py-3.5 px-5">Tên đề tài &amp; Biểu mẫu</th>
                <th className="py-3.5 px-5">Số Quyết định</th>
                {isAdmin && <th className="py-3.5 px-5">Giảng viên / Đơn vị</th>}
                <th className="py-3.5 px-5">Ngày ký</th>
                <th className="py-3.5 px-5">Trạng thái</th>
                <th className="py-3.5 px-5 text-center">Tài liệu PDF</th>
                <th className="py-3.5 px-5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filtered.map((dossier) => {
                const ver = dossier.current_version || dossier.currentVersion || 1;
                const decisionNo = dossier.decision_number || dossier.decisionNumber || '—';
                const rawSignedDate =
                  dossier.decision_date ||
                  (dossier as any).completed_at ||
                  dossier.completedAt;
                const signedDate = rawSignedDate
                  ? formatDateVi(rawSignedDate)
                  : getDossierDate(dossier);

                return (
                  <tr key={dossier.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3.5 px-5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-[#0F4C81]">{dossier.code}</span>
                        <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 tabular-nums">
                          v{ver}
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-5 max-w-[340px]">
                      <div
                        className="font-semibold text-slate-900 truncate"
                        title={dossier.title || dossier.templateTitle}
                      >
                        {dossier.title || dossier.templateTitle}
                      </div>
                      {dossier.title && dossier.templateTitle && dossier.title !== dossier.templateTitle && (
                        <div className="text-xs text-slate-500 truncate mt-0.5">
                          {dossier.templateTitle}
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-5 font-mono text-xs font-semibold text-slate-700 whitespace-nowrap">
                      <div>{decisionNo}</div>
                      {(dossier.file_code || dossier.fileCode) && (
                        <div className="text-[10px] text-slate-500 font-normal">
                          Mã lưu trữ: {dossier.file_code || dossier.fileCode}
                        </div>
                      )}
                    </td>

                    {isAdmin && (
                      <td className="py-3.5 px-5 whitespace-nowrap">
                        <div className="font-medium text-slate-900">
                          {dossier.createdBy?.name || 'Giảng viên'}
                        </div>
                        <div className="text-xs text-slate-500">
                          {dossier.department_name || dossier.createdBy?.department || 'Khoa Y'}
                        </div>
                      </td>
                    )}

                    <td className="py-3.5 px-5 tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {signedDate}
                    </td>

                    <td className="py-3.5 px-5 whitespace-nowrap">
                      <StatusBadge status={dossier.status} dossier={dossier} />
                    </td>

                    <td className="py-3.5 px-5 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await generateAndDownloadPdf(
                                dossier,
                                undefined,
                                `${dossier.code}_Da_Ky_Luu_Tru.pdf`
                              );
                            } catch (err: any) {
                              showToast(err?.message || 'Không thể tải tệp PDF đã ký.', 'error');
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/80 rounded-lg transition-colors cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>PDF Đã ký</span>
                        </button>
                        {(dossier.archived_package_path || dossier.archivedPackagePath) && (
                          <button
                            type="button"
                            onClick={() =>
                              api
                                .downloadProtectedUpload(
                                  (dossier.archived_package_path || dossier.archivedPackagePath)!,
                                  `${dossier.code}_SIP_PhuLucVI.zip`
                                )
                                .catch((err: any) =>
                                  showToast(err.message || 'Không thể tải gói SIP.', 'error')
                                )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#0F4C81] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors cursor-pointer"
                            title="Tải Gói nộp lưu điện tử SIP (.ZIP) chuẩn Phụ lục VI"
                          >
                            <FolderArchive className="w-3.5 h-3.5" />
                            <span>SIP</span>
                          </button>
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onSelectDossier(dossier)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 rounded-md transition-colors cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Xem chi tiết</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {filtered.length === 0 && (
          <div className="text-center py-14 px-4 space-y-2">
            <Archive className="w-8 h-8 text-slate-300 mx-auto" />
            <h3 className="text-sm font-semibold text-slate-800">
              Chưa có hồ sơ đã ký và lưu trữ
            </h3>
            <p className="text-xs text-slate-500">
              {archivedDossiers.length === 0
                ? 'Các hồ sơ sau khi Hiệu trưởng ký duyệt hoàn tất sẽ tự động được chuyển vào mục lưu trữ này.'
                : 'Không tìm thấy hồ sơ lưu trữ phù hợp với từ khóa tìm kiếm.'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
