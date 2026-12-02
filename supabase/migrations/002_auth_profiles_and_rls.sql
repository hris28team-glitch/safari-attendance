-- ============================================================================
-- Migration 002: Supabase Auth User Profiles, Employee Linking & Hardened RLS
-- Idempotent & non-destructive (preserves all existing data)
-- ============================================================================

-- 1. Link employees optionally to Supabase Auth user accounts
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL;

-- 2. User Profiles & Roles Table (Single source of truth for Auth user roles)
CREATE TABLE IF NOT EXISTS public.user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'employee' CHECK (role IN ('super_admin', 'admin', 'employee')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_profiles_email_lower
  ON public.user_profiles (lower(trim(email)));

CREATE INDEX IF NOT EXISTS idx_user_profiles_role
  ON public.user_profiles (role);

DROP TRIGGER IF EXISTS trg_user_profiles_updated_at ON public.user_profiles;
CREATE TRIGGER trg_user_profiles_updated_at
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Security-definer helper functions (Zero RLS infinite recursion)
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
  )
  OR EXISTS (
    SELECT 1
    FROM public.user_profiles up
    WHERE up.id = auth.uid()
      AND up.role IN ('admin', 'super_admin')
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
  )
  OR EXISTS (
    SELECT 1
    FROM public.user_profiles up
    WHERE up.id = auth.uid()
      AND up.role = 'super_admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.get_my_profile_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.user_profiles WHERE id = auth.uid() LIMIT 1;
$$;

-- 4. Automatic Profile Creation & Verified Email Linking on Auth Signup / Confirmation
CREATE OR REPLACE FUNCTION public.handle_auth_user_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT;
  v_name TEXT;
  v_admin_role TEXT;
BEGIN
  v_email := lower(trim(COALESCE(NEW.email, '')));
  v_name := trim(COALESCE(NEW.raw_user_meta_data ->> 'full_name', ''));

  IF NEW.email_confirmed_at IS NOT NULL THEN
    SELECT a.role INTO v_admin_role
    FROM public.admins a
    WHERE a.auth_user_id = NEW.id
       OR lower(trim(a.email)) = v_email
    LIMIT 1;
  END IF;

  INSERT INTO public.user_profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    v_email,
    v_name,
    COALESCE(v_admin_role, 'employee')
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = CASE
      WHEN char_length(trim(public.user_profiles.full_name)) = 0 THEN EXCLUDED.full_name
      ELSE public.user_profiles.full_name
    END;

  IF NEW.email_confirmed_at IS NOT NULL THEN
    UPDATE public.admins
    SET auth_user_id = NEW.id
    WHERE lower(trim(email)) = v_email
      AND auth_user_id IS NULL;

    UPDATE public.employees
    SET auth_user_id = NEW.id
    WHERE lower(trim(email)) = v_email
      AND auth_user_id IS NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auth_user_created ON auth.users;
CREATE TRIGGER trg_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_auth_user_sync();

DROP TRIGGER IF EXISTS trg_auth_user_confirmed ON auth.users;
CREATE TRIGGER trg_auth_user_confirmed
  AFTER UPDATE OF email_confirmed_at, email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_auth_user_sync();

-- 5. Backfill profiles for existing confirmed/unconfirmed Auth users
INSERT INTO public.user_profiles (id, email, full_name, role)
SELECT
  u.id,
  lower(trim(COALESCE(u.email, ''))),
  trim(COALESCE(u.raw_user_meta_data ->> 'full_name', '')),
  COALESCE(
    (
      SELECT a.role
      FROM public.admins a
      WHERE a.auth_user_id = u.id
         OR (u.email_confirmed_at IS NOT NULL AND lower(trim(a.email)) = lower(trim(u.email)))
      LIMIT 1
    ),
    'employee'
  )
FROM auth.users u
ON CONFLICT (id) DO NOTHING;

-- 6. Hardened RLS Policies
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own profile" ON public.user_profiles;
CREATE POLICY "Users can view own profile"
  ON public.user_profiles
  FOR SELECT
  TO authenticated
  USING (auth.uid() = id OR public.is_admin());

DROP POLICY IF EXISTS "Users can insert own employee profile" ON public.user_profiles;
CREATE POLICY "Users can insert own employee profile"
  ON public.user_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = id AND role = 'employee');

DROP POLICY IF EXISTS "Users can update own profile name" ON public.user_profiles;
CREATE POLICY "Users can update own profile name"
  ON public.user_profiles
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (
    auth.uid() = id
    AND role = COALESCE(public.get_my_profile_role(), 'employee')
  );

DROP POLICY IF EXISTS "Super admins can manage all profiles" ON public.user_profiles;
CREATE POLICY "Super admins can manage all profiles"
  ON public.user_profiles
  FOR ALL
  TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- Employees self-read policy (own row only) alongside admin full access
DROP POLICY IF EXISTS "Employees can read own employee record" ON public.employees;
CREATE POLICY "Employees can read own employee record"
  ON public.employees
  FOR SELECT
  TO authenticated
  USING (auth_user_id = auth.uid());

-- Attendance self-read policy (own records only) alongside admin full access
DROP POLICY IF EXISTS "Employees can read own attendance" ON public.attendance;
CREATE POLICY "Employees can read own attendance"
  ON public.attendance
  FOR SELECT
  TO authenticated
  USING (
    employee_id IN (
      SELECT e.id FROM public.employees e WHERE e.auth_user_id = auth.uid()
    )
  );

-- Authenticated users can read work schedule settings (never anonymous)
DROP POLICY IF EXISTS "Authenticated users can read settings" ON public.attendance_settings;
CREATE POLICY "Authenticated users can read settings"
  ON public.attendance_settings
  FOR SELECT
  TO authenticated
  USING (true);

-- Ensure admins table uses non-recursive super_admin policy
DROP POLICY IF EXISTS "Super admins can manage admins" ON public.admins;
CREATE POLICY "Super admins can manage admins"
  ON public.admins
  FOR ALL
  TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 7. Explicit Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_profiles TO authenticated;
GRANT ALL PRIVILEGES ON public.user_profiles TO postgres, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_profile_role() TO authenticated, service_role;
