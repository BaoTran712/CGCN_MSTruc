import React, { useState, useEffect } from 'react';
import { UserCheck, Mail, Lock, Eye, EyeOff, AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import type { User } from '../../types';
import * as api from '../../services/api';

interface FirstLoginSetupModalProps {
  isOpen: boolean;
  currentUser: User;
  onCompleted: (updatedUser: User) => void;
  onSkipForNow: () => void;
}

export const FirstLoginSetupModal: React.FC<FirstLoginSetupModalProps> = ({
  isOpen,
  currentUser,
  onCompleted,
  onSkipForNow,
}) => {
  const [name, setName] = useState(currentUser.name || '');
  const [notificationEmail, setNotificationEmail] = useState(
    currentUser.officialEmail || currentUser.email || ''
  );
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setName(currentUser.name || '');
      setNotificationEmail(currentUser.officialEmail || currentUser.email || '');
      setNewPassword('');
      setConfirmPassword('');
      setErrorMsg('');
    }
  }, [isOpen, currentUser.id]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!name.trim()) {
      setErrorMsg('Vui lòng nhập họ và tên hiển thị của bạn.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(notificationEmail.trim())) {
      setErrorMsg('Vui lòng nhập địa chỉ email nhận thông báo hợp lệ.');
      return;
    }
    if (newPassword.length < 12 || !/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setErrorMsg('Mật khẩu hệ thống cần tối thiểu 12 ký tự, bao gồm chữ hoa, chữ thường và chữ số.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Mật khẩu xác nhận chưa khớp với mật khẩu vừa nhập.');
      return;
    }

    setIsSaving(true);
    try {
      const updated = await api.completeAccountSetup({
        name: name.trim(),
        notificationEmail: notificationEmail.trim().toLowerCase(),
        newPassword,
      });
      onCompleted(updated);
    } catch (err: any) {
      setErrorMsg(err.message || 'Không thể lưu thiết lập tài khoản.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4">
      <div className="w-full max-w-md bg-white rounded-xl shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 bg-[#0F4C81] text-white flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
            <UserCheck className="w-5 h-5 text-white" />
          </div>
          <div>
            <h2 className="text-base font-bold leading-snug">
              Thiết lập tài khoản CTUMP DocuGov
            </h2>
            <p className="text-xs text-blue-100">
              Hoàn tất tên hiển thị, email nhận thông báo và mật khẩu riêng của hệ thống
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2 leading-relaxed">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Họ và tên người dùng <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ví dụ: TS. Nguyễn Văn A"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81]"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Email nhận thông báo cập nhật hồ sơ <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <Mail className="w-4 h-4" />
              </div>
              <input
                type="email"
                value={notificationEmail}
                onChange={(e) => setNotificationEmail(e.target.value)}
                placeholder="chuyendoiso@ctump.edu.vn"
                className="w-full pl-9 pr-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81]"
                required
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Hệ thống sẽ gửi thông báo tiến trình thẩm định, trả về sửa lỗi và bản PDF đã ký về địa chỉ email này.
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Tạo mật khẩu riêng cho hệ thống <span className="text-rose-500">*</span>
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <Lock className="w-4 h-4" />
              </div>
              <input
                type={showPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Tối thiểu 12 ký tự (chữ hoa, thường, số)"
                className="w-full pl-9 pr-10 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81]"
                autoComplete="new-password"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Đây là mật khẩu riêng của CTUMP DocuGov (không phải mật khẩu Gmail) để bạn đăng nhập linh hoạt cả bằng Email + Mật khẩu.
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Xác nhận mật khẩu <span className="text-rose-500">*</span>
            </label>
            <input
              type={showPassword ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Nhập lại mật khẩu hệ thống"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81]"
              autoComplete="new-password"
              required
            />
          </div>

          <div className="pt-2 flex items-center justify-between gap-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onSkipForNow}
              disabled={isSaving}
              className="px-3.5 py-2 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Để sau
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-bold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-lg shadow-xs transition-colors cursor-pointer disabled:opacity-60"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang lưu...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Hoàn tất thiết lập</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
