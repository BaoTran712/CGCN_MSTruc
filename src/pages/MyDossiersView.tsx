import React, { useState } from 'react';
import {
  Search,
  Eye,
  Edit,
  FileText,
  AlertCircle,
  Download,
  Plus,
} from 'lucide-react';
import { Dossier, UserProfile, ActiveNavTab } from '../types';
import { StatusBadge } from '../components/common/StatusBadge';
import { normalizeStatus } from '../services/workflowEngine';
import { generateAndDownloadPdf } from '../utils/pdfExport';
import { getDossierDate, isReturnedForSignedReupload } from '../utils/statusHelpers';
import { useToast } from '../contexts/ToastContext';

interface MyDossiersViewProps {
  dossiers: Dossier[];
  currentUser: UserProfile;
  onSelectDossier: (dossier: Dossier) => void;
  onEditDraft: (dossier: Dossier) => void;
  onNavigate: (tab: ActiveNavTab) => void;
}

export const MyDossiersView: React.FC<MyDossiersViewProps> = ({
  dossiers = [],
  currentUser,
  onSelectDossier,
  onEditDraft,
  onNavigate,
}) => {
  const { showToast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const isDeptHead = String(currentUser?.role || '').toUpperCase() === 'DEPT_HEAD';
  const myDept = (currentUser?.department || '').trim().toLowerCase();

  const allDossiers = (Array.isArray(dossiers) ? dossiers : []).filter(
    (d) => normalizeStatus(d.status) !== 'SIGNED_ARCHIVED'
  );
  // Hồ sơ của tôi (và hồ sơ cùng đơn vị đối với Trưởng khoa / Đơn vị)
  const userDossiers = allDossiers.filter((d) => {
    const userEmail = (currentUser?.email || '').trim().toLowerCase();
    const creatorEmail = (d.createdBy?.email || (d as any).applicant_email || (d as any).applicantEmail || '').trim().toLowerCase();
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

  const filtered = userDossiers.filter((d) => {
    const matchSearch =
      (d.code || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (d.templateTitle || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (d.title || '').toLowerCase().includes(searchQuery.toLowerCase());

    if (!matchSearch) return false;

    const st = normalizeStatus(d.status);
    const returnedReupload = isReturnedForSignedReupload(d);
    if (statusFilter === 'all') return true;
    if (statusFilter === 'draft') return st === 'DRAFT';
    if (statusFilter === 'submitted') return st === 'SUBMITTED';
    if (statusFilter === 'revision') return st === 'RETURNED_FOR_REVISION' || returnedReupload;
    if (statusFilter === 'validated') return st === 'VALIDATED' && !returnedReupload;
    if (statusFilter === 'pending_signed') return st === 'PENDING_SIGNED_REVIEW';
    if (statusFilter === 'waiting_rector') return st === 'WAITING_RECTOR_SIGNATURE';

    return true;
  });

  const draftCount = userDossiers.filter((d) => normalizeStatus(d.status) === 'DRAFT').length;
  const submittedCount = userDossiers.filter((d) => normalizeStatus(d.status) === 'SUBMITTED').length;
  const revisionCount = userDossiers.filter(
    (d) => normalizeStatus(d.status) === 'RETURNED_FOR_REVISION' || isReturnedForSignedReupload(d)
  ).length;
  const validatedCount = userDossiers.filter(
    (d) => normalizeStatus(d.status) === 'VALIDATED' && !isReturnedForSignedReupload(d)
  ).length;
  const pendingSignedCount = userDossiers.filter(
    (d) => normalizeStatus(d.status) === 'PENDING_SIGNED_REVIEW'
  ).length;
  const waitingRectorCount = userDossiers.filter(
    (d) => normalizeStatus(d.status) === 'WAITING_RECTOR_SIGNATURE'
  ).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            Hồ sơ của tôi
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Quản lý và theo dõi tiến trình xét duyệt các bộ hồ sơ đã nộp
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('templates')}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md shadow-xs transition-colors cursor-pointer self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Tạo hồ sơ mới</span>
        </button>
      </div>

      <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-2xs">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm mã hồ sơ, tên đề tài..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50/70 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81] text-slate-900 transition-all"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto w-full lg:w-auto p-1 bg-slate-100/80 rounded-lg text-xs">
            {[
              { id: 'all', label: `Tất cả (${userDossiers.length})` },
              ...(draftCount > 0 ? [{ id: 'draft', label: `Bản nháp (${draftCount})` }] : []),
              { id: 'submitted', label: `Chờ duyệt (${submittedCount})` },
              { id: 'revision', label: `Cần sửa (${revisionCount})` },
              { id: 'validated', label: `Đã duyệt (${validatedCount})` },
              { id: 'pending_signed', label: `Duyệt bản ký (${pendingSignedCount})` },
              { id: 'waiting_rector', label: `Chờ ký Hiệu trưởng (${waitingRectorCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs whitespace-nowrap transition-all cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white text-[#0F4C81] font-semibold shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900 font-medium'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="bg-white rounded-lg border border-slate-200 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase text-xs tracking-wider">
              <tr>
                <th className="py-3.5 px-5">Mã hồ sơ</th>
                <th className="py-3.5 px-5">Nội dung hồ sơ</th>
                <th className="py-3.5 px-5">Ngày nộp</th>
                <th className="py-3.5 px-5">Trạng thái</th>
                <th className="py-3.5 px-5 text-center">Tài liệu</th>
                <th className="py-3.5 px-5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filtered.map((dossier) => {
                const norm = normalizeStatus(dossier.status);
                const ver = dossier.current_version || dossier.currentVersion || 1;
                const isDraft = norm === 'DRAFT';
                const isRevision = norm === 'RETURNED_FOR_REVISION';
                const isReupload = isReturnedForSignedReupload(dossier);
                const isOwner =
                  ((currentUser?.email || '').trim().toLowerCase() !== '' &&
                    (dossier.createdBy?.email || (dossier as any).applicant_email || '').trim().toLowerCase() ===
                      (currentUser?.email || '').trim().toLowerCase()) ||
                  (currentUser?.id && (dossier.createdBy?.id || (dossier as any).user_id) === currentUser.id);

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
                      <div className="font-semibold text-slate-900 truncate">
                        {dossier.title || dossier.templateTitle}
                      </div>
                      {dossier.title && dossier.templateTitle && dossier.title !== dossier.templateTitle && (
                        <div className="text-xs text-slate-500 truncate mt-0.5">
                          {dossier.templateTitle}
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-5 tabular-nums text-xs text-slate-600 whitespace-nowrap">
                      {getDossierDate(dossier)}
                    </td>

                    <td className="py-3.5 px-5 whitespace-nowrap">
                      <div className="space-y-1">
                        <StatusBadge status={dossier.status} dossier={dossier} />
                        {(isRevision || isReupload) && (
                          <div className="flex items-center gap-1 text-xs text-rose-600 font-medium">
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>
                              {isReupload ? 'Cần tải lại bản ký & minh chứng' : 'Cần chỉnh sửa theo góp ý'}
                            </span>
                          </div>
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-5 text-center whitespace-nowrap">
                      {norm === 'SIGNED_ARCHIVED' ? (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await generateAndDownloadPdf(dossier, undefined, `${dossier.code}_Da_Ky_Luu_Tru.pdf`);
                            } catch (err: any) {
                              showToast(err?.message || 'Không thể tải bản PDF đã ký.', 'error');
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/80 rounded-lg transition-colors cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>PDF Đã ký</span>
                        </button>
                      ) : ['VALIDATED', 'PENDING_SIGNED_REVIEW', 'WAITING_RECTOR_SIGNATURE'].includes(norm) ? (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await generateAndDownloadPdf(dossier, undefined, `${dossier.code}_v${ver}.pdf`);
                            } catch (err: any) {
                              showToast(err?.message || 'Không thể tải tệp PDF.', 'error');
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>PDF (v{ver})</span>
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>

                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectDossier(dossier)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 rounded-md font-medium transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5 text-slate-400" />
                          <span>Chi tiết</span>
                        </button>

                        {isOwner && (isRevision || isDraft) && (
                          <button
                            type="button"
                            onClick={() => onEditDraft(dossier)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white rounded-md transition-colors cursor-pointer shadow-2xs ${
                              isDraft ? 'bg-[#0F4C81] hover:bg-[#0B3A63]' : 'bg-rose-600 hover:bg-rose-700'
                            }`}
                          >
                            <Edit className="w-3.5 h-3.5" />
                            <span>{isDraft ? 'Tiếp tục soạn' : 'Sửa lại'}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {filtered.length === 0 && (
          <div className="text-center py-14 px-4 space-y-2.5">
            <FileText className="w-8 h-8 text-slate-300 mx-auto" />
            <h3 className="text-sm font-semibold text-slate-800">Chưa có hồ sơ nào</h3>
            <p className="text-xs text-slate-500">
              {userDossiers.length === 0
                ? 'Thầy/Cô chưa khởi tạo hồ sơ nào. Hãy chọn biểu mẫu phù hợp để bắt đầu.'
                : 'Không tìm thấy hồ sơ phù hợp với bộ lọc hiện tại.'}
            </p>
            {userDossiers.length === 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('templates')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Chọn biểu mẫu để bắt đầu</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
