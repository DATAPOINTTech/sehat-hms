// frontend/src/app/page.tsx
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Users, Stethoscope, Clock, AlertTriangle, Plus, RefreshCw,
  UserPlus, Search, ShieldAlert, Wallet, ArrowRightLeft, CheckCircle2,
  Banknote, FileSpreadsheet
} from 'lucide-react';
import {
  getQueue, getDoctors, callPatientToken, skipPatientToken,
  bookAppointment, getPatients, registerPatient, getPanels, getRooms,
  getActiveShift, startShiftSession, closeShiftSession, recordAdvancePayment, getShiftStaff,
  getShiftSchedules, recordShiftOutflow
} from '@/lib/api';
import {
  QueueToken, Doctor, Patient, PanelItem, Room, ShiftSession, CashLedgerEntry, ShiftSchedule
} from '@/lib/types';
import { useAuth } from '@/context/AuthContext';
import CountdownTimer from '@/components/CountdownTimer';
import PatientProfileModal from '@/components/PatientProfileModal';
import CashStatementModal from '@/components/CashStatementModal';
import PermissionGuard from '@/components/PermissionGuard';

export default function ReceptionDeskPage() {
  const router = useRouter();
  const { user, logout } = useAuth();
  const [activeTab, setActiveTab] = useState<'register' | 'queue'>('register');

  // Shift & Cash Drawer State
  const [activeShift, setActiveShift] = useState<ShiftSession | null>(null);
  const [shiftTx, setShiftTx] = useState<CashLedgerEntry[]>([]);
  const [lastClosedShift, setLastClosedShift] = useState<any | null>(null);
  const [shiftStaff, setShiftStaff] = useState<{ id: number; username: string; full_name: string; role: string; shift?: string }[]>([]);
  const [shiftSchedules, setShiftSchedules] = useState<ShiftSchedule[]>([]);
  const [isStartShiftOpen, setIsStartShiftOpen] = useState(false);
  const [isCloseShiftOpen, setIsCloseShiftOpen] = useState(false);
  const [isLedgerOpen, setIsLedgerOpen] = useState(false);
  const [isOutflowOpen, setIsOutflowOpen] = useState(false);
  const [isStatementOpen, setIsStatementOpen] = useState(false);
  const [outflowForm, setOutflowForm] = useState({
    outflow_type: 'Doctor Payout' as 'Doctor Payout' | 'Refund' | 'Over Close' | 'Handover',
    payee_name: '',
    patient_id: '',
    amount: '',
    description: '',
  });

  const [startShiftForm, setStartShiftForm] = useState({
    shift_type: 'Morning',
    is_overtime: false,
    overtime_reason: '',
    opening_cash: '0',
  });
  const [closeShiftForm, setCloseShiftForm] = useState({
    actual_cash: '',
    overtime_hours: '0',
    overtime_reason: '',
    handover_to_name: '',
    custom_handover_name: '',
    closing_notes: '',
    logout_on_close: true,
  });
  const [shiftBusy, setShiftBusy] = useState(false);
  const [shiftBannerMsg, setShiftBannerMsg] = useState<string | null>(null);

  // Patient Register & Search State
  const [patientsList, setPatientsList] = useState<Patient[]>([]);
  const [patientsLoading, setPatientsLoading] = useState(true);
  const [patientsError, setPatientsError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('All');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [panels, setPanels] = useState<PanelItem[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<number | null>(null);

  // New Registration Modal State
  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [useTempDoctor, setUseTempDoctor] = useState(false);
  const [regSaving, setRegSaving] = useState(false);
  const [regForm, setRegForm] = useState({
    patient_type: 'IPD',
    prefix: 'Mr.',
    name: '',
    surname: '',
    relation_type: 'S/o',
    guardian_name: '',
    cnic: '',
    phone: '',
    gender: 'Male',
    dob: '1990-01-01',
    address: '',
    category: 'Self-Pay',
    panel_name: '',
    panel_ref_no: '',
    consultant_id: '',
    temp_consultant_name: '',
    room_id: '',
    diagnosis: '',
    advance_amount: '',
    payment_method: 'Cash',
  });

  // Advance Payment Modal State
  const [advancePatient, setAdvancePatient] = useState<Patient | null>(null);
  const [advanceForm, setAdvanceForm] = useState({
    amount: '',
    payment_method: 'Cash',
    notes: 'IPD Advance Deposit',
  });

  // Live Queue State
  const [queue, setQueue] = useState<QueueToken[]>([]);
  const [selectedDoctorId, setSelectedDoctorId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [isWalkinModalOpen, setIsWalkinModalOpen] = useState(false);
  const [walkinPatientId, setWalkinPatientId] = useState<number>(1);
  const [walkinDoctorId, setWalkinDoctorId] = useState<number>(1);
  const [autoShiftAlert, setAutoShiftAlert] = useState<string | null>(null);

  const isAdmin = user?.role === 'Admin';

  const loadShiftState = useCallback(async () => {
    if (!user?.id) return;
    try {
      // Admin monitors the live counter shift (if any receptionist is open); regular staff load their own shift
      const res = await getActiveShift(isAdmin ? undefined : user.id);
      setActiveShift(res.active_shift);
      setShiftTx(res.transactions || []);
      setLastClosedShift(res.last_closed_shift || null);
      if (res.last_closed_shift && !res.active_shift) {
        setStartShiftForm((prev) => ({
          ...prev,
          opening_cash: String(res.last_closed_shift?.actual_cash ?? 0),
        }));
      }
    } catch (e) {
      console.error('Shift load error:', e);
    }
  }, [user?.id, isAdmin]);

  const loadPatients = useCallback(async () => {
    setPatientsLoading(true);
    setPatientsError(null);
    try {
      const res = await getPatients(searchQuery.trim() || undefined, {
        type: typeFilter,
        category: categoryFilter,
      });
      setPatientsList(res.patients || []);
    } catch (e) {
      console.error('Patients load error:', e);
      setPatientsError('Could not load patients. Please check the connection and try again.');
    } finally {
      setPatientsLoading(false);
    }
  }, [searchQuery, typeFilter, categoryFilter]);

  const fetchLiveQueue = useCallback(async () => {
    try {
      const qRes = await getQueue(selectedDoctorId || undefined);
      setQueue(qRes.queue || []);
      if (qRes.auto_shifted && qRes.auto_shifted.length > 0) {
        setAutoShiftAlert(
          `Auto-Shift Event: Token #${qRes.auto_shifted[0].skipped_token_number} exceeded 10 mins and was marked Skipped (No-Show).`
        );
        setTimeout(() => setAutoShiftAlert(null), 8000);
      }
    } catch (err) {
      console.error('Queue poll error:', err);
    }
  }, [selectedDoctorId]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadShiftState(), loadPatients(), fetchLiveQueue()]);
  }, [loadShiftState, loadPatients, fetchLiveQueue]);

  useEffect(() => {
    Promise.all([getDoctors(), getPanels(), getRooms(), getShiftStaff(), getShiftSchedules()])
      .then(([docRes, panRes, roomRes, staffRes, schedRes]) => {
        setDoctors(docRes.doctors || []);
        setPanels(panRes.panels || []);
        setRooms(roomRes.rooms || []);
        setShiftStaff(staffRes.staff || []);
        setShiftSchedules(schedRes.schedules || []);
      })
      .catch(console.error);
  }, []);

  useEffect(() => {
    if (!user?.shift) return;
    const s = user.shift.toLowerCase();
    const detected = s.includes('evening') ? 'Evening' : s.includes('night') ? 'Night' : 'Morning';
    setStartShiftForm((prev) => ({ ...prev, shift_type: detected }));
  }, [user?.shift]);

  useEffect(() => {
    loadShiftState();
  }, [loadShiftState]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadPatients();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadPatients]);

  useEffect(() => {
    fetchLiveQueue().finally(() => setLoading(false));
    const interval = setInterval(fetchLiveQueue, 5000);
    return () => clearInterval(interval);
  }, [fetchLiveQueue]);

  const handleStartShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) return;
    setShiftBusy(true);
    try {
      const res = await startShiftSession({
        user_id: user.id,
        shift_type: startShiftForm.shift_type,
        is_overtime: startShiftForm.is_overtime,
        overtime_reason: startShiftForm.overtime_reason,
        opening_cash: parseFloat(startShiftForm.opening_cash) || 0,
      });
      setIsStartShiftOpen(false);
      setShiftBannerMsg(res.message);
      setTimeout(() => setShiftBannerMsg(null), 6000);
      await loadShiftState();
    } catch (err: any) {
      alert(err.message || 'Failed to start shift');
    } finally {
      setShiftBusy(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    setShiftBusy(true);
    try {
      const handoverName =
        closeShiftForm.handover_to_name === '__custom__'
          ? closeShiftForm.custom_handover_name.trim()
          : closeShiftForm.handover_to_name;
      const actualCashNum = parseFloat(closeShiftForm.actual_cash) || 0;

      const res = await closeShiftSession({
        shift_id: activeShift.id,
        actual_cash: actualCashNum,
        overtime_hours: parseFloat(closeShiftForm.overtime_hours) || 0,
        overtime_reason: closeShiftForm.overtime_reason,
        handover_to_name: handoverName,
        closing_notes: closeShiftForm.closing_notes,
      });

      const shouldLogout = closeShiftForm.logout_on_close;
      setIsCloseShiftOpen(false);
      setCloseShiftForm({
        actual_cash: '',
        overtime_hours: '0',
        overtime_reason: '',
        handover_to_name: '',
        custom_handover_name: '',
        closing_notes: '',
        logout_on_close: true,
      });

      if (shouldLogout) {
        try {
          sessionStorage.setItem(
            'sehat_handover_notice',
            JSON.stringify({
              from: user?.full_name || 'Previous Receptionist',
              to: handoverName,
              cash: actualCashNum,
            })
          );
        } catch {
          // ignore storage error
        }
        logout();
        router.push('/login');
        return;
      }

      setShiftBannerMsg(res.message);
      setTimeout(() => setShiftBannerMsg(null), 9000);
      await loadShiftState();
    } catch (err: any) {
      alert(err.message || 'Failed to close shift');
    } finally {
      setShiftBusy(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift && !isAdmin) {
      alert('Active shift required: Please start your shift and open the cash drawer first.');
      setIsRegisterOpen(false);
      setIsStartShiftOpen(true);
      return;
    }
    if ((!useTempDoctor && !regForm.consultant_id) || (useTempDoctor && !regForm.temp_consultant_name.trim())) {
      alert('Consultant name is required. Please select a consultant or enter a temporary doctor name.');
      return;
    }
    setRegSaving(true);
    try {
      const res = await registerPatient({
        patient_type: regForm.patient_type,
        prefix: regForm.prefix,
        name: regForm.name,
        surname: regForm.surname,
        relation_type: regForm.relation_type,
        guardian_name: regForm.guardian_name,
        cnic: regForm.cnic,
        phone: regForm.phone,
        gender: regForm.gender,
        dob: regForm.dob,
        address: regForm.address,
        category: regForm.category,
        panel_name: regForm.category === 'Panel' ? regForm.panel_name : '',
        panel_ref_no: regForm.category === 'Panel' ? regForm.panel_ref_no : '',
        consultant_id: !useTempDoctor && regForm.consultant_id ? Number(regForm.consultant_id) : null,
        temp_consultant_name: useTempDoctor ? regForm.temp_consultant_name : '',
        room_id: regForm.room_id ? Number(regForm.room_id) : null,
        diagnosis: regForm.diagnosis || 'Reception Registration',
        advance_amount: parseFloat(regForm.advance_amount) || 0,
        payment_method: regForm.payment_method,
        shift_session_id: activeShift?.id ?? null,
        collected_by: user?.id ?? null,
      });

      setIsRegisterOpen(false);
      setRegForm({
        patient_type: 'IPD',
        prefix: 'Mr.',
        name: '',
        surname: '',
        relation_type: 'S/o',
        guardian_name: '',
        cnic: '',
        phone: '',
        gender: 'Male',
        dob: '1990-01-01',
        address: '',
        category: 'Self-Pay',
        panel_name: '',
        panel_ref_no: '',
        consultant_id: '',
        temp_consultant_name: '',
        room_id: '',
        diagnosis: '',
        advance_amount: '',
        payment_method: 'Cash',
      });
      setUseTempDoctor(false);
      setShiftBannerMsg(`Registered ${res.ipd_no ? `${res.ipd_no} / ` : ''}${res.mr_no} successfully.`);
      setTimeout(() => setShiftBannerMsg(null), 6000);
      await refreshAll();
      getRooms().then((r) => setRooms(r.rooms || [])).catch(() => {});
    } catch (err: any) {
      alert(err.message || 'Registration failed');
    } finally {
      setRegSaving(false);
    }
  };

  const handleAdvanceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!advancePatient) return;
    if (!activeShift && !isAdmin) {
      alert('Active shift required: Please start your shift and open the cash drawer first.');
      setAdvancePatient(null);
      setIsStartShiftOpen(true);
      return;
    }
    const amt = parseFloat(advanceForm.amount);
    if (!amt || amt <= 0) {
      alert('Enter a valid advance amount');
      return;
    }
    try {
      const res = await recordAdvancePayment({
        patient_id: advancePatient.id,
        amount: amt,
        payment_method: advanceForm.payment_method,
        notes: advanceForm.notes,
        shift_session_id: activeShift?.id ?? null,
        collected_by: user?.id ?? null,
      });
      setAdvancePatient(null);
      setAdvanceForm({ amount: '', payment_method: 'Cash', notes: 'IPD Advance Deposit' });
      setShiftBannerMsg(res.message);
      setTimeout(() => setShiftBannerMsg(null), 6000);
      await loadShiftState();
    } catch (err: any) {
      alert(err.message || 'Advance payment failed');
    }
  };

  const handleOutflowSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(outflowForm.amount);
    if (!amt || amt <= 0) {
      alert('Enter a valid positive amount');
      return;
    }
    setShiftBusy(true);
    try {
      const res = await recordShiftOutflow({
        shift_session_id: activeShift?.id ?? null,
        user_id: user?.id ?? null,
        patient_id: outflowForm.patient_id ? Number(outflowForm.patient_id) : null,
        outflow_type: outflowForm.outflow_type,
        payee_name: outflowForm.payee_name,
        amount: amt,
        description: outflowForm.description,
      });
      setIsOutflowOpen(false);
      setOutflowForm({
        outflow_type: 'Doctor Payout',
        payee_name: '',
        patient_id: '',
        amount: '',
        description: '',
      });
      setShiftBannerMsg(res.message);
      setTimeout(() => setShiftBannerMsg(null), 6000);
      await loadShiftState();
    } catch (err: any) {
      alert(err.message || 'Failed to record drawer outflow');
    } finally {
      setShiftBusy(false);
    }
  };

  const handleCall = async (tokenId: number) => {
    try {
      await callPatientToken(tokenId);
      fetchLiveQueue();
    } catch (e) {
      alert('Error calling patient: ' + e);
    }
  };

  const handleSkip = async (tokenId: number) => {
    try {
      await skipPatientToken(tokenId);
      fetchLiveQueue();
    } catch (e) {
      alert('Error skipping patient: ' + e);
    }
  };

  const handleWalkinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await bookAppointment({
        patient_id: walkinPatientId,
        doctor_id: walkinDoctorId,
        booking_source: 'Walk-in',
        appointment_date: new Date().toISOString().split('T')[0],
        time_slot: 'Walk-in Now',
        symptoms: 'Walk-in Clinic Visit',
      });
      setIsWalkinModalOpen(false);
      fetchLiveQueue();
    } catch (e) {
      alert('Walk-in booking error: ' + e);
    }
  };

  const availableRooms = rooms.filter((r) => r.status === 'Available');
  const expectedCash = Number(activeShift?.expected_cash ?? 0);
  const actualCashInput = parseFloat(closeShiftForm.actual_cash);
  const previewDiscrepancy = !isNaN(actualCashInput) ? actualCashInput - expectedCash : null;

  const waitingTokens = queue.filter((t) => t.status === 'Waiting');
  const calledTokens = queue.filter((t) => t.status === 'Called');
  const inConsultationTokens = queue.filter((t) => t.status === 'In Consultation');

  return (
    <PermissionGuard permission="reception">
      <div className="space-y-5">
        {/* Shift Cash Drawer Control Bar (Anti-Theft Accountability) */}
        {isAdmin ? (
          <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-indigo-950 via-slate-900 to-blue-950 text-white shadow-lg border border-indigo-800/50">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/25 text-indigo-200 border border-indigo-400/30 text-[11px] font-bold">
                    Admin Supervisor Mode
                  </span>
                  {activeShift ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[11px] font-bold">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      Active Counter Shift: {activeShift.full_name} ({activeShift.shift_type})
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full bg-slate-700/70 text-slate-300 text-[11px] font-semibold">
                      No receptionist currently on active shift
                    </span>
                  )}
                </div>
                {activeShift ? (
                  <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
                    <div>
                      <span className="text-indigo-300">Opening Float:</span>{' '}
                      <strong className="font-mono">Rs. {Number(activeShift.opening_cash).toLocaleString()}</strong>
                    </div>
                    <div>
                      <span className="text-indigo-300">Cash Collected:</span>{' '}
                      <strong className="font-mono text-emerald-300">+Rs. {Number(activeShift.cash_in || 0).toLocaleString()}</strong>
                    </div>
                    <div>
                      <span className="text-indigo-300">Counter Drawer Expected:</span>{' '}
                      <strong className="font-mono text-base text-white">Rs. {expectedCash.toLocaleString()}</strong>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-300 pt-1">
                    You are signed in as <strong>System Administrator</strong>. Receptionists must start a shift on their own account before registering patients.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => setIsRegisterOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl shadow transition"
                >
                  <UserPlus className="w-4 h-4" />
                  + Register Patient
                </button>
                <button
                  onClick={() => setIsStatementOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold rounded-xl transition"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Cash Statement
                </button>
                {activeShift && (
                  <button
                    onClick={() => setIsLedgerOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold rounded-xl transition"
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    Counter Ledger ({shiftTx.length})
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : activeShift ? (
          <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-slate-900 via-blue-950 to-indigo-950 text-white shadow-lg border border-blue-800/40">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[11px] font-bold">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    Shift Open • {activeShift.shift_type}
                  </span>
                  {activeShift.is_overtime === 1 && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-400/30 text-[11px] font-bold">
                      Overtime Active
                    </span>
                  )}
                  <span className="text-xs text-blue-200">
                    Seated: <strong className="text-white">{user?.full_name}</strong>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
                  <div>
                    <span className="text-blue-300">Opening Float:</span>{' '}
                    <strong className="font-mono">Rs. {Number(activeShift.opening_cash).toLocaleString()}</strong>
                  </div>
                  <div>
                    <span className="text-blue-300">Cash Collected:</span>{' '}
                    <strong className="font-mono text-emerald-300">+Rs. {Number(activeShift.cash_in || 0).toLocaleString()}</strong>
                  </div>
                  <div>
                    <span className="text-blue-300">Cash Out:</span>{' '}
                    <strong className="font-mono text-rose-300">-Rs. {Number(activeShift.cash_out || 0).toLocaleString()}</strong>
                  </div>
                  <div>
                    <span className="text-blue-300">Drawer Expected:</span>{' '}
                    <strong className="font-mono text-base text-white">Rs. {expectedCash.toLocaleString()}</strong>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => setIsRegisterOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl shadow transition"
                >
                  <UserPlus className="w-4 h-4" />
                  + Register Patient
                </button>
                <button
                  onClick={() => setIsOutflowOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-xl shadow transition"
                >
                  <Banknote className="w-3.5 h-3.5" />
                  Pay / Outflow
                </button>
                <button
                  onClick={() => setIsStatementOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold rounded-xl transition"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Cash Statement
                </button>
                <button
                  onClick={() => setIsLedgerOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold rounded-xl transition"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  Shift Ledger ({shiftTx.length})
                </button>
                <button
                  onClick={() => {
                    setCloseShiftForm((prev) => ({ ...prev, actual_cash: String(expectedCash) }));
                    setIsCloseShiftOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black rounded-xl shadow transition"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  Close &amp; Handover Shift
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border-2 border-amber-400/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-black text-slate-900 dark:text-white">
                  No Active Shift / Cash Drawer Session for {user?.full_name}
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  You must start your shift and verify the opening cash drawer float before registering patients or collecting advances.
                  {lastClosedShift && (
                    <span className="ml-1 font-semibold">
                      (Last closed by {lastClosedShift.full_name}: Rs. {Number(lastClosedShift.actual_cash ?? 0).toLocaleString()})
                    </span>
                  )}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => setIsStartShiftOpen(true)}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-black rounded-xl shadow transition"
              >
                Start Shift &amp; Open Drawer
              </button>
            </div>
          </div>
        )}

        {shiftBannerMsg && (
          <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-xs font-bold flex items-center justify-between">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              {shiftBannerMsg}
            </span>
            <button onClick={() => setShiftBannerMsg(null)} className="underline">Dismiss</button>
          </div>
        )}

        {autoShiftAlert && (
          <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs flex items-center justify-between">
            <span className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              {autoShiftAlert}
            </span>
            <button onClick={() => setAutoShiftAlert(null)} className="underline font-bold">Dismiss</button>
          </div>
        )}

        {/* Reception Sub-Tabs */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 text-xs font-bold">
            <button
              onClick={() => setActiveTab('register')}
              className={`px-4 py-2 rounded-xl flex items-center gap-1.5 transition ${
                activeTab === 'register'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <FileSpreadsheet className="w-4 h-4" />
              Hospital Patient Register ({patientsLoading && patientsList.length === 0 ? '...' : patientsList.length})
            </button>
            <button
              onClick={() => setActiveTab('queue')}
              className={`px-4 py-2 rounded-xl flex items-center gap-1.5 transition ${
                activeTab === 'queue'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Clock className="w-4 h-4" />
              Live Doctor Queue ({waitingTokens.length + calledTokens.length + inConsultationTokens.length})
            </button>
          </div>

          <button
            onClick={refreshAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        {/* TAB 1: Hospital Patient Register */}
        {activeTab === 'register' && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
            {/* Search + Type/Category Filter Bar */}
            <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by IPD No, MR No, Name, Surname, CNIC, or Phone..."
                  className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                {['All', 'IPD', 'OPD', 'EPD', 'Package Patient'].map((t) => (
                  <button
                    key={t}
                    onClick={() => setTypeFilter(t)}
                    className={`px-2.5 py-1.5 rounded-lg transition ${
                      typeFilter === t
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                    }`}
                  >
                    {t}
                  </button>
                ))}
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="ml-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
                >
                  <option value="All">All Categories</option>
                  <option value="Self-Pay">Self-Pay Only</option>
                  <option value="Panel">Panel Patients Only</option>
                </select>
              </div>
            </div>

            {/* Hospital Register Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500 uppercase font-bold text-[11px]">
                  <tr>
                    <th className="px-4 py-3">IPD / MR No</th>
                    <th className="px-3 py-3">Prefix</th>
                    <th className="px-3 py-3">Name</th>
                    <th className="px-3 py-3">S/o or W/o</th>
                    <th className="px-3 py-3">Surname</th>
                    <th className="px-3 py-3">Room No</th>
                    <th className="px-3 py-3">Consultant Name</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3">Category / Panel</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {patientsLoading && patientsList.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-slate-400">
                        <span className="inline-flex items-center gap-2">
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          Loading patients...
                        </span>
                      </td>
                    </tr>
                  ) : null}
                  {!patientsLoading && patientsError && patientsList.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-rose-500">
                        {patientsError}
                      </td>
                    </tr>
                  ) : null}
                  {!patientsLoading && !patientsError && patientsList.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-slate-400">
                        No patients found matching your search or filter.
                      </td>
                    </tr>
                  ) : null}
                  {patientsLoading && patientsList.length > 0 ? (
                    <tr>
                      <td colSpan={10} className="py-2 text-center text-slate-400">
                        <span className="inline-flex items-center gap-2">
                          <RefreshCw className="w-3 h-3 animate-spin" />
                          Updating patient list...
                        </span>
                      </td>
                    </tr>
                  ) : null}
                  {patientsList.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition">
                      <td className="px-4 py-3 whitespace-nowrap">
                        {p.ipd_no ? (
                          <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300 block">
                            {p.ipd_no}
                          </span>
                        ) : null}
                        <span className="font-mono text-[11px] text-blue-600 dark:text-blue-400">{p.mr_no}</span>
                      </td>
                      <td className="px-3 py-3 text-slate-600 dark:text-slate-300">{p.prefix || 'Mr.'}</td>
                      <td className="px-3 py-3">
                        <button
                          onClick={() => setSelectedPatientId(p.id)}
                          className="font-bold text-slate-900 dark:text-white hover:text-blue-600 text-left"
                        >
                          {p.name}
                        </button>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {p.phone}{p.cnic ? ` • ${p.cnic}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-slate-600 dark:text-slate-300">
                        {p.guardian_name ? (
                          <span>
                            <strong className="text-[10px] text-slate-400 mr-1">{p.relation_type || 'S/o'}</strong>
                            {p.guardian_name}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3 font-medium text-slate-800 dark:text-slate-200">{p.surname || '—'}</td>
                      <td className="px-3 py-3 font-mono font-semibold text-slate-700 dark:text-slate-300">
                        {p.display_room || '—'}
                      </td>
                      <td className="px-3 py-3">
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {p.display_consultant || '—'}
                        </span>
                        {p.temp_consultant_name && (
                          <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                            Temp
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                          p.patient_status === 'Admitted'
                            ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300'
                            : p.patient_status === 'Emergency'
                            ? 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                        }`}>
                          {p.patient_status || 'Registered'}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <span className="font-semibold text-slate-700 dark:text-slate-300 block">
                          {p.patient_type || 'OPD'}
                        </span>
                        {p.category === 'Panel' && p.panel_name ? (
                          <span className="text-[10px] text-emerald-700 dark:text-emerald-400 font-bold">
                            {p.panel_name}
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400">Self-Pay</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                        <button
                          onClick={() => {
                            if (!activeShift && !isAdmin) {
                              setIsStartShiftOpen(true);
                              return;
                            }
                            setAdvancePatient(p);
                          }}
                          title={activeShift || isAdmin ? 'Record Advance Payment' : 'Start your shift first to record advance'}
                          className={`px-2 py-1 text-[11px] font-bold border rounded-lg transition ${
                            activeShift || isAdmin
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-400 border-slate-200 dark:border-slate-700 cursor-not-allowed'
                          }`}
                        >
                          + Advance
                        </button>
                        <button
                          onClick={() => setSelectedPatientId(p.id)}
                          className="px-2.5 py-1 text-[11px] font-bold bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 rounded-lg hover:bg-blue-100"
                        >
                          View Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 2: Live Doctor Queue Board */}
        {activeTab === 'queue' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2 overflow-x-auto pb-1 text-xs">
                <button
                  onClick={() => setSelectedDoctorId(null)}
                  className={`px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap ${
                    selectedDoctorId === null
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  All Doctors ({doctors.length})
                </button>
                {doctors.map((doc) => (
                  <button
                    key={doc.id}
                    onClick={() => setSelectedDoctorId(doc.id)}
                    className={`px-3 py-1.5 rounded-xl font-bold transition whitespace-nowrap flex items-center gap-1.5 ${
                      selectedDoctorId === doc.id
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <span>{doc.name}</span>
                    <span className="px-1.5 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-full text-[10px]">
                      {doc.room_no}
                    </span>
                  </button>
                ))}
              </div>

              <button
                onClick={() => setIsWalkinModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow transition"
              >
                <Plus className="w-4 h-4" />
                Issue Walk-In Token
              </button>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Users className="w-5 h-5 text-blue-600" />
                  Live Doctor Queue Board
                </h2>
                <span className="text-xs text-slate-400">Auto-syncs every 5s</span>
              </div>

              {loading ? (
                <div className="py-16 text-center text-slate-400 text-sm">Loading Live Queue...</div>
              ) : queue.length === 0 ? (
                <div className="py-16 text-center text-slate-400 text-sm">
                  No active tokens in queue. Issue a walk-in token above.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {queue.map((token) => (
                    <div
                      key={token.id}
                      className="p-4 sm:px-6 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition flex flex-col md:flex-row md:items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-4">
                        <div className={`w-14 h-14 rounded-2xl flex flex-col items-center justify-center font-black shadow-sm ${
                          token.status === 'Called'
                            ? 'bg-blue-600 text-white ring-4 ring-blue-500/20 animate-pulse'
                            : token.status === 'In Consultation'
                            ? 'bg-purple-600 text-white'
                            : token.status === 'Skipped (No-Show)'
                            ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 line-through'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                        }`}>
                          <span className="text-[10px] uppercase font-bold tracking-wider leading-none">Token</span>
                          <span className="text-xl leading-none mt-1">#{token.token_number}</span>
                        </div>

                        <div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => setSelectedPatientId(token.patient_id)}
                              className="font-bold text-base text-slate-900 dark:text-white hover:text-blue-600 transition text-left"
                            >
                              {token.patient_name}
                            </button>
                            <span className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950 px-2 py-0.5 rounded border border-blue-200 dark:border-blue-800">
                              {token.mr_no}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-1">
                            Doctor: <strong className="text-slate-700 dark:text-slate-300">{token.doctor_name}</strong> ({token.room_no}) • {token.phone}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 self-start md:self-center">
                        <span className="text-xs px-3 py-1 rounded-full font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {token.status}
                        </span>

                        {token.status === 'Called' && token.called_at && (
                          <CountdownTimer
                            calledAt={token.called_at}
                            tokenId={token.id}
                            doctorName={token.doctor_name}
                            onAutoShift={fetchLiveQueue}
                          />
                        )}

                        {token.status === 'Waiting' && (
                          <button
                            onClick={() => handleCall(token.id)}
                            className="px-3 py-1 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-lg"
                          >
                            Call Patient
                          </button>
                        )}

                        {token.status === 'Called' && (
                          <button
                            onClick={() => handleSkip(token.id)}
                            className="px-2.5 py-1 text-xs font-semibold border border-red-200 text-red-600 rounded-lg"
                          >
                            Skip (No-Show)
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* MODAL: Start Shift & Opening Cash Drawer */}
        {isStartShiftOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h3 className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                  <Banknote className="w-5 h-5 text-emerald-600" />
                  Start Shift &amp; Verify Cash Drawer
                </h3>
                <button onClick={() => setIsStartShiftOpen(false)} className="text-slate-400">✕</button>
              </div>
              <form onSubmit={handleStartShift} className="space-y-3.5 text-xs">
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">Shift Schedule</label>
                  <select
                    value={startShiftForm.shift_type}
                    onChange={(e) => setStartShiftForm({ ...startShiftForm, shift_type: e.target.value })}
                    className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                  >
                    {shiftSchedules.length > 0 ? (
                      shiftSchedules.map((s) => (
                        <option key={s.id} value={s.shift_name}>
                          {s.shift_name} Shift ({s.start_time} - {s.end_time})
                        </option>
                      ))
                    ) : (
                      <>
                        <option value="Morning">Morning Shift (08:00 AM - 04:00 PM)</option>
                        <option value="Evening">Evening Shift (04:00 PM - 12:00 AM)</option>
                        <option value="Night">Night Shift (12:00 AM - 08:00 AM)</option>
                      </>
                    )}
                    <option value="Overtime">Overtime Duty</option>
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">Opening Cash in Drawer (Rs.) *</label>
                  {lastClosedShift && lastClosedShift.actual_cash !== null && (
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Previous shift ({lastClosedShift.full_name}) closed with{' '}
                      <strong className="font-mono text-slate-700 dark:text-slate-200">
                        Rs. {Number(lastClosedShift.actual_cash).toLocaleString()}
                      </strong>
                    </p>
                  )}
                  <input
                    type="number"
                    min="0"
                    required
                    value={startShiftForm.opening_cash}
                    onChange={(e) => setStartShiftForm({ ...startShiftForm, opening_cash: e.target.value })}
                    className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono font-bold"
                  />
                  {lastClosedShift && lastClosedShift.actual_cash !== null && (() => {
                    const prevCash = Number(lastClosedShift.actual_cash);
                    const openNum = parseFloat(startShiftForm.opening_cash);
                    const diff = !isNaN(openNum) ? openNum - prevCash : 0;
                    if (Math.abs(diff) <= 0.5) return null;
                    return (
                      <p className={`mt-1.5 text-[11px] font-bold ${diff < 0 ? 'text-red-600' : 'text-amber-600'}`}>
                        {diff < 0
                          ? `⚠ Handover Shortage of Rs. ${Math.abs(diff).toLocaleString()} vs previous closing (Rs. ${prevCash.toLocaleString()}) — will be flagged for Admin Audit!`
                          : `⚠ Handover Excess of Rs. ${diff.toLocaleString()} vs previous closing (Rs. ${prevCash.toLocaleString()}) — will be flagged for Admin Audit.`}
                      </p>
                    );
                  })()}
                </div>

                <label className="flex items-center gap-2 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={startShiftForm.is_overtime}
                    onChange={(e) => setStartShiftForm({ ...startShiftForm, is_overtime: e.target.checked })}
                  />
                  <span className="font-semibold text-amber-700 dark:text-amber-400">Mark as Overtime Shift</span>
                </label>

                {(startShiftForm.is_overtime || startShiftForm.shift_type === 'Overtime') && (
                  <div>
                    <label className="font-semibold text-slate-700 dark:text-slate-300">Overtime Reason / Covering For</label>
                    <input
                      type="text"
                      value={startShiftForm.overtime_reason}
                      onChange={(e) => setStartShiftForm({ ...startShiftForm, overtime_reason: e.target.value })}
                      placeholder="e.g. Covering evening shift shortage"
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={shiftBusy}
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow transition"
                >
                  {shiftBusy ? 'Opening Drawer...' : 'Confirm & Open Shift'}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* MODAL: Close & Reconcile Shift Handover */}
        {isCloseShiftOpen && activeShift && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
            <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h3 className="font-bold text-base text-slate-900 dark:text-white">
                  Shift Closing &amp; Cash Handover Reconciliation
                </h3>
                <button onClick={() => setIsCloseShiftOpen(false)} className="text-slate-400">✕</button>
              </div>

              <div className="grid grid-cols-3 gap-2 text-xs bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
                <div>
                  <span className="text-slate-500 block">Opening Cash</span>
                  <strong className="font-mono">Rs. {Number(activeShift.opening_cash).toLocaleString()}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Cash Collected</span>
                  <strong className="font-mono text-emerald-600">+Rs. {Number(activeShift.cash_in || 0).toLocaleString()}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">System Expected</span>
                  <strong className="font-mono text-blue-600 text-sm">Rs. {expectedCash.toLocaleString()}</strong>
                </div>
              </div>

              <form onSubmit={handleCloseShift} className="space-y-3.5 text-xs">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300">Actual Counted Cash in Drawer (Rs.) *</label>
                  <input
                    type="number"
                    required
                    value={closeShiftForm.actual_cash}
                    onChange={(e) => setCloseShiftForm({ ...closeShiftForm, actual_cash: e.target.value })}
                    className="w-full mt-1 px-3 py-2 text-base border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono font-black"
                  />
                  {previewDiscrepancy !== null && Math.abs(previewDiscrepancy) > 0.5 && (
                    <p className={`mt-1.5 font-bold ${previewDiscrepancy < 0 ? 'text-red-600' : 'text-amber-600'}`}>
                      {previewDiscrepancy < 0
                        ? `⚠ Drawer Shortage of Rs. ${Math.abs(previewDiscrepancy).toLocaleString()} — will be flagged for Admin Audit!`
                        : `⚠ Drawer Excess of Rs. ${previewDiscrepancy.toLocaleString()} — will be flagged for Admin Audit.`}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold text-slate-700 dark:text-slate-300">Overtime Hours (if any)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={closeShiftForm.overtime_hours}
                      onChange={(e) => setCloseShiftForm({ ...closeShiftForm, overtime_hours: e.target.value })}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 dark:text-slate-300">Handover To (Next Receptionist)</label>
                    <select
                      value={closeShiftForm.handover_to_name}
                      onChange={(e) => setCloseShiftForm({ ...closeShiftForm, handover_to_name: e.target.value })}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    >
                      <option value="">Select Incoming Staff / Safe Drop...</option>
                      {shiftStaff
                        .filter((s) => s.id !== user?.id)
                        .map((s) => (
                          <option key={s.id} value={s.full_name}>
                            {s.full_name} ({s.role}{s.shift ? ` • ${s.shift.split(' ')[0]}` : ''})
                          </option>
                        ))}
                      <option value="__custom__">Other Staff / Manager Safe Drop</option>
                    </select>
                  </div>
                </div>

                {closeShiftForm.handover_to_name === '__custom__' && (
                  <div>
                    <label className="font-semibold text-slate-700 dark:text-slate-300">Enter Name / Safe Drop Details</label>
                    <input
                      type="text"
                      required
                      value={closeShiftForm.custom_handover_name}
                      onChange={(e) => setCloseShiftForm({ ...closeShiftForm, custom_handover_name: e.target.value })}
                      placeholder="e.g. Manager Safe Drop / Name"
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    />
                  </div>
                )}

                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300">Closing / Explanation Notes</label>
                  <textarea
                    rows={2}
                    value={closeShiftForm.closing_notes}
                    onChange={(e) => setCloseShiftForm({ ...closeShiftForm, closing_notes: e.target.value })}
                    placeholder="Explain any shortage, advance, or handover notes..."
                    className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                  />
                </div>

                <label className="flex items-center gap-2 cursor-pointer p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900">
                  <input
                    type="checkbox"
                    checked={closeShiftForm.logout_on_close}
                    onChange={(e) => setCloseShiftForm({ ...closeShiftForm, logout_on_close: e.target.checked })}
                  />
                  <span className="font-semibold text-blue-900 dark:text-blue-200">
                    Sign out after closing so the incoming receptionist can sign in under their own account
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={shiftBusy}
                  className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-black rounded-xl shadow transition"
                >
                  {shiftBusy ? 'Closing Shift...' : 'Lock & Submit Shift Handover'}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* MODAL: Active Shift Cash Ledger */}
        {isLedgerOpen && activeShift && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4 max-h-[85vh] flex flex-col">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h3 className="font-bold text-base text-slate-900 dark:text-white">
                  Current Shift Cashflow Log ({activeShift.shift_type} — {user?.full_name})
                </h3>
                <button onClick={() => setIsLedgerOpen(false)} className="text-slate-400">✕</button>
              </div>
              <div className="overflow-y-auto flex-1 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {shiftTx.length === 0 ? (
                  <p className="py-10 text-center text-slate-400">No cash transactions recorded in this shift yet.</p>
                ) : (
                  shiftTx.map((tx) => (
                    <div key={tx.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{tx.description}</p>
                        <p className="text-[11px] text-slate-400">
                          {tx.entry_type} • {tx.payment_method} • {tx.created_at}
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

        {/* MODAL: Full Hospital Patient Registration */}
        {isRegisterOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
            <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden my-4">
              <div className="flex items-center justify-between px-6 py-4 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800">
                <h3 className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                  <UserPlus className="w-5 h-5 text-blue-600" />
                  Hospital Patient Registration (OPD / IPD / EPD / Package)
                </h3>
                <button onClick={() => setIsRegisterOpen(false)} className="text-slate-400">✕</button>
              </div>

              <form onSubmit={handleRegisterSubmit} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(['OPD', 'IPD', 'EPD', 'Package Patient'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setRegForm({ ...regForm, patient_type: t })}
                      className={`py-2 px-2 font-bold rounded-xl border transition ${
                        regForm.patient_type === t
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-12 gap-3">
                  <div className="col-span-3">
                    <label className="font-semibold">Prefix</label>
                    <select
                      value={regForm.prefix}
                      onChange={(e) => setRegForm({ ...regForm, prefix: e.target.value })}
                      className="w-full mt-1 px-2.5 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    >
                      <option>Mr.</option>
                      <option>Mrs.</option>
                      <option>Ms.</option>
                      <option>Master</option>
                      <option>Baby of</option>
                    </select>
                  </div>
                  <div className="col-span-5">
                    <label className="font-semibold">Patient Name *</label>
                    <input
                      type="text"
                      required
                      value={regForm.name}
                      onChange={(e) => setRegForm({ ...regForm, name: e.target.value })}
                      placeholder="First Name"
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    />
                  </div>
                  <div className="col-span-4">
                    <label className="font-semibold">Surname</label>
                    <input
                      type="text"
                      value={regForm.surname}
                      onChange={(e) => setRegForm({ ...regForm, surname: e.target.value })}
                      placeholder="Surname / Caste"
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-12 gap-3">
                  <div className="col-span-3">
                    <label className="font-semibold">S/o or W/o</label>
                    <select
                      value={regForm.relation_type}
                      onChange={(e) => setRegForm({ ...regForm, relation_type: e.target.value })}
                      className="w-full mt-1 px-2.5 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    >
                      <option>S/o</option>
                      <option>W/o</option>
                      <option>D/o</option>
                      <option>C/o</option>
                    </select>
                  </div>
                  <div className="col-span-9">
                    <label className="font-semibold">Father / Husband Name</label>
                    <input
                      type="text"
                      value={regForm.guardian_name}
                      onChange={(e) => setRegForm({ ...regForm, guardian_name: e.target.value })}
                      placeholder="Guardian Full Name"
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="font-semibold">CNIC</label>
                    <input
                      type="text"
                      value={regForm.cnic}
                      onChange={(e) => setRegForm({ ...regForm, cnic: e.target.value })}
                      placeholder="42101-1234567-1"
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-semibold">Mobile Phone *</label>
                    <input
                      type="text"
                      required
                      value={regForm.phone}
                      onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })}
                      placeholder="0300-1234567"
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-semibold">Gender</label>
                    <select
                      value={regForm.gender}
                      onChange={(e) => setRegForm({ ...regForm, gender: e.target.value })}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    >
                      <option>Male</option>
                      <option>Female</option>
                      <option>Other</option>
                    </select>
                  </div>
                </div>

                {/* Consultant (Permanent OR Temporary) & Room */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-semibold">Consultant Doctor *</label>
                      <label className="flex items-center gap-1 text-[11px] text-blue-600 font-bold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={useTempDoctor}
                          onChange={(e) => setUseTempDoctor(e.target.checked)}
                        />
                        Temporary Doctor
                      </label>
                    </div>
                    {useTempDoctor ? (
                      <input
                        type="text"
                        required
                        value={regForm.temp_consultant_name}
                        onChange={(e) => setRegForm({ ...regForm, temp_consultant_name: e.target.value })}
                        placeholder="Enter Visiting Doctor Name (e.g. Dr. Koshar)"
                        className="w-full px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                      />
                    ) : (
                      <select
                        required
                        value={regForm.consultant_id}
                        onChange={(e) => setRegForm({ ...regForm, consultant_id: e.target.value })}
                        className="w-full px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                      >
                        <option value="">Select Consultant...</option>
                        {doctors.map((d) => (
                          <option key={d.id} value={d.id}>{d.name} ({d.specialty})</option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div>
                    <label className="font-semibold block mb-1">Assign Room / Bed (IPD / Package)</label>
                    <select
                      value={regForm.room_id}
                      onChange={(e) => setRegForm({ ...regForm, room_id: e.target.value })}
                      className="w-full px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    >
                      <option value="">No Room / Outpatient</option>
                      {availableRooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.room_number} ({r.ward_category} - Rs. {Number(r.daily_rate).toLocaleString()}/day)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Category & Approved Panels */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="font-semibold">Billing Category</label>
                    <select
                      value={regForm.category}
                      onChange={(e) => setRegForm({ ...regForm, category: e.target.value })}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    >
                      <option value="Self-Pay">Self-Pay (Private)</option>
                      <option value="Panel">Approved Panel</option>
                    </select>
                  </div>

                  {regForm.category === 'Panel' && (
                    <>
                      <div>
                        <label className="font-semibold">Approved Panel *</label>
                        <select
                          required
                          value={regForm.panel_name}
                          onChange={(e) => setRegForm({ ...regForm, panel_name: e.target.value })}
                          className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                        >
                          <option value="">Select Panel...</option>
                          {panels.map((p) => (
                            <option key={p.id} value={p.name}>{p.name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="font-semibold">Panel Ref / Emp No</label>
                        <input
                          type="text"
                          value={regForm.panel_ref_no}
                          onChange={(e) => setRegForm({ ...regForm, panel_ref_no: e.target.value })}
                          placeholder="Policy / Employee ID"
                          className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                        />
                      </div>
                    </>
                  )}
                </div>

                {/* Optional Advance Payment into Active Shift Drawer */}
                <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50">
                  <div>
                    <label className="font-semibold text-emerald-900 dark:text-emerald-300">
                      Initial Advance / Deposit (Rs.)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={regForm.advance_amount}
                      onChange={(e) => setRegForm({ ...regForm, advance_amount: e.target.value })}
                      placeholder="0 (Optional)"
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-emerald-900 dark:text-emerald-300">Payment Mode</label>
                    <select
                      value={regForm.payment_method}
                      onChange={(e) => setRegForm({ ...regForm, payment_method: e.target.value })}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    >
                      <option value="Cash">Cash (Shift Drawer)</option>
                      <option value="Bank Transfer">Bank Transfer</option>
                      <option value="Card">Debit / Credit Card</option>
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={regSaving}
                  className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm rounded-xl shadow-md transition disabled:opacity-50"
                >
                  {regSaving ? 'Saving Registration...' : 'Save Patient Registration'}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* MODAL: Record Advance Payment */}
        {advancePatient && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h3 className="font-bold text-base text-slate-900 dark:text-white">
                  Record Advance Deposit
                </h3>
                <button onClick={() => setAdvancePatient(null)} className="text-slate-400">✕</button>
              </div>
              <p className="text-xs text-slate-500">
                Patient: <strong>{advancePatient.prefix} {advancePatient.name} {advancePatient.surname}</strong> ({advancePatient.ipd_no || advancePatient.mr_no})
              </p>
              <form onSubmit={handleAdvanceSubmit} className="space-y-3.5 text-xs">
                <div>
                  <label className="font-semibold">Advance Amount (Rs.) *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={advanceForm.amount}
                    onChange={(e) => setAdvanceForm({ ...advanceForm, amount: e.target.value })}
                    placeholder="e.g. 20000"
                    className="w-full mt-1 px-3 py-2 text-base border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="font-semibold">Payment Method</label>
                  <select
                    value={advanceForm.payment_method}
                    onChange={(e) => setAdvanceForm({ ...advanceForm, payment_method: e.target.value })}
                    className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                  >
                    <option value="Cash">Cash (Shift Drawer)</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Card">Debit / Credit Card</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold">Receipt Note</label>
                  <input
                    type="text"
                    value={advanceForm.notes}
                    onChange={(e) => setAdvanceForm({ ...advanceForm, notes: e.target.value })}
                    className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow"
                >
                  Confirm Advance Receipt
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Walk-in Modal */}
        {isWalkinModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <h3 className="font-bold text-base text-slate-900 dark:text-white">Issue Walk-In Queue Token</h3>
              <form onSubmit={handleWalkinSubmit} className="space-y-4">
                <div>
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Select Patient</label>
                  <select
                    value={walkinPatientId}
                    onChange={(e) => setWalkinPatientId(Number(e.target.value))}
                    className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                  >
                    {patientsList.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.ipd_no ? `${p.ipd_no} / ` : ''}{p.mr_no} - {p.name} ({p.phone})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Select Doctor</label>
                  <select
                    value={walkinDoctorId}
                    onChange={(e) => setWalkinDoctorId(Number(e.target.value))}
                    className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                  >
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.specialty} - {d.room_no})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsWalkinModalOpen(false)}
                    className="px-4 py-2 text-xs font-semibold text-slate-500"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-md"
                  >
                    Generate Token
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Patient Profile Modal */}
        {selectedPatientId && (
          <PatientProfileModal
            patientId={selectedPatientId}
            onClose={() => setSelectedPatientId(null)}
            onUpdate={refreshAll}
          />
        )}

        {/* MODAL: Record Drawer Outflow (Doctor Payout / Refund / Over Close / Handover) */}
        {isOutflowOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <h3 className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                  <Banknote className="w-5 h-5 text-rose-600" />
                  Record Cash Drawer Outflow
                </h3>
                <button onClick={() => setIsOutflowOpen(false)} className="text-slate-400">✕</button>
              </div>
              <form onSubmit={handleOutflowSubmit} className="space-y-3.5 text-xs">
                <div>
                  <label className="font-semibold">Outflow Type *</label>
                  <select
                    value={outflowForm.outflow_type}
                    onChange={(e) => setOutflowForm({ ...outflowForm, outflow_type: e.target.value as any })}
                    className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                  >
                    <option value="Doctor Payout">Doctor / Payee Payout (from drawer)</option>
                    <option value="Refund">Patient Refund</option>
                    <option value="Over Close">Over Close (Safe Drop to Rs. 0)</option>
                    <option value="Handover">Cash Handover to Next Staff</option>
                  </select>
                </div>

                {outflowForm.outflow_type !== 'Over Close' && (
                  <div>
                    <label className="font-semibold">
                      {outflowForm.outflow_type === 'Doctor Payout' ? 'Doctor / Payee Name *' : 'Payee / Recipient Name'}
                    </label>
                    <input
                      type="text"
                      required={outflowForm.outflow_type === 'Doctor Payout'}
                      value={outflowForm.payee_name}
                      onChange={(e) => setOutflowForm({ ...outflowForm, payee_name: e.target.value })}
                      placeholder={outflowForm.outflow_type === 'Doctor Payout' ? 'e.g. DR FAISAL RAJPUT' : 'Name'}
                      className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                    />
                  </div>
                )}

                <div>
                  <label className="font-semibold">Related Patient (Optional)</label>
                  <select
                    value={outflowForm.patient_id}
                    onChange={(e) => setOutflowForm({ ...outflowForm, patient_id: e.target.value })}
                    className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                  >
                    <option value="">None / General</option>
                    {patientsList.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.ipd_no ? `${p.ipd_no} / ` : ''}{p.mr_no} — {p.name} {p.surname}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="font-semibold">Amount (Rs.) *</label>
                  <div className="flex gap-2 mt-1">
                    <input
                      type="number"
                      min="1"
                      required
                      value={outflowForm.amount}
                      onChange={(e) => setOutflowForm({ ...outflowForm, amount: e.target.value })}
                      placeholder="e.g. 9000"
                      className="w-full px-3 py-2 text-base border rounded-xl dark:bg-slate-800 dark:border-slate-700 font-mono font-bold"
                    />
                    {outflowForm.outflow_type === 'Over Close' && expectedCash > 0 && (
                      <button
                        type="button"
                        onClick={() => setOutflowForm({ ...outflowForm, amount: String(expectedCash) })}
                        className="px-3 py-2 bg-amber-100 text-amber-800 font-bold rounded-xl whitespace-nowrap"
                      >
                        Drop All ({expectedCash.toLocaleString()})
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="font-semibold">Custom Note / Visit Details (Optional)</label>
                  <input
                    type="text"
                    value={outflowForm.description}
                    onChange={(e) => setOutflowForm({ ...outflowForm, description: e.target.value })}
                    placeholder="e.g. (3) ICU VISIT or reason"
                    className="w-full mt-1 px-3 py-2 text-sm border rounded-xl dark:bg-slate-800 dark:border-slate-700"
                  />
                </div>

                <button
                  type="submit"
                  disabled={shiftBusy}
                  className="w-full py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl shadow"
                >
                  {shiftBusy ? 'Recording...' : `Confirm ${outflowForm.outflow_type}`}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Cash Inflow / Outflow Statement Modal */}
        <CashStatementModal
          isOpen={isStatementOpen}
          onClose={() => setIsStatementOpen(false)}
          defaultUserId={!isAdmin && user?.id ? user.id : ''}
        />
      </div>
    </PermissionGuard>
  );
}
