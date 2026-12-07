import React, { useEffect, useMemo, useState } from 'react';
import {
  RefreshCw,
  CheckCircle2,
  Users,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type { User, UserRole, Application } from '../types';
import { isAdminUser, ROLE_LABELS_VI } from '../constants';
import * as api from '../services/api';
import { useToast } from '../contexts/ToastContext';

interface ClericalRegistryViewProps {
  currentUser: User;
  dossiers: Application[];
  onDossiersUpdated?: () => void;
}

const ROLE_OPTIONS: UserRole[] = [
  'USER',
  'DEPT_HEAD',
  'KHCN_REVIEWER',
  'RECTOR',
  'CLERK',
  'SYSTEM_ADMIN',
  'ADMIN',
];

export const ClericalRegistryView: React.FC<ClericalRegistryViewProps> = ({
  currentUser,
}) => {
  const { showToast } = useToast();
  const isSysOrFullAdmin = isAdminUser(currentUser);

  const [usersList, setUsersList] = useState<User[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');

  const loadUsers = async () => {
    if (!isSysOrFullAdmin) {
      setUsersList([]);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const list = await api.getUsers();
      setUsersList(Array.isArray(list) ? list : []);
    } catch (err: any) {
      showToast(err.message || 'Không thể tải danh sách tài khoản.', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, [currentUser.id, isSysOrFullAdmin]);

  const handleRoleChange = async (targetUser: User, nextRole: UserRole) => {
    setUpdatingUserId(targetUser.id);
    try {
      await api.assignUserRole(targetUser.id, nextRole);
      await loadUsers();
      showToast(`Đã gán vai trò ${ROLE_LABELS_VI[nextRole] || nextRole} cho ${targetUser.name}.`);
    } catch (err: any) {
      showToast(err.message || 'Không thể cập nhật vai trò người dùng.', 'error');
    } finally {
      setUpdatingUserId(null);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return usersList.filter((u) => {
      const normalizedRole = String(u.role || 'USER').toUpperCase();
      if (roleFilter !== 'ALL' && normalizedRole !== roleFilter) return false;
      if (!q) return true;
      return (
        String(u.name || '').toLowerCase().includes(q) ||
        String(u.email || '').toLowerCase().includes(q) ||
        String(u.department || '').toLowerCase().includes(q) ||
        (ROLE_LABELS_VI[normalizedRole] || normalizedRole).toLowerCase().includes(q)
      );
    });
  }, [usersList, searchQuery, roleFilter]);

  if (!isSysOrFullAdmin) {
    return (
      <div className="max-w-3xl mx-auto p-6 bg-white rounded-xl border border-slate-200 text-center space-y-2">
        <ShieldCheck className="w-8 h-8 text-slate-400 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">Không có quyền truy cập</h2>
        <p className="text-xs text-slate-600">
          Chức năng Phân quyền tài khoản chỉ dành cho Quản trị viên hệ thống.
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      {/* Header */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-2xs flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F4C81] uppercase tracking-wide">
            <Users className="w-4 h-4" />
            <span>Quản trị người dùng</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900">Phân quyền tài khoản</h1>
          <p className="text-xs text-slate-600">
            Quản lý vai trò tài khoản trong hệ thống. Khi thay đổi vai trò, phiên đăng nhập cũ của tài khoản sẽ được làm mới để áp dụng quyền ngay lập tức.
          </p>
        </div>
        <button
          type="button"
          onClick={loadUsers}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Làm mới</span>
        </button>
      </div>

      {/* Bộ lọc & Danh sách tài khoản */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo họ tên, email hoặc đơn vị..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0F4C81]"
            />
          </div>
          <div className="flex items-center gap-2">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-700 focus:outline-none focus:border-[#0F4C81]"
            >
              <option value="ALL">Tất cả vai trò ({usersList.length})</option>
              {ROLE_OPTIONS.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS_VI[r] || r}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 font-bold text-slate-600 uppercase">
                <th className="py-2.5 px-3">Họ tên &amp; Email</th>
                <th className="py-2.5 px-3">Đơn vị</th>
                <th className="py-2.5 px-3">Vai trò hiện tại</th>
                <th className="py-2.5 px-3">Phân công vai trò mới</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-slate-500">
                    Đang tải danh sách tài khoản...
                  </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-slate-500">
                    Không tìm thấy tài khoản nào phù hợp.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const normalizedRole = String(u.role || 'USER').toUpperCase();
                  const isSelf = u.id === currentUser.id;
                  const isUpdating = updatingUserId === u.id;
                  return (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">
                          {u.name}
                          {isSelf && (
                            <span className="ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                              Bạn
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">{u.email}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{u.department || '—'}</td>
                      <td className="py-2.5 px-3">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold bg-blue-50 text-[#0F4C81] border border-blue-200">
                          <CheckCircle2 className="w-3 h-3" />
                          {ROLE_LABELS_VI[normalizedRole] || normalizedRole}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <select
                          disabled={isSelf || isUpdating}
                          value={normalizedRole}
                          onChange={(e) => handleRoleChange(u, e.target.value as UserRole)}
                          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white disabled:opacity-50"
                        >
                          {ROLE_OPTIONS.map((r) => (
                            <option key={r} value={r}>
                              {r} — {ROLE_LABELS_VI[r] || r}
                            </option>
                          ))}
                        </select>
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

export default ClericalRegistryView;
