-- ============================================================================
-- Migration 003: Hardened SECURITY DEFINER RPCs for Public Attendance Kiosk
-- Allows /attendance lookup, settings read, and check-in/out without
-- requiring SUPABASE_SECRET_KEY or opening anonymous table SELECT/INSERT/UPDATE.
-- Idempotent & non-destructive.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.public_get_attendance_settings()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.attendance_settings%ROWTYPE;
BEGIN
  SELECT * INTO v_row
  FROM public.attendance_settings
  WHERE id = 'default'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'company_name', 'شركة سفاري لحلول الاعمال',
      'work_start_time', '09:00',
      'work_end_time', '17:00',
      'grace_period_minutes', 15,
      'timezone', 'Africa/Cairo',
      'require_location', true,
      'max_accuracy_meters', 500
    );
  END IF;

  RETURN jsonb_build_object(
    'company_name', v_row.company_name,
    'work_start_time', v_row.work_start_time,
    'work_end_time', v_row.work_end_time,
    'grace_period_minutes', v_row.grace_period_minutes,
    'timezone', v_row.timezone,
    'require_location', v_row.require_location,
    'max_accuracy_meters', v_row.max_accuracy_meters
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.public_lookup_employee_attendance(p_email TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT;
  v_emp RECORD;
  v_att public.attendance%ROWTYPE;
  v_tz TEXT := 'Africa/Cairo';
  v_today DATE;
BEGIN
  v_email := lower(trim(COALESCE(p_email, '')));
  IF v_email = '' OR length(v_email) > 254 OR v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status_code', 400,
      'error', 'يرجى إدخال بريد إلكتروني صحيح.'
    );
  END IF;

  SELECT COALESCE(NULLIF(trim(timezone), ''), 'Africa/Cairo')
    INTO v_tz
  FROM public.attendance_settings
  WHERE id = 'default'
  LIMIT 1;

  v_today := (now() AT TIME ZONE COALESCE(v_tz, 'Africa/Cairo'))::DATE;

  SELECT id, full_name, is_active
    INTO v_emp
  FROM public.employees
  WHERE lower(trim(email)) = v_email
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'found', false,
      'active', false
    );
  END IF;

  IF NOT v_emp.is_active THEN
    RETURN jsonb_build_object(
      'ok', true,
      'found', true,
      'active', false,
      'display_name', v_emp.full_name
    );
  END IF;

  SELECT *
    INTO v_att
  FROM public.attendance
  WHERE employee_id = v_emp.id
    AND attendance_date = v_today
  LIMIT 1;

  RETURN jsonb_build_object(
    'ok', true,
    'found', true,
    'active', true,
    'employee_id', v_emp.id,
    'display_name', v_emp.full_name,
    'today_record', CASE WHEN FOUND THEN to_jsonb(v_att) ELSE NULL END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.public_submit_employee_attendance(
  p_email TEXT,
  p_action TEXT,
  p_latitude DOUBLE PRECISION DEFAULT NULL,
  p_longitude DOUBLE PRECISION DEFAULT NULL,
  p_accuracy DOUBLE PRECISION DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email TEXT;
  v_emp RECORD;
  v_settings public.attendance_settings%ROWTYPE;
  v_has_settings BOOLEAN := false;
  v_require_location BOOLEAN := true;
  v_max_accuracy INT := 500;
  v_work_start TEXT := '09:00';
  v_grace_minutes INT := 15;
  v_tz TEXT := 'Africa/Cairo';
  v_now TIMESTAMPTZ := now();
  v_local TIMESTAMP;
  v_today DATE;
  v_minutes_now INT;
  v_start_parts TEXT[];
  v_start_minutes INT := 540;
  v_status TEXT;
  v_existing public.attendance%ROWTYPE;
  v_has_existing BOOLEAN := false;
  v_result public.attendance%ROWTYPE;
  v_working_minutes INT;
BEGIN
  v_email := lower(trim(COALESCE(p_email, '')));
  IF v_email = '' OR length(v_email) > 254 OR v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status_code', 400,
      'error', 'يرجى إدخال بريد إلكتروني صحيح.'
    );
  END IF;

  IF p_action NOT IN ('checkin', 'checkout') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status_code', 400,
      'error', 'نوع العملية غير صحيح.'
    );
  END IF;

  IF p_latitude IS NOT NULL OR p_longitude IS NOT NULL OR p_accuracy IS NOT NULL THEN
    IF p_latitude IS NULL OR p_longitude IS NULL OR p_accuracy IS NULL THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status_code', 400,
        'error', 'إحداثيات الموقع الجغرافي غير مكتملة.'
      );
    END IF;
    IF p_latitude < -90 OR p_latitude > 90 OR p_longitude < -180 OR p_longitude > 180 THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status_code', 400,
        'error', 'إحداثيات خطوط الطول أو العرض خارج النطاق الصحيح.'
      );
    END IF;
    IF p_accuracy < 0 OR p_accuracy > 50000 THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status_code', 400,
        'error', 'قيمة دقة الموقع الجغرافي غير مقبولة.'
      );
    END IF;
  END IF;

  SELECT * INTO v_settings
  FROM public.attendance_settings
  WHERE id = 'default'
  LIMIT 1;
  v_has_settings := FOUND;

  IF v_has_settings THEN
    v_require_location := COALESCE(v_settings.require_location, true);
    v_max_accuracy := COALESCE(v_settings.max_accuracy_meters, 500);
    v_work_start := COALESCE(NULLIF(trim(v_settings.work_start_time), ''), '09:00');
    v_grace_minutes := COALESCE(v_settings.grace_period_minutes, 15);
    v_tz := COALESCE(NULLIF(trim(v_settings.timezone), ''), 'Africa/Cairo');
  END IF;

  IF v_require_location AND p_latitude IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status_code', 400,
      'error', 'يجب السماح بالوصول إلى الموقع الجغرافي (GPS) لتسجيل الحضور والانصراف.'
    );
  END IF;

  IF v_require_location AND p_accuracy IS NOT NULL AND p_accuracy > v_max_accuracy THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status_code', 400,
      'error', format('دقة تحديد الموقع الحالية (%s متر) أقل من الحد المطلوب (%s متر).', round(p_accuracy)::INT, v_max_accuracy)
    );
  END IF;

  SELECT id, full_name, is_active
    INTO v_emp
  FROM public.employees
  WHERE lower(trim(email)) = v_email
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status_code', 404,
      'error', 'البريد الإلكتروني غير مسجل في قاعدة بيانات الموظفين.'
    );
  END IF;

  IF NOT v_emp.is_active THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status_code', 403,
      'error', 'حساب هذا الموظف غير نشط حالياً.'
    );
  END IF;

  v_local := v_now AT TIME ZONE v_tz;
  v_today := v_local::DATE;
  v_minutes_now := (EXTRACT(HOUR FROM v_local)::INT * 60) + EXTRACT(MINUTE FROM v_local)::INT;

  SELECT *
    INTO v_existing
  FROM public.attendance
  WHERE employee_id = v_emp.id
    AND attendance_date = v_today
  LIMIT 1;
  v_has_existing := FOUND;

  IF p_action = 'checkin' THEN
    IF v_has_existing THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status_code', 409,
        'error', 'تم تسجيل حضورك مسبقاً لهذا اليوم.'
      );
    END IF;

    IF v_work_start ~ '^([01]\d|2[0-3]):[0-5]\d$' THEN
      v_start_parts := string_to_array(v_work_start, ':');
      v_start_minutes := (v_start_parts[1]::INT * 60) + v_start_parts[2]::INT;
    END IF;

    v_status := CASE
      WHEN v_minutes_now > (v_start_minutes + v_grace_minutes) THEN 'late'
      ELSE 'present'
    END;

    INSERT INTO public.attendance (
      employee_id,
      attendance_date,
      check_in,
      check_in_latitude,
      check_in_longitude,
      check_in_accuracy,
      status
    )
    VALUES (
      v_emp.id,
      v_today,
      v_now,
      p_latitude,
      p_longitude,
      p_accuracy,
      v_status
    )
    RETURNING * INTO v_result;

    RETURN jsonb_build_object(
      'ok', true,
      'employee_name', v_emp.full_name,
      'record', to_jsonb(v_result)
    );
  ELSE
    IF NOT v_has_existing THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status_code', 400,
        'error', 'لم يتم تسجيل الحضور اليوم بعد.'
      );
    END IF;

    IF v_existing.check_out IS NOT NULL THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status_code', 409,
        'error', 'تم تسجيل الانصراف مسبقاً لهذا اليوم.'
      );
    END IF;

    v_working_minutes := GREATEST(
      0,
      LEAST(1440, round(EXTRACT(EPOCH FROM (v_now - v_existing.check_in)) / 60.0)::INT)
    );

    UPDATE public.attendance
    SET
      check_out = v_now,
      check_out_latitude = p_latitude,
      check_out_longitude = p_longitude,
      check_out_accuracy = p_accuracy,
      working_minutes = v_working_minutes,
      status = 'completed'
    WHERE id = v_existing.id
    RETURNING * INTO v_result;

    RETURN jsonb_build_object(
      'ok', true,
      'employee_name', v_emp.full_name,
      'record', to_jsonb(v_result)
    );
  END IF;
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status_code', 409,
      'error', 'تم تسجيل حضورك مسبقاً لهذا اليوم.'
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.public_get_attendance_settings() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.public_lookup_employee_attendance(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.public_submit_employee_attendance(TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) TO anon, authenticated, service_role;
