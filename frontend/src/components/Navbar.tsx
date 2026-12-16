// frontend/src/components/Navbar.tsx
'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity, Tv, UserPlus, LogIn, LogOut,
  Stethoscope, TestTube2, Bed, Receipt,
  Users, ShieldCheck, ClipboardList
} from 'lucide-react';
import GlobalSearch from './GlobalSearch';
import { registerPatient, getDoctors, getPanels, getActiveShift } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { PermissionKey, Doctor, PanelItem, ShiftSession } from '@/lib/types';

interface NavbarProps {
  onRefresh?: () => void;
}

export default function Navbar({ onRefresh }: NavbarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout, hasPermission } = useAuth();

  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [panels, setPanels] = useState<PanelItem[]>([]);
  const [useTempDoc, setUseTempDoc] = useState(false);
  const [newPatient, setNewPatient] = useState({
    patient_type: 'OPD',
    prefix: 'Mr.',
    name: '',
    surname: '',
    relation_type: 'S/o',
    guardian_name: '',
    cnic: '',
    gender: 'Male',
    dob: '1992-06-15',
    phone: '',
    category: 'Self-Pay',
    panel_name: '',
    panel_ref_no: '',
    consultant_id: '' as string | number,
    temp_consultant_name: '',
    blood_group: 'O+',
    address: '',
  });
  const [registering, setRegistering] = useState(false);
  const [registeredResult, setRegisteredResult] = useState<any | null>(null);
  const [activeShift, setActiveShift] = useState<ShiftSession | null>(null);
  const [checkingShift, setCheckingShift] = useState(false);
  const [checkingLogout, setCheckingLogout] = useState(false);

  const openQuickRegister = () => {
    setRegisteredResult(null);
    setIsRegisterOpen(true);
    if (user?.id) {
      setCheckingShift(true);
      getActiveShift(user.id)
        .then((r) => setActiveShift(r.active_shift || null))
        .catch(() => setActiveShift(null))
        .finally(() => setCheckingShift(false));
    }
    if (doctors.length === 0) getDoctors().then((r) => setDoctors(r.doctors || [])).catch(() => {});
    if (panels.length === 0) getPanels().then((r) => setPanels(r.panels || [])).catch(() => {});
  };

  // Separate header tabs with privilege mapping
  const staffTabs: { href: string; label: string; icon: any; permission: PermissionKey }[] = [
    { href: '/', label: 'Reception', icon: ClipboardList, permission: 'reception' },
    { href: '/doctor', label: 'Doctor', icon: Stethoscope, permission: 'doctor' },
    { href: '/rooms', label: 'Admission', icon: Bed, permission: 'admission' },
    { href: '/lab', label: 'Lab', icon: TestTube2, permission: 'lab' },
    { href: '/hr', label: 'HR', icon: Users, permission: 'hr' },
    { href: '/billing', label: 'Billing', icon: Receipt, permission: 'billing' },
    { href: '/admin', label: 'Admin', icon: ShieldCheck, permission: 'admin' },
  ];

  const permittedTabs = staffTabs.filter((tab) => hasPermission(tab.permission));

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPatient.name.trim() || !newPatient.phone.trim()) {
      alert('Patient name and phone are required');
      return;
    }
    if ((!useTempDoc && !newPatient.consultant_id) || (useTempDoc && !newPatient.temp_consultant_name.trim())) {
      alert('Consultant name is required. Please select a consultant or enter a temporary doctor name.');
      return;
    }
    setRegistering(true);
    try {
      const res = await registerPatient({
        ...newPatient,
        consultant_id: !useTempDoc && newPatient.consultant_id ? Number(newPatient.consultant_id) : null,
        temp_consultant_name: useTempDoc ? newPatient.temp_consultant_name : '',
        shift_session_id: activeShift?.id ?? null,
        collected_by: user?.id ?? null,
      });
      setRegisteredResult(res);
      if (onRefresh) onRefresh();
    } catch (err: any) {
      alert('Registration error: ' + (err.message || err));
    } finally {
      setRegistering(false);
    }
  };

  const handleLogout = async () => {
    if (checkingLogout) return;
    setCheckingLogout(true);

    try {
      if (user?.id) {
        const { active_shift: openShift } = await getActiveShift(user.id);
        if (
          openShift &&
          !window.confirm(
            'Your cash shift is still open. Logging out will not close it, so it will still be open when you log in again. To finish it, cancel and use Close Shift first. Log out anyway?'
          )
        ) {
          return;
        }
      }
    } catch (error) {
      console.error('Could not check the active shift before logout:', error);
      if (!window.confirm('Could not check your shift. Do you still want to log out?')) {
        return;
      }
    } finally {
      setCheckingLogout(false);
    }

    logout();
    router.push('/login');
  };

  return (
    <>
      <header className="sticky top-0 z-40 w-full border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Top Row: Hospital Logo + Name (Left), Global Search (Center), User/Actions (Right) */}
          <div className="flex items-center justify-between h-16 gap-4">
            {/* Hospital Logo & Name on Top Left */}
            <div className="flex items-center gap-3 shrink-0">
              <Link href={user ? (permittedTabs[0]?.href || '/') : '/login'} className="flex items-center gap-2.5 group">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 via-cyan-600 to-emerald-500 flex items-center justify-center text-white shadow-md shadow-blue-500/20 group-hover:scale-105 transition-transform">
                  <Activity className="w-5 h-5" />
                </div>
                <div>
                  <span className="text-base sm:text-lg font-black tracking-tight text-slate-900 dark:text-white flex items-center gap-1.5">
                    SEHAT <span className="text-blue-600 dark:text-blue-400">HOSPITAL</span>
                  </span>
                  <span className="text-[10px] text-slate-500 block font-semibold tracking-wide uppercase">
                    Hospital Management System
                  </span>
                </div>
              </Link>
            </div>

            {/* Global MR No Search (Visible for logged-in staff) */}
            {user && (
              <div className="flex-1 max-w-md hidden md:block">
                <GlobalSearch />
              </div>
            )}

            {/* Right Actions & Auth Status */}
            <div className="flex items-center gap-2">
              {user && hasPermission('reception') && (
                <button
                  onClick={openQuickRegister}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-sm transition active:scale-95"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">New Patient</span>
                </button>
              )}

              {user ? (
                <div className="flex items-center gap-2 pl-2 border-l border-slate-200 dark:border-slate-700">
                  <div className="hidden sm:block text-right leading-tight">
                    <span className="text-xs font-bold text-slate-900 dark:text-white block">{user.full_name}</span>
                    <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 uppercase">{user.role}</span>
                  </div>
                  <button
                    onClick={handleLogout}
                    disabled={checkingLogout}
                    title={checkingLogout ? 'Checking active shift...' : 'Logout / Switch User'}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 hover:border-red-300 rounded-xl transition text-slate-700 dark:text-slate-300"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{checkingLogout ? 'Checking...' : 'Logout'}</span>
                  </button>
                </div>
              ) : pathname !== '/login' ? (
                <Link
                  href="/login"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-sm transition"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  Staff Login
                </Link>
              ) : null}
            </div>
          </div>

          {/* Separate Module Tabs Bar (only when logged in) */}
          {user && (
          <nav className="flex items-center justify-between gap-2 py-2 border-t border-slate-100 dark:border-slate-800/80 text-xs font-medium overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1.5">
              {permittedTabs.map((item) => {
                const Icon = item.icon;
                const isActive = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg whitespace-nowrap transition ${
                      isActive
                        ? 'bg-blue-600 text-white font-bold shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {item.label}
                  </Link>
                );
              })}

              {user && hasPermission('queue_display') && (
                <Link
                  href="/queue-display"
                  target="_blank"
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg whitespace-nowrap transition ${
                    pathname === '/queue-display'
                      ? 'bg-amber-600 text-white font-bold shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Tv className="w-3.5 h-3.5 text-amber-500" />
                  TV Display
                </Link>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0 pl-2 border-l border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 font-semibold">
              <span>PKR (Rs.)</span>
            </div>
          </nav>
          )}
        </div>
      </header>

      {/* Register Patient Modal */}
      {isRegisterOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="relative w-full max-w-xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden my-4">
            <div className="flex items-center justify-between px-6 py-4 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800">
              <h3 className="font-bold text-slate-900 dark:text-white text-base flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-blue-600" />
                Quick Patient Registration
              </h3>
              <button
                onClick={() => setIsRegisterOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                ✕
              </button>
            </div>

            <div className="p-6 max-h-[80vh] overflow-y-auto">
              {checkingShift ? (
                <div className="py-10 text-center text-xs text-slate-400">Checking active shift session...</div>
              ) : !activeShift && user?.role !== 'Admin' ? (
                <div className="text-center py-6 space-y-4">
                  <div className="w-14 h-14 rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 mx-auto flex items-center justify-center font-black text-xl">
                    !
                  </div>
                  <div>
                    <h4 className="font-bold text-base text-slate-900 dark:text-white">Active Shift Required</h4>
                    <p className="text-xs text-slate-500 mt-1">
                      For cash-drawer transparency, you must start your shift on the <strong>Reception</strong> desk before registering a patient.
                    </p>
                  </div>
                  <div className="flex justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsRegisterOpen(false);
                        router.push('/');
                      }}
                      className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl shadow"
                    >
                      Go to Reception &amp; Start Shift
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsRegisterOpen(false)}
                      className="px-4 py-2 border border-slate-200 dark:border-slate-700 text-xs font-semibold rounded-xl"
                    >
                      Close
                    </button>
                  </div>
                </div>
              ) : registeredResult ? (
                <div className="text-center py-6 space-y-4">
                  <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 mx-auto flex items-center justify-center font-bold text-2xl">
                    ✓
                  </div>
                  <div>
                    <h4 className="font-bold text-lg text-slate-900 dark:text-white">Patient Successfully Registered!</h4>
                    <p className="text-sm text-slate-500 mt-1">Assigned Hospital Identifiers:</p>
                    <p className="text-xl font-mono font-bold text-blue-600 dark:text-blue-400 mt-2">
                      {registeredResult.ipd_no ? `${registeredResult.ipd_no} • ` : ''}{registeredResult.mr_no}
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      setIsRegisterOpen(false);
                      setRegisteredResult(null);
                      if (onRefresh) onRefresh();
                    }}
                    className="w-full py-2 bg-blue-600 text-white font-semibold rounded-xl"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <form onSubmit={handleRegister} className="space-y-3.5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {(['OPD', 'IPD', 'EPD', 'Package Patient'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setNewPatient({ ...newPatient, patient_type: t })}
                        className={`py-2 px-2 text-xs font-bold rounded-xl border transition ${
                          newPatient.patient_type === t
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-12 gap-2.5">
                    <div className="col-span-3">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Prefix</label>
                      <select
                        value={newPatient.prefix}
                        onChange={(e) => setNewPatient({ ...newPatient, prefix: e.target.value })}
                        className="w-full mt-1 px-2.5 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 text-slate-900 dark:text-white"
                      >
                        <option>Mr.</option>
                        <option>Mrs.</option>
                        <option>Ms.</option>
                        <option>Master</option>
                        <option>Baby of</option>
                      </select>
                    </div>
                    <div className="col-span-5">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Name *</label>
                      <input
                        type="text"
                        required
                        value={newPatient.name}
                        onChange={(e) => setNewPatient({ ...newPatient, name: e.target.value })}
                        placeholder="First Name"
                        className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="col-span-4">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Surname</label>
                      <input
                        type="text"
                        value={newPatient.surname}
                        onChange={(e) => setNewPatient({ ...newPatient, surname: e.target.value })}
                        placeholder="Surname"
                        className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-12 gap-2.5">
                    <div className="col-span-3">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Relation</label>
                      <select
                        value={newPatient.relation_type}
                        onChange={(e) => setNewPatient({ ...newPatient, relation_type: e.target.value })}
                        className="w-full mt-1 px-2.5 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 text-slate-900 dark:text-white"
                      >
                        <option>S/o</option>
                        <option>W/o</option>
                        <option>D/o</option>
                        <option>C/o</option>
                      </select>
                    </div>
                    <div className="col-span-9">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Father / Husband Name</label>
                      <input
                        type="text"
                        value={newPatient.guardian_name}
                        onChange={(e) => setNewPatient({ ...newPatient, guardian_name: e.target.value })}
                        placeholder="Guardian Name"
                        className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">CNIC</label>
                      <input
                        type="text"
                        value={newPatient.cnic}
                        onChange={(e) => setNewPatient({ ...newPatient, cnic: e.target.value })}
                        placeholder="42101-1234567-1"
                        className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Mobile Phone *</label>
                      <input
                        type="text"
                        required
                        value={newPatient.phone}
                        onChange={(e) => setNewPatient({ ...newPatient, phone: e.target.value })}
                        placeholder="0300-1234567"
                        className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Category</label>
                      <select
                        value={newPatient.category}
                        onChange={(e) => setNewPatient({ ...newPatient, category: e.target.value })}
                        className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 text-slate-900 dark:text-white"
                      >
                        <option value="Self-Pay">Self-Pay (Cash/Private)</option>
                        <option value="Panel">Approved Panel</option>
                      </select>
                    </div>
                    {newPatient.category === 'Panel' ? (
                      <div>
                        <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Approved Panel *</label>
                        <select
                          required
                          value={newPatient.panel_name}
                          onChange={(e) => setNewPatient({ ...newPatient, panel_name: e.target.value })}
                          className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 text-slate-900 dark:text-white"
                        >
                          <option value="">Select Panel...</option>
                          {panels.map((p) => (
                            <option key={p.id} value={p.name}>{p.name}</option>
                          ))}
                        </select>
                      </div>
                    ) : (
                      <div>
                        <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Gender</label>
                        <select
                          value={newPatient.gender}
                          onChange={(e) => setNewPatient({ ...newPatient, gender: e.target.value })}
                          className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 text-slate-900 dark:text-white"
                        >
                          <option>Male</option>
                          <option>Female</option>
                          <option>Other</option>
                        </select>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Consultant Doctor *</label>
                      <label className="flex items-center gap-1.5 text-[11px] text-blue-600 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={useTempDoc}
                          onChange={(e) => setUseTempDoc(e.target.checked)}
                        />
                        Temporary / Visiting Doctor
                      </label>
                    </div>
                    {useTempDoc ? (
                      <input
                        type="text"
                        required
                        value={newPatient.temp_consultant_name}
                        onChange={(e) => setNewPatient({ ...newPatient, temp_consultant_name: e.target.value })}
                        placeholder="Enter Visiting Doctor Name (e.g. Dr. Koshar)"
                        className="w-full px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 text-slate-900 dark:text-white"
                      />
                    ) : (
                      <select
                        required
                        value={newPatient.consultant_id}
                        onChange={(e) => setNewPatient({ ...newPatient, consultant_id: e.target.value })}
                        className="w-full px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 text-slate-900 dark:text-white"
                      >
                        <option value="">Select Permanent Consultant...</option>
                        {doctors.map((d) => (
                          <option key={d.id} value={d.id}>{d.name} ({d.specialty})</option>
                        ))}
                      </select>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={registering}
                    className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl shadow-md transition disabled:opacity-50"
                  >
                    {registering ? 'Saving Registration...' : 'Complete Registration'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
