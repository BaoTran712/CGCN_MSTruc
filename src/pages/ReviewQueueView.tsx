import React, { useState } from 'react';
import {
  Search,
  ArrowRight,
  Download,
  FileText,
} from 'lucide-react';
import { Dossier, UserProfile, ActiveNavTab } from '../types';
import { StatusBadge } from '../components/common/StatusBadge';
import { generateAndDownloadPdf } from '../utils/pdfExport';
import { normalizeStatus } from '../services/workflowEngine';
import { getDossierDate, isReturnedForSignedReupload } from '../utils/statusHelpers';
import { getTemplateKey } from '../utils/templateUtils';
import { useToast } from '../contexts/ToastContext';

interface ReviewQueueViewProps {
  dossiers: Dossier[];
  currentUser: UserProfile;
  onInspectDossier: (dossier: Dossier) => void;
  onNavigate: (tab: ActiveNavTab) => void;
}

export const ReviewQueueView: React.FC<ReviewQueueViewProps> = ({
  dossiers = [],
  onInspectDossier,
}) => {
  const { showToast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTabFilter, setActiveTabFilter] = useState<string>('all');
  const safeDossiers = (Array.isArray(dossiers) ? dossiers : []).filter(
    (d) => normalizeStatus(d.status) !== 'SIGNED_ARCHIVED'
  );

  const filtered = safeDossiers.filter((d) => {
    const matchSearch =
      d.code.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (d.title || d.templateTitle || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (d.createdBy?.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (d.department_name || d.createdBy?.department || '').toLowerCase().includes(searchQuery.toLowerCase());

    if (!matchSearch) return false;

    const norm = normalizeStatus(d.status);
    const returnedReupload = isReturnedForSignedReupload(d);
    if (activeTabFilter === 'all') return true;
    if (activeTabFilter === 'submitted') return norm === 'SUBMITTED';
    if (activeTabFilter === 'revision') return norm === 'RETURNED_FOR_REVISION' || returnedReupload;
    if (activeTabFilter === 'validated') return norm === 'VALIDATED' && !returnedReupload;
    if (activeTabFilter === 'pending_signed') return norm === 'PENDING_SIGNED_REVIEW';
    if (activeTabFilter === 'waiting_rector') return norm === 'WAITING_RECTOR_SIGNATURE';

    return true;
  });

  const submittedCount = safeDossiers.filter((d) => normalizeStatus(d.status) === 'SUBMITTED').length;
  const revisionCount = safeDossiers.filter(
    (d) => normalizeStatus(d.status) === 'RETURNED_FOR_REVISION' || isReturnedForSignedReupload(d)
  ).length;
  const validatedCount = safeDossiers.filter(
    (d) => normalizeStatus(d.status) === 'VALIDATED' && !isReturnedForSignedReupload(d)
  ).length;
  const pendingSignedCount = safeDossiers.filter((d) => normalizeStatus(d.status) === 'PENDING_SIGNED_REVIEW').length;
  const waitingRectorCount = safeDossiers.filter((d) => normalizeStatus(d.status) === 'WAITING_RECTOR_SIGNATURE').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            Xét duyệt &amp; Trình ký Hồ sơ
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Kiểm tra thể thức văn bản, duyệt bản ký phòng ban và trình ký Hiệu trưởng
          </p>
        </div>

        {pendingSignedCount > 0 && (
          <span className="inline-flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50 px-3 py-1.5 rounded-lg border border-amber-200 font-semibold self-start sm:self-auto">
            <span className="w-2 h-2 rounded-full bg-amber-500" />
            <span>{pendingSignedCount} hồ sơ đã nộp bản ký chờ duyệt</span>
          </span>
        )}
      </div>

      <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-2xs">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm mã hồ sơ, giảng viên, tên đề tài..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50/70 border border-slate-200 rounded-md focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81] text-slate-900 transition-all"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto w-full lg:w-auto p-1 bg-slate-100/80 rounded-lg text-xs">
            {[
              { id: 'all', label: `Tất cả (${safeDossiers.length})` },
              { id: 'submitted', label: `Chờ duyệt (${submittedCount})` },
              { id: 'revision', label: `Đã trả về (${revisionCount})` },
              { id: 'validated', label: `Đã duyệt thể thức (${validatedCount})` },
              { id: 'pending_signed', label: `Duyệt bản ký (${pendingSignedCount})` },
              { id: 'waiting_rector', label: `Chờ ký Hiệu trưởng (${waitingRectorCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTabFilter(tab.id)}
                className={`px-3 py-1.5 text-xs rounded-md whitespace-nowrap transition-all cursor-pointer ${
                  activeTabFilter === tab.id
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
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase tracking-wider">
                <th className="py-3 px-4">Mã hồ sơ</th>
                <th className="py-3 px-4">Nội dung hồ sơ</th>
                <th className="py-3 px-4">Giảng viên nộp</th>
                <th className="py-3 px-4">Đơn vị</th>
                <th className="py-3 px-4">Ngày gửi</th>
                <th className="py-3 px-4">Trạng thái</th>
                <th className="py-3 px-4 text-center">Tài liệu PDF</th>
                <th className="py-3 px-4 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-500">
                    <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    Chưa có hồ sơ nào trong danh sách
                  </td>
                </tr>
              ) : (
                filtered.map((d) => {
                  const ver = d.current_version || d.currentVersion || 1;
                  const isCustom = String(d.templateId || (d as any).template_id || '').startsWith('custom-');
                  return (
                    <tr key={d.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-[#0F4C81] text-sm">{d.code}</span>
                          <span className="text-xs font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 tabular-nums">
                            v{ver}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 max-w-xs">
                        <div className="font-semibold text-slate-900 truncate" title={d.title || d.templateTitle}>
                          {d.title || d.templateTitle}
                        </div>
                        {d.title && d.templateTitle && d.title !== d.templateTitle && (
                          <div className="text-xs text-slate-500 truncate mt-0.5">{d.templateTitle}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="font-medium text-slate-900">{d.createdBy?.name || 'Giảng viên'}</div>
                        <div className="text-xs text-slate-500">{d.applicant_email || d.createdBy?.email}</div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap text-slate-600">
                        {d.department_name || d.createdBy?.department || 'Khoa Y'}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap tabular-nums text-xs text-slate-600">
                        {getDossierDate(d)}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {(() => {
                          const norm = normalizeStatus(d.status);
                          if (norm === 'SUBMITTED' && !isCustom) {
                            const tplKey = getTemplateKey(d) || '1a';
                            const suffix = tplKey.slice(1) || 'a';
                            const proposalLabel = `1${suffix}`;
                            const planLabel = `2${suffix}`;
                            const s1a = (d as any).status_1a;
                            const s2a = (d as any).status_2a;
                            if (s1a === 'APPROVED' && s2a !== 'APPROVED') {
                              return (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-300">
                                  Đã duyệt {proposalLabel} (Chờ {planLabel})
                                </span>
                              );
                            }
                            if (s2a === 'APPROVED' && s1a !== 'APPROVED') {
                              return (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-300">
                                  Đã duyệt {planLabel} (Chờ {proposalLabel})
                                </span>
                              );
                            }
                            return (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-blue-50 text-[#0F4C81] border border-blue-200">
                                Chờ duyệt ({proposalLabel} &amp; {planLabel})
                              </span>
                            );
                          }
                          return <StatusBadge status={d.status} dossier={d} />;
                        })()}
                      </td>
                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        {['VALIDATED', 'PENDING_SIGNED_REVIEW', 'WAITING_RECTOR_SIGNATURE', 'SIGNED_ARCHIVED'].includes(
                          normalizeStatus(d.status)
                        ) ? (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await generateAndDownloadPdf(d, undefined, `${d.code}_v${ver}.pdf`);
                              } catch (err: any) {
                                showToast(err?.message || 'Không thể tải tệp PDF.', 'error');
                              }
                            }}
                            className="px-2.5 py-1 text-[#0F4C81] hover:bg-blue-50 rounded-md transition-colors inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>PDF (v{ver})</span>
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onInspectDossier(d)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#0F4C81] hover:bg-[#0B3A63] text-white shadow-2xs transition-colors cursor-pointer"
                        >
                          <span>Xử lý hồ sơ</span>
                          <ArrowRight className="w-3 h-3" />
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
