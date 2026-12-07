import React, { useState, useEffect } from 'react';
import { X, Save, User as UserIcon, CheckCircle2 } from 'lucide-react';
import { User } from '../../types';
import { DepartmentSelect } from '../common/DepartmentSelect';
import {
  PersonalProfileData,
  getDefaultPersonalProfile,
  notifyPersonalProfileUpdated,
} from '../../utils/personalProfile';
import * as api from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';

interface PersonalProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User;
}

export const PersonalProfileModal: React.FC<PersonalProfileModalProps> = ({
  isOpen,
  onClose,
  currentUser,
}) => {
  const { showToast } = useToast();
  const { updateUser } = useAuth();
  const [form, setForm] = useState<PersonalProfileData>(() =>
    getDefaultPersonalProfile(currentUser)
  );
  const [errors, setErrors] = useState<Partial<Record<keyof PersonalProfileData, string>>>({});
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setForm(getDefaultPersonalProfile(currentUser));
      setErrors({});
      setSavedSuccess(false);
    }
  }, [isOpen, currentUser]);

  if (!isOpen) return null;

  const updateField = (key: keyof PersonalProfileData, val: string) => {
    setForm((prev) => ({ ...prev, [key]: val }));
    setSavedSuccess(false);
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const validate = (): boolean => {
    const nextErrors: Partial<Record<keyof PersonalProfileData, string>> = {};

    if (!form.fullName.trim()) {
      nextErrors.fullName = 'Họ và tên là trường bắt buộc';
    }

    if (form.phone.trim()) {
      const cleanPhone = form.phone.replace(/[\s.\-()]/g, '');
      if (!/^(0|\+84)[0-9]{8,10}$/.test(cleanPhone)) {
        nextErrors.phone = 'Số điện thoại không hợp lệ (ví dụ: 0912.345.678)';
      }
    }

    if (form.officialEmail.trim()) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(form.officialEmail.trim())) {
        nextErrors.officialEmail = 'Vui lòng nhập địa chỉ email hợp lệ';
      }
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate() || isSaving) return;

    setIsSaving(true);
    try {
      const updatedUser = await api.updateMyProfile(form);
      updateUser(updatedUser);
      notifyPersonalProfileUpdated(updatedUser, form);
      setSavedSuccess(true);
      showToast('Đã đồng bộ thông tin Hồ sơ cá nhân an toàn lên máy chủ!');
      setTimeout(() => {
        onClose();
      }, 350);
    } catch (err: any) {
      showToast(err.message || 'Không thể lưu thông tin hồ sơ cá nhân lên máy chủ.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-4">
      <div className="bg-white rounded-lg border border-slate-200 shadow-xl w-full max-w-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#0F4C81] text-white flex items-center justify-center shrink-0">
              <UserIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Thông tin cá nhân mặc định
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Lưu trữ bảo mật trên máy chủ để tự động điền nhanh mà không để lộ dữ liệu trên trình duyệt dùng chung
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-200/70 rounded-md transition-colors cursor-pointer"
            title="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {savedSuccess && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Đã lưu thông tin hồ sơ cá nhân thành công.</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Họ và tên */}
            <div className="space-y-1">
              <label className="block text-sm font-semibold text-slate-700">
                Họ và tên <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={form.fullName}
                onChange={(e) => updateField('fullName', e.target.value)}
                placeholder="Ví dụ: TS. Nguyễn Văn Nam"
                className={`w-full px-3 py-2 text-sm border rounded-md text-slate-900 focus:outline-none focus:ring-1 ${
                  errors.fullName
                    ? 'border-rose-400 focus:ring-rose-500 focus:border-rose-500 bg-rose-50/20'
                    : 'border-slate-300 focus:ring-[#0F4C81] focus:border-[#0F4C81]'
                }`}
              />
              {errors.fullName && (
                <p className="text-xs text-rose-600 font-medium">{errors.fullName}</p>
              )}
            </div>

            {/* Chức danh / Học hàm - học vị */}
            <div className="space-y-1">
              <label className="block text-sm font-semibold text-slate-700">
                Chức danh / Học hàm, học vị
              </label>
              <input
                type="text"
                value={form.position}
                onChange={(e) => updateField('position', e.target.value)}
                placeholder="Ví dụ: Giảng viên chính"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-1 focus:ring-[#0F4C81] focus:border-[#0F4C81]"
              />
            </div>

            {/* Khoa / Đơn vị / Bộ môn */}
            <div className="space-y-1">
              <label className="block text-sm font-semibold text-slate-700">
                Khoa / Đơn vị / Bộ môn
              </label>
              <DepartmentSelect
                value={form.department}
                onChange={(val) => updateField('department', val)}
                placeholder="-- Chọn Khoa / Đơn vị / Bộ môn --"
              />
            </div>

            {/* Họ và tên Trưởng đơn vị */}
            <div className="space-y-1">
              <label className="block text-sm font-semibold text-slate-700">
                Họ và tên Trưởng đơn vị
              </label>
              <input
                type="text"
                value={form.departmentHead}
                onChange={(e) => updateField('departmentHead', e.target.value)}
                placeholder="Nhập họ và tên Trưởng đơn vị..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-1 focus:ring-[#0F4C81] focus:border-[#0F4C81]"
              />
            </div>

            {/* Số điện thoại liên hệ */}
            <div className="space-y-1">
              <label className="block text-sm font-semibold text-slate-700">
                Số điện thoại liên hệ
              </label>
              <input
                type="tel"
                value={form.phone}
                onChange={(e) => {
                  const sanitized = e.target.value.replace(/[^0-9+\s.\-()]/g, '');
                  updateField('phone', sanitized);
                }}
                maxLength={15}
                placeholder="Ví dụ: 0912.345.678"
                className={`w-full px-3 py-2 text-sm border rounded-md text-slate-900 focus:outline-none focus:ring-1 ${
                  errors.phone
                    ? 'border-rose-400 focus:ring-rose-500 focus:border-rose-500 bg-rose-50/20'
                    : 'border-slate-300 focus:ring-[#0F4C81] focus:border-[#0F4C81]'
                }`}
              />
              {errors.phone && (
                <p className="text-xs text-rose-600 font-medium">{errors.phone}</p>
              )}
            </div>

            {/* Email công vụ */}
            <div className="space-y-1">
              <label className="block text-sm font-semibold text-slate-700">
                Email công vụ (@ctump.edu.vn)
              </label>
              <input
                type="email"
                value={form.officialEmail}
                onChange={(e) => updateField('officialEmail', e.target.value)}
                placeholder="Ví dụ: canbo@ctump.edu.vn"
                className={`w-full px-3 py-2 text-sm border rounded-md text-slate-900 focus:outline-none focus:ring-1 ${
                  errors.officialEmail
                    ? 'border-rose-400 focus:ring-rose-500 focus:border-rose-500 bg-rose-50/20'
                    : 'border-slate-300 focus:ring-[#0F4C81] focus:border-[#0F4C81]'
                }`}
              />
              {errors.officialEmail && (
                <p className="text-xs text-rose-600 font-medium">{errors.officialEmail}</p>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold text-white bg-[#0F4C81] hover:bg-[#0B3A63] rounded-md transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{isSaving ? 'Đang lưu...' : 'Lưu thông tin'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
