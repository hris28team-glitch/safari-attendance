export type ClientConfigStatus =
  | 'ok'
  | 'missing_env'
  | 'invalid_url'
  | 'invalid_publishable_key'
  | 'network_error'
  | 'invalid_config';

const PLACEHOLDER_RE =
  /(\[YOUR-|your[-_]?project|your[-_]?(anon|publishable|secret|service)|<project|<supabase|^MY_|^undefined$|^null$)/i;

function cleanValue(raw?: string): string {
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
    const json = atob(padded);
    const parsed = JSON.parse(json) as { role?: unknown };
    return typeof parsed.role === 'string' ? parsed.role : null;
  } catch {
    return null;
  }
}

export function validateClientSupabaseUrl(raw?: string): {
  present: boolean;
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const cleaned = cleanValue(raw)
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
      reason: 'قيمة VITE_SUPABASE_URL تحتوي على رابط قاعدة بيانات بدلاً من رابط HTTP/HTTPS.',
    };
  }
  if (PLACEHOLDER_RE.test(cleaned) || /\s/.test(cleaned)) {
    return {
      present: true,
      valid: false,
      normalized: '',
      reason: 'قيمة VITE_SUPABASE_URL غير صالحة أو تجريبية.',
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
        reason: 'اسم النطاق في VITE_SUPABASE_URL غير صالح.',
      };
    }
    return { present: true, valid: true, normalized: parsed.origin };
  } catch {
    return {
      present: true,
      valid: false,
      normalized: '',
      reason: 'صيغة VITE_SUPABASE_URL غير صالحة.',
    };
  }
}

export function validateClientPublishableKey(raw?: string): {
  present: boolean;
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const cleaned = cleanValue(raw);
  if (!cleaned) {
    return { present: false, valid: false, normalized: '' };
  }
  if (/\s/.test(cleaned) || PLACEHOLDER_RE.test(cleaned)) {
    return {
      present: true,
      valid: false,
      normalized: '',
      reason: 'قيمة المفتاح العام (VITE_SUPABASE_PUBLISHABLE_KEY) غير صالحة.',
    };
  }
  if (cleaned.startsWith('sb_secret_')) {
    return {
      present: true,
      valid: false,
      normalized: '',
      reason: 'ممنوع وضع المفتاح السري (sb_secret_) في المتصفح؛ استخدم Publishable أو Anon Key فقط.',
    };
  }
  if (cleaned.startsWith('sb_publishable_')) {
    if (!/^sb_publishable_[A-Za-z0-9._-]{8,}$/.test(cleaned)) {
      return {
        present: true,
        valid: false,
        normalized: '',
        reason: 'صيغة مفتاح sb_publishable في الواجهة غير صالحة.',
      };
    }
    return { present: true, valid: true, normalized: cleaned };
  }
  const jwtParts = cleaned.split('.');
  if (jwtParts.length === 3 && cleaned.length >= 40 && jwtParts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) {
    if (decodeJwtRoleUnsafe(cleaned) === 'service_role') {
      return {
        present: true,
        valid: false,
        normalized: '',
        reason: 'ممنوع وضع service_role key في المتصفح؛ استخدم Publishable أو Anon Key فقط.',
      };
    }
    return { present: true, valid: true, normalized: cleaned };
  }
  return {
    present: true,
    valid: false,
    normalized: '',
    reason: 'صيغة المفتاح العام (VITE_SUPABASE_PUBLISHABLE_KEY) غير صالحة.',
  };
}

export function readViteBuildSupabaseConfig(): {
  configured: boolean;
  status: ClientConfigStatus;
  url: string;
  publishableKey: string;
  hasUrl: boolean;
  hasPublishableKey: boolean;
  error?: string;
} {
  const rawUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const rawKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined;

  const urlCheck = validateClientSupabaseUrl(rawUrl);
  const keyCheck = validateClientPublishableKey(rawKey);

  if (urlCheck.valid && keyCheck.valid) {
    return {
      configured: true,
      status: 'ok',
      url: urlCheck.normalized,
      publishableKey: keyCheck.normalized,
      hasUrl: true,
      hasPublishableKey: true,
    };
  }

  let status: ClientConfigStatus = 'missing_env';
  let error: string | undefined;
  if (urlCheck.present && !urlCheck.valid) {
    status = 'invalid_url';
    error = urlCheck.reason;
  } else if (keyCheck.present && !keyCheck.valid) {
    status = 'invalid_publishable_key';
    error = keyCheck.reason;
  }

  return {
    configured: false,
    status,
    url: urlCheck.normalized,
    publishableKey: keyCheck.normalized,
    hasUrl: urlCheck.present,
    hasPublishableKey: keyCheck.present,
    error,
  };
}
