import React from 'react';
import { CheckCircle2, Info, AlertTriangle, AlertCircle } from 'lucide-react';

export interface ToastMessage {
  text: string;
  type?: 'success' | 'info' | 'warning' | 'error';
}

interface ToastProps {
  message: ToastMessage | null;
}

export const Toast: React.FC<ToastProps> = ({ message }) => {
  if (!message) return null;

  const tone = message.type || 'success';
  const styleMap = {
    error: {
      box: 'bg-white text-rose-900 border-rose-300 border-l-4 border-l-rose-600',
      icon: <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />,
    },
    warning: {
      box: 'bg-white text-amber-900 border-amber-300 border-l-4 border-l-amber-500',
      icon: <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />,
    },
    info: {
      box: 'bg-white text-slate-800 border-blue-200 border-l-4 border-l-[#0F4C81]',
      icon: <Info className="w-4 h-4 text-[#0F4C81] shrink-0" />,
    },
    success: {
      box: 'bg-white text-slate-900 border-emerald-200 border-l-4 border-l-emerald-600',
      icon: <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />,
    },
  }[tone];

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed bottom-5 left-4 right-4 sm:left-auto sm:right-5 z-50 max-w-md flex items-start gap-2.5 px-4 py-3 rounded-lg shadow-lg border animate-in fade-in slide-in-from-bottom-4 duration-200 text-xs font-medium ${styleMap.box}`}
    >
      <span className="mt-0.5 shrink-0">{styleMap.icon}</span>
      <span className="leading-relaxed break-words">{message.text}</span>
    </div>
  );
};
