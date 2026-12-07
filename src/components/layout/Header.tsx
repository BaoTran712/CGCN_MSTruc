import React, { useState, useEffect, useRef } from 'react';
import {
  Building2,
  LogOut,
  ChevronDown,
  Menu,
  UserCog,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { User, ActiveNavTab, Application } from '../../types';
import { isAdminUser, isWorkflowStaffUser, ROLE_LABELS_VI } from '../../constants';
import { PersonalProfileModal } from '../modals/PersonalProfileModal';

interface HeaderProps {
  currentUser: User;
  onNavigate: (tab: ActiveNavTab) => void;
  activeTab: ActiveNavTab;
  pendingCount: number;
  dossiers?: Application[];
  onSelectDossier?: (dossier: Application) => void;
  onSignOut?: () => void;
  onOpenMobileMenu?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  currentUser,
  onNavigate,
  activeTab,
  onSignOut,
  onOpenMobileMenu,
}) => {
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  const isAdmin = isAdminUser(currentUser) || isWorkflowStaffUser(currentUser);
  const canManageRoles = isAdminUser(currentUser);
  const roleLabel =
    ROLE_LABELS_VI[String(currentUser.role || 'USER').toUpperCase()] || 'Giảng viên / Cán bộ';

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const getTabTitle = (tab: ActiveNavTab): string => {
    switch (tab) {
      case 'dashboard':
        return 'Bảng điều khiển';
      case 'templates':
        return 'Danh mục biểu mẫu';
      case 'create_dossier':
        return 'Lập hồ sơ mới';
      case 'my_dossiers':
        return 'Hồ sơ của tôi';
      case 'archived_dossiers':
        return 'Đã ký & Lưu trữ';
      case 'pending_approval':
        return 'Xét duyệt & Trình ký';
      case 'clerical_registry':
        return 'Phân quyền tài khoản';
      case 'privacy_center':
        return 'Cài đặt cá nhân & Bảo mật';
      default:
        return 'Tổng quan';
    }
  };

  return (
    <>
      <header className="sticky top-0 z-30 flex items-center justify-between h-15 px-4 lg:px-8 bg-white/95 backdrop-blur-md border-b border-slate-200">
        {/* Breadcrumb & Mobile Menu Trigger */}
        <div className="flex items-center gap-2.5 text-xs min-w-0">
          {onOpenMobileMenu && (
            <button
              type="button"
              onClick={onOpenMobileMenu}
              className="p-2 -ml-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg lg:hidden cursor-pointer"
              title="Mở thanh điều hướng"
            >
              <Menu className="w-5 h-5" />
            </button>
          )}
          <span className="text-slate-500 font-medium hidden sm:inline">ĐH Y Dược Cần Thơ</span>
          <span className="text-slate-300 hidden sm:inline">/</span>
          <span className="font-bold text-slate-900 text-sm sm:text-base tracking-tight truncate">
            {getTabTitle(activeTab)}
          </span>
        </div>

        {/* Role Pill & User Menu */}
        <div className="flex items-center gap-2.5">
          <span
            className={`hidden sm:inline-flex text-xs font-semibold px-3 py-1 rounded-full border ${
              isAdmin
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-blue-50 text-[#0F4C81] border-blue-200'
            }`}
          >
            {roleLabel}
          </span>

          <div className="relative" ref={userMenuRef}>
            <button
              type="button"
              onClick={() => setShowUserMenu(!showUserMenu)}
              className="flex items-center gap-2.5 p-1.5 rounded-lg hover:bg-slate-100 transition-colors text-left cursor-pointer"
            >
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-white font-bold text-sm shrink-0 ${
                  isAdmin ? 'bg-emerald-700' : 'bg-[#0F4C81]'
                }`}
              >
                {currentUser.name.charAt(0).toUpperCase()}
              </div>
              <div className="hidden lg:flex flex-col">
                <span className="text-sm font-semibold text-slate-900 leading-tight">
                  {currentUser.name}
                </span>
                <span className="text-xs text-slate-500 leading-tight">
                  {currentUser.email}
                </span>
              </div>
              <ChevronDown className="w-4 h-4 text-slate-400 hidden sm:block" />
            </button>

            {showUserMenu && (
              <div className="absolute right-0 mt-2 w-72 bg-white rounded-lg shadow-lg border border-slate-200 z-50 p-2 space-y-1">
                <div className="p-3 bg-slate-50 rounded-md border border-slate-100 space-y-1">
                  <p className="text-sm font-bold text-slate-900">{currentUser.name}</p>
                  <p className="text-xs text-slate-500 truncate">{currentUser.email}</p>
                  {currentUser.department && (
                    <p className="text-xs text-slate-600 flex items-center gap-1 pt-0.5">
                      <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{currentUser.department}</span>
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowUserMenu(false);
                    setShowProfileModal(true);
                  }}
                  className="w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-md flex items-center gap-2.5 cursor-pointer transition-colors"
                >
                  <UserCog className="w-4 h-4 text-[#0F4C81]" />
                  <span className="font-medium">Thông tin cá nhân mặc định</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowUserMenu(false);
                    onNavigate('privacy_center');
                  }}
                  className="w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-md flex items-center gap-2.5 cursor-pointer transition-colors"
                >
                  <ShieldCheck className="w-4 h-4 text-emerald-700" />
                  <span className="font-medium">Cài đặt cá nhân &amp; Bảo mật</span>
                </button>

                {canManageRoles && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(false);
                      onNavigate('clerical_registry');
                    }}
                    className="w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-md flex items-center gap-2.5 cursor-pointer transition-colors"
                  >
                    <Users className="w-4 h-4 text-[#0F4C81]" />
                    <span className="font-medium">Phân quyền tài khoản</span>
                  </button>
                )}

                {onSignOut && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(false);
                      onSignOut();
                    }}
                    className="w-full text-left px-3 py-2 text-sm text-rose-700 hover:bg-rose-50 rounded-md flex items-center gap-2.5 cursor-pointer transition-colors border-t border-slate-100"
                  >
                    <LogOut className="w-4 h-4 text-rose-600" />
                    <span className="font-medium">Đăng xuất tài khoản</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      <PersonalProfileModal
        isOpen={showProfileModal}
        onClose={() => setShowProfileModal(false)}
        currentUser={currentUser}
      />
    </>
  );
};
