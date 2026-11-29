import React, { useState } from 'react';
import {
  Search,
  Eye,
  Archive,
  Download,
} from 'lucide-react';
import { Dossier, UserProfile, ActiveNavTab } from '../types';
import { StatusBadge } from '../components/common/StatusBadge';
import { normalizeStatus } from '../services/workflowEngine';
import { generateAndDownloadPdf } from '../utils/pdfExport';
import { isAdminUser } from '../constants';
import { formatDateVi, getDossierDate } from '../utils/statusHelpers';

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
  const [searchQuery, setSearchQuery] = useState('');
  const safeDossiers = Array.isArray(dossiers) ? dossiers : [];
  const isAdmin = isAdminUser(currentUser);

  const archivedDossiers = safeDossiers.filter((d) => {
    if (normalizeStatus(d.status) !== 'SIGNED_ARCHIVED') return false;
    if (isAdmin) return true;
    const userEmail = (currentUser.email || '').trim().toLowerCase();
    const userId = (currentUser.id || '').trim();
    const creatorEmail = ((d as any).applicant_email || d.createdBy?.email || '').trim().toLowerCase();
    const creatorId = ((d as any).user_id || d.userId || d.createdBy?.id || '').trim();
    return (
      (userEmail && creatorEmail && userEmail === creatorEmail) ||
      (userId && creatorId && userId === creatorId)
    );
  });

  const filtered = archivedDossiers.filter((d) => {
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Đã ký &amp; Lưu trữ
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Kho lưu trữ các hồ sơ chuyển giao công nghệ đã được Hiệu trưởng ký duyệt hoàn tất
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 text-xs text-emerald-800 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200 font-medium self-start sm:self-auto">
          <Archive className="w-3.5 h-3.5 text-emerald-600" />
          <span>{archivedDossiers.length} hồ sơ đã lưu trữ</span>
        </span>
      </div>

      <div className="bg-white p-3 rounded-2xl border border-slate-200/80 shadow-2xs">
        <div className="relative w-full md:w-96">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isAdmin
                ? 'Tìm mã hồ sơ, số QĐ, tên đề tài, giảng viên, đơn vị...'
                : 'Tìm mã hồ sơ, số quyết định, tên đề tài...'
            }
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50/70 border border-slate-200 rounded-xl focus:outline-none focus:bg-white focus:ring-2 focus:ring-slate-900/10 focus:border-slate-400 text-slate-900 transition-all"
          />
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50/70 border-b border-slate-100 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                <th className="py-3.5 px-5">Mã hồ sơ</th>
                <th className="py-3.5 px-5">Tên đề tài &amp; Biểu mẫu</th>
                <th className="py-3.5 px-5">Số Quyết định</th>
                {isAdmin && <th className="py-3.5 px-5">Giảng viên / Đơn vị</th>}
                <th className="py-3.5 px-5">Ngày ký</th>
                <th className="py-3.5 px-5">Trạng thái</th>
                <th className="py-3.5 px-5 text-center">File PDF</th>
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
                        <span className="font-mono font-bold text-slate-900">{dossier.code}</span>
                        <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600">
                          v{ver}
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-5 max-w-[320px]">
                      <div
                        className="font-semibold text-slate-900 truncate"
                        title={dossier.title || dossier.templateTitle}
                      >
                        {dossier.title || dossier.templateTitle}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        {dossier.templateTitle}
                      </div>
                    </td>

                    <td className="py-3.5 px-5 font-mono text-[11px] font-semibold text-slate-700 whitespace-nowrap">
                      {decisionNo}
                    </td>

                    {isAdmin && (
                      <td className="py-3.5 px-5 whitespace-nowrap">
                        <div className="font-medium text-slate-900">
                          {dossier.createdBy?.name || 'Giảng viên'}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {dossier.department_name || dossier.createdBy?.department || 'Khoa Y'}
                        </div>
                      </td>
                    )}

                    <td className="py-3.5 px-5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {signedDate}
                    </td>

                    <td className="py-3.5 px-5 whitespace-nowrap">
                      <StatusBadge status={dossier.status} dossier={dossier} />
                    </td>

                    <td className="py-3.5 px-5 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          generateAndDownloadPdf(
                            dossier,
                            undefined,
                            `${dossier.code}_Da_Ky_Luu_Tru.pdf`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/80 rounded-lg transition-colors cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>PDF Đã ký</span>
                      </button>
                    </td>

                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onSelectDossier(dossier)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors cursor-pointer"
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
