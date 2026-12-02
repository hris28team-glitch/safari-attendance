import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  readViteBuildSupabaseConfig,
  type ClientConfigStatus,
} from '@/src/lib/supabaseConfig';

export type BackendProvider = 'supabase';

export interface RuntimeBackendConfig {
  configured: boolean;
  status: ClientConfigStatus;
  provider: BackendProvider;
  supabaseUrl?: string;
  supabasePublishableKey?: string;
  serverAdminEnabled?: boolean;
  missing?: string[];
  validationErrors?: string[];
  error?: string;
}

let cachedConfigPromise: Promise<RuntimeBackendConfig> | null = null;
let cachedSupabaseClient: SupabaseClient | null = null;
let cachedClientSig = '';

export function clearSupabaseConfigCache(): void {
  cachedConfigPromise = null;
}

export async function getRuntimeConfig(): Promise<RuntimeBackendConfig> {
  if (!cachedConfigPromise) {
    cachedConfigPromise = (async (): Promise<RuntimeBackendConfig> => {
      const buildEnv = readViteBuildSupabaseConfig();

      // If valid VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY exist in Vite bundle,
      // client Auth & RLS are immediately usable even if /api/config is unavailable or server secret isn't set.
      if (buildEnv.configured) {
        let serverAdminEnabled = false;
        try {
          const res = await fetch('/api/config', { cache: 'no-store' });
          if (res.ok) {
            const payload = (await res.json().catch(() => null)) as
              | Partial<RuntimeBackendConfig>
              | null;
            serverAdminEnabled = Boolean(payload?.serverAdminEnabled);
          }
        } catch {
          // Non-fatal: client VITE_* config remains valid
        }

        return {
          configured: true,
          status: 'ok',
          provider: 'supabase',
          supabaseUrl: buildEnv.url,
          supabasePublishableKey: buildEnv.publishableKey,
          serverAdminEnabled,
        };
      }

      // If VITE_* variables are present in the build but malformed, report that explicitly
      if (buildEnv.status === 'invalid_url' || buildEnv.status === 'invalid_publishable_key') {
        cachedConfigPromise = null;
        return {
          configured: false,
          status: buildEnv.status,
          provider: 'supabase',
          validationErrors: buildEnv.error ? [buildEnv.error] : undefined,
          error: buildEnv.error,
        };
      }

      // Otherwise fetch runtime public config from /api/config
      try {
        const res = await fetch('/api/config', { cache: 'no-store' });
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          cachedConfigPromise = null;
          return {
            configured: false,
            status: 'network_error',
            provider: 'supabase',
            error:
              'تعذر قراءة إعدادات Supabase من /api/config (استجابة غير صالحة من الخادم أو المسار غير مفعّل).',
          };
        }

        const payload = (await res.json().catch(() => null)) as
          | (Partial<RuntimeBackendConfig> & { status?: ClientConfigStatus })
          | null;

        if (res.ok && payload?.configured && payload.supabaseUrl && payload.supabasePublishableKey) {
          return {
            configured: true,
            status: 'ok',
            provider: 'supabase',
            supabaseUrl: payload.supabaseUrl,
            supabasePublishableKey: payload.supabasePublishableKey,
            serverAdminEnabled: Boolean(payload.serverAdminEnabled),
          };
        }

        cachedConfigPromise = null;
        return {
          configured: false,
          status: payload?.status || 'missing_env',
          provider: 'supabase',
          missing: payload?.missing,
          validationErrors: payload?.validationErrors,
          error:
            payload?.error ||
            'متغيرات اتصال Supabase غير مكتملة أو غير صالحة على الخادم.',
        };
      } catch {
        cachedConfigPromise = null;
        return {
          configured: false,
          status: 'network_error',
          provider: 'supabase',
          missing: ['SUPABASE_URL / VITE_SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY / VITE_SUPABASE_PUBLISHABLE_KEY'],
          error: 'تعذر الاتصال بخادم التطبيق (/api/config) بسبب خطأ في الشبكة.',
        };
      }
    })();
  }
  return cachedConfigPromise;
}

export async function getSupabaseBrowserClient(): Promise<SupabaseClient | null> {
  const cfg = await getRuntimeConfig();
  if (!cfg.configured || !cfg.supabaseUrl || !cfg.supabasePublishableKey) {
    return null;
  }
  const sig = `${cfg.supabaseUrl}|${cfg.supabasePublishableKey}`;
  if (!cachedSupabaseClient || cachedClientSig !== sig) {
    cachedSupabaseClient = createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
    cachedClientSig = sig;
  }
  return cachedSupabaseClient;
}
