import { getSupabaseBrowserClient } from '@/src/lib/supabase';
import { isValidEmailFormat, toValidDate } from '@/src/lib/utils';
import {
  DEFAULT_SETTINGS,
  type AttendanceRecord,
  type AttendanceSettings,
  type AttendanceStatus,
  type AuditLog,
  type Employee,
  type ServerTimeResponse,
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

async function getSupabaseAuthHeader(): Promise<Record<string, string>> {
  const sb = await getSupabaseBrowserClient();
  if (!sb) throw new Error('تعذر الاتصال بخدمة Supabase.');
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('انتهت جلسة المسؤول، يرجى تسجيل الدخول مجدداً.');
  return { Authorization: `Bearer ${token}` };
}

export async function fetchServerTime(): Promise<ServerTimeResponse> {
  const res = await fetch('/api/time', { cache: 'no-store' });
  return parseJsonResponse<ServerTimeResponse>(res, 'تعذر جلب التوقيت الرسمي من الخادم.');
}

export async function fetchSettings(): Promise<AttendanceSettings> {
  const res = await fetch('/api/supabase/settings', { cache: 'no-store' });
  if (!res.ok) return DEFAULT_SETTINGS;
  const row = await parseJsonResponse<Record<string, unknown>>(res, 'تعذر قراءة الإعدادات.');
  return mapSupabaseSettings(row);
}

export async function saveSettings(settings: AttendanceSettings): Promise<void> {
  const headers = await getSupabaseAuthHeader();
  const res = await fetch('/api/supabase/admin/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(settings),
  });
  await parseJsonResponse<Record<string, unknown>>(res, 'تعذر حفظ الإعدادات.');
}

export async function lookupEmployeeAttendance(email: string): Promise<LookupResult> {
  if (!isValidEmailFormat(email)) {
    throw new Error('يرجى إدخال بريد إلكتروني صحيح.');
  }

  const res = await fetch('/api/supabase/attendance/lookup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });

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

export async function submitEmployeeAttendance(params: {
  email: string;
  action: 'checkin' | 'checkout';
  coords: CoordinatesPayload | null;
}): Promise<{ record: AttendanceRecord; serverTime: ServerTimeResponse }> {
  const { email, action, coords } = params;

  const res = await fetch('/api/supabase/attendance/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      action,
      latitude: coords?.latitude ?? null,
      longitude: coords?.longitude ?? null,
      accuracy: coords?.accuracy ?? null,
    }),
  });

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

export async function verifyAdminAccess(): Promise<boolean> {
  try {
    const headers = await getSupabaseAuthHeader();
    const res = await fetch('/api/supabase/admin/verify', {
      headers,
      cache: 'no-store',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchAdminDashboard(): Promise<{
  employees: Employee[];
  attendance: AttendanceRecord[];
  auditLogs: AuditLog[];
  settings: AttendanceSettings;
  todayStr: string;
}> {
  const headers = await getSupabaseAuthHeader();
  const res = await fetch('/api/supabase/admin/dashboard', { headers, cache: 'no-store' });
  const data = await parseJsonResponse<{
    employees?: Record<string, unknown>[];
    attendance?: Record<string, unknown>[];
    auditLogs?: Record<string, unknown>[];
    settings?: Record<string, unknown> | null;
    serverTime?: { dateStr?: string };
  }>(res, 'تعذر تحميل بيانات لوحة التحكم.');

  const employees = (data.employees || []).map(mapSupabaseEmployee);
  const empNameMap = new Map<string, string>();
  for (const e of employees) empNameMap.set(e.id, e.fullName);

  const attendance = (data.attendance || []).map((row) =>
    mapSupabaseAttendance(row, empNameMap.get(String(row.employee_id)) || 'موظف')
  );
  const auditLogs = (data.auditLogs || []).map(mapSupabaseAuditLog);
  const settings = data.settings ? mapSupabaseSettings(data.settings) : DEFAULT_SETTINGS;

  return {
    employees,
    attendance,
    auditLogs,
    settings,
    todayStr: data.serverTime?.dateStr || '',
  };
}

export async function createEmployee(input: {
  fullName: string;
  email: string;
  department: string;
  isActive: boolean;
}): Promise<void> {
  const headers = await getSupabaseAuthHeader();
  const res = await fetch('/api/supabase/admin/employees', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(input),
  });
  await parseJsonResponse<Record<string, unknown>>(res, 'تعذر إضافة الموظف.');
}

export async function updateEmployee(
  employee: Employee,
  updates: {
    fullName: string;
    email: string;
    department: string;
    isActive: boolean;
  }
): Promise<void> {
  const headers = await getSupabaseAuthHeader();
  const res = await fetch(`/api/supabase/admin/employees/${employee.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(updates),
  });
  await parseJsonResponse<Record<string, unknown>>(res, 'تعذر تحديث بيانات الموظف.');
}

export async function toggleEmployeeActive(employee: Employee, isActive: boolean): Promise<void> {
  const headers = await getSupabaseAuthHeader();
  const res = await fetch(`/api/supabase/admin/employees/${employee.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ isActive }),
  });
  await parseJsonResponse<Record<string, unknown>>(res, 'تعذر تغيير حالة الموظف.');
}

export async function correctAttendanceRecord(params: {
  record: AttendanceRecord;
  checkInDate: Date;
  checkOutDate: Date | null;
  status: AttendanceStatus;
  reason: string;
}): Promise<void> {
  const { record, checkInDate, checkOutDate, status, reason } = params;

  if (!reason || reason.trim().length < 3) {
    throw new Error('يرجى كتابة سبب التعديل لحفظه في سجل التدقيق.');
  }
  if (checkOutDate && checkOutDate.getTime() < checkInDate.getTime()) {
    throw new Error('لا يمكن أن يكون وقت الانصراف قبل وقت الحضور.');
  }

  const headers = await getSupabaseAuthHeader();
  const res = await fetch(`/api/supabase/admin/attendance/${record.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      checkInIso: checkInDate.toISOString(),
      checkOutIso: checkOutDate ? checkOutDate.toISOString() : null,
      status,
      reason,
    }),
  });
  await parseJsonResponse<Record<string, unknown>>(res, 'تعذر حفظ التعديل.');
}
