import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Shield,
  Users,
} from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Card } from '@/src/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/src/components/ui/select';
import { formatCairoDateTime } from '@/src/lib/utils';
import {
  fetchUserProfiles,
  updateUserProfileRole,
} from '@/src/services/attendanceService';
import type { UserProfile, UserRole } from '@/src/types/attendance';

interface UserRolesManagerProps {
  currentUserId: string;
  currentUserRole: UserRole;
  timezone: string;
}

const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: 'مسؤول أعلى (Super Admin)',
  admin: 'مسؤول (Admin)',
  employee: 'موظف (Employee)',
};

export const UserRolesManager: React.FC<UserRolesManagerProps> = ({
  currentUserId,
  currentUserRole,
  timezone,
}) => {
  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const isSuperAdmin = currentUserRole === 'super_admin';

  const loadProfiles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchUserProfiles();
      setProfiles(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل قائمة الحسابات.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  const handleRoleChange = async (target: UserProfile, nextRole: UserRole) => {
    if (target.role === nextRole) return;
    setError(null);
    setSuccess(null);
    setUpdatingId(target.id);
    try {
      const updated = await updateUserProfileRole(target, nextRole);
      setProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setSuccess(`تم تحديث صلاحية "${target.email}" إلى ${ROLE_LABELS[nextRole]}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث الصلاحية.');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
          <span>{success}</span>
        </div>
      )}

      <Card>
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Shield className="h-5 w-5 text-[#0F2744]" />
            <div>
              <h2 className="text-base font-bold text-slate-900">إدارة حسابات المستخدمين والأدوار</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isSuperAdmin
                  ? 'يمكن للمسؤول الأعلى ترقية أو تعديل أدوار الحسابات المسجلة مع حماية PostgreSQL RLS.'
                  : 'عرض الحسابات المسجلة فقط — تعديل الأدوار مقتصر على المسؤول الأعلى (Super Admin).'}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void loadProfiles()}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </Button>
        </div>

        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-[#0F2744]" />
            جاري تحميل الحسابات...
          </div>
        ) : profiles.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <Users className="h-7 w-7 text-slate-300 mx-auto mb-2" />
            لا توجد حسابات مسجلة في Supabase Auth حتى الآن.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600">
                  <th className="py-3.5 px-4 whitespace-nowrap">الاسم</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">البريد الإلكتروني</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">تاريخ التسجيل</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">الصلاحية</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {profiles.map((p) => {
                  const isSelf = p.id === currentUserId;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                        {p.fullName || '—'}
                        {isSelf && (
                          <span className="mr-2 text-[11px] font-medium text-[#0F2744]">(أنت)</span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-xs text-slate-600 whitespace-nowrap" dir="ltr">
                        {p.email}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-xs text-slate-500 whitespace-nowrap">
                        {formatCairoDateTime(p.createdAt, timezone)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {isSuperAdmin && !isSelf ? (
                          <div className="flex items-center gap-2">
                            <Select
                              value={p.role}
                              disabled={updatingId === p.id}
                              onValueChange={(v) => void handleRoleChange(p, v as UserRole)}
                            >
                              <SelectTrigger className="h-9 w-48 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="employee">موظف (Employee)</SelectItem>
                                <SelectItem value="admin">مسؤول (Admin)</SelectItem>
                                <SelectItem value="super_admin">مسؤول أعلى (Super Admin)</SelectItem>
                              </SelectContent>
                            </Select>
                            {updatingId === p.id && (
                              <Loader2 className="h-4 w-4 animate-spin text-[#0F2744]" />
                            )}
                          </div>
                        ) : (
                          <span className="text-xs font-semibold text-slate-700">
                            {ROLE_LABELS[p.role]}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
};
