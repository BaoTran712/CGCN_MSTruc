import React, { useState, useEffect, useRef } from 'react';
import type { User } from '../types';
import * as api from '../services/api';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowLeft,
  ShieldCheck,
  KeyRound,
} from 'lucide-react';
import logoUrl from '../assets/logo.png';
import { getGoogleOriginIssue } from '../utils/googleAuth';
import { PrivacyPolicyModal } from '../components/modals/PrivacyPolicyModal';

declare global {
  interface Window {
    google?: any;
  }
}

const GOOGLE_CLIENT_ID =
  (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID || '';

interface LoginPageProps {
  onLoginSuccess: (user: User) => void;
}

type AuthViewMode = 'login' | 'forgot_request' | 'forgot_verify';

export const LoginPage: React.FC<LoginPageProps> = ({ onLoginSuccess }) => {
  const [viewMode, setViewMode] = useState<AuthViewMode>('login');

  // Login form fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [mfaPrompted, setMfaPrompted] = useState(false);
  const [pendingGoogleCredential, setPendingGoogleCredential] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);

  // Forgot password OTP fields
  const [resetEmail, setResetEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  // Status & feedback
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isGisReady, setIsGisReady] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(() =>
    GOOGLE_CLIENT_ID ? getGoogleOriginIssue(window.location.origin) : null
  );
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);

  const googleBtnRef = useRef<HTMLDivElement>(null);

  // Khôi phục email đã nhớ (nếu người dùng từng chọn ghi nhớ)
  useEffect(() => {
    try {
      const savedEmail = localStorage.getItem('ctump_remembered_email');
      if (savedEmail) {
        setEmail(savedEmail);
        setRememberMe(true);
      }
    } catch {
      // ignore
    }
  }, []);

  // Đăng nhập bằng Email & Mật khẩu (hoặc hoàn tất MFA sau Google Sign-In)
  const handleStandardLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    setIsLoading(true);
    try {
      if (pendingGoogleCredential) {
        if (totpCode.trim().length !== 6) {
          throw new Error('Vui lòng nhập đủ mã xác thực 2 lớp gồm 6 chữ số.');
        }
        const user = await api.login('', {
          credential: pendingGoogleCredential,
          totpCode: totpCode.trim(),
        });
        setPendingGoogleCredential(null);
        onLoginSuccess(user);
        return;
      }
      const cleanEmail = email.trim().toLowerCase();
      if (!cleanEmail || !password) {
        throw new Error('Vui lòng nhập đầy đủ địa chỉ email và mật khẩu.');
      }
      const user = await api.login(cleanEmail, {
        password,
        totpCode: totpCode.trim() || undefined,
      });
      if (rememberMe) localStorage.setItem('ctump_remembered_email', cleanEmail);
      else localStorage.removeItem('ctump_remembered_email');
      onLoginSuccess(user);
    } catch (error: any) {
      if (error?.mfaRequired) setMfaPrompted(true);
      setErrorMsg(error.message || 'Không thể đăng nhập. Vui lòng thử lại.');
    } finally {
      setIsLoading(false);
    }
  };

  // Xử lý phản hồi từ Google Identity Services (GIS)
  const handleGoogleCredentialResponse = async (response: any) => {
    if (!response?.credential) {
      setErrorMsg('Không nhận được mã xác thực từ Google.');
      return;
    }
    setIsLoading(true);
    setErrorMsg('');
    setInfoMsg('');
    try {
      const user = await api.login('', { credential: response.credential });
      setPendingGoogleCredential(null);
      onLoginSuccess(user);
    } catch (error: any) {
      if (error?.mfaRequired) {
        setPendingGoogleCredential(response.credential);
        setMfaPrompted(true);
        setTotpCode('');
        setInfoMsg('Tài khoản Google này đang bật xác thực 2 lớp. Vui lòng nhập mã 6 chữ số để hoàn tất đăng nhập.');
      } else {
        setErrorMsg(error.message || 'Không thể đăng nhập bằng Google.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  // Bước 1 Quên mật khẩu: gửi mã OTP 6 chữ số về email
  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    const target = resetEmail.trim().toLowerCase();
    if (!target) {
      setErrorMsg('Vui lòng nhập địa chỉ email đã đăng ký.');
      return;
    }
    setIsLoading(true);
    try {
      const res = await api.requestPasswordResetOtp(target);
      setInfoMsg(
        res.message ||
          'Đã gửi mã xác thực 6 chữ số về hộp thư của bạn. Vui lòng kiểm tra cả Hộp thư đến và mục Spam.'
      );
      setOtpCode('');
      setNewPassword('');
      setConfirmPassword('');
      setViewMode('forgot_verify');
    } catch (error: any) {
      setErrorMsg(error.message || 'Không thể gửi mã xác thực. Vui lòng thử lại.');
    } finally {
      setIsLoading(false);
    }
  };

  // Bước 2 Quên mật khẩu: xác thực OTP & đặt lại mật khẩu mới
  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (otpCode.trim().length !== 6) {
      setErrorMsg('Vui lòng nhập đủ mã xác thực gồm 6 chữ số từ email.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Mật khẩu xác nhận không khớp với mật khẩu mới.');
      return;
    }
    setIsLoading(true);
    try {
      await api.confirmPasswordReset({
        email: resetEmail.trim().toLowerCase(),
        otpCode: otpCode.trim(),
        newPassword,
      });
      setEmail(resetEmail.trim().toLowerCase());
      setPassword('');
      setOtpCode('');
      setNewPassword('');
      setConfirmPassword('');
      setViewMode('login');
      setInfoMsg('Đặt lại mật khẩu thành công! Bạn có thể đăng nhập bằng mật khẩu mới.');
    } catch (error: any) {
      setErrorMsg(error.message || 'Không thể đặt lại mật khẩu.');
    } finally {
      setIsLoading(false);
    }
  };

  const openForgotPassword = () => {
    setErrorMsg('');
    setInfoMsg('');
    setResetEmail(email.trim().toLowerCase());
    setViewMode('forgot_request');
  };

  const backToLogin = () => {
    setErrorMsg('');
    setInfoMsg('');
    setViewMode('login');
  };

  // Khởi tạo nút Google Sign-In khi đang ở màn hình đăng nhập
  useEffect(() => {
    if (viewMode !== 'login') return;
    if (getGoogleOriginIssue(window.location.origin) || !GOOGLE_CLIENT_ID) return;

    if (!document.querySelector('script[src="https://accounts.google.com/gsi/client"]')) {
      const gisScript = document.createElement('script');
      gisScript.src = 'https://accounts.google.com/gsi/client';
      gisScript.async = true;
      gisScript.defer = true;
      document.head.appendChild(gisScript);
    }

    let checkInterval: any = null;
    let isMounted = true;
    const timeoutId = window.setTimeout(() => {
      if (checkInterval) clearInterval(checkInterval);
      if (isMounted) {
        setGoogleError('Không tải được dịch vụ Google. Vui lòng kiểm tra kết nối và tải lại trang.');
      }
    }, 15000);

    const renderGoogleBtn = () => {
      if (!isMounted) return;
      if (window.google?.accounts?.id && googleBtnRef.current) {
        try {
          window.google.accounts.id.initialize({
            client_id: GOOGLE_CLIENT_ID,
            callback: handleGoogleCredentialResponse,
            auto_select: false,
            cancel_on_tap_outside: true,
          });

          googleBtnRef.current.innerHTML = '';
          window.google.accounts.id.renderButton(googleBtnRef.current, {
            type: 'standard',
            theme: 'outline',
            size: 'large',
            text: 'signin_with',
            shape: 'rectangular',
            logo_alignment: 'left',
            width: 350,
          });

          setIsGisReady(true);
          window.clearTimeout(timeoutId);
        } catch (err) {
          window.clearTimeout(timeoutId);
          setGoogleError('Không khởi tạo được đăng nhập Google. Vui lòng kiểm tra cấu hình OAuth.');
          console.error('Lỗi khởi tạo nút Google:', err);
        }
      }
    };

    if (window.google?.accounts?.id) {
      renderGoogleBtn();
    } else {
      checkInterval = setInterval(() => {
        if (window.google?.accounts?.id) {
          clearInterval(checkInterval);
          renderGoogleBtn();
        }
      }, 200);
    }

    return () => {
      isMounted = false;
      window.clearTimeout(timeoutId);
      if (checkInterval) clearInterval(checkInterval);
    };
  }, [viewMode]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center py-8 px-4 text-slate-800 antialiased">
      <div className="w-full max-w-[430px]">
        {/* Phần đầu tối giản: chỉ hiển thị Logo và tên thương hiệu CTUMP DocuGov */}
        <div className="flex flex-col items-center text-center mb-5">
          <div className="w-14 h-14 rounded-2xl bg-white p-1.5 shadow-xs border border-[#E2E8F0] flex items-center justify-center mb-2.5">
            <img
              src={logoUrl || '/logo.png'}
              alt="CTUMP DocuGov"
              className="w-full h-full object-contain"
            />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            CTUMP DocuGov
          </h1>
        </div>

        {/* Thẻ đăng nhập trắng trung tâm */}
        <div className="bg-white border border-[#E2E8F0] rounded-xl shadow-sm p-6 sm:p-8 space-y-5">
          {/* Thông báo lỗi & thông báo trạng thái */}
          {errorMsg && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2 leading-relaxed break-words"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {infoMsg && (
            <div
              role="status"
              className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-start gap-2 leading-relaxed break-words"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          {/* CHẾ ĐỘ 1: ĐĂNG NHẬP HỆ THỐNG */}
          {viewMode === 'login' && (
            <>
              <div className="text-center">
                <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                  Đăng nhập hệ thống
                </h2>
              </div>

              <form onSubmit={handleStandardLogin} className="space-y-4">
                {!pendingGoogleCredential && (
                  <>
                    <div className="space-y-1.5">
                      <label
                        htmlFor="login-email"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Email công vụ
                      </label>
                      <div className="relative">
                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                          <Mail className="w-4 h-4" />
                        </div>
                        <input
                          id="login-email"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="chuyendoiso@ctump.edu.vn"
                          className="w-full pl-9 pr-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81] text-slate-900 bg-white placeholder:text-slate-400 transition-all"
                          autoComplete="username"
                          required
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="login-password"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Mật khẩu
                      </label>
                      <div className="relative">
                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                          <Lock className="w-4 h-4" />
                        </div>
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Nhập mật khẩu của bạn"
                          className="w-full pl-9 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81] text-slate-900 bg-white placeholder:text-slate-400 transition-all"
                          autoComplete="current-password"
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                          title={showPassword ? 'Ẩn mật khẩu' : 'Hiển thị mật khẩu'}
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {mfaPrompted && (
                  <div className="space-y-1.5 p-3 rounded-lg bg-blue-50/70 border border-blue-200">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="login-totp"
                        className="block text-xs font-bold text-[#0F4C81]"
                      >
                        Mã xác thực 2 lớp (6 chữ số)
                      </label>
                      {pendingGoogleCredential && (
                        <button
                          type="button"
                          onClick={() => {
                            setPendingGoogleCredential(null);
                            setMfaPrompted(false);
                            setTotpCode('');
                            setInfoMsg('');
                            setErrorMsg('');
                          }}
                          className="text-[11px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          Hủy
                        </button>
                      )}
                    </div>
                    <input
                      id="login-totp"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder="Nhập mã 6 chữ số"
                      className="w-full px-3 py-2 text-sm font-mono tracking-widest border border-blue-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20"
                      required
                    />
                  </div>
                )}

                {!pendingGoogleCredential && (
                  <div className="flex items-center justify-between pt-0.5">
                    <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-600">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="w-3.5 h-3.5 text-[#0F4C81] rounded border-slate-300 focus:ring-[#0F4C81] cursor-pointer"
                      />
                      <span>Ghi nhớ email đăng nhập</span>
                    </label>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full py-2.5 px-4 bg-[#0F4C81] hover:bg-[#0B3A63] text-white text-sm font-semibold rounded-lg shadow-xs transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Đang xác thực...</span>
                    </>
                  ) : (
                    <span>{pendingGoogleCredential ? 'Xác nhận mã 2 lớp' : 'Đăng nhập'}</span>
                  )}
                </button>

                <div className="text-center pt-0.5">
                  <button
                    type="button"
                    onClick={openForgotPassword}
                    className="text-xs font-medium text-[#0F4C81] hover:text-[#0B3A63] hover:underline cursor-pointer"
                  >
                    Quên mật khẩu?
                  </button>
                </div>
              </form>

              {GOOGLE_CLIENT_ID && (
                <>
                  <div className="relative py-1">
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full border-t border-slate-200" />
                    </div>
                    <div className="relative flex justify-center text-xs">
                      <span className="bg-white px-3 text-slate-400">hoặc</span>
                    </div>
                  </div>

                  <div className="flex flex-col items-center justify-center min-h-[44px]">
                    <div ref={googleBtnRef} className="w-full flex justify-center overflow-hidden" />
                    {googleError && (
                      <p
                        role="status"
                        className="w-full text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 leading-relaxed break-words"
                      >
                        {googleError}
                      </p>
                    )}
                    {!isGisReady && !googleError && (
                      <div className="flex items-center gap-1.5 text-xs text-slate-400 py-1">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Đang tải nút đăng nhập Google...</span>
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}

          {/* CHẾ ĐỘ 2: QUÊN MẬT KHẨU - BƯỚC 1 NHẬP EMAIL */}
          {viewMode === 'forgot_request' && (
            <form onSubmit={handleRequestOtp} className="space-y-4">
              <div className="text-center space-y-1">
                <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-blue-50 text-[#0F4C81] mb-1">
                  <KeyRound className="w-5 h-5" />
                </div>
                <h2 className="text-lg font-bold text-slate-900">Khôi phục mật khẩu</h2>
                <p className="text-xs text-slate-500 leading-relaxed text-balance">
                  Nhập địa chỉ email đã đăng ký để nhận mã xác thực gồm 6 chữ số qua hộp thư.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="reset-email"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Email đã đăng ký
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Mail className="w-4 h-4" />
                  </div>
                  <input
                    id="reset-email"
                    type="email"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="chuyendoiso@ctump.edu.vn"
                    className="w-full pl-9 pr-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81] text-slate-900 bg-white placeholder:text-slate-400"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-2.5 px-4 bg-[#0F4C81] hover:bg-[#0B3A63] text-white text-sm font-semibold rounded-lg shadow-xs transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang gửi mã xác thực...</span>
                  </>
                ) : (
                  <span>Gửi mã xác thực về Email</span>
                )}
              </button>

              <button
                type="button"
                onClick={backToLogin}
                className="w-full py-2 text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Quay lại đăng nhập</span>
              </button>
            </form>
          )}

          {/* CHẾ ĐỘ 3: QUÊN MẬT KHẨU - BƯỚC 2 NHẬP OTP & MẬT KHẨU MỚI */}
          {viewMode === 'forgot_verify' && (
            <form onSubmit={handleConfirmReset} className="space-y-4">
              <div className="text-center space-y-1">
                <h2 className="text-lg font-bold text-slate-900">Xác thực mã OTP &amp; Đặt mật khẩu mới</h2>
                <p className="text-xs text-slate-500 leading-relaxed break-words">
                  Email nhận mã: <strong className="text-slate-700">{resetEmail}</strong>
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="reset-otp"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Mã xác thực (6 chữ số)
                </label>
                <input
                  id="reset-otp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="Nhập 6 chữ số từ hộp thư"
                  className="w-full px-3.5 py-2.5 text-center text-base font-mono font-bold tracking-[0.35em] border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81] text-slate-900 bg-white placeholder:tracking-normal placeholder:font-sans placeholder:text-sm placeholder:font-normal placeholder:text-slate-400"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="reset-new-password"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Mật khẩu mới (tối thiểu 12 ký tự gồm chữ hoa, thường, số)
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    id="reset-new-password"
                    type={showNewPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Nhập mật khẩu mới"
                    className="w-full pl-9 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81]"
                    autoComplete="new-password"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="reset-confirm-password"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Nhập lại mật khẩu mới
                </label>
                <input
                  id="reset-confirm-password"
                  type={showNewPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Xác nhận lại mật khẩu mới"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]/20 focus:border-[#0F4C81]"
                  autoComplete="new-password"
                  required
                />
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-2.5 px-4 bg-[#0F4C81] hover:bg-[#0B3A63] text-white text-sm font-semibold rounded-lg shadow-xs transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang đặt lại mật khẩu...</span>
                  </>
                ) : (
                  <span>Xác nhận đặt lại mật khẩu</span>
                )}
              </button>

              <div className="flex items-center justify-between pt-1 text-xs">
                <button
                  type="button"
                  onClick={backToLogin}
                  className="font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Quay lại đăng nhập</span>
                </button>
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={handleRequestOtp}
                  className="font-medium text-[#0F4C81] hover:underline cursor-pointer disabled:opacity-50"
                >
                  Gửi lại mã OTP
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Chân trang tối giản */}
        <div className="mt-5 text-center space-y-1.5 text-xs text-slate-500">
          <button
            type="button"
            onClick={() => setShowPrivacyModal(true)}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-[#0F4C81] transition-colors cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Chính sách bảo mật</span>
          </button>
          <p className="text-[11px] text-slate-400">
            © 2026 Trường Đại học Y Dược Cần Thơ (CTUMP)
          </p>
        </div>
      </div>

      <PrivacyPolicyModal
        isOpen={showPrivacyModal}
        mode="view"
        onClose={() => setShowPrivacyModal(false)}
      />
    </div>
  );
};
