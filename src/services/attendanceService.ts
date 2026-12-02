import { getRuntimeConfig, getSupabaseBrowserClient } from '@/src/lib/supabase';
import { getCairoDateString, isValidEmailFormat, toValidDate } from '@/src/lib/utils';
import {
  DEFAULT_SETTINGS,
  type AttendanceRecord,
  type AttendanceSettings,
  type AttendanceStatus,
  type AuditLog,
  type Employee,
  type ServerTimeResponse,
  type UserProfile,
  type UserRole,
} from '@/src/types/attendance';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'hr.kmlco@gmail.com';

export interface CoordinatesPayload {
  latitude: number;
  longitude: number;
  accuracy: number;
}

export interface LookupResult {
  found: boolean;
  active: boolean;
  employeeId?: string;
  displayName?: string;
  emailHash?: string;
  todayRecord?: AttendanceRecord | null;
  serverTime?: ServerTimeResponse;
}

export interface AuthAccessState {
  authenticated: boolean;
  sessionExpired?: boolean;
  user?: {
    id: string;
    email: string;
    emailConfirmed: boolean;
  };
  profile?: UserProfile;
}

export class AuthActionError extends Error {
  needsEmailConfirmation?: boolean;

  constructor(message: string, options?: { needsEmailConfirmation?: boolean }) {
    super(message);
    this.name = 'AuthActionError';
    this.needsEmailConfirmation = options?.needsEmailConfirmation;
  }
}

async function parseJsonResponse<T>(res: Response, fallbackError: string): Promise<T> {
  const text = await res.text();
  let data: (T & { error?: string }) | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as T & { error?: string };
    } catch {
      throw new Error(fallbackError);
    }
  }
  if (!res.ok) {
    throw new Error(data?.error || fallbackError);
  }
  if (!data) {
    throw new Error(fallbackError);
  }
  return data;
}

function mapSupabaseEmployee(row: Record<string, unknown>): Employee {
  return {
    id: String(row.id),
    fullName: String(row.full_name || ''),
    email: String(row.email || ''),
    department: String(row.department || 'عام'),
    isActive: Boolean(row.is_active),
    createdAt: toValidDate(row.created_at as string | null),
    updatedAt: toValidDate(row.updated_at as string | null),
  };
}

function mapSupabaseAttendance(
  row: Record<string, unknown>,
  employeeName = 'موظف'
): AttendanceRecord {
  return {
    id: String(row.id),
    employeeId: String(row.employee_id),
    employeeName,
    attendanceDate: String(row.attendance_date),
    checkIn: toValidDate(row.check_in as string | null),
    checkOut: toValidDate(row.check_out as string | null),
    checkInLatitude: (row.check_in_latitude as number | null) ?? null,
    checkInLongitude: (row.check_in_longitude as number | null) ?? null,
    checkInAccuracy: (row.check_in_accuracy as number | null) ?? null,
    checkOutLatitude: (row.check_out_latitude as number | null) ?? null,
    checkOutLongitude: (row.check_out_longitude as number | null) ?? null,
    checkOutAccuracy: (row.check_out_accuracy as number | null) ?? null,
    workingMinutes: (row.working_minutes as number | null) ?? null,
    status: (row.status as AttendanceStatus) || 'present',
    correctedByAdmin: Boolean(row.corrected_by_admin),
    correctionNote: (row.correction_note as string | null) ?? null,
    createdAt: toValidDate(row.created_at as string | null),
    updatedAt: toValidDate(row.updated_at as string | null),
  };
}

function mapSupabaseAuditLog(row: Record<string, unknown>): AuditLog {
  return {
    id: String(row.id),
    attendanceId: String(row.attendance_id),
    employeeId: String(row.employee_id),
    employeeName: String(row.employee_name || ''),
    attendanceDate: String(row.attendance_date || ''),
    adminEmail: String(row.admin_email || ''),
    adminUid: String(row.admin_user_id || ''),
    reason: String(row.reason || ''),
    previousValues: (row.previous_values as Record<string, unknown>) || {},
    newValues: (row.new_values as Record<string, unknown>) || {},
    createdAt: toValidDate(row.created_at as string | null),
  };
}

function mapSupabaseSettings(row: Record<string, unknown>): AttendanceSettings {
  return {
    companyName: String(row.company_name || DEFAULT_SETTINGS.companyName),
    workStartTime: String(row.work_start_time || DEFAULT_SETTINGS.workStartTime),
    workEndTime: String(row.work_end_time || DEFAULT_SETTINGS.workEndTime),
    gracePeriodMinutes: Number(row.grace_period_minutes ?? DEFAULT_SETTINGS.gracePeriodMinutes),
    timezone: String(row.timezone || DEFAULT_SETTINGS.timezone),
    requireLocation: Boolean(row.require_location ?? DEFAULT_SETTINGS.requireLocation),
    maxAccuracyMeters: Number(row.max_accuracy_meters ?? DEFAULT_SETTINGS.maxAccuracyMeters),
  };
}

function mapUserProfile(row: Record<string, unknown>): UserProfile {
  const rawRole = String(row.role || 'employee');
  const role: UserRole =
    rawRole === 'super_admin' || rawRole === 'admin' ? rawRole : 'employee';
  return {
    id: String(row.id),
    email: String(row.email || ''),
    fullName: String(row.full_name || ''),
    role,
    createdAt: toValidDate(row.created_at as string | null),
    updatedAt: toValidDate(row.updated_at as string | null),
  };
}

function mapSupabaseAuthError(err: { message?: string; code?: string } | null | undefined): AuthActionError {
  const msg = (err?.message || '').toLowerCase();
  if (msg.includes('invalid api key') || msg.includes('apikey')) {
    return new AuthActionError(
      'مفتاح اتصال Supabase (Publishable/Anon Key) مرفوض أو غير صالح. يرجى التحقق من القيمة في إعدادات البيئة.'
    );
  }
  if (msg.includes('failed to fetch') || msg.includes('networkerror') || msg.includes('fetch')) {
    return new AuthActionError(
      'تعذر الوصول إلى خادم Supabase (خطأ شبكة أو رابط مشروع غير قابل للوصول).'
    );
  }
  if (msg.includes('email not confirmed') || msg.includes('not confirmed')) {
    return new AuthActionError(
      'البريد الإلكتروني غير مؤكد بعد. يرجى فتح رابط التفعيل المرسل إلى بريدك الإلكتروني أو إعادة إرسال رابط جديد.',
      { needsEmailConfirmation: true }
    );
  }
  if (msg.includes('already registered') || msg.includes('already exists') || msg.includes('user_already_exists')) {
    return new AuthActionError('هذا البريد الإلكتروني مسجل بالفعل. يرجى تسجيل الدخول أو استعادة كلمة المرور.');
  }
  if (msg.includes('invalid login credentials') || msg.includes('invalid credentials')) {
    return new AuthActionError('بيانات الدخول غير صحيحة (البريد الإلكتروني أو كلمة المرور).');
  }
  if (msg.includes('password') && (msg.includes('at least') || msg.includes('weak') || msg.includes('characters'))) {
    return new AuthActionError('كلمة المرور ضعيفة جداً؛ يجب أن تتكون من 6 أحرف على الأقل.');
  }
  if (msg.includes('rate limit') || msg.includes('too many requests') || msg.includes('security purposes')) {
    return new AuthActionError('تم إرسال محاولات كثيرة متتالية. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.');
  }
  if (msg.includes('invalid email') || msg.includes('unable to validate email')) {
    return new AuthActionError('صيغة البريد الإلكتروني غير صالحة.');
  }
  if (msg.includes('signup') && msg.includes('disabled')) {
    return new AuthActionError('تم تعطيل التسجيل الذاتي حالياً في إعدادات Supabase Auth.');
  }
  return new AuthActionError(err?.message || 'حدث خطأ أثناء تنفيذ عملية المصادقة.');
}

function mapSupabaseDbError(
  err: { message?: string; code?: string } | null | undefined,
  fallback: string
): Error {
  if (!err) return new Error(fallback);
  const msg = (err.message || '').toLowerCase();
  if (msg.includes('invalid api key')) {
    return new Error('مفتاح اتصال Supabase مرفوض من الخادم (Invalid API Key).');
  }
  if (msg.includes('failed to fetch') || msg.includes('network')) {
    return new Error('تعذر الاتصال بقاعدة بيانات Supabase بسبب خطأ في الشبكة.');
  }
  if (err.code === '23505') {
    return new Error('يوجد سجل مطابق مسجل بنفس القيمة مسبقاً.');
  }
  if (msg.includes('row-level security')) {
    return new Error('مرفوض بواسطة سياسة أمان الصفوف (RLS Policy): لا تملك صلاحية على هذا السجل.');
  }
  if (err.code === '42501' || msg.includes('permission denied')) {
    return new Error('خطأ في صلاحيات قاعدة البيانات (Database Permission Denied 42501).');
  }
  if (msg.includes('jwt')) {
    return new Error('انتهت صلاحية جلسة الدخول. يرجى تسجيل الدخول مجدداً.');
  }
  return new Error(err.message || fallback);
}

async function requireAuthenticatedClient() {
  const cfg = await getRuntimeConfig();
  if (!cfg.configured) {
    throw new Error(cfg.error || 'متغيرات اتصال Supabase غير مكتملة.');
  }
  const sb = await getSupabaseBrowserClient();
  if (!sb) {
    throw new Error('تعذر تهيئة عميل Supabase.');
  }
  const { data: sessionData, error: sessionErr } = await sb.auth.getSession();
  if (sessionErr || !sessionData.session?.user) {
    throw new Error('انتهت جلسة الدخول، يرجى تسجيل الدخول مجدداً.');
  }
  return { sb, user: sessionData.session.user };
}

// ============================================================================
// Authentication Operations (Client Publishable Key + Supabase Auth)
// ============================================================================

export async function registerUserAccount(params: {
  fullName: string;
  email: string;
  password: string;
}): Promise<{
  userId: string;
  email: string;
  requiresEmailConfirmation: boolean;
}> {
  const trimmedName = params.fullName.trim();
  const normalizedEmail = params.email.trim().toLowerCase();

  if (trimmedName.length < 2) {
    throw new AuthActionError('يرجى إدخال الاسم الكامل (حرفين على الأقل).');
  }
  if (!isValidEmailFormat(normalizedEmail)) {
    throw new AuthActionError('يرجى إدخال بريد إلكتروني صحيح.');
  }
  if (params.password.length < 6) {
    throw new AuthActionError('يجب أن تتكون كلمة المرور من 6 أحرف على الأقل.');
  }

  const cfg = await getRuntimeConfig();
  if (!cfg.configured) {
    throw new AuthActionError(cfg.error || 'متغيرات اتصال Supabase غير مكتملة.');
  }
  const sb = await getSupabaseBrowserClient();
  if (!sb) {
    throw new AuthActionError('تعذر تهيئة اتصال Supabase.');
  }

  const { data, error } = await sb.auth.signUp({
    email: normalizedEmail,
    password: params.password,
    options: {
      data: { full_name: trimmedName },
      emailRedirectTo: `${window.location.origin}/admin`,
    },
  });

  if (error) {
    throw mapSupabaseAuthError(error);
  }

  // Supabase GoTrue returns user with empty identities array when email already exists (enumeration protection)
  if (!data.user || (Array.isArray(data.user.identities) && data.user.identities.length === 0)) {
    throw new AuthActionError(
      'هذا البريد الإلكتروني مسجل بالفعل. يرجى تسجيل الدخول أو استعادة كلمة المرور.'
    );
  }

  return {
    userId: data.user.id,
    email: data.user.email || normalizedEmail,
    requiresEmailConfirmation: !data.session,
  };
}

export async function loginUserAccount(params: {
  email: string;
  password: string;
}): Promise<{
  userId: string;
  email: string;
}> {
  const normalizedEmail = params.email.trim().toLowerCase();
  if (!isValidEmailFormat(normalizedEmail)) {
    throw new AuthActionError('يرجى إدخال بريد إلكتروني صحيح.');
  }
  if (params.password.length < 6) {
    throw new AuthActionError('يجب أن تتكون كلمة المرور من 6 أحرف على الأقل.');
  }

  const cfg = await getRuntimeConfig();
  if (!cfg.configured) {
    throw new AuthActionError(cfg.error || 'متغيرات اتصال Supabase غير مكتملة.');
  }
  const sb = await getSupabaseBrowserClient();
  if (!sb) {
    throw new AuthActionError('تعذر تهيئة اتصال Supabase.');
  }

  const { data, error } = await sb.auth.signInWithPassword({
    email: normalizedEmail,
    password: params.password,
  });

  if (error || !data.user) {
    throw mapSupabaseAuthError(error);
  }

  return {
    userId: data.user.id,
    email: data.user.email || normalizedEmail,
  };
}

export async function resendConfirmationEmail(email: string): Promise<void> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!isValidEmailFormat(normalizedEmail)) {
    throw new AuthActionError('يرجى إدخال بريد إلكتروني صحيح أولاً.');
  }

  const sb = await getSupabaseBrowserClient();
  if (!sb) {
    throw new AuthActionError('تعذر الاتصال بخدمة Supabase.');
  }

  const { error } = await sb.auth.resend({
    type: 'signup',
    email: normalizedEmail,
    options: {
      emailRedirectTo: `${window.location.origin}/admin`,
    },
  });

  if (error) {
    throw mapSupabaseAuthError(error);
  }
}

export async function sendPasswordReset(email: string): Promise<void> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!isValidEmailFormat(normalizedEmail)) {
    throw new AuthActionError('أدخل البريد الإلكتروني أولاً لإرسال رابط إعادة تعيين كلمة المرور.');
  }

  const sb = await getSupabaseBrowserClient();
  if (!sb) {
    throw new AuthActionError('تعذر الاتصال بخدمة Supabase حالياً.');
  }

  const { error } = await sb.auth.resetPasswordForEmail(normalizedEmail, {
    redirectTo: `${window.location.origin}/admin`,
  });

  if (error) {
    throw mapSupabaseAuthError(error);
  }
}

export async function logoutUserAccount(): Promise<void> {
  const sb = await getSupabaseBrowserClient();
  if (sb) {
    await sb.auth.signOut();
  }
}

export async function fetchCurrentUserAccess(): Promise<AuthAccessState> {
  const sb = await getSupabaseBrowserClient();
  if (!sb) {
    return { authenticated: false };
  }

  const { data: sessionData } = await sb.auth.getSession();
  if (!sessionData.session) {
    return { authenticated: false };
  }

  const { data: userData, error: userErr } = await sb.auth.getUser();
  if (userErr || !userData.user) {
    await sb.auth.signOut();
    return { authenticated: false, sessionExpired: true };
  }

  const sbUser = userData.user;
  const email = (sbUser.email || '').trim().toLowerCase();
  const emailConfirmed = Boolean(
    sbUser.email_confirmed_at ||
      (sbUser as { confirmed_at?: string | null }).confirmed_at
  );

  // Read own profile governed by RLS ("Users can view own profile")
  const { data: profileRow, error: profileErr } = await sb
    .from('user_profiles')
    .select('*')
    .eq('id', sbUser.id)
    .maybeSingle();

  let profile: UserProfile | undefined = profileRow
    ? mapUserProfile(profileRow as Record<string, unknown>)
    : undefined;

  if (!profile && !profileErr) {
    // Auto-create standard 'employee' profile row only (RLS forbids inserting non-employee roles)
    const fallbackName = String(
      (sbUser.user_metadata as { full_name?: string } | undefined)?.full_name || ''
    ).trim();
    const { data: inserted } = await sb
      .from('user_profiles')
      .upsert(
        {
          id: sbUser.id,
          email,
          full_name: fallbackName,
          role: 'employee',
        },
        { onConflict: 'id' }
      )
      .select()
      .maybeSingle();

    if (inserted) {
      profile = mapUserProfile(inserted as Record<string, unknown>);
    }
  }

  // Compatibility fallback: check admins table if email is confirmed
  let effectiveRole: UserRole = profile?.role || 'employee';
  if (effectiveRole === 'employee' && emailConfirmed) {
    const { data: adminRow } = await sb
      .from('admins')
      .select('role')
      .eq('auth_user_id', sbUser.id)
      .maybeSingle();
    if (adminRow?.role === 'super_admin' || adminRow?.role === 'admin') {
      effectiveRole = adminRow.role;
    } else if (email === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
      effectiveRole = 'super_admin';
    }
  }

  return {
    authenticated: true,
    user: {
      id: sbUser.id,
      email,
      emailConfirmed,
    },
    profile: profile
      ? { ...profile, role: effectiveRole }
      : {
          id: sbUser.id,
          email,
          fullName: String(
            (sbUser.user_metadata as { full_name?: string } | undefined)?.full_name || ''
          ),
          role: effectiveRole,
        },
  };
}

// ============================================================================
// Authenticated Employee Portal Queries (Client RLS — Own Data Only)
// ============================================================================

export async function fetchEmployeeSelfPortal(userId: string): Promise<{
  employee: Employee | null;
  records: AttendanceRecord[];
}> {
  const { sb } = await requireAuthenticatedClient();

  const { data: empRow, error: empErr } = await sb
    .from('employees')
    .select('*')
    .eq('auth_user_id', userId)
    .maybeSingle();

  if (empErr) {
    throw mapSupabaseDbError(empErr, 'تعذر قراءة بيانات الموظف.');
  }

  if (!empRow) {
    return { employee: null, records: [] };
  }

  const employee = mapSupabaseEmployee(empRow as Record<string, unknown>);
  const { data: attRows, error: attErr } = await sb
    .from('attendance')
    .select('*')
    .eq('employee_id', employee.id)
    .order('attendance_date', { ascending: false })
    .limit(60);

  if (attErr) {
    throw mapSupabaseDbError(attErr, 'تعذر قراءة سجل الحضور الخاص بك.');
  }

  const records = (attRows || []).map((r) =>
    mapSupabaseAttendance(r as Record<string, unknown>, employee.fullName)
  );

  return { employee, records };
}

// ============================================================================
// Time & Public Attendance Operations
// ============================================================================

export async function fetchServerTime(): Promise<ServerTimeResponse> {
  const res = await fetch('/api/time', { cache: 'no-store' });
  return parseJsonResponse<ServerTimeResponse>(res, 'تعذر جلب التوقيت الرسمي من الخادم.');
}

function buildFallbackCairoServerTime(): ServerTimeResponse {
  const now = new Date();
  const dateStr = getCairoDateString(now);
  const timeParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const hour = Number(timeParts.find((p) => p.type === 'hour')?.value || '0');
  const minute = Number(timeParts.find((p) => p.type === 'minute')?.value || '0');
  return {
    serverIso: now.toISOString(),
    serverMs: now.getTime(),
    timezone: 'Africa/Cairo',
    dateStr,
    timeStr: `${String(hour === 24 ? 0 : hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    minutesSinceMidnight: (hour === 24 ? 0 : hour) * 60 + minute,
    arabicDate: new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo',
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(now),
    arabicTime: new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(now),
  };
}

export async function fetchSettings(): Promise<AttendanceSettings> {
  try {
    const res = await fetch('/api/supabase/settings', { cache: 'no-store' });
    if (res.ok) {
      const row = await parseJsonResponse<Record<string, unknown>>(res, 'تعذر قراءة الإعدادات.');
      return mapSupabaseSettings(row);
    }
  } catch {
    // Fallback below
  }

  try {
    const sb = await getSupabaseBrowserClient();
    if (sb) {
      const { data: rpcRow } = await sb.rpc('public_get_attendance_settings');
      if (rpcRow && typeof rpcRow === 'object') {
        return mapSupabaseSettings(rpcRow as Record<string, unknown>);
      }
      const { data: sessionData } = await sb.auth.getSession();
      if (sessionData.session) {
        const { data } = await sb
          .from('attendance_settings')
          .select('*')
          .eq('id', 'default')
          .maybeSingle();
        if (data) return mapSupabaseSettings(data as Record<string, unknown>);
      }
    }
  } catch {
    // Fallback to default settings
  }

  return DEFAULT_SETTINGS;
}

export async function lookupEmployeeAttendance(email: string): Promise<LookupResult> {
  if (!isValidEmailFormat(email)) {
    throw new Error('يرجى إدخال بريد إلكتروني صحيح.');
  }

  const normalizedEmail = email.trim().toLowerCase();
  let serverError: Error | null = null;

  try {
    const res = await fetch('/api/supabase/attendance/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: normalizedEmail }),
    });

    if (res.status !== 503 && res.status !== 404) {
      const data = await parseJsonResponse<{
        found?: boolean;
        active?: boolean;
        employeeId?: string;
        displayName?: string;
        emailHash?: string;
        todayRecord?: Record<string, unknown> | null;
        serverTime?: ServerTimeResponse;
      }>(res, 'تعذر التحقق من البريد الإلكتروني.');

      return {
        found: Boolean(data.found),
        active: Boolean(data.active),
        employeeId: data.employeeId,
        displayName: data.displayName,
        emailHash: data.emailHash,
        todayRecord: data.todayRecord
          ? mapSupabaseAttendance(data.todayRecord, data.displayName)
          : null,
        serverTime: data.serverTime,
      };
    }

    const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
    serverError = new Error(errJson?.error || 'إعدادات Supabase غير مهيأة على الخادم.');
  } catch (err) {
    serverError = err instanceof Error ? err : new Error('تعذر الاتصال بالخادم.');
  }

  // Fallback to hardened SECURITY DEFINER RPC via browser client if configured (e.g. VITE_* only)
  const sb = await getSupabaseBrowserClient();
  if (!sb) {
    throw serverError || new Error('تعذر التحقق من البريد الإلكتروني.');
  }

  const [{ data: rpcData, error: rpcErr }, serverTime] = await Promise.all([
    sb.rpc('public_lookup_employee_attendance', { p_email: normalizedEmail }),
    fetchServerTime().catch(() => buildFallbackCairoServerTime()),
  ]);

  if (rpcErr || !rpcData) {
    throw serverError || mapSupabaseDbError(rpcErr, 'تعذر التحقق من البريد الإلكتروني.');
  }

  const payload = rpcData as {
    ok?: boolean;
    error?: string;
    found?: boolean;
    active?: boolean;
    employee_id?: string;
    display_name?: string;
    today_record?: Record<string, unknown> | null;
  };

  if (payload.ok === false) {
    throw new Error(payload.error || 'تعذر التحقق من البريد الإلكتروني.');
  }

  return {
    found: Boolean(payload.found),
    active: Boolean(payload.active),
    employeeId: payload.employee_id,
    displayName: payload.display_name,
    todayRecord: payload.today_record
      ? mapSupabaseAttendance(payload.today_record, payload.display_name)
      : null,
    serverTime,
  };
}

export async function submitEmployeeAttendance(params: {
  email: string;
  action: 'checkin' | 'checkout';
  coords: CoordinatesPayload | null;
}): Promise<{ record: AttendanceRecord; serverTime: ServerTimeResponse }> {
  const { email, action, coords } = params;
  const normalizedEmail = email.trim().toLowerCase();
  let serverError: Error | null = null;

  try {
    const res = await fetch('/api/supabase/attendance/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: normalizedEmail,
        action,
        latitude: coords?.latitude ?? null,
        longitude: coords?.longitude ?? null,
        accuracy: coords?.accuracy ?? null,
      }),
    });

    if (res.status !== 503 && res.status !== 404) {
      const data = await parseJsonResponse<{
        record: Record<string, unknown>;
        employeeName?: string;
        serverTime: ServerTimeResponse;
      }>(res, 'تعذر إتمام التسجيل.');

      return {
        record: mapSupabaseAttendance(data.record, data.employeeName),
        serverTime: data.serverTime,
      };
    }

    const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
    serverError = new Error(errJson?.error || 'إعدادات Supabase غير مهيأة على الخادم.');
  } catch (err) {
    serverError = err instanceof Error ? err : new Error('تعذر الاتصال بالخادم.');
  }

  // Fallback to hardened SECURITY DEFINER RPC via browser client (server DB clock Africa/Cairo)
  const sb = await getSupabaseBrowserClient();
  if (!sb) {
    throw serverError || new Error('تعذر إتمام التسجيل.');
  }

  const [{ data: rpcData, error: rpcErr }, serverTime] = await Promise.all([
    sb.rpc('public_submit_employee_attendance', {
      p_email: normalizedEmail,
      p_action: action,
      p_latitude: coords?.latitude ?? null,
      p_longitude: coords?.longitude ?? null,
      p_accuracy: coords?.accuracy ?? null,
    }),
    fetchServerTime().catch(() => buildFallbackCairoServerTime()),
  ]);

  if (rpcErr || !rpcData) {
    throw serverError || mapSupabaseDbError(rpcErr, 'تعذر إتمام التسجيل.');
  }

  const payload = rpcData as {
    ok?: boolean;
    error?: string;
    employee_name?: string;
    record?: Record<string, unknown>;
  };

  if (!payload.ok || !payload.record) {
    throw new Error(payload.error || 'تعذر إتمام التسجيل.');
  }

  return {
    record: mapSupabaseAttendance(payload.record, payload.employee_name),
    serverTime,
  };
}

// ============================================================================
// Admin Dashboard CRUD (Authenticated Client + PostgreSQL RLS — Zero Secret Key)
// ============================================================================

export async function fetchAdminDashboard(): Promise<{
  employees: Employee[];
  attendance: AttendanceRecord[];
  auditLogs: AuditLog[];
  settings: AttendanceSettings;
  todayStr: string;
}> {
  const { sb } = await requireAuthenticatedClient();

  const [empRes, attRes, auditRes, settingsRes, serverTime] = await Promise.all([
    sb.from('employees').select('*').order('created_at', { ascending: false }),
    sb.from('attendance').select('*').order('attendance_date', { ascending: false }).limit(1000),
    sb.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(200),
    sb.from('attendance_settings').select('*').eq('id', 'default').maybeSingle(),
    fetchServerTime().catch(() => null),
  ]);

  if (empRes.error) {
    throw mapSupabaseDbError(empRes.error, 'تعذر تحميل قائمة الموظفين.');
  }
  if (attRes.error) {
    throw mapSupabaseDbError(attRes.error, 'تعذر تحميل سجلات الحضور.');
  }
  if (auditRes.error) {
    throw mapSupabaseDbError(auditRes.error, 'تعذر تحميل سجل التدقيق.');
  }
  if (settingsRes.error) {
    throw mapSupabaseDbError(settingsRes.error, 'تعذر تحميل إعدادات النظام.');
  }

  const employees = (empRes.data || []).map((row) =>
    mapSupabaseEmployee(row as Record<string, unknown>)
  );
  const empNameMap = new Map<string, string>();
  for (const e of employees) empNameMap.set(e.id, e.fullName);

  const attendance = (attRes.data || []).map((row) =>
    mapSupabaseAttendance(
      row as Record<string, unknown>,
      empNameMap.get(String((row as Record<string, unknown>).employee_id)) || 'موظف'
    )
  );
  const auditLogs = (auditRes.data || []).map((row) =>
    mapSupabaseAuditLog(row as Record<string, unknown>)
  );
  const settings = settingsRes.data
    ? mapSupabaseSettings(settingsRes.data as Record<string, unknown>)
    : DEFAULT_SETTINGS;

  return {
    employees,
    attendance,
    auditLogs,
    settings,
    todayStr: serverTime?.dateStr || getCairoDateString(),
  };
}

export async function createEmployee(input: {
  fullName: string;
  email: string;
  department: string;
  isActive: boolean;
}): Promise<Employee> {
  const fullName = input.fullName.trim();
  const normalizedEmail = input.email.trim().toLowerCase();
  const department = input.department.trim() || 'عام';

  if (fullName.length < 2) {
    throw new Error('يجب أن يكون اسم الموظف حرفين على الأقل.');
  }
  if (!isValidEmailFormat(normalizedEmail)) {
    throw new Error('يرجى إدخال بريد إلكتروني صحيح.');
  }

  const { sb } = await requireAuthenticatedClient();
  const { data, error } = await sb
    .from('employees')
    .insert({
      full_name: fullName,
      email: normalizedEmail,
      department,
      is_active: Boolean(input.isActive),
    })
    .select()
    .single();

  if (error || !data) {
    if (error?.code === '23505') {
      throw new Error('يوجد موظف آخر مسجل بنفس البريد الإلكتروني بالفعل.');
    }
    throw mapSupabaseDbError(error, 'تعذر إضافة الموظف في قاعدة البيانات.');
  }

  return mapSupabaseEmployee(data as Record<string, unknown>);
}

export async function updateEmployee(
  employee: Employee,
  updates: {
    fullName: string;
    email: string;
    department: string;
    isActive: boolean;
  }
): Promise<Employee> {
  const fullName = updates.fullName.trim();
  const normalizedEmail = updates.email.trim().toLowerCase();
  const department = updates.department.trim() || 'عام';

  if (fullName.length < 2) {
    throw new Error('يجب أن يكون اسم الموظف حرفين على الأقل.');
  }
  if (!isValidEmailFormat(normalizedEmail)) {
    throw new Error('يرجى إدخال بريد إلكتروني صحيح.');
  }

  const { sb } = await requireAuthenticatedClient();
  const { data, error } = await sb
    .from('employees')
    .update({
      full_name: fullName,
      email: normalizedEmail,
      department,
      is_active: Boolean(updates.isActive),
    })
    .eq('id', employee.id)
    .select()
    .single();

  if (error || !data) {
    if (error?.code === '23505') {
      throw new Error('يوجد موظف آخر مسجل بنفس البريد الإلكتروني.');
    }
    throw mapSupabaseDbError(error, 'تعذر تحديث بيانات الموظف.');
  }

  return mapSupabaseEmployee(data as Record<string, unknown>);
}

export async function toggleEmployeeActive(employee: Employee, isActive: boolean): Promise<Employee> {
  const { sb } = await requireAuthenticatedClient();
  const { data, error } = await sb
    .from('employees')
    .update({ is_active: Boolean(isActive) })
    .eq('id', employee.id)
    .select()
    .single();

  if (error || !data) {
    throw mapSupabaseDbError(error, 'تعذر تغيير حالة الموظف.');
  }

  return mapSupabaseEmployee(data as Record<string, unknown>);
}

export async function deleteEmployee(employee: Employee): Promise<void> {
  const { sb } = await requireAuthenticatedClient();
  const { error } = await sb
    .from('employees')
    .delete()
    .eq('id', employee.id)
    .select('id')
    .single();

  if (error) {
    throw mapSupabaseDbError(error, 'تعذر حذف الموظف من قاعدة البيانات.');
  }
}

export async function correctAttendanceRecord(params: {
  record: AttendanceRecord;
  checkInDate: Date;
  checkOutDate: Date | null;
  status: AttendanceStatus;
  reason: string;
}): Promise<AttendanceRecord> {
  const { record, checkInDate, checkOutDate, status, reason } = params;
  const trimmedReason = reason.trim();

  if (trimmedReason.length < 3) {
    throw new Error('يرجى كتابة سبب التعديل لحفظه في سجل التدقيق.');
  }
  if (checkOutDate && checkOutDate.getTime() < checkInDate.getTime()) {
    throw new Error('لا يمكن أن يكون وقت الانصراف قبل وقت الحضور.');
  }

  const { sb, user } = await requireAuthenticatedClient();
  const workingMinutes = checkOutDate
    ? Math.max(0, Math.round((checkOutDate.getTime() - checkInDate.getTime()) / 60_000))
    : null;

  const { data: updated, error: updateErr } = await sb
    .from('attendance')
    .update({
      check_in: checkInDate.toISOString(),
      check_out: checkOutDate ? checkOutDate.toISOString() : null,
      working_minutes: workingMinutes,
      status,
      corrected_by_admin: true,
      correction_note: trimmedReason,
    })
    .eq('id', record.id)
    .select()
    .single();

  if (updateErr || !updated) {
    throw mapSupabaseDbError(updateErr, 'تعذر حفظ تعديل سجل الحضور.');
  }

  const { error: auditErr } = await sb
    .from('audit_logs')
    .insert({
      attendance_id: record.id,
      employee_id: record.employeeId,
      employee_name: record.employeeName,
      attendance_date: record.attendanceDate,
      admin_email: user.email || '',
      admin_user_id: user.id,
      reason: trimmedReason,
      previous_values: {
        check_in: record.checkIn ? new Date(record.checkIn).toISOString() : null,
        check_out: record.checkOut ? new Date(record.checkOut).toISOString() : null,
        status: record.status,
      },
      new_values: {
        check_in: checkInDate.toISOString(),
        check_out: checkOutDate ? checkOutDate.toISOString() : null,
        status,
      },
    })
    .select('id')
    .single();

  if (auditErr) {
    throw mapSupabaseDbError(auditErr, 'تم تحديث السجل ولكن تعذر توثيق سجل التدقيق.');
  }

  return mapSupabaseAttendance(updated as Record<string, unknown>, record.employeeName);
}

export async function saveSettings(settings: AttendanceSettings): Promise<AttendanceSettings> {
  const companyName = String(settings.companyName || '').trim();
  const workStartTime = String(settings.workStartTime || '').trim();
  const workEndTime = String(settings.workEndTime || '').trim();
  const timezone = String(settings.timezone || '').trim();
  const gracePeriodMinutes = Number(settings.gracePeriodMinutes);
  const maxAccuracyMeters = Number(settings.maxAccuracyMeters);

  if (companyName.length < 2) {
    throw new Error('اسم الشركة غير صالح.');
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(workStartTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(workEndTime)) {
    throw new Error('صيغة وقت العمل يجب أن تكون HH:MM (مثال 09:00).');
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    throw new Error('المنطقة الزمنية غير صالحة.');
  }
  if (!Number.isFinite(gracePeriodMinutes) || gracePeriodMinutes < 0 || gracePeriodMinutes > 180) {
    throw new Error('فترة السماح يجب أن تكون بين 0 و 180 دقيقة.');
  }
  if (!Number.isFinite(maxAccuracyMeters) || maxAccuracyMeters < 10 || maxAccuracyMeters > 50000) {
    throw new Error('أقصى دقة للموقع يجب أن تكون بين 10 و 50000 متر.');
  }

  const { sb } = await requireAuthenticatedClient();
  const { data, error } = await sb
    .from('attendance_settings')
    .upsert(
      {
        id: 'default',
        company_name: companyName,
        work_start_time: workStartTime,
        work_end_time: workEndTime,
        grace_period_minutes: gracePeriodMinutes,
        timezone,
        require_location: Boolean(settings.requireLocation),
        max_accuracy_meters: maxAccuracyMeters,
      },
      { onConflict: 'id' }
    )
    .select()
    .single();

  if (error || !data) {
    throw mapSupabaseDbError(error, 'تعذر حفظ الإعدادات.');
  }

  return mapSupabaseSettings(data as Record<string, unknown>);
}

// ============================================================================
// Role Management (Super Admin RLS)
// ============================================================================

export async function fetchUserProfiles(): Promise<UserProfile[]> {
  const { sb } = await requireAuthenticatedClient();
  const { data, error } = await sb
    .from('user_profiles')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    throw mapSupabaseDbError(error, 'تعذر تحميل قائمة حسابات المستخدمين.');
  }

  return (data || []).map((r) => mapUserProfile(r as Record<string, unknown>));
}

export async function updateUserProfileRole(
  target: UserProfile,
  newRole: UserRole
): Promise<UserProfile> {
  const { sb } = await requireAuthenticatedClient();

  const { data: updated, error: updateErr } = await sb
    .from('user_profiles')
    .update({ role: newRole })
    .eq('id', target.id)
    .select()
    .single();

  if (updateErr || !updated) {
    throw mapSupabaseDbError(updateErr, 'تعذر تحديث صلاحية المستخدم.');
  }

  // Keep public.admins table synchronized under super_admin RLS
  const targetEmail = target.email.trim().toLowerCase();
  if (newRole === 'employee') {
    await sb.from('admins').delete().eq('auth_user_id', target.id);
    if (targetEmail) {
      await sb.from('admins').delete().eq('email', targetEmail);
    }
  } else {
    const { data: existingAdmin } = await sb
      .from('admins')
      .select('id')
      .eq('auth_user_id', target.id)
      .maybeSingle();

    if (existingAdmin) {
      const { error: admErr } = await sb
        .from('admins')
        .update({ role: newRole, email: targetEmail })
        .eq('id', existingAdmin.id);
      if (admErr) throw mapSupabaseDbError(admErr, 'تعذر مزامنة جدول الإدارة.');
    } else {
      const { error: admInsErr } = await sb
        .from('admins')
        .insert({
          auth_user_id: target.id,
          email: targetEmail,
          role: newRole,
        });
      if (admInsErr && admInsErr.code !== '23505') {
        throw mapSupabaseDbError(admInsErr, 'تعذر إضافة الصلاحية في جدول الإدارة.');
      }
    }
  }

  return mapUserProfile(updated as Record<string, unknown>);
}
