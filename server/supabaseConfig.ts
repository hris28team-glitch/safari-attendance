import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type ConfigStatus =
  | 'ok'
  | 'missing_env'
  | 'invalid_url'
  | 'invalid_publishable_key'
  | 'invalid_config';

export interface ServerSupabaseConfig {
  url: string;
  publishableKey: string;
  secretKey: string;
  hasUrl: boolean;
  urlValid: boolean;
  hasPublishableKey: boolean;
  publishableKeyValid: boolean;
  hasSecretKey: boolean;
  secretKeyValid: boolean;
  clientConfigured: boolean;
  enabled: boolean;
  serverAdminEnabled: boolean;
  status: ConfigStatus;
  missingClient: string[];
  missing: string[];
  validationErrors: string[];
  diagnosticMessage: string;
}

const PLACEHOLDER_RE =
  /(\[YOUR-|your[-_]?project|your[-_]?(anon|publishable|secret|service)|<project|<supabase|^MY_|^undefined$|^null$)/i;

function cleanEnvValue(raw?: string): string {
  if (!raw) return '';
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function decodeJwtRoleUnsafe(token: string): string | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json = Buffer.from(padded, 'base64').toString('utf8');
    const parsed = JSON.parse(json) as { role?: unknown };
    return typeof parsed.role === 'string' ? parsed.role : null;
  } catch {
    return null;
  }
}

export function validateSupabaseUrl(raw?: string): {
  present: boolean;
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const cleaned = cleanEnvValue(raw)
    .replace(/\/rest\/v1\/?$/i, '')
    .replace(/\/+$/, '');
  if (!cleaned) {
    return { present: false, valid: false, normalized: '' };
  }
  if (/^postgres(ql)?:\/\//i.test(cleaned)) {
    return {
      present: true,
      valid: false,
      normalized: '',
      reason:
        'قيمة SUPABASE_URL تحتوي على رابط PostgreSQL بدلاً من رابط HTTP/HTTPS الخاص بمشروع Supabase.',
    };
  }
  if (PLACEHOLDER_RE.test(cleaned) || /\s/.test(cleaned)) {
    return {
      present: true,
      valid: false,
      normalized: '',
      reason: 'قيمة SUPABASE_URL غير صالحة أو ما زالت تحتوي على نص تجريبي.',
    };
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        present: true,
        valid: false,
        normalized: '',
        reason: 'رابط Supabase يجب أن يبدأ بـ https:// أو http://.',
      };
    }
    if (!parsed.hostname || (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')) {
      return {
        present: true,
        valid: false,
        normalized: '',
        reason: 'اسم النطاق (Hostname) في SUPABASE_URL غير صالح.',
      };
    }
    return { present: true, valid: true, normalized: parsed.origin };
  } catch {
    return {
      present: true,
      valid: false,
      normalized: '',
      reason: 'صيغة SUPABASE_URL غير صالحة (مثال صحيح: https://xxxx.supabase.co).',
    };
  }
}

export function validatePublishableKey(raw?: string): {
  present: boolean;
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const cleaned = cleanEnvValue(raw);
  if (!cleaned) {
    return { present: false, valid: false, normalized: '' };
  }
  if (/\s/.test(cleaned) || PLACEHOLDER_RE.test(cleaned)) {
    return {
      present: true,
      valid: false,
      normalized: '',
      reason: 'قيمة المفتاح العام (Publishable/Anon Key) غير صالحة أو ما زالت نصاً تجريبياً.',
    };
  }
  if (cleaned.startsWith('sb_secret_')) {
    return {
      present: true,
      valid: false,
      normalized: '',
      reason:
        'تم وضع المفتاح السري (sb_secret_...) في متغير المفتاح العام؛ يرجى استخدام sb_publishable_... أو anon key.',
    };
  }
  if (cleaned.startsWith('sb_publishable_')) {
    if (!/^sb_publishable_[A-Za-z0-9._-]{8,}$/.test(cleaned)) {
      return {
        present: true,
        valid: false,
        normalized: '',
        reason: 'صيغة مفتاح sb_publishable غير مكتملة أو غير صالحة.',
      };
    }
    return { present: true, valid: true, normalized: cleaned };
  }

  const jwtParts = cleaned.split('.');
  if (jwtParts.length === 3 && cleaned.length >= 40 && jwtParts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) {
    const role = decodeJwtRoleUnsafe(cleaned);
    if (role === 'service_role') {
      return {
        present: true,
        valid: false,
        normalized: '',
        reason:
          'تم وضع مفتاح service_role السري في متغير المفتاح العام؛ يرجى استخدام anon/publishable key فقط.',
      };
    }
    return { present: true, valid: true, normalized: cleaned };
  }

  return {
    present: true,
    valid: false,
    normalized: '',
    reason: 'صيغة المفتاح العام (Publishable/Anon Key) غير صالحة.',
  };
}

export function validateSecretKey(raw?: string): {
  present: boolean;
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const cleaned = cleanEnvValue(raw);
  if (!cleaned) {
    return { present: false, valid: false, normalized: '' };
  }
  if (/\s/.test(cleaned) || PLACEHOLDER_RE.test(cleaned)) {
    return {
      present: true,
      valid: false,
      normalized: '',
      reason: 'قيمة SUPABASE_SECRET_KEY غير صالحة.',
    };
  }
  if (cleaned.startsWith('sb_publishable_')) {
    return {
      present: true,
      valid: false,
      normalized: '',
      reason: 'تم وضع المفتاح العام (sb_publishable_) داخل SUPABASE_SECRET_KEY.',
    };
  }
  if (cleaned.startsWith('sb_secret_')) {
    if (!/^sb_secret_[A-Za-z0-9._-]{8,}$/.test(cleaned)) {
      return {
        present: true,
        valid: false,
        normalized: '',
        reason: 'صيغة sb_secret غير مكتملة.',
      };
    }
    return { present: true, valid: true, normalized: cleaned };
  }
  const jwtParts = cleaned.split('.');
  if (jwtParts.length === 3 && cleaned.length >= 40 && jwtParts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) {
    return { present: true, valid: true, normalized: cleaned };
  }
  return {
    present: true,
    valid: false,
    normalized: '',
    reason: 'صيغة SUPABASE_SECRET_KEY غير صالحة.',
  };
}

export function getSupabaseConfig(): ServerSupabaseConfig {
  const urlCandidates = [
    process.env.SUPABASE_URL,
    process.env.VITE_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.PUBLIC_SUPABASE_URL,
  ];
  const pubCandidates = [
    process.env.SUPABASE_PUBLISHABLE_KEY,
    process.env.SUPABASE_ANON_KEY,
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    process.env.VITE_SUPABASE_ANON_KEY,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  ];
  const secCandidates = [
    process.env.SUPABASE_SECRET_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.SUPABASE_SERVICE_KEY,
  ];

  const urlChecks = urlCandidates.map(validateSupabaseUrl);
  const validUrlCheck = urlChecks.find((c) => c.valid);
  const presentInvalidUrlCheck = !validUrlCheck ? urlChecks.find((c) => c.present && !c.valid) : undefined;

  const pubChecks = pubCandidates.map(validatePublishableKey);
  const validPubCheck = pubChecks.find((c) => c.valid);
  const presentInvalidPubCheck = !validPubCheck ? pubChecks.find((c) => c.present && !c.valid) : undefined;

  const secChecks = secCandidates.map(validateSecretKey);
  const validSecCheck = secChecks.find((c) => c.valid);
  const presentInvalidSecCheck = !validSecCheck ? secChecks.find((c) => c.present && !c.valid) : undefined;

  const hasUrl = Boolean(validUrlCheck || presentInvalidUrlCheck);
  const urlValid = Boolean(validUrlCheck);
  const url = validUrlCheck?.normalized || '';

  const hasPublishableKey = Boolean(validPubCheck || presentInvalidPubCheck);
  const publishableKeyValid = Boolean(validPubCheck);
  const publishableKey = validPubCheck?.normalized || '';

  const hasSecretKey = Boolean(validSecCheck || presentInvalidSecCheck);
  const secretKeyValid = Boolean(validSecCheck);
  const secretKey = validSecCheck?.normalized || '';

  const missingClient: string[] = [];
  if (!hasUrl) {
    missingClient.push('SUPABASE_URL (أو VITE_SUPABASE_URL)');
  }
  if (!hasPublishableKey) {
    missingClient.push(
      'SUPABASE_PUBLISHABLE_KEY (أو SUPABASE_ANON_KEY / VITE_SUPABASE_PUBLISHABLE_KEY)'
    );
  }

  const missingServer: string[] = [...missingClient];
  if (!hasSecretKey) {
    missingServer.push('SUPABASE_SECRET_KEY (أو SUPABASE_SERVICE_ROLE_KEY)');
  }

  const validationErrors: string[] = [];
  if (presentInvalidUrlCheck?.reason) validationErrors.push(presentInvalidUrlCheck.reason);
  if (presentInvalidPubCheck?.reason) validationErrors.push(presentInvalidPubCheck.reason);
  if (presentInvalidSecCheck?.reason && !secretKeyValid) {
    // Only surface non-blocking secret validation note if relevant
    validationErrors.push(presentInvalidSecCheck.reason);
  }

  const clientConfigured = urlValid && publishableKeyValid;
  const serverAdminEnabled = urlValid && secretKeyValid;

  let status: ConfigStatus = 'ok';
  let diagnosticMessage = 'إعدادات Supabase مكتملة وصالحة.';

  if (!clientConfigured) {
    if (missingClient.length > 0 && !presentInvalidUrlCheck && !presentInvalidPubCheck) {
      status = 'missing_env';
      diagnosticMessage = `متغيرات اتصال Supabase غير مكتملة على الخادم. يرجى إضافة: ${missingClient.join(' ، ')}`;
    } else if (presentInvalidUrlCheck && !presentInvalidPubCheck && hasPublishableKey) {
      status = 'invalid_url';
      diagnosticMessage = presentInvalidUrlCheck.reason || 'صيغة SUPABASE_URL غير صالحة.';
    } else if (presentInvalidPubCheck && !presentInvalidUrlCheck && hasUrl) {
      status = 'invalid_publishable_key';
      diagnosticMessage =
        presentInvalidPubCheck.reason || 'صيغة المفتاح العام (Publishable/Anon Key) غير صالحة.';
    } else {
      status = 'invalid_config';
      diagnosticMessage = [
        missingClient.length > 0 ? `متغيرات ناقصة: ${missingClient.join(' ، ')}` : '',
        presentInvalidUrlCheck?.reason || '',
        presentInvalidPubCheck?.reason || '',
      ]
        .filter(Boolean)
        .join(' | ');
    }
  }

  return {
    url,
    publishableKey,
    secretKey,
    hasUrl,
    urlValid,
    hasPublishableKey,
    publishableKeyValid,
    hasSecretKey,
    secretKeyValid,
    clientConfigured,
    enabled: serverAdminEnabled,
    serverAdminEnabled,
    status,
    missingClient,
    missing: missingServer,
    validationErrors,
    diagnosticMessage,
  };
}

let cachedSupabaseAdmin: SupabaseClient | null = null;
let cachedSupabaseAdminSig = '';
let cachedSupabasePublic: SupabaseClient | null = null;
let cachedSupabasePublicSig = '';

export function getSupabaseAdmin(): SupabaseClient | null {
  const cfg = getSupabaseConfig();
  if (!cfg.serverAdminEnabled) return null;
  const sig = `${cfg.url}|${cfg.secretKey}`;
  if (!cachedSupabaseAdmin || cachedSupabaseAdminSig !== sig) {
    cachedSupabaseAdmin = createClient(cfg.url, cfg.secretKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    cachedSupabaseAdminSig = sig;
  }
  return cachedSupabaseAdmin;
}

export function getSupabasePublicServerClient(): SupabaseClient | null {
  const cfg = getSupabaseConfig();
  if (!cfg.clientConfigured) return null;
  const sig = `${cfg.url}|${cfg.publishableKey}`;
  if (!cachedSupabasePublic || cachedSupabasePublicSig !== sig) {
    cachedSupabasePublic = createClient(cfg.url, cfg.publishableKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    cachedSupabasePublicSig = sig;
  }
  return cachedSupabasePublic;
}

export function getBuildMetadata() {
  const commitSha = cleanEnvValue(process.env.VERCEL_GIT_COMMIT_SHA);
  const deploymentId = cleanEnvValue(process.env.VERCEL_DEPLOYMENT_ID);
  const runtime = process.env.VERCEL ? 'vercel-serverless' : 'node-server';
  const version = commitSha
    ? `git-${commitSha.slice(0, 7)}`
    : deploymentId
      ? `deploy-${deploymentId.slice(0, 8)}`
      : '1.0.0-local';
  return {
    runtime,
    version,
    vercelEnv: cleanEnvValue(process.env.VERCEL_ENV) || undefined,
  };
}
