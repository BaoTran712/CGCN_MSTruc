import React, { useState, useMemo } from 'react';
import {
  Search,
  FileText,
  ArrowRight,
  Info,
  CheckCircle2,
  Plus,
  Edit3,
  Trash2,
  Files,
  AlertTriangle,
  Download,
  FileSpreadsheet,
} from 'lucide-react';
import { WordTemplate, ActiveNavTab } from '../types';
import { OFFICIAL_TEMPLATES } from '../constants';
import { getTemplatePairs, type TemplatePair } from '../utils/templatePairs';
import { isDynamicTemplate } from '../constants/templateVariables';
import { deleteCustomTemplate, downloadTemplateFile } from '../services/api';
import { DynamicTemplateManagerModal } from '../components/modals/DynamicTemplateManagerModal';
import { useToast } from '../contexts/ToastContext';

interface TemplatesViewProps {
  templates: WordTemplate[];
  isAdmin?: boolean;
  onSelectTemplate: (template: WordTemplate) => void;
  onViewDetails: (pair: TemplatePair) => void;
  onTemplatesChanged?: () => void | Promise<void>;
  onNavigate?: (tab: ActiveNavTab) => void;
}

export const TemplatesView: React.FC<TemplatesViewProps> = ({
  templates = [],
  isAdmin = false,
  onSelectTemplate,
  onViewDetails,
  onTemplatesChanged,
  onNavigate,
}) => {
  const { showToast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [showManagerModal, setShowManagerModal] = useState(false);
  const [editingDynamicTemplate, setEditingDynamicTemplate] = useState<WordTemplate | null>(null);
  const [deletingTemplate, setDeletingTemplate] = useState<WordTemplate | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const safeTemplates = useMemo(() => {
    const list = Array.isArray(templates) && templates.length > 0 ? templates : OFFICIAL_TEMPLATES;
    return list.map((item) => {
      const fallback = OFFICIAL_TEMPLATES.find((t) => t.id === item.id || t.code === item.code);
      return {
        ...fallback,
        ...item,
        fields: (item.fields && item.fields.length > 0) ? item.fields : (fallback?.fields || []),
      };
    });
  }, [templates]);

  const pairs = useMemo(() => getTemplatePairs(safeTemplates), [safeTemplates]);
  const dynamicTemplates = useMemo(
    () => safeTemplates.filter((t) => isDynamicTemplate(t)),
    [safeTemplates]
  );

  const q = searchQuery.toLowerCase().trim();
  const filteredPairs = pairs.filter((pair) => {
    if (!q) return true;
    return [pair.title, pair.description, pair.code, pair.proposal.code, pair.proposal.title, pair.plan.code, pair.plan.title]
      .some(value => value.toLowerCase().includes(q));
  });
  const filteredDynamic = dynamicTemplates.filter((t) => {
    if (!q) return true;
    return [t.title, t.description, t.code, t.category]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });

  const handleConfirmDeleteDynamic = async () => {
    if (!deletingTemplate) return;
    setIsDeleting(true);
    try {
      await deleteCustomTemplate(deletingTemplate.id);
      showToast(`Đã xóa biểu mẫu "${deletingTemplate.title}".`);
      setDeletingTemplate(null);
      if (onTemplatesChanged) await onTemplatesChanged();
    } catch (err: any) {
      showToast(err.message || 'Không thể xóa biểu mẫu.', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header đơn giản & rõ ràng */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2.5 flex-wrap">
            <span>Danh mục Biểu mẫu Word</span>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
              {pairs.length} bộ mẫu chuẩn{dynamicTemplates.length > 0 ? ` • ${dynamicTemplates.length} mẫu tùy chỉnh` : ''}
            </span>
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Chọn bộ biểu mẫu phù hợp để điền trực tuyến một lần và tải ngay các văn bản Word đúng thể thức.
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              setEditingDynamicTemplate(null);
              setShowManagerModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md shadow-xs transition-colors cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Thêm biểu mẫu mới</span>
          </button>
        )}
      </div>

      {/* Tìm kiếm nhanh tối giản */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm theo loại chuyển giao hoặc mã tờ trình, kế hoạch..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81] text-slate-900 placeholder:text-slate-400 shadow-2xs"
          />
        </div>
      </div>

      {/* Lưới thẻ biểu mẫu */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {filteredPairs.map((pair) => (
          <article
            key={pair.variant}
            aria-label={pair.title}
            className="bg-white rounded-lg border border-slate-200 hover:border-[#0F4C81]/50 hover:shadow-sm transition-all flex flex-col justify-between overflow-hidden group"
          >
            {/* Nội dung chính của thẻ */}
            <div className="p-5 space-y-3">
              {/* Badge mã biểu mẫu */}
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-bold text-[#0F4C81] bg-blue-50/70 px-2.5 py-0.5 rounded-md border border-blue-200/80">
                  Mẫu {pair.code}
                </span>
                <span className="text-xs font-medium text-slate-600 bg-slate-50 px-2.5 py-0.5 rounded-md border border-slate-200 inline-flex items-center gap-1">
                  <Files className="w-3.5 h-3.5 text-slate-400" />
                  Bộ 2 văn bản Word
                </span>
              </div>

              {/* Tên biểu mẫu */}
              <h2 className="text-base font-bold text-slate-900 leading-snug group-hover:text-[#0F4C81] transition-colors">
                {pair.title}
              </h2>

              {/* Mô tả biểu mẫu */}
              <p className="text-sm text-slate-500 line-clamp-3 leading-relaxed">
                {pair.description}
              </p>

              <div className="space-y-1 text-xs text-slate-600">
                <p><span className="font-semibold text-slate-800">Tờ trình:</span> {pair.proposal.code}</p>
                <p><span className="font-semibold text-slate-800">Kế hoạch:</span> {pair.plan.code}</p>
              </div>

              {/* Thống kê ngắn gọn */}
              <div className="pt-2 flex items-center gap-3 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  Điền 1 lần cho cả 2 văn bản
                </span>
                <span>·</span>
                <span>Phiên bản {pair.proposal.version}</span>
              </div>
            </div>

            {/* Các nút hành động */}
            <div className="p-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onViewDetails(pair)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded-md transition-colors cursor-pointer inline-flex items-center gap-1.5"
              >
                <Info className="w-4 h-4" />
                <span>Xem mục cần điền</span>
              </button>

              <button
                type="button"
                onClick={() => onSelectTemplate(pair.proposal)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md transition-colors shadow-2xs cursor-pointer"
              >
                <span>Sử dụng biểu mẫu</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </article>
        ))}
      </div>

      {/* Khu vực Biểu mẫu mở rộng (tùy chỉnh do Admin tải lên) */}
      {filteredDynamic.length > 0 && (
        <div className="space-y-3 pt-2">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h2 className="text-base font-bold text-slate-900">
              Biểu mẫu bổ sung của đơn vị
            </h2>
            <span className="text-xs font-medium text-slate-500">
              {filteredDynamic.length} biểu mẫu
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {filteredDynamic.map((tmpl) => {
              const bundleCount = tmpl.bundleFiles?.length || 1;
              const rawFileName = String(tmpl.fileName || (tmpl as any).file_name || '').toLowerCase();
              const isExcelTemplate = rawFileName.endsWith('.xlsx') || rawFileName.endsWith('.xls');
              const downloadExt = rawFileName.endsWith('.xlsx') ? '.xlsx' : rawFileName.endsWith('.xls') ? '.xls' : '.docx';
              return (
                <article
                  key={tmpl.id}
                  className="bg-white rounded-lg border border-slate-200 hover:border-[#0F4C81]/50 hover:shadow-sm transition-all flex flex-col justify-between overflow-hidden group"
                >
                  <div className="p-5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span
                        className={`font-mono text-xs font-bold px-2.5 py-0.5 rounded-md border ${
                          isExcelTemplate
                            ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                            : 'text-[#0F4C81] bg-blue-50/70 border-blue-200/80'
                        }`}
                      >
                        {tmpl.code}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {isExcelTemplate ? (
                          <span className="text-xs font-medium text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-md border border-emerald-200 inline-flex items-center gap-1">
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                            Tệp Excel (.xlsx)
                          </span>
                        ) : (
                          <>
                            {bundleCount > 1 && (
                              <span className="text-xs font-medium text-[#0F4C81] bg-blue-50 px-2.5 py-0.5 rounded-md border border-blue-200 inline-flex items-center gap-1">
                                <Files className="w-3.5 h-3.5" />
                                Bộ {bundleCount} tệp Word
                              </span>
                            )}
                            <span className="text-xs font-medium text-slate-600 bg-slate-50 px-2.5 py-0.5 rounded-md border border-slate-200">
                              {tmpl.fields?.length || 0} mục thông tin
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <h3 className="text-base font-bold text-slate-900 leading-snug group-hover:text-[#0F4C81] transition-colors">
                      {tmpl.title}
                    </h3>

                    {tmpl.description && (
                      <p className="text-sm text-slate-500 line-clamp-2 leading-relaxed">
                        {tmpl.description}
                      </p>
                    )}

                    {bundleCount > 1 && tmpl.bundleFiles && (
                      <div className="pt-1 flex flex-wrap gap-1.5">
                        {tmpl.bundleFiles.map((bf, idx) => (
                          <span
                            key={`${bf.fileName}-${idx}`}
                            className="text-xs text-slate-600 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded"
                          >
                            {idx + 1}. {bf.label || bf.originalName || bf.fileName}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="p-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {isAdmin && (
                        <>
                          {!isExcelTemplate && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDynamicTemplate(tmpl);
                                setShowManagerModal(true);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Cấu hình</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeletingTemplate(tmpl)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded-md transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Xóa</span>
                          </button>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {isExcelTemplate ? (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await downloadTemplateFile(tmpl.id, `${tmpl.code}${downloadExt}`);
                            } catch (err: any) {
                              showToast(err?.message || 'Không thể tải tệp Excel mẫu.', 'error');
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md transition-colors shadow-2xs cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Tải tệp Excel (.xlsx)</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await downloadTemplateFile(tmpl.id, `${tmpl.code}${downloadExt}`);
                              } catch (err: any) {
                                showToast(err?.message || 'Không thể tải tệp Word mẫu.', 'error');
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer"
                            title="Tải tệp Word mẫu về máy"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Tải mẫu</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectTemplate(tmpl)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md transition-colors shadow-2xs cursor-pointer"
                          >
                            <span>Sử dụng biểu mẫu</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {filteredPairs.length === 0 && filteredDynamic.length === 0 && (
        <div className="text-center py-12 bg-white rounded-lg border border-slate-200 p-8 space-y-2">
          <FileText className="w-8 h-8 text-slate-300 mx-auto" />
          <h3 className="text-sm font-semibold text-slate-800">Không tìm thấy biểu mẫu phù hợp</h3>
          <p className="text-xs text-slate-500">Thử tìm kiếm bằng từ khóa khác hoặc xóa ô tìm kiếm.</p>
        </div>
      )}

      {/* Hộp thoại xác nhận xóa biểu mẫu tùy chỉnh */}
      {deletingTemplate && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50"
        >
          <div className="bg-white rounded-lg border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Xác nhận xóa biểu mẫu</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Bạn có chắc chắn muốn xóa biểu mẫu{' '}
                  <strong className="text-slate-900">"{deletingTemplate.title}"</strong> (
                  {deletingTemplate.code})? Các hồ sơ đã nộp trước đó vẫn được giữ nguyên.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeletingTemplate(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDeleteDynamic}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-md cursor-pointer"
              >
                {isDeleting ? 'Đang xóa...' : 'Xóa biểu mẫu'}
              </button>
            </div>
          </div>
        </div>
      )}

      <DynamicTemplateManagerModal
        isOpen={showManagerModal}
        editingTemplate={editingDynamicTemplate}
        onClose={() => {
          setShowManagerModal(false);
          setEditingDynamicTemplate(null);
        }}
        onSaved={async () => {
          if (onTemplatesChanged) await onTemplatesChanged();
        }}
        onSavedAndUse={(saved) => onSelectTemplate(saved)}
      />
    </div>
  );
};
