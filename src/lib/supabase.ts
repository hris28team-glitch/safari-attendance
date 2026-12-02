import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type BackendProvider = 'supabase';

export interface RuntimeBackendConfig {
  configured: boolean;
  provider: BackendProvider;
  supabaseUrl?: string;
  supabasePublishableKey?: string;
  serverAdminEnabled?: boolean;
  missing?: string[];
  error?: string;
}

let cachedConfigPromise: Promise<RuntimeBackendConfig> | null = null;
let cachedSupabaseClient: SupabaseClient | null = null;

function getBuildTimeEnvConfig(): { url: string; publishableKey: string } {
  const url = String(import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const publishableKey = String(
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || ''
  ).trim();
  return { url, publishableKey };
}

export function clearSupabaseConfigCache(): void {
  cachedConfigPromise = null;
}

export async function getRuntimeConfig(): Promise<RuntimeBackendConfig> {
  if (!cachedConfigPromise) {
    cachedConfigPromise = fetch('/api/config', { cache: 'no-store' })
      .then(async (res) => {
        const payload = (await res.json().catch(() => null)) as Partial<RuntimeBackendConfig> | null;
        const buildEnv = getBuildTimeEnvConfig();

        const resolvedUrl = payload?.supabaseUrl || buildEnv.url || '';
        const resolvedPublishableKey =
          payload?.supabasePublishableKey || buildEnv.publishableKey || '';

        if (resolvedUrl && resolvedPublishableKey) {
          return {
            configured: true,
            provider: 'supabase' as const,
            supabaseUrl: resolvedUrl,
            supabasePublishableKey: resolvedPublishableKey,
            serverAdminEnabled: Boolean(payload?.serverAdminEnabled),
          };
        }

        cachedConfigPromise = null;
        const missing =
          payload?.missing && payload.missing.length > 0
            ? payload.missing
            : [
                ...(!resolvedUrl ? ['SUPABASE_URL / VITE_SUPABASE_URL'] : []),
                ...(!resolvedPublishableKey
                  ? ['SUPABASE_PUBLISHABLE_KEY / VITE_SUPABASE_PUBLISHABLE_KEY']
                  : []),
              ];
        return {
          configured: false,
          provider: 'supabase' as const,
          missing,
          error:
            payload?.error ||
            `متغيرات اتصال Supabase غير مكتملة. المتغيرات الناقصة: ${missing.join(' ، ')}`,
        };
      })
      .catch(() => {
        const buildEnv = getBuildTimeEnvConfig();
        if (buildEnv.url && buildEnv.publishableKey) {
          return {
            configured: true,
            provider: 'supabase' as const,
            supabaseUrl: buildEnv.url,
            supabasePublishableKey: buildEnv.publishableKey,
            serverAdminEnabled: false,
          };
        }
        cachedConfigPromise = null;
        return {
          configured: false,
          provider: 'supabase' as const,
          missing: ['SUPABASE_URL / VITE_SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY / VITE_SUPABASE_PUBLISHABLE_KEY'],
          error: 'تعذر الاتصال بخادم التطبيق للحصول على إعدادات Supabase.',
        };
      });
  }
  return cachedConfigPromise;
}

export async function getSupabaseBrowserClient(): Promise<SupabaseClient | null> {
  const cfg = await getRuntimeConfig();
  if (!cfg.configured || !cfg.supabaseUrl || !cfg.supabasePublishableKey) {
    return null;
  }
  if (!cachedSupabaseClient) {
    cachedSupabaseClient = createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return cachedSupabaseClient;
}
