import React, { useEffect, useState } from 'react';
import { ShieldCheck, X, CheckCircle2, AlertCircle, ChevronDown, ChevronUp } from 'lucide-react';
import type { PrivacyPolicyInfo, PrivacySummary } from '../../types';
import * as api from '../../services/api';

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  mode: 'view' | 'consent_gate';
  initialSummary?: PrivacySummary | null;
  onClose?: () => void;
  onConsentCompleted?: (summary: PrivacySummary) => void;
  onDeclineAndSignOut?: () => void;
}

function renderInlineMarkdown(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-slate-100 text-[#0F4C81] font-mono text-[11px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function PolicyMarkdownView({ content }: { content: string }) {
  const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n');
  return (
    <div className="space-y-2 text-xs text-slate-700 leading-relaxed">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;
        if (line.startsWith('### ')) {
          return (
            <h4 key={idx} className="text-xs font-bold text-slate-900 pt-1">
              {renderInlineMarkdown(line.slice(4))}
            </h4>
          );
        }
        if (line.startsWith('## ')) {
          return (
            <h3 key={idx} className="text-sm font-bold text-slate-900 pt-1">
              {renderInlineMarkdown(line.slice(3))}
            </h3>
          );
        }
        if (line.startsWith('# ')) {
          return (
            <h3 key={idx} className="text-sm font-bold text-[#0F4C81]">
              {renderInlineMarkdown(line.slice(2))}
            </h3>
          );
        }
        if (/^[-*•]\s+/.test(line)) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-2">
              <span className="text-slate-400 mt-0.5">•</span>
              <span>{renderInlineMarkdown(line.replace(/^[-*•]\s+/, ''))}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  isOpen,
  mode,
  initialSummary,
  onClose,
  onConsentCompleted,
  onDeclineAndSignOut,
}) => {
  const [policy, setPolicy] = useState<PrivacyPolicyInfo | null>(
    initialSummary?.activePolicy || null
  );
  const [emailOptIn, setEmailOptIn] = useState(false);
  const [showFullPolicy, setShowFullPolicy] = useState(mode === 'view');
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setShowFullPolicy(mode === 'view');
    if (initialSummary) {
      setPolicy(initialSummary.activePolicy);
      const emailConsent = initialSummary.consents.find(
        (c) => c.purposeCode === 'EMAIL_NOTIFICATION'
      );
      setEmailOptIn(Boolean(emailConsent?.granted));
      return;
    }

    let mounted = true;
    setIsLoading(true);
    api
      .getPublicPrivacyPolicy()
      .then((data) => {
        if (mounted) setPolicy(data);
      })
      .catch((err: any) => {
        if (mounted) setErrorMsg(err.message || 'Không thể tải Chính sách bảo mật.');
      })
      .finally(() => {
        if (mounted) setIsLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [isOpen, initialSummary, mode]);

  useEffect(() => {
    if (!isOpen || mode !== 'view' || !onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, mode, onClose]);

  if (!isOpen) return null;

  const handleConfirmConsent = async () => {
    setErrorMsg('');
    setIsSaving(true);
    try {
      const updated = await api.saveMyConsents({
        policyVersion: policy?.version,
        consents: {
          ACCOUNT_AUTH: true,
          DOSSIER_PROCESSING: true,
          EMAIL_NOTIFICATION: emailOptIn,
        },
      });
      onConsentCompleted?.(updated);
    } catch (err: any) {
      setErrorMsg(err.message || 'Không thể lưu xác nhận.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
    >
      <div className="w-full max-w-lg bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="px-5 py-4 bg-[#0F4C81] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-sky-200 shrink-0" />
            <div>
              <h2 className="text-base font-bold leading-snug">
                {mode === 'consent_gate'
                  ? 'Chào mừng đến với CTUMP DocuGov'
                  : 'Chính sách bảo mật thông tin'}
              </h2>
              <p className="text-xs text-sky-100/85">
                Phiên bản {policy?.version || '2026.1'} • Trường ĐH Y Dược Cần Thơ
              </p>
            </div>
          </div>

          {mode === 'view' && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              title="Đóng"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-sm text-slate-700">
          {isLoading ? (
            <p className="text-center text-slate-500 py-8 text-xs">Đang tải nội dung...</p>
          ) : (
            <>
              {mode === 'consent_gate' && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Hệ thống sử dụng họ tên, đơn vị công tác và email của Thầy/Cô để xác thực tài khoản và xử lý hồ sơ Chuyển giao Công nghệ theo quy định của Nhà trường.
                  </p>

                  <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 hover:border-[#0F4C81]/50 bg-slate-50/70 transition-colors cursor-pointer">
                    <input
                      type="checkbox"
                      checked={emailOptIn}
                      onChange={(e) => setEmailOptIn(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded border-slate-300 text-[#0F4C81] focus:ring-[#0F4C81] cursor-pointer"
                    />
                    <div className="space-y-0.5">
                      <span className="font-semibold text-slate-900 text-xs block">
                        Nhận thông báo tiến trình hồ sơ qua Email (tùy chọn)
                      </span>
                      <span className="text-[11px] text-slate-500 block leading-relaxed">
                        Có thể bật hoặc tắt bất kỳ lúc nào trong phần Cài đặt cá nhân.
                      </span>
                    </div>
                  </label>

                  <button
                    type="button"
                    onClick={() => setShowFullPolicy((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#0F4C81] hover:underline cursor-pointer"
                  >
                    <span>{showFullPolicy ? 'Ẩn chi tiết chính sách' : 'Xem chi tiết Chính sách bảo mật'}</span>
                    {showFullPolicy ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>
              )}

              {showFullPolicy && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <PolicyMarkdownView
                    content={
                      policy?.contentMd ||
                      'Hệ thống CTUMP DocuGov xử lý thông tin công vụ đúng mục đích quản lý hồ sơ Chuyển giao Công nghệ theo quy định hiện hành.'
                    }
                  />
                </div>
              )}

              {errorMsg && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          {mode === 'consent_gate' ? (
            <>
              <button
                type="button"
                onClick={onDeclineAndSignOut}
                disabled={isSaving}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
              >
                Đăng xuất
              </button>
              <button
                type="button"
                onClick={handleConfirmConsent}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{isSaving ? 'Đang lưu...' : 'Đồng ý & Tiếp tục'}</span>
              </button>
            </>
          ) : (
            <div className="w-full flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg transition-colors cursor-pointer"
              >
                Đóng
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
