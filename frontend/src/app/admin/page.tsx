// frontend/src/app/admin/page.tsx
'use client';

import React, { useState, useEffect } from 'react';
import {
  ShieldCheck, UserPlus, CheckCircle2, Save, RefreshCw,
  Stethoscope, Receipt, Wrench, Users, Plus, Clock, AlertTriangle, Trash2, Wallet, FileSpreadsheet
} from 'lucide-react';
import PermissionGuard from '@/components/PermissionGuard';
import BillingCorrectionModal from '@/components/BillingCorrectionModal';
import CashStatementModal from '@/components/CashStatementModal';
import {
  getAdminUsers, createAdminUser, updateUserPermissions,
  getDoctors, addDoctor, updateDoctor, getBillingOverview, getAllShifts,
  getShiftSchedules, saveShiftSchedule, deleteShiftSchedule,
  getShiftTransactions, resolveShiftAudit
} from '@/lib/api';
import { StaffUser, PermissionKey, Doctor, Invoice, ShiftSession, ShiftSchedule, CashLedgerEntry } from '@/lib/types';
import { useAuth } from '@/context/AuthContext';

const HOURS_12 = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
const MINUTES_STEP = ['00', '15', '30', '45'];

function parseTime12(val: string): { hour: string; minute: string; period: 'AM' | 'PM' } {
  const m = val.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return { hour: '08', minute: '00', period: 'AM' };
  return {
    hour: m[1].padStart(2, '0'),
    minute: MINUTES_STEP.includes(m[2]) ? m[2] : '00',
    period: m[3].toUpperCase() === 'PM' ? 'PM' : 'AM',
  };
}

function formatTime12(hour: string, minute: string, period: 'AM' | 'PM'): string {
  return `${hour}:${minute} ${period}`;
}

export default function AdminAccessPage() {
  const { user: currentUser, refreshUser } = useAuth();
  const [adminTab, setAdminTab] = useState<'staff' | 'doctors' | 'billing' | 'shifts'>('staff');

  const [users, setUsers] = useState<StaffUser[]>([]);
  const [availablePerms, setAvailablePerms] = useState<{ key: PermissionKey; label: string }[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [shifts, setShifts] = useState<ShiftSession[]>([]);
  const [shiftSchedules, setShiftSchedules] = useState<ShiftSchedule[]>([]);
  const [newSched, setNewSched] = useState({
    shift_name: '',
    start_time: '09:00 AM',
    end_time: '05:00 PM',
  });
  const [shiftStats, setShiftStats] = useState({ total_shifts: 0, flagged_shifts: 0, overtime_shifts: 0, total_shortage: 0 });

  // Shift Audit Ledger & Resolve Modals
  const [inspectingShift, setInspectingShift] = useState<ShiftSession | null>(null);
  const [inspectTx, setInspectTx] = useState<CashLedgerEntry[]>([]);
  const [loadingInspect, setLoadingInspect] = useState(false);
  const [resolvingShift, setResolvingShift] = useState<ShiftSession | null>(null);
  const [resolveForm, setResolveForm] = useState({
    audit_action: 'Recovered in Cash',
    audit_notes: '',
  });
  const [savingResolve, setSavingResolve] = useState(false);
  const [isStatementOpen, setIsStatementOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savingUserId, setSavingUserId] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Add Staff Modal
  const [isAddStaffOpen, setIsAddStaffOpen] = useState(false);
  const [newUser, setNewUser] = useState({
    username: '',
    password: 'password123',
    full_name: '',
    role: 'Staff',
    department: 'General OPD',
    email: '',
    phone: '',
    shift: 'Morning (08:00 AM - 04:00 PM)',
    salary: 3500,
    permissions: ['reception'] as PermissionKey[],
  });

  // Add Doctor Modal
  const [isAddDoctorOpen, setIsAddDoctorOpen] = useState(false);
  const [newDoc, setNewDoc] = useState({
    name: '',
    specialty: '',
    consultation_fee: 65,
    room_no: 'Room 104',
    create_login: true,
    username: '',
    password: 'password123',
    email: '',
    phone: '',
    salary: 12000,
  });

  // Edit Doctor Modal
  const [editingDoc, setEditingDoc] = useState<Doctor | null>(null);

  // Billing Correction Modal
  const [correctingInvoice, setCorrectingInvoice] = useState<Invoice | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const fetchAllAdminData = async () => {
    try {
      const [uRes, dRes, bRes, sRes, schedRes] = await Promise.all([
        getAdminUsers(),
        getDoctors(),
        getBillingOverview(),
        getAllShifts(),
        getShiftSchedules(),
      ]);
      setUsers(uRes.users || []);
      setAvailablePerms(uRes.available_permissions || []);
      setDoctors(dRes.doctors || []);
      setInvoices(bRes.invoices || []);
      setShifts(sRes.shifts || []);
      setShiftSchedules(schedRes.schedules || []);
      if (sRes.stats) setShiftStats(sRes.stats);
    } catch (e) {
      console.error('Error loading admin data:', e);
    }
  };

  const handleSaveSchedule = async (sched: ShiftSchedule) => {
    try {
      const res = await saveShiftSchedule({
        id: sched.id,
        shift_name: sched.shift_name,
        start_time: sched.start_time,
        end_time: sched.end_time,
      });
      showToast(res.message);
      fetchAllAdminData();
    } catch (e: any) {
      alert(e.message || 'Failed to save shift schedule');
    }
  };

  const handleAddSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSched.shift_name.trim()) return;
    try {
      const res = await saveShiftSchedule(newSched);
      setNewSched({ shift_name: '', start_time: '09:00 AM', end_time: '05:00 PM' });
      showToast(res.message);
      fetchAllAdminData();
    } catch (e: any) {
      alert(e.message || 'Failed to add shift schedule');
    }
  };

  const handleDeleteSchedule = async (id: number) => {
    if (!confirm('Remove this custom shift schedule?')) return;
    try {
      await deleteShiftSchedule(id);
      showToast('Shift schedule removed');
      fetchAllAdminData();
    } catch (e: any) {
      alert(e.message || 'Failed to delete schedule');
    }
  };

  const openInspectShift = async (shift: ShiftSession) => {
    setInspectingShift(shift);
    setInspectTx([]);
    setLoadingInspect(true);
    try {
      const res = await getShiftTransactions(shift.id);
      setInspectingShift(res.shift);
      setInspectTx(res.transactions || []);
    } catch (e: any) {
      alert(e.message || 'Failed to load shift transactions');
    } finally {
      setLoadingInspect(false);
    }
  };

  const openResolveModal = (shift: ShiftSession) => {
    const closeDiff = shift.discrepancy !== null && shift.discrepancy !== undefined ? Number(shift.discrepancy) : 0;
    const handoverDiff = shift.handover_status === 'Flagged' ? Number(shift.handover_variance ?? 0) : 0;
    const effectiveDiff = shift.status === 'Flagged' ? closeDiff : handoverDiff;
    setResolvingShift(shift);
    setResolveForm({
      audit_action: effectiveDiff < 0 ? 'Recovered in Cash' : 'Deposited to Hospital Safe',
      audit_notes: '',
    });
  };

  const handleResolveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvingShift) return;
    setSavingResolve(true);
    try {
      const res = await resolveShiftAudit({
        shift_id: resolvingShift.id,
        audit_action: resolveForm.audit_action,
        audit_notes: resolveForm.audit_notes,
        reviewed_by_name: currentUser?.full_name || 'System Administrator',
      });
      setResolvingShift(null);
      showToast(res.message);
      fetchAllAdminData();
    } catch (e: any) {
      alert(e.message || 'Failed to resolve shift discrepancy');
    } finally {
      setSavingResolve(false);
    }
  };

  useEffect(() => {
    fetchAllAdminData().finally(() => setLoading(false));
  }, []);

  const togglePermission = (userId: number, permKey: PermissionKey) => {
    setUsers((prev) =>
      prev.map((u) => {
        if (u.id !== userId) return u;
        const exists = u.permissions.includes(permKey);
        const updated = exists
          ? u.permissions.filter((p) => p !== permKey)
          : [...u.permissions, permKey];
        return { ...u, permissions: updated };
      })
    );
  };

  const toggleStatus = (userId: number) => {
    setUsers((prev) =>
      prev.map((u) =>
        u.id === userId ? { ...u, status: u.status === 'Active' ? 'Suspended' : 'Active' } : u
      )
    );
  };

  const handleSaveUser = async (targetUser: StaffUser) => {
    setSavingUserId(targetUser.id);
    try {
      await updateUserPermissions({
        user_id: targetUser.id,
        permissions: targetUser.permissions,
        role: targetUser.role,
        status: targetUser.status,
      });
      if (currentUser && currentUser.id === targetUser.id) {
        await refreshUser();
      }
      showToast(`Saved privileges for ${targetUser.full_name} (@${targetUser.username})`);
    } catch (err: any) {
      alert('Failed to update privileges: ' + (err.message || err));
    } finally {
      setSavingUserId(null);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await createAdminUser(newUser);
      setIsAddStaffOpen(false);
      setNewUser({
        username: '',
        password: 'password123',
        full_name: '',
        role: 'Staff',
        department: 'General OPD',
        email: '',
        phone: '',
        shift: 'Morning (08:00 AM - 04:00 PM)',
        salary: 3500,
        permissions: ['reception'],
      });
      fetchAllAdminData();
      showToast('New staff member created with assigned permissions.');
    } catch (err: any) {
      alert('Error creating user: ' + (err.message || err));
    }
  };

  const handleCreateDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await addDoctor({
        name: newDoc.name,
        specialty: newDoc.specialty,
        consultation_fee: Number(newDoc.consultation_fee),
        room_no: newDoc.room_no,
        username: newDoc.create_login ? newDoc.username : undefined,
        password: newDoc.create_login ? newDoc.password : undefined,
        email: newDoc.email,
        phone: newDoc.phone,
        salary: Number(newDoc.salary),
      });
      setIsAddDoctorOpen(false);
      setNewDoc({
        name: '',
        specialty: '',
        consultation_fee: 65,
        room_no: 'Room 104',
        create_login: true,
        username: '',
        password: 'password123',
        email: '',
        phone: '',
        salary: 12000,
      });
      fetchAllAdminData();
      showToast('New doctor added to clinical directory and appointment booking.');
    } catch (err: any) {
      alert('Error adding doctor: ' + (err.message || err));
    }
  };

  const handleUpdateDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDoc) return;
    try {
      await updateDoctor({
        id: editingDoc.id,
        name: editingDoc.name,
        specialty: editingDoc.specialty,
        consultation_fee: Number(editingDoc.consultation_fee),
        room_no: editingDoc.room_no,
        status: editingDoc.status,
      });
      setEditingDoc(null);
      fetchAllAdminData();
      showToast('Doctor profile updated.');
    } catch (err: any) {
      alert('Error updating doctor: ' + (err.message || err));
    }
  };

  return (
    <PermissionGuard permission="admin">
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-md">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-black text-slate-900 dark:text-white">Admin Control Center</h1>
              <p className="text-xs text-slate-500">
                Add Doctors &amp; Staff, manage tab privileges, and perform billing corrections.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
            <button
              onClick={() => setIsAddDoctorOpen(true)}
              className="px-3.5 py-2 text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white rounded-xl shadow-sm transition flex items-center gap-1.5"
            >
              <Stethoscope className="w-4 h-4" />
              Add Doctor
            </button>
            <button
              onClick={() => setIsAddStaffOpen(true)}
              className="px-3.5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-sm transition flex items-center gap-1.5"
            >
              <UserPlus className="w-4 h-4" />
              Add Staff
            </button>
            <button
              onClick={fetchAllAdminData}
              className="p-2 border rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              title="Refresh"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2 text-xs font-bold overflow-x-auto">
          <button
            onClick={() => setAdminTab('staff')}
            className={`px-4 py-2 rounded-xl transition flex items-center gap-1.5 ${
              adminTab === 'staff'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Users className="w-4 h-4" />
            All Staff &amp; Privileges ({users.length})
          </button>
          <button
            onClick={() => setAdminTab('doctors')}
            className={`px-4 py-2 rounded-xl transition flex items-center gap-1.5 ${
              adminTab === 'doctors'
                ? 'bg-purple-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Stethoscope className="w-4 h-4" />
            Doctors Directory ({doctors.length})
          </button>
          <button
            onClick={() => setAdminTab('billing')}
            className={`px-4 py-2 rounded-xl transition flex items-center gap-1.5 ${
              adminTab === 'billing'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Wrench className="w-4 h-4" />
            Billing Corrections ({invoices.length})
          </button>
          <button
            onClick={() => setAdminTab('shifts')}
            className={`px-4 py-2 rounded-xl transition flex items-center gap-1.5 ${
              adminTab === 'shifts'
                ? 'bg-rose-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Clock className="w-4 h-4" />
            Shift Cash Audit ({shifts.length})
            {shiftStats.flagged_shifts > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-red-600 text-white">
                {shiftStats.flagged_shifts} Flagged
              </span>
            )}
          </button>
        </div>

        {toast && (
          <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-xs font-bold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            {toast}
          </div>
        )}

        {/* TAB 1: Staff & Privileges */}
        {adminTab === 'staff' && (
          <div className="space-y-4">
            {loading ? (
              <div className="py-16 text-center text-slate-400 text-sm">Loading staff privilege matrix...</div>
            ) : (
              users.map((u) => (
                <div
                  key={u.id}
                  className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center font-bold">
                        {u.full_name.charAt(0)}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="font-bold text-base text-slate-900 dark:text-white">{u.full_name}</h3>
                          <span className="font-mono text-xs px-2 py-0.5 bg-slate-100 dark:bg-slate-800 rounded text-slate-600 dark:text-slate-300">
                            @{u.username}
                          </span>
                          <span className="text-xs px-2 py-0.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold rounded">
                            {u.role}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Department: {u.department || 'General'} • Shift: {u.shift || 'Day'} • Salary: ${Number(u.salary || 0).toFixed(0)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleStatus(u.id)}
                        className={`px-3 py-1 text-xs font-bold rounded-lg border transition ${
                          u.status === 'Active'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300'
                            : 'bg-red-50 border-red-200 text-red-700 dark:bg-red-950/40 dark:border-red-800 dark:text-red-300'
                        }`}
                      >
                        {u.status}
                      </button>

                      <button
                        type="button"
                        disabled={savingUserId === u.id}
                        onClick={() => handleSaveUser(u)}
                        className="px-4 py-1.5 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-sm transition flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {savingUserId === u.id ? 'Saving...' : 'Save Privileges'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-2">
                      Granted Module Privileges
                    </span>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {availablePerms.map((perm) => {
                        const checked = u.permissions.includes(perm.key);
                        return (
                          <label
                            key={perm.key}
                            className={`flex items-center gap-2 p-2.5 rounded-xl border text-xs cursor-pointer transition ${
                              checked
                                ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 font-semibold'
                                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => togglePermission(u.id, perm.key)}
                              className="w-4 h-4 text-indigo-600 rounded"
                            />
                            <span className="truncate">{perm.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 2: Doctors Directory */}
        {adminTab === 'doctors' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {doctors.map((doc) => (
              <div
                key={doc.id}
                className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between space-y-4"
              >
                <div>
                  <div className="flex items-start justify-between">
                    <div>
                      <h3 className="font-bold text-base text-slate-900 dark:text-white">{doc.name}</h3>
                      <p className="text-xs text-purple-600 dark:text-purple-400 font-semibold">{doc.specialty}</p>
                    </div>
                    <span className="px-2.5 py-0.5 text-[11px] font-bold rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                      {doc.status}
                    </span>
                  </div>
                  <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs space-y-1 text-slate-600 dark:text-slate-300">
                    <p>Consultation Room: <strong>{doc.room_no}</strong></p>
                    <p>Consultation Fee: <strong className="font-mono">Rs. {Number(doc.consultation_fee).toLocaleString()}</strong></p>
                  </div>
                </div>

                <button
                  onClick={() => setEditingDoc(doc)}
                  className="w-full py-2 text-xs font-bold border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition"
                >
                  Edit Doctor Profile / Fee
                </button>
              </div>
            ))}
          </div>
        )}

        {/* TAB 3: Billing Corrections */}
        {adminTab === 'billing' && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm divide-y divide-slate-100 dark:divide-slate-800">
            {invoices.map((inv) => (
              <div key={inv.id} className="p-4 sm:px-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-sm text-slate-900 dark:text-white">{inv.invoice_no}</span>
                    <span className="font-mono text-xs text-blue-600 dark:text-blue-400 font-bold">{inv.mr_no}</span>
                    <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold ${
                      inv.payment_status === 'Paid'
                        ? 'bg-emerald-100 text-emerald-800'
                        : inv.payment_status === 'Partial'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-red-100 text-red-800'
                    }`}>
                      {inv.payment_status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {inv.patient_name} • Subtotal: Rs. {Number(inv.subtotal).toLocaleString()} | Discount: Rs. {Number(inv.discount).toLocaleString()} | Tax: Rs. {Number(inv.tax).toLocaleString()}
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-right text-xs">
                    <span className="font-mono font-black text-base text-slate-900 dark:text-white block">
                      Rs. {Number(inv.total_amount).toLocaleString()}
                    </span>
                    <span className="text-slate-400">Paid: Rs. {Number(inv.paid_amount).toLocaleString()}</span>
                  </div>
                  <button
                    onClick={() => setCorrectingInvoice(inv)}
                    className="px-3.5 py-2 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-xl shadow-sm transition flex items-center gap-1.5"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    Correct Invoice
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* TAB 4: Shift Cash Drawer & Custom 12-Hour Shift Timings */}
        {adminTab === 'shifts' && (
          <div className="space-y-5">
            {/* Custom Shift Timing Settings (12-Hour Format) */}
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                    <Clock className="w-4 h-4 text-blue-600" />
                    Custom Shift Timings (12-Hour Format)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Modify shift start and end times in 12-hour AM/PM format, or add custom shifts for Reception &amp; HR.
                  </p>
                </div>
              </div>

              <div className="space-y-2.5">
                {shiftSchedules.map((sched) => {
                  const st = parseTime12(sched.start_time);
                  const et = parseTime12(sched.end_time);
                  const updateSchedField = (patch: Partial<ShiftSchedule>) => {
                    setShiftSchedules((prev) =>
                      prev.map((item) => (item.id === sched.id ? { ...item, ...patch } : item))
                    );
                  };
                  return (
                    <div
                      key={sched.id}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={sched.shift_name}
                          onChange={(e) => updateSchedField({ shift_name: e.target.value })}
                          className="w-36 px-2.5 py-1.5 font-bold border rounded-lg dark:bg-slate-900 dark:border-slate-700"
                        />
                        <span className="text-slate-400 hidden sm:inline">({sched.start_time} - {sched.end_time})</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-semibold text-slate-500">Start:</span>
                        <select
                          value={st.hour}
                          onChange={(e) => updateSchedField({ start_time: formatTime12(e.target.value, st.minute, st.period) })}
                          className="px-2 py-1 border rounded-lg dark:bg-slate-900 dark:border-slate-700 font-mono"
                        >
                          {HOURS_12.map((h) => <option key={h} value={h}>{h}</option>)}
                        </select>
                        <span>:</span>
                        <select
                          value={st.minute}
                          onChange={(e) => updateSchedField({ start_time: formatTime12(st.hour, e.target.value, st.period) })}
                          className="px-2 py-1 border rounded-lg dark:bg-slate-900 dark:border-slate-700 font-mono"
                        >
                          {MINUTES_STEP.map((m) => <option key={m} value={m}>{m}</option>)}
                        </select>
                        <select
                          value={st.period}
                          onChange={(e) => updateSchedField({ start_time: formatTime12(st.hour, st.minute, e.target.value as 'AM' | 'PM') })}
                          className="px-2 py-1 border rounded-lg dark:bg-slate-900 dark:border-slate-700 font-bold"
                        >
                          <option value="AM">AM</option>
                          <option value="PM">PM</option>
                        </select>

                        <span className="text-[11px] font-semibold text-slate-500 ml-2">End:</span>
                        <select
                          value={et.hour}
                          onChange={(e) => updateSchedField({ end_time: formatTime12(e.target.value, et.minute, et.period) })}
                          className="px-2 py-1 border rounded-lg dark:bg-slate-900 dark:border-slate-700 font-mono"
                        >
                          {HOURS_12.map((h) => <option key={h} value={h}>{h}</option>)}
                        </select>
                        <span>:</span>
                        <select
                          value={et.minute}
                          onChange={(e) => updateSchedField({ end_time: formatTime12(et.hour, e.target.value, et.period) })}
                          className="px-2 py-1 border rounded-lg dark:bg-slate-900 dark:border-slate-700 font-mono"
                        >
                          {MINUTES_STEP.map((m) => <option key={m} value={m}>{m}</option>)}
                        </select>
                        <select
                          value={et.period}
                          onChange={(e) => updateSchedField({ end_time: formatTime12(et.hour, et.minute, e.target.value as 'AM' | 'PM') })}
                          className="px-2 py-1 border rounded-lg dark:bg-slate-900 dark:border-slate-700 font-bold"
                        >
                          <option value="AM">AM</option>
                          <option value="PM">PM</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => handleSaveSchedule(sched)}
                          className="ml-2 inline-flex items-center gap-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg transition"
                        >
                          <Save className="w-3.5 h-3.5" />
                          Save
                        </button>
                        {shiftSchedules.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteSchedule(sched.id)}
                            className="p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg"
                            title="Delete shift schedule"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add New Custom Shift */}
              <form onSubmit={handleAddSchedule} className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2 text-xs">
                <input
                  type="text"
                  required
                  value={newSched.shift_name}
                  onChange={(e) => setNewSched({ ...newSched, shift_name: e.target.value })}
                  placeholder="New Shift Name (e.g. Afternoon)"
                  className="px-3 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700 w-48"
                />
                {(() => {
                  const nst = parseTime12(newSched.start_time);
                  const net = parseTime12(newSched.end_time);
                  return (
                    <>
                      <span className="text-slate-500 font-semibold">From:</span>
                      <select
                        value={nst.hour}
                        onChange={(e) => setNewSched({ ...newSched, start_time: formatTime12(e.target.value, nst.minute, nst.period) })}
                        className="px-2 py-1 border rounded-lg dark:bg-slate-800 dark:border-slate-700 font-mono"
                      >
                        {HOURS_12.map((h) => <option key={h} value={h}>{h}</option>)}
                      </select>
                      <select
                        value={nst.minute}
                        onChange={(e) => setNewSched({ ...newSched, start_time: formatTime12(nst.hour, e.target.value, nst.period) })}
                        className="px-2 py-1 border rounded-lg dark:bg-slate-800 dark:border-slate-700 font-mono"
                      >
                        {MINUTES_STEP.map((m) => <option key={m} value={m}>{m}</option>)}
                      </select>
                      <select
                        value={nst.period}
                        onChange={(e) => setNewSched({ ...newSched, start_time: formatTime12(nst.hour, nst.minute, e.target.value as 'AM' | 'PM') })}
                        className="px-2 py-1 border rounded-lg dark:bg-slate-800 dark:border-slate-700 font-bold"
                      >
                        <option value="AM">AM</option>
                        <option value="PM">PM</option>
                      </select>

                      <span className="text-slate-500 font-semibold ml-1">To:</span>
                      <select
                        value={net.hour}
                        onChange={(e) => setNewSched({ ...newSched, end_time: formatTime12(e.target.value, net.minute, net.period) })}
                        className="px-2 py-1 border rounded-lg dark:bg-slate-800 dark:border-slate-700 font-mono"
                      >
                        {HOURS_12.map((h) => <option key={h} value={h}>{h}</option>)}
                      </select>
                      <select
                        value={net.minute}
                        onChange={(e) => setNewSched({ ...newSched, end_time: formatTime12(net.hour, e.target.value, net.period) })}
                        className="px-2 py-1 border rounded-lg dark:bg-slate-800 dark:border-slate-700 font-mono"
                      >
                        {MINUTES_STEP.map((m) => <option key={m} value={m}>{m}</option>)}
                      </select>
                      <select
                        value={net.period}
                        onChange={(e) => setNewSched({ ...newSched, end_time: formatTime12(net.hour, net.minute, e.target.value as 'AM' | 'PM') })}
                        className="px-2 py-1 border rounded-lg dark:bg-slate-800 dark:border-slate-700 font-bold"
                      >
                        <option value="AM">AM</option>
                        <option value="PM">PM</option>
                      </select>
                    </>
                  );
                })()}
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Shift
                </button>
              </form>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">Shift Cash Reconciliation &amp; Handover Audit</h3>
              <button
                type="button"
                onClick={() => setIsStatementOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-sm transition"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Open Cash Inflow / Outflow Statement
              </button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <span className="text-[11px] font-bold uppercase text-slate-500">Total Shifts Logged</span>
                <p className="text-2xl font-black mt-1 text-slate-900 dark:text-white">{shiftStats.total_shifts}</p>
              </div>
              <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <span className="text-[11px] font-bold uppercase text-slate-500">Flagged Discrepancies</span>
                <p className="text-2xl font-black mt-1 text-red-600">{shiftStats.flagged_shifts}</p>
              </div>
              <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <span className="text-[11px] font-bold uppercase text-slate-500">Overtime Shifts</span>
                <p className="text-2xl font-black mt-1 text-amber-600">{shiftStats.overtime_shifts}</p>
              </div>
              <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <span className="text-[11px] font-bold uppercase text-slate-500">Cumulative Cash Shortage</span>
                <p className="text-2xl font-black mt-1 text-rose-600 font-mono">
                  Rs. {Number(shiftStats.total_shortage).toLocaleString()}
                </p>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-x-auto">
              {shifts.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">No shift sessions recorded yet.</div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 uppercase font-semibold">
                    <tr>
                      <th className="px-4 py-3">Staff Seated</th>
                      <th className="px-4 py-3">Shift &amp; Overtime</th>
                      <th className="px-4 py-3">Opening</th>
                      <th className="px-4 py-3">Cash In</th>
                      <th className="px-4 py-3">Expected</th>
                      <th className="px-4 py-3">Actual</th>
                      <th className="px-4 py-3">Short / Excess</th>
                      <th className="px-4 py-3">Handover / Audit Notes</th>
                      <th className="px-4 py-3 text-right">Audit Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {shifts.map((s) => {
                      const diff = s.discrepancy !== null && s.discrepancy !== undefined ? Number(s.discrepancy) : null;
                      const hVar = s.handover_variance !== null && s.handover_variance !== undefined ? Number(s.handover_variance) : 0;
                      const hasHandoverIssue = Math.abs(hVar) > 0.5 && (s.handover_status === 'Flagged' || s.handover_status === 'Resolved');
                      const isRowFlagged = s.status === 'Flagged' || s.handover_status === 'Flagged';
                      const isRowResolved = !isRowFlagged && (s.status === 'Resolved' || s.handover_status === 'Resolved');
                      return (
                        <tr key={s.id} className={isRowFlagged ? 'bg-red-50/50 dark:bg-red-950/20' : isRowResolved ? 'bg-emerald-50/30 dark:bg-emerald-950/10' : ''}>
                          <td className="px-4 py-3">
                            <p className="font-bold text-slate-900 dark:text-white">{s.full_name}</p>
                            <p className="text-[11px] text-slate-400">@{s.username} • {s.started_at}</p>
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">{s.shift_type}</span>
                            {(s.is_overtime === 1 || Number(s.overtime_hours) > 0) && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                                OT {s.overtime_hours ? `(${s.overtime_hours}h)` : ''}
                              </span>
                            )}
                            {s.overtime_reason && <p className="text-[11px] text-slate-500 mt-0.5">{s.overtime_reason}</p>}
                          </td>
                          <td className="px-4 py-3 font-mono">
                            Rs. {Number(s.opening_cash).toLocaleString()}
                            {hasHandoverIssue && s.previous_closing_cash !== null && s.previous_closing_cash !== undefined && (
                              <span className="block text-[10px] text-slate-400">
                                Prev: Rs. {Number(s.previous_closing_cash).toLocaleString()}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-emerald-600">+Rs. {Number(s.cash_in || 0).toLocaleString()}</td>
                          <td className="px-4 py-3 font-mono font-bold">Rs. {Number(s.expected_cash).toLocaleString()}</td>
                          <td className="px-4 py-3 font-mono font-bold">
                            {s.actual_cash !== null && s.actual_cash !== undefined
                              ? `Rs. ${Number(s.actual_cash).toLocaleString()}`
                              : <span className="text-blue-600">Open</span>}
                          </td>
                          <td className="px-4 py-3 font-mono font-bold space-y-1">
                            {hasHandoverIssue && (
                              <div className={s.handover_status === 'Resolved' ? 'text-slate-500 line-through' : hVar < 0 ? 'text-red-600' : 'text-amber-600'}>
                                <span className="inline-flex items-center gap-1">
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  {hVar < 0
                                    ? `Handover Shortage Rs. ${Math.abs(hVar).toLocaleString()}`
                                    : `Handover +Rs. ${hVar.toLocaleString()} Excess`}
                                </span>
                              </div>
                            )}
                            {diff === null ? (
                              !hasHandoverIssue && <span className="text-slate-400">—</span>
                            ) : diff < 0 ? (
                              <div className={`inline-flex items-center gap-1 ${s.status === 'Resolved' ? 'text-slate-500 line-through' : 'text-red-600'}`}>
                                <AlertTriangle className="w-3.5 h-3.5" />
                                Shortage Rs. {Math.abs(diff).toLocaleString()}
                              </div>
                            ) : diff > 0 ? (
                              <div className={s.status === 'Resolved' ? 'text-slate-500 line-through' : 'text-amber-600'}>
                                +Rs. {diff.toLocaleString()} Excess
                              </div>
                            ) : (
                              !hasHandoverIssue && <span className="text-emerald-600">Balanced</span>
                            )}
                            {isRowResolved && s.audit_action && (
                              <span className="block text-[10px] font-sans text-emerald-700 dark:text-emerald-400">
                                ✓ Resolved: {s.audit_action}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-[11px] text-slate-500">
                            {s.handover_to_name && <p>To: <strong>{s.handover_to_name}</strong></p>}
                            {s.closing_notes && <p>{s.closing_notes}</p>}
                            {s.audit_notes && (
                              <p className="text-emerald-700 dark:text-emerald-400 mt-0.5">
                                <strong>Audit ({s.reviewed_by_name}):</strong> {s.audit_notes}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => openInspectShift(s)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition"
                            >
                              <Wallet className="w-3 h-3" />
                              Ledger
                            </button>
                            {isRowFlagged && (
                              <button
                                type="button"
                                onClick={() => openResolveModal(s)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-lg shadow-sm transition"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                Resolve
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* Shift Ledger Inspection Modal */}
        {inspectingShift && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4 max-h-[85vh] flex flex-col">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="font-bold text-base text-slate-900 dark:text-white">
                    Shift #{inspectingShift.id} Transactions — {inspectingShift.full_name} ({inspectingShift.shift_type})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Opening: Rs. {Number(inspectingShift.opening_cash).toLocaleString()} • Expected: Rs. {Number(inspectingShift.expected_cash).toLocaleString()}
                    {inspectingShift.actual_cash !== null && inspectingShift.actual_cash !== undefined
                      ? ` • Actual Counted: Rs. ${Number(inspectingShift.actual_cash).toLocaleString()}`
                      : ''}
                  </p>
                </div>
                <button onClick={() => setInspectingShift(null)} className="text-slate-400 hover:text-slate-600">✕</button>
              </div>

              <div className="overflow-y-auto flex-1 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {loadingInspect ? (
                  <p className="py-10 text-center text-slate-400">Loading shift cash ledger...</p>
                ) : inspectTx.length === 0 ? (
                  <p className="py-10 text-center text-slate-400">No cash transactions were recorded in this shift.</p>
                ) : (
                  inspectTx.map((tx) => (
                    <div key={tx.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{tx.description}</p>
                        <p className="text-[11px] text-slate-400">
                          {tx.entry_type} • {tx.payment_method} {tx.reference_no ? `• Ref: ${tx.reference_no}` : ''} • {tx.created_at}
                        </p>
                      </div>
                      <span className={`font-mono font-bold ${tx.direction === 'IN' ? 'text-emerald-600' : 'text-red-600'}`}>
                        {tx.direction === 'IN' ? '+' : '-'}Rs. {Number(tx.amount).toLocaleString()}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Admin Audit Resolve Modal */}
        {resolvingShift && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h3 className="font-bold text-base text-slate-900 dark:text-white">
                  Resolve Flagged Shift #{resolvingShift.id}
                </h3>
                <button onClick={() => setResolvingShift(null)} className="text-slate-400 hover:text-slate-600">✕</button>
              </div>

              {(() => {
                const effDiff =
                  resolvingShift.status === 'Flagged'
                    ? Number(resolvingShift.discrepancy ?? 0)
                    : Number(resolvingShift.handover_variance ?? 0);
                const isHandover = resolvingShift.status !== 'Flagged' && resolvingShift.handover_status === 'Flagged';
                return (
                  <>
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-xs space-y-1">
                      <p><strong>Staff:</strong> {resolvingShift.full_name} ({resolvingShift.shift_type})</p>
                      {isHandover ? (
                        <p>
                          <strong>Previous Shift Closed:</strong> Rs. {Number(resolvingShift.previous_closing_cash ?? 0).toLocaleString()} •{' '}
                          <strong>Opened With:</strong> Rs. {Number(resolvingShift.opening_cash).toLocaleString()}
                        </p>
                      ) : (
                        <p>
                          <strong>Expected:</strong> Rs. {Number(resolvingShift.expected_cash).toLocaleString()} •{' '}
                          <strong>Actual:</strong> Rs. {Number(resolvingShift.actual_cash ?? 0).toLocaleString()}
                        </p>
                      )}
                      <p className="font-bold text-rose-700 dark:text-rose-300">
                        {isHandover ? 'Handover Discrepancy: ' : 'Closing Discrepancy: '}
                        {effDiff < 0
                          ? `Shortage Rs. ${Math.abs(effDiff).toLocaleString()}`
                          : `+Rs. ${effDiff.toLocaleString()} Excess`}
                      </p>
                    </div>

                    <form onSubmit={handleResolveSubmit} className="space-y-3.5 text-xs">
                      <div>
                        <label className="font-bold text-slate-700 dark:text-slate-300">Audit Resolution Action *</label>
                        <select
                          value={resolveForm.audit_action}
                          onChange={(e) => setResolveForm({ ...resolveForm, audit_action: e.target.value })}
                          className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                        >
                          {effDiff < 0 ? (
                            <>
                              <option value="Recovered in Cash">Recovered in Cash (Staff Returned)</option>
                              <option value="Salary Deduction / Staff Liability">Salary Deduction / Staff Liability</option>
                              <option value="Entry / Counting Mistake Adjusted">Entry / Counting Mistake Adjusted</option>
                              <option value="Approved Write-Off">Approved Management Write-Off</option>
                            </>
                          ) : (
                            <>
                              <option value="Deposited to Hospital Safe">Deposited to Hospital Safe</option>
                              <option value="Unrecorded Receipt Entered">Unrecorded Patient Receipt Entered</option>
                              <option value="Entry / Counting Mistake Adjusted">Entry / Counting Mistake Adjusted</option>
                            </>
                          )}
                        </select>
                      </div>

                      <div>
                        <label className="font-bold text-slate-700 dark:text-slate-300">Admin Investigation Notes *</label>
                        <textarea
                          rows={3}
                          required
                          value={resolveForm.audit_notes}
                          onChange={(e) => setResolveForm({ ...resolveForm, audit_notes: e.target.value })}
                          placeholder="Document how the discrepancy was verified, recovered, or deducted..."
                          className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                        />
                      </div>

                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setResolvingShift(null)}
                          className="px-4 py-2 font-semibold text-slate-500"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={savingResolve}
                          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow transition"
                        >
                          {savingResolve ? 'Saving...' : 'Mark Reviewed & Resolved'}
                        </button>
                      </div>
                    </form>
                  </>
                );
              })()}
            </div>
          </div>
        )}

        {/* Add Staff Modal */}
        {isAddStaffOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
            <div className="relative w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h3 className="font-bold text-base text-slate-900 dark:text-white">Add Staff Member &amp; Privileges</h3>
                <button onClick={() => setIsAddStaffOpen(false)} className="text-slate-400 hover:text-slate-600">✕</button>
              </div>

              <form onSubmit={handleCreateUser} className="space-y-3.5">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={newUser.full_name}
                      onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })}
                      placeholder="e.g. Nadia Hussain"
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium">Username *</label>
                    <input
                      type="text"
                      required
                      value={newUser.username}
                      onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
                      placeholder="e.g. nadia_rn"
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="text-xs font-medium">Password</label>
                    <input
                      type="text"
                      value={newUser.password}
                      onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium">Role</label>
                    <select
                      value={newUser.role}
                      onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    >
                      <option>Receptionist</option>
                      <option>Staff Nurse</option>
                      <option>Ward Manager</option>
                      <option>Lab Tech</option>
                      <option>HR</option>
                      <option>Billing</option>
                      <option>Admin</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-medium">Department</label>
                    <input
                      type="text"
                      value={newUser.department}
                      onChange={(e) => setNewUser({ ...newUser, department: e.target.value })}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium">Shift</label>
                    <select
                      value={newUser.shift}
                      onChange={(e) => setNewUser({ ...newUser, shift: e.target.value })}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    >
                      <option>Morning (08:00 AM - 04:00 PM)</option>
                      <option>Evening (04:00 PM - 12:00 AM)</option>
                      <option>Night (12:00 AM - 08:00 AM)</option>
                      <option>Day (09:00 AM - 05:00 PM)</option>
                      {shiftSchedules.map((s) => (
                        <option key={s.id} value={`${s.shift_name} (${s.start_time} - ${s.end_time})`}>
                          {s.shift_name} ({s.start_time} - {s.end_time})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-medium">Monthly Salary ($)</label>
                    <input
                      type="number"
                      value={newUser.salary}
                      onChange={(e) => setNewUser({ ...newUser, salary: Number(e.target.value) })}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-500 block mb-2">
                    Select Privileges
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {availablePerms.map((p) => {
                      const checked = newUser.permissions.includes(p.key);
                      return (
                        <label key={p.key} className="flex items-center gap-2 text-xs p-2 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const next = checked
                                ? newUser.permissions.filter((k) => k !== p.key)
                                : [...newUser.permissions, p.key];
                              setNewUser({ ...newUser, permissions: next });
                            }}
                          />
                          <span>{p.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setIsAddStaffOpen(false)} className="px-4 py-2 text-xs font-semibold text-slate-500">
                    Cancel
                  </button>
                  <button type="submit" className="px-4 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow">
                    Create Staff
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Add Doctor Modal */}
        {isAddDoctorOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
            <div className="relative w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h3 className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                  <Stethoscope className="w-5 h-5 text-purple-600" />
                  Add New Doctor
                </h3>
                <button onClick={() => setIsAddDoctorOpen(false)} className="text-slate-400 hover:text-slate-600">✕</button>
              </div>

              <form onSubmit={handleCreateDoctor} className="space-y-3.5">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium">Doctor Name *</label>
                    <input
                      type="text"
                      required
                      value={newDoc.name}
                      onChange={(e) => setNewDoc({ ...newDoc, name: e.target.value })}
                      placeholder="Dr. Imran Qureshi"
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium">Specialty *</label>
                    <input
                      type="text"
                      required
                      value={newDoc.specialty}
                      onChange={(e) => setNewDoc({ ...newDoc, specialty: e.target.value })}
                      placeholder="Neurology / Orthopedics"
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="text-xs font-medium">Consultation Fee ($)</label>
                    <input
                      type="number"
                      required
                      value={newDoc.consultation_fee}
                      onChange={(e) => setNewDoc({ ...newDoc, consultation_fee: Number(e.target.value) })}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium">Room No</label>
                    <input
                      type="text"
                      required
                      value={newDoc.room_no}
                      onChange={(e) => setNewDoc({ ...newDoc, room_no: e.target.value })}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium">Salary ($)</label>
                    <input
                      type="number"
                      value={newDoc.salary}
                      onChange={(e) => setNewDoc({ ...newDoc, salary: Number(e.target.value) })}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono"
                    />
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-3">
                  <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newDoc.create_login}
                      onChange={(e) => setNewDoc({ ...newDoc, create_login: e.target.checked })}
                    />
                    Also create Doctor Console login account
                  </label>

                  {newDoc.create_login && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs font-medium">Username *</label>
                        <input
                          type="text"
                          required
                          value={newDoc.username}
                          onChange={(e) => setNewDoc({ ...newDoc, username: e.target.value })}
                          placeholder="dr_qureshi"
                          className="w-full mt-1 px-3 py-1.5 text-xs border rounded-lg dark:bg-slate-800 dark:border-slate-700 font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-medium">Password</label>
                        <input
                          type="text"
                          value={newDoc.password}
                          onChange={(e) => setNewDoc({ ...newDoc, password: e.target.value })}
                          className="w-full mt-1 px-3 py-1.5 text-xs border rounded-lg dark:bg-slate-800 dark:border-slate-700 font-mono"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setIsAddDoctorOpen(false)} className="px-4 py-2 text-xs font-semibold text-slate-500">
                    Cancel
                  </button>
                  <button type="submit" className="px-4 py-2 text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white rounded-xl shadow">
                    Save Doctor
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Edit Doctor Modal */}
        {editingDoc && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <h3 className="font-bold text-base text-slate-900 dark:text-white">Edit Doctor: {editingDoc.name}</h3>
              <form onSubmit={handleUpdateDoctor} className="space-y-3">
                <div>
                  <label className="text-xs font-medium">Specialty</label>
                  <input
                    type="text"
                    value={editingDoc.specialty}
                    onChange={(e) => setEditingDoc({ ...editingDoc, specialty: e.target.value })}
                    className="w-full mt-1 px-3 py-2 text-xs border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-medium">Consultation Fee ($)</label>
                    <input
                      type="number"
                      value={editingDoc.consultation_fee}
                      onChange={(e) => setEditingDoc({ ...editingDoc, consultation_fee: Number(e.target.value) })}
                      className="w-full mt-1 px-3 py-2 text-xs border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium">Room No</label>
                    <input
                      type="text"
                      value={editingDoc.room_no}
                      onChange={(e) => setEditingDoc({ ...editingDoc, room_no: e.target.value })}
                      className="w-full mt-1 px-3 py-2 text-xs border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-medium">Status</label>
                  <select
                    value={editingDoc.status}
                    onChange={(e) => setEditingDoc({ ...editingDoc, status: e.target.value })}
                    className="w-full mt-1 px-3 py-2 text-xs border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                  >
                    <option>Available</option>
                    <option>On Leave</option>
                    <option>In Surgery</option>
                  </select>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setEditingDoc(null)} className="px-4 py-2 text-xs text-slate-500">Cancel</button>
                  <button type="submit" className="px-4 py-2 text-xs font-bold bg-purple-600 text-white rounded-xl">Update Doctor</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Billing Correction Modal */}
        {correctingInvoice && (
          <BillingCorrectionModal
            invoice={correctingInvoice}
            onClose={() => setCorrectingInvoice(null)}
            onCorrected={() => {
              fetchAllAdminData();
              showToast(`Invoice ${correctingInvoice.invoice_no} updated.`);
            }}
          />
        )}
        {/* Cash Inflow / Outflow Statement Modal */}
        <CashStatementModal
          isOpen={isStatementOpen}
          onClose={() => setIsStatementOpen(false)}
        />
      </div>
    </PermissionGuard>
  );
}
