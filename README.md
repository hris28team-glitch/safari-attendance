# نظام الحضور والانصراف الإلكتروني — شركة سفاري لحلول الاعمال (`Safary-Employees`)

نظام ويب آمن لتسجيل حضور وانصراف الموظفين مع توثيق الموقع الجغرافي (GPS) ولوحة تحكم متكاملة للإدارة، مبني بـ **React + Vite + Express/Serverless + Supabase**.

## الروابط الرئيسية
- **صفحة تسجيل حضور الموظفين (Public Attendance URL):** `/attendance`
- **بوابة الدخول ولوحة تحكم الإدارة (Auth & Admin Portal):** `/admin`

## متغيرات البيئة المطلوبة (Environment Variables)
اضبط المتغيرات التالية في بيئة التشغيل المحلية (`.env`) وفي إعدادات مشروع **Vercel -> Settings -> Environment Variables**:

### 1. متغيرات العميل (Browser / Vite — بدون أسرار)
- `VITE_SUPABASE_URL` (رابط مشروع Supabase، مثال: `https://<project-ref>.supabase.co`)
- `VITE_SUPABASE_PUBLISHABLE_KEY` (المفتاح العام القابل للنشر `sb_publishable_...` أو `anon`)

### 2. متغيرات الخادم (Server / Vercel Serverless Functions)
- `SUPABASE_URL` (نفس رابط مشروع Supabase)
- `SUPABASE_PUBLISHABLE_KEY` (أو `SUPABASE_ANON_KEY`)
- `SUPABASE_SECRET_KEY` (أو `SUPABASE_SERVICE_ROLE_KEY`) — **مفتاح سري للخادم فقط لعمليات الحضور العامة، لا تضعه أبداً ببادئة `VITE_` أو `NEXT_PUBLIC_`**

> **ملاحظة:** لا يتطلب تسجيل الحسابات أو تسجيل الدخول أو عمليات لوحة التحكم المحمية بـ RLS وجود `SUPABASE_SECRET_KEY` في المتصفح مطلقاً؛ يُستخدم المفتاح السري فقط على الخادم لعمليات تسجيل الحضور العامة (`/api/supabase/attendance/*`).

## إعداد قاعدة البيانات (Supabase Migrations)
1. نفّذ ملف `supabase/migrations/001_initial_schema.sql` في **SQL Editor** داخل مشروع Supabase.
2. نفّذ ملف `supabase/migrations/002_auth_profiles_and_rls.sql` لإنشاء جدول `user_profiles` ومشغّلات ربط الحسابات وسياسات **Row Level Security (RLS)** المحدّثة.
3. نفّذ ملف `supabase/migrations/003_public_attendance_rpc.sql` لتفعيل دوال تسجيل الحضور العامة الآمنة (`SECURITY DEFINER` RPCs) دون اشتراط وجود `SUPABASE_SECRET_KEY`.
4. تأكد أن حساب المسؤول الأساسي (`hr.kmlco@gmail.com`) مؤكد البريد الإلكتروني في **Authentication -> Users**.

## النشر على Vercel
1. تأكد أن **Framework Preset** هو `Vite`، و**Build Command** هو `npm run build`، و**Output Directory** هو `dist`.
2. يتضمن المشروع ملف `vercel.json` لتوجيه مسارات `/api/*` إلى دالة الخادم `/api/index.ts` وتوجيه جميع مسارات الواجهة (`/attendance` و`/admin`) إلى `index.html`.
3. أضف جميع متغيرات البيئة في **Vercel -> Project Settings -> Environment Variables** (لـ Production و Preview).
4. اضغط **Redeploy** لتطبيق المتغيرات وإعادة بناء حزمة Vite (`VITE_*`).

## الضوابط الأمنية الموثقة
- لا يتم تخزين أو كشف `SUPABASE_SECRET_KEY` في كود الواجهة الأمامية مطلقاً.
- جميع الجداول مفعّل عليها **Row Level Security (RLS)**؛ ولا يُمنح أي مستخدم جديد صلاحية `admin` تلقائياً عند التسجيل (`role = 'employee'` افتراضياً).
- تخضع عمليات لوحة الإدارة وبوابة الموظف لسياسات **RLS** مباشرة عبر رمز جلسة المستخدم (JWT).
- تُوثّق تعديلات الإدارة في سجل تدقيق غير قابل للتعديل (`audit_logs`).
