import React, { useState, useEffect, useRef } from 'react';
import {
  Building2,
  LogOut,
  ChevronDown,
} from 'lucide-react';
import { User, ActiveNavTab, Application } from '../../types';
import { isAdminUser } from '../../constants';

interface HeaderProps {
  currentUser: User;
  onNavigate: (tab: ActiveNavTab) => void;
  activeTab: ActiveNavTab;
  pendingCount: number;
  dossiers?: Application[];
  onSelectDossier?: (dossier: Application) => void;
  onSignOut?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  currentUser,
  activeTab,
  onSignOut,
}) => {
  const [showUserMenu, setShowUserMenu] = useState(false);

  const userMenuRef = useRef<HTMLDivElement>(null);

  const isAdmin = isAdminUser(currentUser);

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
        return 'Biểu mẫu chuẩn';
      case 'create_dossier':
        return 'Khởi tạo hồ sơ';
      case 'my_dossiers':
        return 'Hồ sơ của tôi';
      case 'archived_dossiers':
        return 'Đã ký & Lưu trữ';
      case 'pending_approval':
        return 'Xét duyệt & Trình ký';
      default:
        return 'Tổng quan';
    }
  };

  return (
    <header className="sticky top-0 z-30 flex items-center justify-between h-16 px-4 lg:px-8 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
      {/* Zone 1: Minimal Breadcrumb */}
      <div className="flex items-center gap-2 text-xs min-w-0">
        <span className="text-slate-400 font-medium hidden sm:inline">ĐH Y Dược Cần Thơ</span>
        <span className="text-slate-300 hidden sm:inline">/</span>
        <span className="font-bold text-slate-900 text-sm tracking-tight truncate">
          {getTabTitle(activeTab)}
        </span>
      </div>

      {/* Zone 2: Subtle Role Pill & User Profile */}
      <div className="flex items-center gap-2.5">
        <span className="hidden sm:inline-flex text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-100">{isAdmin ? 'Quản trị viên' : 'Giảng viên'}</span>

        {/* User Card & Dropdown */}
        <div className="relative" ref={userMenuRef}>
          <button
            type="button"
            onClick={() => setShowUserMenu(!showUserMenu)}
            className="flex items-center gap-2.5 p-1.5 rounded-lg hover:bg-slate-100 transition-colors text-left cursor-pointer"
          >
            <div className={`w-8 h-8 rounded-full flex items-center justify-center text-white font-bold text-xs shrink-0 ${isAdmin ? 'bg-emerald-700' : 'bg-blue-800'}`}>
              {currentUser.name.charAt(0)}
            </div>
            <div className="hidden lg:flex flex-col">
              <span className="text-xs font-semibold text-slate-900 leading-tight">
                {currentUser.name}
              </span>
              <span className="text-[10.5px] font-mono text-slate-500 leading-tight">
                {currentUser.email}
              </span>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 hidden sm:block" />
          </button>

          {showUserMenu && (
            <div className="absolute right-0 mt-2 w-72 bg-white rounded-xl shadow-lg border border-slate-200 z-50 p-2.5 animate-in fade-in zoom-in-95 duration-100 space-y-2">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-100 space-y-1.5">
                <p className="text-xs font-bold text-slate-900">{currentUser.name}</p>
                <p className="text-[11px] font-mono text-slate-500 truncate">{currentUser.email}</p>
                {currentUser.department && (
                  <p className="text-[11px] text-slate-600 flex items-center gap-1">
                    <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                    <span className="truncate">{currentUser.department}</span>
                  </p>
                )}
                <div className="pt-1">
                  <span
                    className={`inline-block px-2 py-0.5 rounded text-[10.5px] font-bold border ${
                      isAdmin
                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                        : 'bg-blue-100 text-blue-900 border-blue-300'
                    }`}
                  >
                    {isAdmin ? '🛡️ Quản trị viên (Admin - Phòng KH&CN)' : '👨‍🏫 Thầy / Cô (Cán bộ / Giảng viên)'}
                  </span>
                </div>
              </div>



              {onSignOut && (
                <button
                  type="button"
                  onClick={() => {
                    setShowUserMenu(false);
                    onSignOut();
                  }}
                  className="w-full text-left px-3 py-2 text-xs text-rose-700 hover:bg-rose-50 rounded-md flex items-center gap-2 cursor-pointer transition-colors border-t border-slate-100 pt-2"
                >
                  <LogOut className="w-4 h-4 text-rose-500" />
                  <span className="font-medium">Đăng xuất tài khoản</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
