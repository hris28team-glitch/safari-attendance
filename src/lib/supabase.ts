import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type BackendProvider = 'supabase';

export interface RuntimeBackendConfig {
  configured: boolean;
  provider: BackendProvider;
  supabaseUrl?: string;
  supabasePublishableKey?: string;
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

export async function getRuntimeConfig(): Promise<RuntimeBackendConfig> {
  if (!cachedConfigPromise) {
    cachedConfigPromise = fetch('/api/config', { cache: 'no-store' })
      .then(async (res) => {
        const payload = (await res.json().catch(() => null)) as Partial<RuntimeBackendConfig> | null;
        if (res.ok && payload?.supabaseUrl && payload?.supabasePublishableKey) {
          return {
            configured: true,
            provider: 'supabase' as const,
            supabaseUrl: payload.supabaseUrl,
            supabasePublishableKey: payload.supabasePublishableKey,
          };
        }

        const buildEnv = getBuildTimeEnvConfig();
        cachedConfigPromise = null;
        return {
          configured: false,
          provider: 'supabase' as const,
          supabaseUrl: payload?.supabaseUrl || buildEnv.url || undefined,
          supabasePublishableKey: payload?.supabasePublishableKey || buildEnv.publishableKey || undefined,
          missing: payload?.missing,
          error: payload?.error || 'متغيرات اتصال Supabase غير مكتملة على الخادم.',
        };
      })
      .catch(() => {
        cachedConfigPromise = null;
        return {
          configured: false,
          provider: 'supabase' as const,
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
      },
    });
  }
  return cachedSupabaseClient;
}
