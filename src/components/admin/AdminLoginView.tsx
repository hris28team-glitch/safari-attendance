import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  MailCheck,
  UserPlus,
} from 'lucide-react';
import { getRuntimeConfig } from '@/src/lib/supabase';
import {
  AuthActionError,
  loginUserAccount,
  registerUserAccount,
  resendConfirmationEmail,
  sendPasswordReset,
} from '@/src/services/attendanceService';
import { isValidEmailFormat } from '@/src/lib/utils';
import { CompanyLogo } from '@/src/components/CompanyLogo';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';

type AuthMode = 'login' | 'register';

interface AdminLoginViewProps {
  companyName: string;
  onNavigate: (path: string) => void;
  initialError?: string | null;
  onAuthenticated?: () => Promise<void>;
}

export const AdminLoginView: React.FC<AdminLoginViewProps> = ({
  companyName,
  onNavigate,
  initialError = null,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [resendingConfirm, setResendingConfirm] = useState(false);
  const [pendingConfirmEmail, setPendingConfirmEmail] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(initialError);
  const [configWarning, setConfigWarning] = useState<string | null>(null);

  useEffect(() => {
    if (initialError) {
      setError(initialError);
    }
  }, [initialError]);

  useEffect(() => {
    let active = true;
    void getRuntimeConfig().then((cfg) => {
      if (!active) return;
      if (!cfg.configured) {
        setConfigWarning(cfg.error || 'إعدادات اتصال Supabase غير مكتملة.');
      } else {
        setConfigWarning(null);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setInfoMsg(null);
    setPendingConfirmEmail(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setPendingConfirmEmail(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (mode === 'register' && fullName.trim().length < 2) {
      setError('يرجى إدخال الاسم الكامل (حرفين على الأقل).');
      return;
    }
    if (!isValidEmailFormat(normalizedEmail)) {
      setError('يرجى إدخال بريد إلكتروني صحيح.');
      return;
    }
    if (password.length < 6) {
      setError('يجب أن تتكون كلمة المرور من 6 أحرف على الأقل.');
      return;
    }
    if (mode === 'register' && password !== confirmPassword) {
      setError('كلمتا المرور غير متطابقتين.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'register') {
        const res = await registerUserAccount({
          fullName,
          email: normalizedEmail,
          password,
        });

        if (res.requiresEmailConfirmation) {
          setPendingConfirmEmail(res.email);
          setInfoMsg(
            `تم إنشاء الحساب بنجاح (${res.email}) بصلاحية موظف قياسية. يرجى تأكيد بريدك الإلكتروني عبر الرابط المرسل إليك ثم تسجيل الدخول.`
          );
          setMode('login');
          setPassword('');
          setConfirmPassword('');
          return;
        }

        if (onAuthenticated) {
          await onAuthenticated();
        }
        return;
      }

      await loginUserAccount({ email: normalizedEmail, password });
      if (onAuthenticated) {
        await onAuthenticated();
      }
    } catch (err) {
      if (err instanceof AuthActionError && err.needsEmailConfirmation) {
        setPendingConfirmEmail(normalizedEmail);
      }
      setError(
        err instanceof Error
          ? err.message
          : 'تعذر إتمام العملية. يرجى التحقق من البيانات والمحاولة مرة أخرى.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleResendConfirmation = async () => {
    const targetEmail = (pendingConfirmEmail || email).trim().toLowerCase();
    if (!isValidEmailFormat(targetEmail)) {
      setError('يرجى إدخال البريد الإلكتروني لإعادة إرسال رابط التفعيل.');
      return;
    }

    setResendingConfirm(true);
    setError(null);
    try {
      await resendConfirmationEmail(targetEmail);
      setInfoMsg(`تمت إعادة إرسال رابط تفعيل البريد الإلكتروني إلى ${targetEmail}.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر إعادة إرسال رابط التفعيل حالياً.'
      );
    } finally {
      setResendingConfirm(false);
    }
  };

  const handlePasswordReset = async () => {
    setError(null);
    setInfoMsg(null);
    const normalizedEmail = email.trim().toLowerCase();
    if (!isValidEmailFormat(normalizedEmail)) {
      setError('أدخل البريد الإلكتروني أولاً لإرسال رابط إعادة تعيين كلمة المرور.');
      return;
    }

    setResetSending(true);
    try {
      await sendPasswordReset(normalizedEmail);
      setInfoMsg('إذا كان البريد مسجلاً، فقد تم إرسال رابط إعادة تعيين كلمة المرور إليه.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'تعذر إرسال رابط إعادة تعيين كلمة المرور حالياً.'
      );
    } finally {
      setResetSending(false);
    }
  };

  const displayError = error || configWarning;

  return (
    <div dir="rtl" className="min-h-screen bg-slate-50 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
          <CompanyLogo companyName={companyName} size="sm" />
          <button
            type="button"
            onClick={() => onNavigate('/attendance')}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#0F2744] cursor-pointer"
          >
            <ArrowRight className="h-4 w-4" />
            صفحة تسجيل الحضور
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md space-y-6">
          <div className="text-center space-y-2">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#0F2744] text-white">
              {mode === 'login' ? <Lock className="h-5 w-5" /> : <UserPlus className="h-5 w-5" />}
            </div>
            <h1 className="text-2xl font-bold text-[#0F2744]">
              {mode === 'login' ? 'تسجيل الدخول إلى البوابة' : 'إنشاء حساب موظف جديد'}
            </h1>
            <p className="text-sm text-slate-600">
              {mode === 'login'
                ? 'سجّل الدخول بحساب الإدارة أو حساب الموظف لمتابعة البيانات.'
                : 'يتم إنشاء الحساب بصلاحية موظف قياسية عبر Supabase Auth.'}
            </p>
          </div>

          <Card className="border-slate-200 bg-white shadow-sm">
            <CardContent className="p-6 sm:p-8 space-y-5">
              {/* Mode Switcher Tabs */}
              <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`rounded-md py-2 text-sm font-semibold transition-colors cursor-pointer ${
                    mode === 'login'
                      ? 'bg-white text-[#0F2744] shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  تسجيل الدخول
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className={`rounded-md py-2 text-sm font-semibold transition-colors cursor-pointer ${
                    mode === 'register'
                      ? 'bg-white text-[#0F2744] shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  إنشاء حساب جديد
                </button>
              </div>

              {displayError && (
                <div
                  role="alert"
                  className="flex flex-col gap-2 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-800 leading-relaxed"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
                    <span>{displayError}</span>
                  </div>
                  {pendingConfirmEmail && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={resendingConfirm}
                      onClick={() => void handleResendConfirmation()}
                      className="self-start bg-white text-xs"
                    >
                      {resendingConfirm ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <MailCheck className="h-3.5 w-3.5" />
                      )}
                      إعادة إرسال رابط التفعيل
                    </Button>
                  )}
                </div>
              )}

              {infoMsg && (
                <div
                  role="status"
                  className="flex flex-col gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800 leading-relaxed"
                >
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 mt-0.5" />
                    <span>{infoMsg}</span>
                  </div>
                  {pendingConfirmEmail && !error && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={resendingConfirm}
                      onClick={() => void handleResendConfirmation()}
                      className="self-start bg-white text-xs"
                    >
                      {resendingConfirm ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <MailCheck className="h-3.5 w-3.5" />
                      )}
                      إعادة إرسال رابط التفعيل
                    </Button>
                  )}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                {mode === 'register' && (
                  <div className="space-y-1.5">
                    <Label htmlFor="auth-fullname">الاسم الكامل</Label>
                    <Input
                      id="auth-fullname"
                      type="text"
                      autoComplete="name"
                      value={fullName}
                      onChange={(e) => {
                        setFullName(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="مثال: سارة أحمد محمود"
                      disabled={loading}
                      required
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="admin-email">البريد الإلكتروني</Label>
                  <Input
                    id="admin-email"
                    type="email"
                    dir="ltr"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="name@safari-solutions.com"
                    disabled={loading}
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="admin-password">كلمة المرور</Label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={handlePasswordReset}
                        disabled={resetSending || loading}
                        className="text-xs font-semibold text-[#0F2744] hover:underline cursor-pointer disabled:opacity-50"
                      >
                        {resetSending ? 'جاري الإرسال...' : 'نسيت كلمة المرور؟'}
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Input
                      id="admin-password"
                      type={showPassword ? 'text' : 'password'}
                      dir="ltr"
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="••••••••"
                      className="pl-10"
                      disabled={loading}
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                {mode === 'register' && (
                  <div className="space-y-1.5">
                    <Label htmlFor="auth-confirm-password">تأكيد كلمة المرور</Label>
                    <Input
                      id="auth-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      dir="ltr"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder="••••••••"
                      disabled={loading}
                      required
                    />
                  </div>
                )}

                <Button
                  type="submit"
                  size="lg"
                  className="w-full h-12 text-base"
                  disabled={loading}
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin" />
                      {mode === 'login' ? 'جاري تسجيل الدخول...' : 'جاري إنشاء الحساب...'}
                    </>
                  ) : mode === 'login' ? (
                    <>
                      <KeyRound className="h-4 w-4" />
                      تسجيل الدخول
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-4 w-4" />
                      إنشاء حساب موظف
                    </>
                  )}
                </Button>
              </form>

              <p className="text-xs text-center text-slate-500 leading-relaxed pt-1">
                {mode === 'register'
                  ? 'تُنشأ الحسابات الجديدة بصلاحية موظف قياسية فقط، وتُدار صلاحيات الإدارة حصراً من قِبل المسؤول الأعلى.'
                  : 'الحسابات الجديدة تُمنح صلاحية موظف افتراضياً ولا تصل للوحة الإدارة إلا بعد اعتمادها من المسؤول الأعلى.'}
              </p>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
};
