import 'dotenv/config';
import express from 'express';
import type { Express, NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import {
  getBuildMetadata,
  getSupabaseAdmin,
  getSupabaseConfig,
  getSupabasePublicServerClient,
} from './supabaseConfig.ts';

export { getSupabaseAdmin, getSupabaseConfig, getSupabasePublicServerClient };

export const TIMEZONE = 'Africa/Cairo';
export const BOOTSTRAPPED_ADMIN_EMAIL = 'hr.kmlco@gmail.com';

interface RateBucket {
  timestamps: number[];
  lastSubmitAt: number;
}

const ipRateStore = new Map<string, RateBucket>();
const emailRateStore = new Map<string, RateBucket>();

const cleanupInterval = setInterval(() => {
  const cutoff = Date.now() - 120_000;
  for (const [key, bucket] of ipRateStore.entries()) {
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    if (bucket.timestamps.length === 0 && bucket.lastSubmitAt < cutoff) {
      ipRateStore.delete(key);
    }
  }
  for (const [key, bucket] of emailRateStore.entries()) {
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
    if (bucket.timestamps.length === 0 && bucket.lastSubmitAt < cutoff) {
      emailRateStore.delete(key);
    }
  }
}, 60_000);
if (typeof cleanupInterval.unref === 'function') {
  cleanupInterval.unref();
}

export async function checkSupabaseTablesReady(
  sb: SupabaseClient
): Promise<{
  ready: boolean;
  error?: string;
  category?: 'invalid_credentials' | 'permission_denied' | 'network_error' | 'schema_missing' | 'unknown';
}> {
  try {
    const { error } = await sb.from('attendance_settings').select('id').limit(1);
    if (!error) return { ready: true };
    const msg = (error.message || '').toLowerCase();
    let category: 'invalid_credentials' | 'permission_denied' | 'network_error' | 'schema_missing' | 'unknown' = 'unknown';
    if (msg.includes('invalid api key') || msg.includes('jwt')) {
      category = 'invalid_credentials';
    } else if (error.code === '42501') {
      category = 'permission_denied';
    } else if (error.code === '42P01' || msg.includes('does not exist')) {
      category = 'schema_missing';
    } else if (msg.includes('fetch failed') || msg.includes('network')) {
      category = 'network_error';
    }
    return { ready: false, error: `${error.code || 'ERR'}: ${error.message}`, category };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    return { ready: false, error: msg, category: 'network_error' };
  }
}

async function probePublicSupabaseGateway(url: string, publishableKey: string): Promise<{
  reachable: boolean;
  category?: 'ok' | 'invalid_credentials' | 'network_error';
  error?: string;
}> {
  try {
    const resp = await fetch(`${url}/auth/v1/health`, {
      headers: { apikey: publishableKey },
      signal: AbortSignal.timeout(3000),
    });
    if (resp.ok) {
      return { reachable: true, category: 'ok' };
    }
    if (resp.status === 401 || resp.status === 403) {
      return {
        reachable: false,
        category: 'invalid_credentials',
        error: `Publishable/Anon Key rejected by Supabase Auth gateway (HTTP ${resp.status}).`,
      };
    }
    return {
      reachable: false,
      category: 'network_error',
      error: `Supabase gateway returned HTTP ${resp.status}.`,
    };
  } catch (err) {
    return {
      reachable: false,
      category: 'network_error',
      error: err instanceof Error ? err.message : 'Network timeout connecting to Supabase.',
    };
  }
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function getCairoDateParts(now: Date): {
  dateStr: string;
  timeStr: string;
  minutesSinceMidnight: number;
  arabicDate: string;
  arabicTime: string;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }

  const hour = Number(map.hour === '24' ? '0' : map.hour);
  const minute = Number(map.minute);
  const dateStr = `${map.year}-${map.month}-${map.day}`;
  const timeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

  const arabicDate = new Intl.DateTimeFormat('ar-EG', {
    timeZone: TIMEZONE,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(now);

  const arabicTime = new Intl.DateTimeFormat('ar-EG', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(now);

  return {
    dateStr,
    timeStr,
    minutesSinceMidnight: hour * 60 + minute,
    arabicDate,
    arabicTime,
  };
}

function isValidEmail(email: unknown): email is string {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (trimmed.length < 5 || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

function escapeIlikeExact(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function isValidTimeHHmm(val: unknown): val is string {
  return typeof val === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(val.trim());
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function parseTimeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 540;
  return h * 60 + m;
}

function validateCoordinates(
  latitude: unknown,
  longitude: unknown,
  accuracy: unknown
): { valid: boolean; reason?: string } {
  if (latitude === null || latitude === undefined) {
    return { valid: true };
  }
  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    typeof accuracy !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(accuracy)
  ) {
    return { valid: false, reason: 'إحداثيات الموقع الجغرافي غير صالحة.' };
  }
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return { valid: false, reason: 'إحداثيات خطوط الطول أو العرض خارج النطاق الصحيح.' };
  }
  if (accuracy < 0 || accuracy > 50000) {
    return { valid: false, reason: 'قيمة دقة الموقع الجغرافي غير مقبولة.' };
  }
  return { valid: true };
}

function checkRateLimit(
  ip: string,
  emailHash: string,
  isSubmission: boolean
): { allowed: boolean; error?: string } {
  const nowMs = Date.now();
  const ipBucket = ipRateStore.get(ip) ?? { timestamps: [], lastSubmitAt: 0 };
  ipBucket.timestamps = ipBucket.timestamps.filter((t) => nowMs - t < 60_000);
  if (ipBucket.timestamps.length >= 25) {
    return {
      allowed: false,
      error: 'تم تجاوز الحد المسموح من المحاولات. يرجى الانتظار دقيقة ثم المحاولة مجدداً.',
    };
  }
  ipBucket.timestamps.push(nowMs);
  ipRateStore.set(ip, ipBucket);

  const emailBucket = emailRateStore.get(emailHash) ?? { timestamps: [], lastSubmitAt: 0 };
  emailBucket.timestamps = emailBucket.timestamps.filter((t) => nowMs - t < 60_000);

  if (isSubmission) {
    if (nowMs - emailBucket.lastSubmitAt < 4_000) {
      return {
        allowed: false,
        error: 'تم إرسال طلب مكرر خلال ثوانٍ. يرجى الانتظار قليلاً.',
      };
    }
    if (emailBucket.timestamps.length >= 10) {
      return {
        allowed: false,
        error: 'محاولات متكررة كثيرة لهذا البريد الإلكتروني. يرجى المحاولة بعد دقيقة.',
      };
    }
  }

  emailBucket.timestamps.push(nowMs);
  emailRateStore.set(emailHash, emailBucket);
  return { allowed: true };
}

function markSubmissionAttempt(emailHash: string): void {
  const bucket = emailRateStore.get(emailHash) ?? { timestamps: [], lastSubmitAt: 0 };
  bucket.lastSubmitAt = Date.now();
  emailRateStore.set(emailHash, bucket);
}

interface SupabaseAdminRequest extends Request {
  adminUser?: User;
}

async function requireSupabaseAdmin(
  req: SupabaseAdminRequest,
  res: Response,
  next: NextFunction
) {
  const sb = getSupabaseAdmin();
  if (!sb) {
    return res.status(503).json({ error: 'إعدادات Supabase غير مهيأة على الخادم.' });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'غير مصرح: مفقود رمز الجلسة.' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user || !data.user.email) {
    return res.status(401).json({ error: 'انتهت صلاحية الجلسة أو الرمز غير صالح.' });
  }

  const isConfirmed = Boolean(
    data.user.email_confirmed_at ||
      (data.user as { confirmed_at?: string | null }).confirmed_at
  );
  if (!isConfirmed) {
    return res.status(403).json({ error: 'يرجى تأكيد البريد الإلكتروني لحساب الإدارة أولاً.' });
  }

  const userEmail = data.user.email.trim().toLowerCase();
  const escapedEmail = escapeIlikeExact(userEmail);
  let isAdmin = userEmail === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

  const { data: byUid } = await sb
    .from('admins')
    .select('id, auth_user_id')
    .eq('auth_user_id', data.user.id)
    .maybeSingle();

  if (byUid) {
    isAdmin = true;
  } else {
    const { data: byEmail } = await sb
      .from('admins')
      .select('id, auth_user_id')
      .ilike('email', escapedEmail)
      .maybeSingle();

    if (byEmail) {
      isAdmin = true;
      if (!byEmail.auth_user_id) {
        try {
          await sb
            .from('admins')
            .update({ auth_user_id: data.user.id })
            .eq('id', byEmail.id);
        } catch {
          // Non-fatal auth_user_id backfill
        }
      }
    } else if (isAdmin) {
      try {
        await sb
          .from('admins')
          .upsert(
            { email: userEmail, auth_user_id: data.user.id, role: 'super_admin' },
            { onConflict: 'auth_user_id' }
          );
      } catch {
        // Non-fatal super admin record sync
      }
    }
  }

  if (!isAdmin) {
    return res.status(403).json({ error: 'هذا الحساب غير مصرح له بصلاحيات الإدارة.' });
  }

  req.adminUser = data.user;
  return next();
}

export interface HealthDiagnosticsProvider {
  getExtraHealth?: () => Promise<Record<string, unknown>> | Record<string, unknown>;
}

export function createApiApp(options?: HealthDiagnosticsProvider): Express {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '64kb' }));

  // Ensure malformed JSON bodies always return JSON 400 rather than HTML
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'صيغة البيانات المرسلة (JSON) غير صالحة.' });
    }
    return next(err);
  });

  app.get('/api/health', async (_req: Request, res: Response) => {
    const cfg = getSupabaseConfig();
    const build = getBuildMetadata();
    const sb = getSupabaseAdmin();

    let databaseConnected = false;
    let tablesReady = false;
    let databaseError: string | undefined;
    let connectivityCategory: string = 'not_configured';

    if (sb) {
      const tableCheck = await checkSupabaseTablesReady(sb);
      tablesReady = tableCheck.ready;
      databaseConnected = tableCheck.ready;
      connectivityCategory = tableCheck.ready ? 'ok' : tableCheck.category || 'unknown';
      if (!tableCheck.ready) {
        databaseError = tableCheck.error;
      }
    } else if (cfg.clientConfigured) {
      const probe = await probePublicSupabaseGateway(cfg.url, cfg.publishableKey);
      databaseConnected = probe.reachable;
      connectivityCategory = probe.category || 'unknown';
      if (!probe.reachable) {
        databaseError = probe.error;
      }
    }

    const extra = options?.getExtraHealth ? await options.getExtraHealth() : {};
    const appOk = cfg.clientConfigured && databaseConnected && (!cfg.serverAdminEnabled || tablesReady);

    res.json({
      ok: appOk,
      status: appOk ? 'healthy' : cfg.clientConfigured ? 'degraded' : 'misconfigured',
      timezone: TIMEZONE,
      provider: 'supabase',
      configured: cfg.clientConfigured,
      configStatus: cfg.status,
      hasSupabaseUrl: cfg.hasUrl,
      supabaseUrlValid: cfg.urlValid,
      hasPublishableKey: cfg.hasPublishableKey,
      publishableKeyValid: cfg.publishableKeyValid,
      hasSecretKey: cfg.hasSecretKey,
      serverAdminEnabled: cfg.serverAdminEnabled,
      databaseConnected,
      connectivityCategory,
      tablesReady,
      tablesError: databaseError,
      missingClient: cfg.missingClient.length > 0 ? cfg.missingClient : undefined,
      missing: cfg.missing.length > 0 ? cfg.missing : undefined,
      validationErrors: cfg.validationErrors.length > 0 ? cfg.validationErrors : undefined,
      version: build.version,
      runtime: build.runtime,
      vercelEnv: build.vercelEnv,
      ...extra,
    });
  });

  // Public runtime backend mode & non-secret client config (never requires secret key)
  app.get('/api/config', (_req: Request, res: Response) => {
    const cfg = getSupabaseConfig();
    if (cfg.clientConfigured) {
      return res.json({
        configured: true,
        status: 'ok',
        provider: 'supabase',
        supabaseUrl: cfg.url,
        supabasePublishableKey: cfg.publishableKey,
        serverAdminEnabled: cfg.serverAdminEnabled,
        missingServer: cfg.serverAdminEnabled ? undefined : cfg.missing,
      });
    }

    return res.status(503).json({
      configured: false,
      status: cfg.status,
      provider: 'supabase',
      hasSupabaseUrl: cfg.hasUrl,
      supabaseUrlValid: cfg.urlValid,
      hasPublishableKey: cfg.hasPublishableKey,
      publishableKeyValid: cfg.publishableKeyValid,
      missing: cfg.missingClient.length > 0 ? cfg.missingClient : undefined,
      validationErrors: cfg.validationErrors.length > 0 ? cfg.validationErrors : undefined,
      error: cfg.diagnosticMessage,
    });
  });

  app.get('/api/time', (_req: Request, res: Response) => {
    const now = new Date();
    const cairo = getCairoDateParts(now);
    res.json({
      serverIso: now.toISOString(),
      serverMs: now.getTime(),
      timezone: TIMEZONE,
      ...cairo,
    });
  });

  // --------------------------------------------------------------------------
  // Supabase Server-Side Endpoints (Never exposes secret key or employee PII)
  // --------------------------------------------------------------------------

  app.get('/api/supabase/settings', async (_req: Request, res: Response) => {
    const cfg = getSupabaseConfig();
    const adminSb = getSupabaseAdmin();

    if (adminSb) {
      const { data, error } = await adminSb
        .from('attendance_settings')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();

      if (!error) {
        return res.json(
          data || {
            company_name: 'شركة سفاري لحلول الاعمال',
            work_start_time: '09:00',
            work_end_time: '17:00',
            grace_period_minutes: 15,
            timezone: TIMEZONE,
            require_location: true,
            max_accuracy_meters: 500,
          }
        );
      }
    }

    const publicSb = getSupabasePublicServerClient();
    if (!publicSb) {
      return res.status(503).json({ error: cfg.diagnosticMessage });
    }

    const { data: rpcSettings, error: rpcErr } = await publicSb.rpc('public_get_attendance_settings');
    if (rpcErr || !rpcSettings) {
      return res.status(500).json({ error: 'تعذر قراءة إعدادات الحضور.' });
    }
    return res.json(rpcSettings);
  });

  app.post('/api/supabase/attendance/lookup', async (req: Request, res: Response) => {
    const cfg = getSupabaseConfig();
    const adminSb = getSupabaseAdmin();
    const publicSb = getSupabasePublicServerClient();
    if (!adminSb && !publicSb) {
      return res.status(503).json({ error: cfg.diagnosticMessage });
    }

    const { email } = req.body ?? {};
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح.' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const emailHash = crypto.createHash('sha256').update(normalizedEmail).digest('hex');
    const rate = checkRateLimit(getClientIp(req), emailHash, false);
    if (!rate.allowed) {
      return res.status(429).json({ error: rate.error });
    }

    const now = new Date();
    const cairo = getCairoDateParts(now);
    const serverTimePayload = {
      serverIso: now.toISOString(),
      serverMs: now.getTime(),
      timezone: TIMEZONE,
      ...cairo,
    };

    if (adminSb) {
      const { data: emp, error: empErr } = await adminSb
        .from('employees')
        .select('id, full_name, is_active')
        .ilike('email', escapeIlikeExact(normalizedEmail))
        .maybeSingle();

      if (!empErr) {
        if (!emp) {
          return res.json({
            found: false,
            active: false,
            serverTime: serverTimePayload,
          });
        }
        if (!emp.is_active) {
          return res.json({
            found: true,
            active: false,
            displayName: emp.full_name,
            serverTime: serverTimePayload,
          });
        }

        const { data: att, error: attErr } = await adminSb
          .from('attendance')
          .select('*')
          .eq('employee_id', emp.id)
          .eq('attendance_date', cairo.dateStr)
          .maybeSingle();

        if (attErr) {
          return res.status(500).json({ error: 'تعذر قراءة سجل حضور اليوم.' });
        }

        return res.json({
          found: true,
          active: true,
          employeeId: emp.id,
          displayName: emp.full_name,
          emailHash,
          todayRecord: att || null,
          serverTime: serverTimePayload,
        });
      }

      if (!publicSb) {
        return res.status(500).json({ error: 'تعذر التحقق من قاعدة البيانات.' });
      }
    }

    // Public-key RPC path (does not require SUPABASE_SECRET_KEY)
    const { data: rpcData, error: rpcErr } = await publicSb!.rpc(
      'public_lookup_employee_attendance',
      { p_email: normalizedEmail }
    );

    if (rpcErr || !rpcData) {
      const errMsg = (rpcErr?.message || '').toLowerCase();
      if (errMsg.includes('does not exist') || errMsg.includes('could not find the function')) {
        return res.status(503).json({
          error:
            'يرجى تنفيذ ملف supabase/migrations/003_public_attendance_rpc.sql في Supabase أو إضافة SUPABASE_SECRET_KEY على الخادم.',
        });
      }
      return res.status(500).json({ error: 'تعذر التحقق من قاعدة البيانات.' });
    }

    const payload = rpcData as {
      ok?: boolean;
      status_code?: number;
      error?: string;
      found?: boolean;
      active?: boolean;
      employee_id?: string;
      display_name?: string;
      today_record?: Record<string, unknown> | null;
    };

    if (payload.ok === false) {
      return res
        .status(payload.status_code || 400)
        .json({ error: payload.error || 'تعذر التحقق من البريد الإلكتروني.' });
    }

    return res.json({
      found: Boolean(payload.found),
      active: Boolean(payload.active),
      employeeId: payload.employee_id,
      displayName: payload.display_name,
      emailHash: payload.active ? emailHash : undefined,
      todayRecord: payload.today_record || null,
      serverTime: serverTimePayload,
    });
  });

  app.post('/api/supabase/attendance/submit', async (req: Request, res: Response) => {
    const cfg = getSupabaseConfig();
    const adminSb = getSupabaseAdmin();
    const publicSb = getSupabasePublicServerClient();
    if (!adminSb && !publicSb) {
      return res.status(503).json({ error: cfg.diagnosticMessage });
    }

    const { email, action, latitude, longitude, accuracy } = req.body ?? {};
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني صحيح.' });
    }
    if (action !== 'checkin' && action !== 'checkout') {
      return res.status(400).json({ error: 'نوع العملية غير صحيح.' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const emailHash = crypto.createHash('sha256').update(normalizedEmail).digest('hex');
    const rate = checkRateLimit(getClientIp(req), emailHash, true);
    if (!rate.allowed) {
      return res.status(429).json({ error: rate.error });
    }

    const coordCheck = validateCoordinates(latitude, longitude, accuracy);
    if (!coordCheck.valid) {
      return res.status(400).json({ error: coordCheck.reason });
    }

    const now = new Date();
    const cairo = getCairoDateParts(now);
    const serverTimePayload = {
      serverIso: now.toISOString(),
      serverMs: now.getTime(),
      timezone: TIMEZONE,
      ...cairo,
    };

    if (adminSb) {
      const { data: settingsData, error: settingsErr } = await adminSb
        .from('attendance_settings')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();

      if (!settingsErr) {
        const requireLocation = settingsData?.require_location ?? true;
        const maxAccuracy = settingsData?.max_accuracy_meters ?? 500;
        const workStartTime = settingsData?.work_start_time ?? '09:00';
        const graceMinutes = settingsData?.grace_period_minutes ?? 15;

        if (requireLocation && (latitude === null || latitude === undefined)) {
          return res.status(400).json({
            error: 'يجب السماح بالوصول إلى الموقع الجغرافي (GPS) لتسجيل الحضور والانصراف.',
          });
        }
        if (requireLocation && typeof accuracy === 'number' && accuracy > maxAccuracy) {
          return res.status(400).json({
            error: `دقة تحديد الموقع الحالية (${Math.round(accuracy)} متر) أقل من الحد المطلوب (${maxAccuracy} متر).`,
          });
        }

        markSubmissionAttempt(emailHash);

        const { data: emp, error: empErr } = await adminSb
          .from('employees')
          .select('id, full_name, is_active')
          .ilike('email', escapeIlikeExact(normalizedEmail))
          .maybeSingle();

        if (empErr) {
          return res.status(500).json({ error: 'تعذر التحقق من بيانات الموظف.' });
        }
        if (!emp) {
          return res.status(404).json({ error: 'البريد الإلكتروني غير مسجل في قاعدة بيانات الموظفين.' });
        }
        if (!emp.is_active) {
          return res.status(403).json({ error: 'حساب هذا الموظف غير نشط حالياً.' });
        }

        const { data: existing, error: existingErr } = await adminSb
          .from('attendance')
          .select('*')
          .eq('employee_id', emp.id)
          .eq('attendance_date', cairo.dateStr)
          .maybeSingle();

        if (existingErr) {
          return res.status(500).json({ error: 'تعذر التحقق من سجل اليوم.' });
        }

        if (action === 'checkin') {
          if (existing) {
            return res.status(409).json({ error: 'تم تسجيل حضورك مسبقاً لهذا اليوم.' });
          }
          const lateThreshold = parseTimeToMinutes(workStartTime) + Number(graceMinutes || 0);
          const status = cairo.minutesSinceMidnight > lateThreshold ? 'late' : 'present';

          const { data: created, error: insertErr } = await adminSb
            .from('attendance')
            .insert({
              employee_id: emp.id,
              attendance_date: cairo.dateStr,
              check_in: now.toISOString(),
              check_in_latitude: latitude ?? null,
              check_in_longitude: longitude ?? null,
              check_in_accuracy: accuracy ?? null,
              status,
            })
            .select('*')
            .single();

          if (insertErr) {
            if (insertErr.code === '23505') {
              return res.status(409).json({ error: 'تم تسجيل حضورك مسبقاً لهذا اليوم.' });
            }
            return res.status(500).json({ error: 'تعذر حفظ سجل الحضور.' });
          }

          return res.json({
            record: created,
            employeeName: emp.full_name,
            serverTime: serverTimePayload,
          });
        } else {
          if (!existing) {
            return res.status(400).json({ error: 'لم يتم تسجيل الحضور اليوم بعد.' });
          }
          if (existing.check_out) {
            return res.status(409).json({ error: 'تم تسجيل الانصراف مسبقاً لهذا اليوم.' });
          }

          const checkInMs = new Date(existing.check_in).getTime();
          const workingMinutes = Math.max(
            0,
            Math.min(1440, Math.round((now.getTime() - checkInMs) / 60000))
          );

          const { data: updated, error: updateErr } = await adminSb
            .from('attendance')
            .update({
              check_out: now.toISOString(),
              check_out_latitude: latitude ?? null,
              check_out_longitude: longitude ?? null,
              check_out_accuracy: accuracy ?? null,
              working_minutes: workingMinutes,
              status: 'completed',
            })
            .eq('id', existing.id)
            .select('*')
            .single();

          if (updateErr) {
            return res.status(500).json({ error: 'تعذر حفظ سجل الانصراف.' });
          }

          return res.json({
            record: updated,
            employeeName: emp.full_name,
            serverTime: serverTimePayload,
          });
        }
      }

      if (!publicSb) {
        return res.status(500).json({ error: 'تعذر قراءة إعدادات الحضور من الخادم.' });
      }
    }

    // Public-key RPC path (works seamlessly without SUPABASE_SECRET_KEY)
    const { data: rpcRes, error: rpcErr } = await publicSb!.rpc(
      'public_submit_employee_attendance',
      {
        p_email: normalizedEmail,
        p_action: action,
        p_latitude: latitude ?? null,
        p_longitude: longitude ?? null,
        p_accuracy: accuracy ?? null,
      }
    );

    if (rpcErr || !rpcRes) {
      const errMsg = (rpcErr?.message || '').toLowerCase();
      if (errMsg.includes('does not exist') || errMsg.includes('could not find the function')) {
        return res.status(503).json({
          error:
            'يرجى تنفيذ ملف supabase/migrations/003_public_attendance_rpc.sql في Supabase أو إضافة SUPABASE_SECRET_KEY على الخادم.',
        });
      }
      return res.status(500).json({ error: 'تعذر إتمام تسجيل الحضور.' });
    }

    const payload = rpcRes as {
      ok?: boolean;
      status_code?: number;
      error?: string;
      employee_name?: string;
      record?: Record<string, unknown>;
    };

    if (!payload.ok || !payload.record) {
      return res
        .status(payload.status_code || 400)
        .json({ error: payload.error || 'تعذر إتمام التسجيل.' });
    }

    markSubmissionAttempt(emailHash);

    return res.json({
      record: payload.record,
      employeeName: payload.employee_name,
      serverTime: serverTimePayload,
    });
  });

  app.get(
    '/api/supabase/admin/verify',
    requireSupabaseAdmin,
    (req: SupabaseAdminRequest, res: Response) => {
      res.json({ ok: true, email: req.adminUser?.email, uid: req.adminUser?.id });
    }
  );

  app.get(
    '/api/supabase/admin/dashboard',
    requireSupabaseAdmin,
    async (_req: SupabaseAdminRequest, res: Response) => {
      const sb = getSupabaseAdmin()!;
      const [empRes, attRes, logRes, setRes] = await Promise.all([
        sb.from('employees').select('*').order('created_at', { ascending: false }),
        sb.from('attendance').select('*').order('attendance_date', { ascending: false }),
        sb.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(200),
        sb.from('attendance_settings').select('*').eq('id', 'default').maybeSingle(),
      ]);

      if (empRes.error || attRes.error || logRes.error) {
        return res.status(500).json({ error: 'تعذر جلب بيانات لوحة التحكم من Supabase.' });
      }

      return res.json({
        employees: empRes.data || [],
        attendance: attRes.data || [],
        auditLogs: logRes.data || [],
        settings: setRes.data || null,
        serverTime: getCairoDateParts(new Date()),
      });
    }
  );

  app.post(
    '/api/supabase/admin/employees',
    requireSupabaseAdmin,
    async (req: SupabaseAdminRequest, res: Response) => {
      const sb = getSupabaseAdmin()!;
      const { fullName, email, department, isActive } = req.body ?? {};
      if (!isValidEmail(email) || typeof fullName !== 'string' || fullName.trim().length < 2) {
        return res.status(400).json({ error: 'البيانات المدخلة للموظف غير صالحة.' });
      }

      const normalizedEmail = email.trim().toLowerCase();
      const { data, error } = await sb
        .from('employees')
        .insert({
          full_name: fullName.trim().slice(0, 120),
          email: normalizedEmail,
          department:
            typeof department === 'string' && department.trim()
              ? department.trim().slice(0, 100)
              : 'عام',
          is_active: Boolean(isActive ?? true),
        })
        .select('*')
        .single();

      if (error) {
        if (error.code === '23505') {
          return res.status(409).json({ error: 'هذا البريد الإلكتروني مسجل لموظف آخر بالفعل.' });
        }
        return res.status(500).json({ error: 'تعذر إضافة الموظف.' });
      }
      return res.json(data);
    }
  );

  app.patch(
    '/api/supabase/admin/employees/:id',
    requireSupabaseAdmin,
    async (req: SupabaseAdminRequest, res: Response) => {
      const sb = getSupabaseAdmin()!;
      const { id } = req.params;
      const { fullName, email, department, isActive } = req.body ?? {};

      const updates: Record<string, unknown> = {};
      if (typeof fullName === 'string') {
        if (fullName.trim().length < 2) {
          return res.status(400).json({ error: 'يجب أن يكون اسم الموظف حرفين على الأقل.' });
        }
        updates.full_name = fullName.trim().slice(0, 120);
      }
      if (typeof email === 'string') {
        if (!isValidEmail(email)) {
          return res.status(400).json({ error: 'صيغة البريد الإلكتروني غير صحيحة.' });
        }
        updates.email = email.trim().toLowerCase();
      }
      if (typeof department === 'string' && department.trim()) {
        updates.department = department.trim().slice(0, 100);
      }
      if (typeof isActive === 'boolean') {
        updates.is_active = isActive;
      }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ error: 'لا توجد بيانات صالحة للتحديث.' });
      }

      const { data, error } = await sb
        .from('employees')
        .update(updates)
        .eq('id', id)
        .select('*')
        .single();

      if (error) {
        if (error.code === '23505') {
          return res.status(409).json({ error: 'البريد الإلكتروني الجديد مستخدم لموظف آخر.' });
        }
        if (error.code === 'PGRST116') {
          return res.status(404).json({ error: 'الموظف غير موجود.' });
        }
        return res.status(500).json({ error: 'تعذر تحديث بيانات الموظف.' });
      }
      return res.json(data);
    }
  );

  app.delete(
    '/api/supabase/admin/employees/:id',
    requireSupabaseAdmin,
    async (req: SupabaseAdminRequest, res: Response) => {
      const sb = getSupabaseAdmin()!;
      const { id } = req.params;
      const { data, error } = await sb
        .from('employees')
        .delete()
        .eq('id', id)
        .select('id')
        .maybeSingle();

      if (error) {
        return res.status(500).json({ error: 'تعذر حذف الموظف.' });
      }
      if (!data) {
        return res.status(404).json({ error: 'الموظف غير موجود.' });
      }
      return res.json({ deleted: true, id: data.id });
    }
  );

  app.patch(
    '/api/supabase/admin/attendance/:id',
    requireSupabaseAdmin,
    async (req: SupabaseAdminRequest, res: Response) => {
      const sb = getSupabaseAdmin()!;
      const { id } = req.params;
      const { checkInIso, checkOutIso, status, reason } = req.body ?? {};

      if (typeof reason !== 'string' || reason.trim().length < 3) {
        return res.status(400).json({ error: 'يرجى كتابة سبب التعديل لحفظه في سجل التدقيق.' });
      }
      if (!['present', 'late', 'completed'].includes(status)) {
        return res.status(400).json({ error: 'حالة السجل غير صالحة.' });
      }

      const { data: existing, error: fetchErr } = await sb
        .from('attendance')
        .select('*, employees(full_name)')
        .eq('id', id)
        .single();

      if (fetchErr || !existing) {
        return res.status(404).json({ error: 'سجل الحضور غير موجود.' });
      }

      const checkInDate = new Date(checkInIso);
      const checkOutDate = checkOutIso ? new Date(checkOutIso) : null;
      if (Number.isNaN(checkInDate.getTime())) {
        return res.status(400).json({ error: 'وقت الحضور غير صالح.' });
      }
      if (checkOutDate && (Number.isNaN(checkOutDate.getTime()) || checkOutDate < checkInDate)) {
        return res.status(400).json({ error: 'لا يمكن أن يكون وقت الانصراف قبل وقت الحضور.' });
      }

      const workingMinutes = checkOutDate
        ? Math.max(0, Math.min(1440, Math.round((checkOutDate.getTime() - checkInDate.getTime()) / 60000)))
        : null;

      const { data: updated, error: updErr } = await sb
        .from('attendance')
        .update({
          check_in: checkInDate.toISOString(),
          check_out: checkOutDate ? checkOutDate.toISOString() : null,
          working_minutes: workingMinutes,
          status,
          corrected_by_admin: true,
          correction_note: reason.trim().slice(0, 500),
        })
        .eq('id', id)
        .select('*')
        .single();

      if (updErr) {
        return res.status(500).json({ error: 'تعذر تحديث سجل الحضور.' });
      }

      const empName =
        (existing.employees as { full_name?: string } | null)?.full_name || 'موظف';

      await sb.from('audit_logs').insert({
        attendance_id: id,
        employee_id: existing.employee_id,
        employee_name: empName,
        attendance_date: existing.attendance_date,
        admin_email: req.adminUser?.email || '',
        admin_user_id: req.adminUser?.id || null,
        reason: reason.trim().slice(0, 500),
        previous_values: {
          check_in: existing.check_in,
          check_out: existing.check_out,
          status: existing.status,
          working_minutes: existing.working_minutes,
        },
        new_values: {
          check_in: updated.check_in,
          check_out: updated.check_out,
          status: updated.status,
          working_minutes: updated.working_minutes,
        },
      });

      return res.json(updated);
    }
  );

  app.put(
    '/api/supabase/admin/settings',
    requireSupabaseAdmin,
    async (req: SupabaseAdminRequest, res: Response) => {
      const sb = getSupabaseAdmin()!;
      const body = req.body ?? {};
      const companyName = String(body.companyName || 'شركة سفاري لحلول الاعمال').trim().slice(0, 120);
      const workStartTime = String(body.workStartTime || '09:00').trim();
      const workEndTime = String(body.workEndTime || '17:00').trim();
      const timezone = String(body.timezone || TIMEZONE).trim();

      if (!companyName || companyName.length < 2) {
        return res.status(400).json({ error: 'يرجى إدخال اسم الشركة بشكل صحيح.' });
      }
      if (!isValidTimeHHmm(workStartTime) || !isValidTimeHHmm(workEndTime)) {
        return res.status(400).json({ error: 'صيغة وقت الدوام يجب أن تكون HH:MM.' });
      }
      if (!isValidTimeZone(timezone)) {
        return res.status(400).json({ error: 'المنطقة الزمنية غير صالحة (مثال: Africa/Cairo).' });
      }

      const { data, error } = await sb
        .from('attendance_settings')
        .upsert({
          id: 'default',
          company_name: companyName,
          work_start_time: workStartTime,
          work_end_time: workEndTime,
          grace_period_minutes: Math.max(0, Math.min(180, Number(body.gracePeriodMinutes) || 0)),
          timezone,
          require_location: Boolean(body.requireLocation),
          max_accuracy_meters: Math.max(10, Math.min(50000, Number(body.maxAccuracyMeters) || 500)),
        })
        .select('*')
        .single();

      if (error) {
        return res.status(500).json({ error: 'تعذر حفظ الإعدادات في Supabase.' });
      }
      return res.json(data);
    }
  );

  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'نقطة النهاية المطلوبة غير موجودة.' });
  });

  return app;
}
