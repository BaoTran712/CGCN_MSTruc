import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import type { User } from '../types';
import { AUTH_STORAGE_KEY, isAdminUser } from '../constants';
import { clearClientSessionStorage, getAuthToken, getCurrentUser, logoutSession, setAuthToken } from '../services/api';

interface AuthContextValue {
  currentUser: User | null;
  isAdmin: boolean;
  isCheckingSession: boolean;
  login: (user:User) => void;
  logout: () => void;
  updateUser: (patch: Partial<User>) => void;
}
const AuthContext = createContext<AuthContextValue | undefined>(undefined);
export const AuthProvider: React.FC<{children:React.ReactNode}> = ({children}) => {
  const [currentUser,setCurrentUser] = useState<User|null>(null);
  const [isCheckingSession,setIsCheckingSession] = useState(true);
  const clearLocalAuth = useCallback(() => {
    clearClientSessionStorage();
    localStorage.removeItem(AUTH_STORAGE_KEY);
    setCurrentUser(null);
  },[]);
  const logout = useCallback(() => {
    void logoutSession();
    localStorage.removeItem(AUTH_STORAGE_KEY);
    setCurrentUser(null);
  },[]);
  const login = useCallback((user:User) => {
    if (!user.token) throw new Error('Phiên đăng nhập không hợp lệ.');
    setAuthToken(user.token);
    try { localStorage.removeItem(AUTH_STORAGE_KEY); } catch {}
    setCurrentUser(user);
  },[]);
  const updateUser = useCallback((patch: Partial<User>) => {
    setCurrentUser((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);
  useEffect(() => {
    let active = true;
    const token = getAuthToken();
    if (token && token.startsWith('dev-token-')) {
      clearLocalAuth();
      setIsCheckingSession(false);
    } else {
      getCurrentUser()
        .then((user) => {
          if (active) setCurrentUser({ ...user, token: getAuthToken() || token || undefined });
        })
        .catch(() => {
          if (active) clearLocalAuth();
        })
        .finally(() => {
          if (active) setIsCheckingSession(false);
        });
    }
    window.addEventListener('ctump-auth-expired',clearLocalAuth);
    return () => {active=false;window.removeEventListener('ctump-auth-expired',clearLocalAuth);};
  },[clearLocalAuth]);
  const value = useMemo(() => ({currentUser,isAdmin:isAdminUser(currentUser),isCheckingSession,login,logout,updateUser}),[currentUser,isCheckingSession,login,logout,updateUser]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
export function useAuth():AuthContextValue {
  const value=useContext(AuthContext);
  if(!value)throw new Error('useAuth must be used within an AuthProvider');
  return value;
}
