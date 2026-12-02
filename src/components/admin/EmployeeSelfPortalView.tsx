import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldAlert,
  User,
} from 'lucide-react';
import { CompanyLogo } from '@/src/components/CompanyLogo';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent } from '@/src/components/ui/card';
import { formatCairoTime, formatDurationMinutes } from '@/src/lib/utils';
import { fetchEmployeeSelfPortal } from '@/src/services/attendanceService';
import type { AttendanceRecord, Employee, UserProfile } from '@/src/types/attendance';

interface EmployeeSelfPortalViewProps {
  companyName: string;
  timezone: string;
  profile: UserProfile;
  onNavigate: (path: string) => void;
  onSignOut: () => Promise<void>;
}

export const EmployeeSelfPortalView: React.FC<EmployeeSelfPortalViewProps> = ({
  companyName,
  timezone,
  profile,
  onNavigate,
  onSignOut,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);

  const loadSelfData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchEmployeeSelfPortal(profile.id);
      setEmployee(data.employee);
      setRecords(data.records);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات الموظف.');
    } finally {
      setLoading(false);
    }
  }, [profile.id]);

  useEffect(() => {
    void loadSelfData();
  }, [loadSelfData]);

  return (
    <div dir="rtl" className="min-h-screen bg-slate-50 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <CompanyLogo companyName={companyName} size="sm" />
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onNavigate('/attendance')}
            >
              <ArrowRight className="h-4 w-4" />
              تسجيل الحضور والانصراف
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void onSignOut()}
              className="text-red-700 hover:bg-red-50 hover:text-red-800"
            >
              <LogOut className="h-4 w-4" />
              تسجيل الخروج
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 p-4 sm:p-6 space-y-6">
        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <ShieldAlert className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" />
          <div>
            <p className="font-bold">بوابة الموظف (صلاحية قياسية)</p>
            <p className="text-xs text-amber-800 mt-0.5 leading-relaxed">
              حسابك مسجل بصلاحية <strong>موظف</strong>، ولذلك يقتصر العرض هنا على بياناتك وسجلات حضورك فقط وفق سياسات حماية البيانات (RLS).
            </p>
          </div>
        </div>

        <Card>
          <CardContent className="p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#0F2744] text-white">
                <User className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-[#0F2744]">
                  {employee?.fullName || profile.fullName || 'حساب موظف'}
                </h1>
                <p className="text-xs text-slate-500 font-mono-tabular" dir="ltr">
                  {profile.email}
                </p>
                {employee && (
                  <p className="text-xs text-slate-600 mt-0.5">
                    القسم: {employee.department} · الحالة:{' '}
                    <span className={employee.isActive ? 'text-emerald-700 font-semibold' : 'text-red-600 font-semibold'}>
                      {employee.isActive ? 'نشط' : 'معطل'}
                    </span>
                  </p>
                )}
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => void loadSelfData()}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              تحديث السجل
            </Button>
          </CardContent>
        </Card>

        {error && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <Card>
          <div className="p-5 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-[#0F2744]" />
              <h2 className="text-base font-bold text-slate-900">سجل حضوري الأخير</h2>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">{records.length} سجل</span>
          </div>

          {loading ? (
            <div className="p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-[#0F2744]" />
              جاري تحميل سجلاتك...
            </div>
          ) : !employee ? (
            <div className="p-8 text-center text-sm text-slate-600 space-y-2">
              <p className="font-semibold text-slate-800">
                لم يتم ربط هذا البريد الإلكتروني بسجل موظف في قاعدة بيانات الموارد البشرية بعد.
              </p>
              <p className="text-xs text-slate-500">
                تواصل مع مسؤول النظام لإضافة بريدك الإلكتروني ({profile.email}) في قائمة الموظفين.
              </p>
            </div>
          ) : records.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              لا توجد سجلات حضور مسجلة لحسابك حتى الآن.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600">
                    <th className="py-3 px-4">التاريخ</th>
                    <th className="py-3 px-4">وقت الحضور</th>
                    <th className="py-3 px-4">وقت الانصراف</th>
                    <th className="py-3 px-4">ساعات العمل</th>
                    <th className="py-3 px-4">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {records.map((rec) => (
                    <tr key={rec.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono-tabular text-xs text-slate-700">
                        {rec.attendanceDate}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-slate-900">
                        {formatCairoTime(rec.checkIn, timezone)}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-slate-900">
                        {formatCairoTime(rec.checkOut, timezone)}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-xs text-slate-700">
                        {rec.workingMinutes != null
                          ? formatDurationMinutes(rec.workingMinutes)
                          : 'قيد العمل'}
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold">
                        {rec.status === 'completed' ? (
                          <span className="inline-flex items-center gap-1 text-[#0F2744]">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            مكتمل
                          </span>
                        ) : rec.status === 'late' ? (
                          <span className="inline-flex items-center gap-1 text-amber-700">
                            <Clock className="h-3.5 w-3.5" />
                            متأخر
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            حاضر
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </main>
    </div>
  );
};
