import React from 'react';
import { WordTemplate } from '../../types';
import type { TemplatePair } from '../../utils/templatePairs';
import { FileText, ArrowRight, X, ShieldCheck } from 'lucide-react';

interface TemplateDetailModalProps {
  pair: TemplatePair | null;
  isOpen: boolean;
  onClose: () => void;
  onUseTemplate: (template: WordTemplate) => void;
}

export const TemplateDetailModal: React.FC<TemplateDetailModalProps> = ({
  pair,
  isOpen,
  onClose,
  onUseTemplate,
}) => {
  if (!isOpen || !pair) return null;
  const template = pair.proposal;
  const documents = [pair.proposal, pair.plan];

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="template-pair-title" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60">
      <div className="bg-white rounded-lg shadow-md border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-100">
        {/* Header */}
        <div className="flex items-start justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-blue-50 text-[#0F4C81] border border-blue-200/80 flex items-center justify-center shrink-0 mt-0.5">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded-md bg-blue-50 text-[#0F4C81] border border-blue-200">
                  Mẫu {pair.code}
                </span>
                <span className="text-xs text-slate-500 font-medium">Phiên bản {template.version}</span>
              </div>
              <h2 id="template-pair-title" className="text-base font-bold text-slate-900 leading-snug">
                {pair.title}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng chi tiết"
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-200 rounded-md transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Metadata banner */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 bg-slate-50 rounded-lg border border-slate-200 text-xs">
            <div>
              <span className="text-slate-500 block text-[11px]">Phân loại:</span>
              <span className="font-semibold text-slate-800">{template.category}</span>
            </div>
            <div>
              <span className="text-slate-500 block text-[11px]">Người phụ trách:</span>
              <span className="font-semibold text-slate-800 truncate block">{template.manager}</span>
            </div>
            <div>
              <span className="text-slate-500 block text-[11px]">Cập nhật:</span>
              <span className="font-mono text-slate-800">{template.updatedAt}</span>
            </div>
            <div>
              <span className="text-slate-500 block text-xs">Thành phần:</span>
              <span className="font-semibold text-slate-800 truncate block">Bộ 2 văn bản Word</span>
            </div>
          </div>

          {/* Description */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
              Mục đích &amp; Phạm vi áp dụng
            </h3>
            <p className="text-sm text-slate-700 leading-relaxed bg-slate-50/50 p-3.5 rounded-lg border border-slate-100">
              {pair.description}
            </p>
          </div>

          <div className="space-y-2 text-sm text-slate-700">
            {documents.map((document, index) => (
              <div key={document.id} className="p-3 rounded-lg border border-slate-200 bg-slate-50">
                <div className="font-semibold text-slate-900">{index === 0 ? 'Tờ trình' : 'Kế hoạch'} — {document.code}</div>
                <p className="mt-1 text-xs text-slate-600">{document.title}</p>
              </div>
            ))}
            <p className="text-xs text-slate-500">Hai văn bản dùng chung một biểu mẫu nhập liệu và được nộp trong cùng một hồ sơ.</p>
          </div>

          {/* Danh sách mục thông tin cần chuẩn bị */}
          {documents.map((document, index) => (
            <div key={document.id}>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  {index === 0 ? 'Tờ trình' : 'Kế hoạch'} — {document.code} ({document.fields.length} mục thông tin)
                </h3>
                <span className="text-[11px] text-slate-500">Tự động điền vào tệp Word</span>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden text-xs">
                <table className="w-full text-left">
                  <thead className="bg-slate-100/80 border-b border-slate-200 text-[11px] text-slate-600 font-semibold uppercase">
                    <tr>
                      <th className="py-2 px-3 w-12 text-center">STT</th>
                      <th className="py-2 px-3">Mục thông tin cần chuẩn bị</th>
                      <th className="py-2 px-3 w-28 text-right">Yêu cầu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {document.fields.map((f, idx) => (
                      <tr key={f.id} className="hover:bg-slate-50/60">
                        <td className="py-2 px-3 text-center text-slate-400 font-mono text-[11px]">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-3 font-medium text-slate-900">{f.label}</td>
                        <td className="py-2 px-3 text-right">
                          {f.required ? (
                            <span className="inline-block px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold">
                              Bắt buộc
                            </span>
                          ) : (
                            <span className="text-slate-400 text-[11px]">Tùy chọn</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 bg-slate-50 border-t border-slate-100">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>Mẫu biểu chuẩn hóa hành chính</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              onClick={() => {
                onUseTemplate(template);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md transition-colors shadow-2xs cursor-pointer"
            >
              <span>Sử dụng bộ biểu mẫu</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
