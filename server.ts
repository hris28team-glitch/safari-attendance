import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response } from 'express';
import { Client as PgClient } from 'pg';
import {
  checkSupabaseTablesReady,
  createApiApp,
  getSupabaseAdmin,
  getSupabaseConfig,
} from './server/apiRouter.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

function extractSupabaseProjectRef(url: string): string {
  try {
    const host = new URL(url).hostname;
    const match = host.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    return match ? match[1] : '';
  } catch {
    return '';
  }
}

function collectDatabaseConnectionCandidates(projectRef: string): string[] {
  const candidates: string[] = [];
  const rawUrl = (process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || '').trim();
  if (rawUrl && /^postgres(ql)?:\/\//i.test(rawUrl) && !/\[YOUR-/i.test(rawUrl)) {
    candidates.push(rawUrl);
  }
  const dbPassword = (process.env.SUPABASE_DB_PASSWORD || '').trim();
  if (dbPassword && !/\[YOUR-/i.test(dbPassword) && projectRef) {
    const built = `postgresql://postgres:${encodeURIComponent(dbPassword)}@db.${projectRef}.supabase.co:5432/postgres`;
    if (!candidates.includes(built)) {
      candidates.push(built);
    }
  }
  return candidates;
}

function sanitizeErrorMessage(msg: string): string {
  return msg.replace(/postgres(ql)?:\/\/[^@\s]+@/gi, 'postgresql://***@').slice(0, 240);
}

async function runSqlOnSupabase(sql: string, cfgUrl: string): Promise<{ ok: boolean; errors: string[] }> {
  const projectRef = extractSupabaseProjectRef(cfgUrl);
  const errors: string[] = [];

  const accessToken = (process.env.SUPABASE_ACCESS_TOKEN || '').trim();
  if (accessToken && projectRef) {
    try {
      const resp = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query: `${sql}\nNOTIFY pgrst, 'reload schema';` }),
        signal: AbortSignal.timeout(20_000),
      });
      if (resp.ok) {
        return { ok: true, errors };
      }
      const errText = await resp.text().catch(() => '');
      errors.push(`Management API ${resp.status}: ${errText.slice(0, 140)}`);
    } catch (err) {
      errors.push(
        `Management API: ${sanitizeErrorMessage(err instanceof Error ? err.message : 'failed')}`
      );
    }
  }

  const dbCandidates = collectDatabaseConnectionCandidates(projectRef);
  for (const connStr of dbCandidates) {
    const pgClient = new PgClient({
      connectionString: connStr,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 15_000,
      query_timeout: 30_000,
    });
    try {
      await pgClient.connect();
      await pgClient.query(sql);
      await pgClient.query("NOTIFY pgrst, 'reload schema';");
      return { ok: true, errors };
    } catch (err) {
      errors.push(
        `PostgreSQL: ${sanitizeErrorMessage(err instanceof Error ? err.message : 'failed')}`
      );
    } finally {
      await pgClient.end().catch(() => {});
    }
  }

  return { ok: false, errors };
}

const ADMINS_RLS_PATCH_SQL = `
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admins a
    WHERE (a.auth_user_id IS NOT NULL AND a.auth_user_id = auth.uid())
       OR (
         auth.jwt() ->> 'email' IS NOT NULL
         AND COALESCE(
           (auth.jwt() ->> 'email_verified')::BOOLEAN,
           (auth.jwt() -> 'user_metadata' ->> 'email_verified')::BOOLEAN,
           false
         ) = true
         AND lower(trim(a.email)) = lower(trim(auth.jwt() ->> 'email'))
       )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admins a
    WHERE a.role = 'super_admin'
      AND (
        (a.auth_user_id IS NOT NULL AND a.auth_user_id = auth.uid())
        OR (
          auth.jwt() ->> 'email' IS NOT NULL
          AND COALESCE(
            (auth.jwt() ->> 'email_verified')::BOOLEAN,
            (auth.jwt() -> 'user_metadata' ->> 'email_verified')::BOOLEAN,
            false
          ) = true
          AND lower(trim(a.email)) = lower(trim(auth.jwt() ->> 'email'))
        )
      )
  );
$$;

DROP POLICY IF EXISTS "Super admins can manage admins" ON public.admins;
CREATE POLICY "Super admins can manage admins"
  ON public.admins
  FOR ALL
  TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated, service_role;
`;

async function ensureSupabaseSchema(): Promise<{
  tablesReady: boolean;
  migrated: boolean;
  migrationError?: string;
}> {
  const cfg = getSupabaseConfig();
  const sb = getSupabaseAdmin();
  if (!cfg.enabled || !sb) {
    if (cfg.missing.length > 0) {
      console.warn('Supabase env vars missing:', cfg.missing.join(', '));
    }
    return { tablesReady: false, migrated: false };
  }

  const alreadyReady = await checkSupabaseTablesReady(sb);
  if (!alreadyReady.ready) {
    const migrationPath = path.resolve(__dirname, 'supabase', 'migrations', '001_initial_schema.sql');
    if (!fs.existsSync(migrationPath)) {
      return { tablesReady: false, migrated: false, migrationError: 'Migration file not found.' };
    }
    const sql = fs.readFileSync(migrationPath, 'utf8');
    const result = await runSqlOnSupabase(sql, cfg.url);
    if (!result.ok) {
      return {
        tablesReady: false,
        migrated: false,
        migrationError: result.errors.length > 0 ? result.errors.join(' | ') : undefined,
      };
    }
  }

  // Ensure migration 002 (user_profiles, employee linking & non-recursive RLS) is applied
  const { error: profilesErr } = await sb.from('user_profiles').select('id').limit(1);
  if (profilesErr) {
    const mig2Path = path.resolve(__dirname, 'supabase', 'migrations', '002_auth_profiles_and_rls.sql');
    if (fs.existsSync(mig2Path)) {
      const sql2 = fs.readFileSync(mig2Path, 'utf8');
      const res2 = await runSqlOnSupabase(sql2, cfg.url);
      if (!res2.ok) {
        return {
          tablesReady: true,
          migrated: false,
          migrationError: res2.errors.length > 0 ? res2.errors.join(' | ') : undefined,
        };
      }
      await new Promise((r) => setTimeout(r, 400));
      return { tablesReady: true, migrated: true };
    }
  } else {
    const projectRef = extractSupabaseProjectRef(cfg.url);
    if ((process.env.SUPABASE_ACCESS_TOKEN || '').trim() || collectDatabaseConnectionCandidates(projectRef).length > 0) {
      await runSqlOnSupabase(ADMINS_RLS_PATCH_SQL, cfg.url).catch(() => {});
    }
  }

  // Ensure migration 003 (public attendance SECURITY DEFINER RPCs) is applied
  const { error: rpcErr } = await sb.rpc('public_get_attendance_settings');
  if (rpcErr) {
    const mig3Path = path.resolve(__dirname, 'supabase', 'migrations', '003_public_attendance_rpc.sql');
    if (fs.existsSync(mig3Path)) {
      const sql3 = fs.readFileSync(mig3Path, 'utf8');
      const res3 = await runSqlOnSupabase(sql3, cfg.url);
      if (!res3.ok) {
        return {
          tablesReady: true,
          migrated: false,
          migrationError: res3.errors.length > 0 ? res3.errors.join(' | ') : undefined,
        };
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  const readyFinal = await checkSupabaseTablesReady(sb);
  return { tablesReady: readyFinal.ready, migrated: !alreadyReady.ready, migrationError: readyFinal.error };
}

async function startServer() {
  const schemaStatus = await ensureSupabaseSchema();
  if (schemaStatus.migrated) {
    console.log('Supabase schema migrated successfully.');
  } else if (schemaStatus.migrationError) {
    console.warn('Supabase auto-migration error:', schemaStatus.migrationError);
  }

  const app = createApiApp({
    getExtraHealth: () => {
      const cfg = getSupabaseConfig();
      const projectRef = extractSupabaseProjectRef(cfg.url);
      const secretKeyFormat = cfg.secretKey.startsWith('sb_secret_')
        ? 'sb_secret'
        : cfg.secretKey.startsWith('sb_publishable_')
          ? 'sb_publishable_mismatch'
          : cfg.secretKey.split('.').length === 3
            ? 'jwt'
            : 'unknown';
      return {
        secretKeyFormat,
        hasAccessToken: Boolean((process.env.SUPABASE_ACCESS_TOKEN || '').trim()),
        hasDatabaseUrl: collectDatabaseConnectionCandidates(projectRef).length > 0,
        hasDatabasePassword: Boolean(
          (process.env.SUPABASE_DB_PASSWORD || '').trim() &&
            !/\[YOUR-/i.test((process.env.SUPABASE_DB_PASSWORD || '').trim())
        ),
        migrationError: schemaStatus.migrationError,
      };
    },
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build artifacts not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Safari Attendance server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
