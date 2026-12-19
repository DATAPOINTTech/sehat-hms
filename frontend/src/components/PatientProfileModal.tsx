// frontend/src/components/PatientProfileModal.tsx
'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X, User, Phone, Mail, MapPin, Calendar, Heart, FileText,
  Activity, Bed, CreditCard, Download, ExternalLink, Printer, CheckCircle2,
  CalendarPlus, Pencil, Save
} from 'lucide-react';
import { getPatientProfile, recordPayment, updatePatientRecord, getDoctors, getPanels, getActiveShift } from '@/lib/api';
import { Patient, Consultation, LabOrder, Invoice, Appointment, Doctor, PanelItem } from '@/lib/types';
import { useAuth } from '@/context/AuthContext';
import ReceptionistBookModal from './ReceptionistBookModal';

interface PatientProfileModalProps {
  patientId: number | null;
  onClose: () => void;
  onUpdate?: () => void;
}

export default function PatientProfileModal({ patientId, onClose, onUpdate }: PatientProfileModalProps) {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<'overview' | 'consultations' | 'labs' | 'admissions' | 'billing'>('overview');
  const [loading, setLoading] = useState<boolean>(true);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [consultations, setConsultations] = useState<Consultation[]>([]);
  const [labOrders, setLabOrders] = useState<LabOrder[]>([]);
  const [admissions, setAdmissions] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [payingInvoiceId, setPayingInvoiceId] = useState<number | null>(null);
  const [payAmount, setPayAmount] = useState<string>('');
  const [isBookModalOpen, setIsBookModalOpen] = useState<boolean>(false);
  const [isEditing, setIsEditing] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [panels, setPanels] = useState<PanelItem[]>([]);
  const [useTempDoc, setUseTempDoc] = useState(false);
  const [editForm, setEditForm] = useState<Partial<Patient>>({});

  useEffect(() => {
    if (!patientId) return;
    setLoading(true);
    setIsEditing(false);
    getPatientProfile(patientId)
      .then((data) => {
        setPatient(data.patient);
        setConsultations(data.consultations || []);
        setLabOrders(data.lab_orders || []);
        setAdmissions(data.admissions || []);
        setInvoices(data.invoices || []);
        setAppointments(data.appointments || []);
      })
      .catch((err) => console.error('Error fetching patient profile:', err))
      .finally(() => setLoading(false));
  }, [patientId]);

  const startEditing = () => {
    if (!patient) return;
    setEditForm({
      prefix: patient.prefix || 'Mr.',
      name: patient.name || '',
      surname: patient.surname || '',
      relation_type: patient.relation_type || 'S/o',
      guardian_name: patient.guardian_name || '',
      cnic: patient.cnic || '',
      phone: patient.phone || '',
      gender: patient.gender || 'Male',
      dob: patient.dob || '',
      address: patient.address || '',
      blood_group: patient.blood_group || 'O+',
      patient_type: patient.patient_type || 'OPD',
      patient_status: patient.patient_status || 'Registered',
      category: patient.category || 'Self-Pay',
      panel_name: patient.panel_name || '',
      panel_ref_no: patient.panel_ref_no || '',
      consultant_id: patient.consultant_id ?? null,
      temp_consultant_name: patient.temp_consultant_name || '',
    });
    setUseTempDoc(Boolean(patient.temp_consultant_name));
    setIsEditing(true);
    if (doctors.length === 0) getDoctors().then((r) => setDoctors(r.doctors || [])).catch(() => {});
    if (panels.length === 0) getPanels().then((r) => setPanels(r.panels || [])).catch(() => {});
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patient) return;
    setSavingEdit(true);
    try {
      await updatePatientRecord({
        id: patient.id,
        ...editForm,
        panel_name: editForm.category === 'Panel' ? (editForm.panel_name || '') : '',
        panel_ref_no: editForm.category === 'Panel' ? (editForm.panel_ref_no || '') : '',
        consultant_id: !useTempDoc && editForm.consultant_id ? Number(editForm.consultant_id) : null,
        temp_consultant_name: useTempDoc ? (editForm.temp_consultant_name || '') : '',
      });
      const updated = await getPatientProfile(patient.id);
      setPatient(updated.patient);
      setIsEditing(false);
      if (onUpdate) onUpdate();
    } catch (err: any) {
      alert('Failed to update patient details: ' + (err.message || err));
    } finally {
      setSavingEdit(false);
    }
  };

  if (!patientId) return null;

  const totalBilled = invoices.reduce((acc, inv) => acc + Number(inv.total_amount), 0);
  const totalPaid = invoices.reduce((acc, inv) => acc + Number(inv.paid_amount), 0);
  const balanceDue = Math.max(0, totalBilled - totalPaid);

  const handlePay = async (invoiceId: number, due: number) => {
    const amount = parseFloat(payAmount) || due;
    if (amount <= 0) return;
    try {
      const shiftRes = user?.id ? await getActiveShift(user.id).catch(() => null) : null;
      await recordPayment({
        invoice_id: invoiceId,
        amount,
        payment_method: 'Cash',
        shift_session_id: shiftRes?.active_shift?.id ?? null,
        collected_by: user?.id ?? null,
      });
      setPayingInvoiceId(null);
      setPayAmount('');
      // Reload profile
      const data = await getPatientProfile(patientId);
      setInvoices(data.invoices || []);
      if (onUpdate) onUpdate();
    } catch (e) {
      alert('Payment failed: ' + e);
    }
  };

  const handlePrintOrPdf = () => {
    if (!patient) return;

    const esc = (val: unknown) =>
      String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const fullName = [patient.prefix, patient.name, patient.surname].filter(Boolean).join(' ');
    const relation = patient.guardian_name
      ? `${patient.relation_type || 'S/o'} ${patient.guardian_name}`
      : '—';
    const consultant = patient.display_consultant || patient.temp_consultant_name || patient.consultant_name || '—';
    const roomNo = patient.display_room || patient.current_room_no || '—';
    const categoryText =
      patient.category === 'Panel' && patient.panel_name
        ? `Panel — ${patient.panel_name}${patient.panel_ref_no ? ` (${patient.panel_ref_no})` : ''}`
        : patient.category || 'Self-Pay';

    const consultationsHtml = consultations.length
      ? consultations
          .map((c) => {
            const rx = (c.prescriptions || [])
              .map((p) => `<li>${esc(p.medicine_name)} (${esc(p.dosage)}) — ${esc(p.frequency)} for ${esc(p.duration)}</li>`)
              .join('');
            return `
              <div class="box">
                <div class="row-between"><strong>${esc(c.doctor_name)} (${esc(c.specialty || '')})</strong><span>${esc(c.created_at)}</span></div>
                <p><strong>Diagnosis:</strong> ${esc(c.diagnosis || '—')}</p>
                ${c.chief_complaint ? `<p><strong>Complaint:</strong> ${esc(c.chief_complaint)}</p>` : ''}
                ${c.clinical_notes ? `<p><strong>Notes:</strong> ${esc(c.clinical_notes)}</p>` : ''}
                ${rx ? `<p><strong>Prescriptions:</strong></p><ul>${rx}</ul>` : ''}
              </div>
            `;
          })
          .join('')
      : '<p class="muted">No clinical consultations recorded.</p>';

    const labsHtml = labOrders.length
      ? `<table><thead><tr><th>Test</th><th>Status</th><th>Result</th><th>Fee (Rs.)</th></tr></thead><tbody>${labOrders
          .map(
            (lo) =>
              `<tr><td>${esc(lo.test_name)}</td><td>${esc(lo.status)}</td><td>${esc(lo.result_value || 'Pending')} ${esc(lo.unit || '')}</td><td class="num">${Number(lo.fee || 0).toLocaleString()}</td></tr>`
          )
          .join('')}</tbody></table>`
      : '<p class="muted">No lab tests ordered.</p>';

    const admissionsHtml = admissions.length
      ? `<table><thead><tr><th>Room / Ward</th><th>Doctor</th><th>Admitted</th><th>Status</th><th>Diagnosis</th></tr></thead><tbody>${admissions
          .map(
            (a) =>
              `<tr><td>${esc(a.room_number || '—')} (${esc(a.ward_category || '')})</td><td>${esc(a.temp_consultant_name || a.doctor_name || '—')}</td><td>${esc(a.admitted_at)}</td><td>${esc(a.status)}</td><td>${esc(a.diagnosis)}</td></tr>`
          )
          .join('')}</tbody></table>`
      : '<p class="muted">No inpatient admissions recorded.</p>';

    const invoicesHtml = invoices.length
      ? `<table><thead><tr><th>Invoice / Ref</th><th>Date</th><th>Items</th><th>Total (Rs.)</th><th>Paid (Rs.)</th><th>Status</th></tr></thead><tbody>${invoices
          .map((inv) => {
            const itemsList = (inv.items || [])
              .map((it) => `${esc(it.item_description)} x${it.quantity} (Rs. ${Number(it.total_price).toLocaleString()})`)
              .join('<br/>');
            return `<tr><td><strong>${esc(inv.invoice_no)}</strong></td><td>${esc(inv.created_at)}</td><td>${itemsList || '—'}</td><td class="num">${Number(inv.total_amount).toLocaleString()}</td><td class="num">${Number(inv.paid_amount).toLocaleString()}</td><td>${esc(inv.payment_status)}</td></tr>`;
          })
          .join('')}</tbody></table>`
      : '<p class="muted">No invoices or advances recorded.</p>';

    const docTitle = `SEHAT-Record-${patient.ipd_no || patient.mr_no}`;
    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${esc(docTitle)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111827; font-size: 12px; line-height: 1.45; margin: 0; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111827; padding-bottom: 10px; margin-bottom: 14px; }
    .hospital { font-size: 18px; font-weight: 800; letter-spacing: 0.3px; }
    .sub { font-size: 11px; color: #4b5563; }
    .meta { text-align: right; font-size: 11px; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px 14px; background: #f9fafb; border: 1px solid #d1d5db; padding: 10px 12px; border-radius: 6px; margin-bottom: 14px; }
    .field label { display: block; font-size: 10px; text-transform: uppercase; color: #6b7280; font-weight: 700; }
    .field span { font-size: 12px; font-weight: 600; color: #111827; }
    h3 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.4px; border-bottom: 1px solid #d1d5db; padding-bottom: 4px; margin: 16px 0 8px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: 11px; }
    th, td { border: 1px solid #d1d5db; padding: 5px 7px; text-align: left; vertical-align: top; }
    th { background: #f3f4f6; font-weight: 700; }
    .num { text-align: right; font-family: monospace; }
    .box { border: 1px solid #d1d5db; border-radius: 4px; padding: 8px 10px; margin-bottom: 8px; }
    .row-between { display: flex; justify-content: space-between; margin-bottom: 4px; }
    .summary { display: flex; justify-content: flex-end; gap: 24px; margin-top: 8px; padding: 8px 12px; background: #f3f4f6; border: 1px solid #d1d5db; font-weight: 700; }
    .muted { color: #6b7280; font-style: italic; }
    .footer { margin-top: 24px; display: flex; justify-content: space-between; font-size: 11px; color: #4b5563; border-top: 1px dashed #9ca3af; padding-top: 10px; }
    ul { margin: 4px 0 0 18px; padding: 0; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="hospital">SEHAT MEDICAL &amp; TRAUMA CENTRE</div>
      <div class="sub">Unified Patient Medical &amp; Billing Record</div>
    </div>
    <div class="meta">
      <div><strong>MR No:</strong> ${esc(patient.mr_no)}</div>
      ${patient.ipd_no ? `<div><strong>IPD No:</strong> ${esc(patient.ipd_no)}</div>` : ''}
      <div><strong>Printed:</strong> ${esc(new Date().toLocaleString())}</div>
    </div>
  </div>

  <div class="grid">
    <div class="field"><label>Patient Name</label><span>${esc(fullName)}</span></div>
    <div class="field"><label>S/o or W/o</label><span>${esc(relation)}</span></div>
    <div class="field"><label>Patient Type / Status</label><span>${esc(patient.patient_type || 'OPD')} • ${esc(patient.patient_status || 'Registered')}</span></div>
    <div class="field"><label>CNIC</label><span>${esc(patient.cnic || '—')}</span></div>
    <div class="field"><label>Mobile Phone</label><span>${esc(patient.phone || '—')}</span></div>
    <div class="field"><label>Gender / DOB / Blood</label><span>${esc(patient.gender)} • ${esc(patient.dob)} • ${esc(patient.blood_group || '—')}</span></div>
    <div class="field"><label>Consultant</label><span>${esc(consultant)}</span></div>
    <div class="field"><label>Room / Bed No</label><span>${esc(roomNo)}</span></div>
    <div class="field"><label>Category / Panel</label><span>${esc(categoryText)}</span></div>
  </div>

  <h3>Billing &amp; Advances Summary</h3>
  ${invoicesHtml}
  <div class="summary">
    <span>Total Billed: Rs. ${totalBilled.toLocaleString()}</span>
    <span>Total Paid / Advances: Rs. ${totalPaid.toLocaleString()}</span>
    <span>Balance Due: Rs. ${balanceDue.toLocaleString()}</span>
  </div>

  <h3>Admissions &amp; Ward History</h3>
  ${admissionsHtml}

  <h3>Consultations &amp; Prescriptions</h3>
  ${consultationsHtml}

  <h3>Laboratory Reports</h3>
  ${labsHtml}

  <div class="footer">
    <span>Generated by SEHAT HMS</span>
    <span>Reception / Cashier Signature: ________________________</span>
  </div>
</body>
</html>`;

    const previousTitle = document.title;
    document.title = docTitle;

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const frameDoc = iframe.contentWindow?.document;
    if (!frameDoc || !iframe.contentWindow) {
      document.title = previousTitle;
      document.body.removeChild(iframe);
      return;
    }

    frameDoc.open();
    frameDoc.write(html);
    frameDoc.close();

    const cleanup = () => {
      document.title = previousTitle;
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    };

    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(cleanup, 1500);
    }, 150);
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="relative w-full max-w-4xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold text-lg shadow-md">
              {patient?.name ? patient.name.charAt(0).toUpperCase() : 'P'}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                  {patient?.prefix ? `${patient.prefix} ` : ''}{patient?.name || 'Patient Profile'} {patient?.surname || ''}
                </h2>
                {patient?.ipd_no && (
                  <span className="font-mono text-xs px-2.5 py-1 bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 font-bold rounded-full border border-indigo-200 dark:border-indigo-700">
                    {patient.ipd_no}
                  </span>
                )}
                <span className="font-mono text-xs px-2.5 py-1 bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-bold rounded-full border border-blue-200 dark:border-blue-700">
                  {patient?.mr_no}
                </span>
                <span className="text-xs px-2 py-0.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 rounded font-medium">
                  {patient?.patient_type || 'OPD'} • {patient?.gender}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {patient?.guardian_name ? `${patient.relation_type || 'S/o'} ${patient.guardian_name} | ` : ''}
                {patient?.cnic ? `CNIC: ${patient.cnic} | ` : ''}
                Phone: {patient?.phone}
                {patient?.category === 'Panel' && patient?.panel_name ? ` | Panel: ${patient.panel_name}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {patient && (
              <button
                onClick={() => setIsBookModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-sm transition"
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                Book Appointment
              </button>
            )}
            {!loading && patient && (
              <button
                type="button"
                onClick={handlePrintOrPdf}
                title="Print record or choose 'Save as PDF' in the print dialog"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-sm transition"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print / Save PDF</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center gap-1 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto text-sm">
          <button
            onClick={() => setActiveTab('overview')}
            className={`py-3 px-4 font-medium border-b-2 transition whitespace-nowrap ${
              activeTab === 'overview'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Overview & Vitals
          </button>
          <button
            onClick={() => setActiveTab('consultations')}
            className={`py-3 px-4 font-medium border-b-2 transition whitespace-nowrap ${
              activeTab === 'consultations'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Consultations ({consultations.length})
          </button>
          <button
            onClick={() => setActiveTab('labs')}
            className={`py-3 px-4 font-medium border-b-2 transition whitespace-nowrap ${
              activeTab === 'labs'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Lab Reports & R2 ({labOrders.length})
          </button>
          <button
            onClick={() => setActiveTab('admissions')}
            className={`py-3 px-4 font-medium border-b-2 transition whitespace-nowrap ${
              activeTab === 'admissions'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Admissions ({admissions.length})
          </button>
          <button
            onClick={() => setActiveTab('billing')}
            className={`py-3 px-4 font-medium border-b-2 transition whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'billing'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Billing Ledger
            {balanceDue > 0 && (
              <span className="text-xs px-1.5 py-0.5 bg-red-100 text-red-700 dark:bg-red-900/60 dark:text-red-300 rounded font-bold">
                Due: Rs. {balanceDue.toLocaleString()}
              </span>
            )}
          </button>
        </div>

        {/* Tab Body */}
        <div className="p-6 overflow-y-auto flex-1">
          {loading ? (
            <div className="py-16 text-center text-slate-400">Loading Medical Record...</div>
          ) : (
            <>
              {/* Overview Tab */}
              {activeTab === 'overview' && patient && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                      <p className="text-xs text-slate-500 uppercase tracking-wider font-semibold">Patient Identifiers</p>
                      <p className="text-lg font-bold font-mono text-blue-600 dark:text-blue-400 mt-1">
                        {patient.ipd_no ? `${patient.ipd_no} • ` : ''}{patient.mr_no}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">
                        Type: <strong>{patient.patient_type || 'OPD'}</strong> • Status: <strong>{patient.patient_status || 'Registered'}</strong>
                      </p>
                    </div>
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                      <p className="text-xs text-slate-500 uppercase tracking-wider font-semibold">Consultant &amp; Room</p>
                      <p className="text-base font-bold text-slate-900 dark:text-white mt-1">
                        {patient.display_consultant || patient.temp_consultant_name || patient.consultant_name || 'Not Assigned'}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">
                        Room / Bed: <strong className="font-mono">{patient.display_room || patient.current_room_no || 'Outpatient'}</strong>
                      </p>
                    </div>
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                      <p className="text-xs text-slate-500 uppercase tracking-wider font-semibold">Balance Due</p>
                      <p className={`text-xl font-bold mt-1 ${balanceDue > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600'}`}>
                        Rs. {balanceDue.toLocaleString()}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">
                        Billed: Rs. {totalBilled.toLocaleString()} • Paid: Rs. {totalPaid.toLocaleString()}
                      </p>
                    </div>
                  </div>

                  {/* Full Client Registration Details + Inline Edit */}
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2.5">
                      <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                        <User className="w-4 h-4 text-blue-600" />
                        Client &amp; Registration Details
                      </h3>
                      {!isEditing && (
                        <button
                          type="button"
                          onClick={startEditing}
                          className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg text-slate-700 dark:text-slate-200 transition"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Edit Details
                        </button>
                      )}
                    </div>

                    {isEditing ? (
                      <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
                        <div className="grid grid-cols-12 gap-2.5">
                          <div className="col-span-3">
                            <label className="font-semibold text-slate-500">Prefix</label>
                            <select
                              value={editForm.prefix || 'Mr.'}
                              onChange={(e) => setEditForm({ ...editForm, prefix: e.target.value })}
                              className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                            >
                              <option>Mr.</option>
                              <option>Mrs.</option>
                              <option>Ms.</option>
                              <option>Master</option>
                              <option>Baby of</option>
                            </select>
                          </div>
                          <div className="col-span-5">
                            <label className="font-semibold text-slate-500">Name *</label>
                            <input
                              type="text"
                              required
                              value={editForm.name || ''}
                              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                              className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                            />
                          </div>
                          <div className="col-span-4">
                            <label className="font-semibold text-slate-500">Surname</label>
                            <input
                              type="text"
                              value={editForm.surname || ''}
                              onChange={(e) => setEditForm({ ...editForm, surname: e.target.value })}
                              className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-12 gap-2.5">
                          <div className="col-span-3">
                            <label className="font-semibold text-slate-500">Relation</label>
                            <select
                              value={editForm.relation_type || 'S/o'}
                              onChange={(e) => setEditForm({ ...editForm, relation_type: e.target.value })}
                              className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                            >
                              <option>S/o</option>
                              <option>W/o</option>
                              <option>D/o</option>
                              <option>C/o</option>
                            </select>
                          </div>
                          <div className="col-span-5">
                            <label className="font-semibold text-slate-500">Father / Husband Name</label>
                            <input
                              type="text"
                              value={editForm.guardian_name || ''}
                              onChange={(e) => setEditForm({ ...editForm, guardian_name: e.target.value })}
                              className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                            />
                          </div>
                          <div className="col-span-4">
                            <label className="font-semibold text-slate-500">CNIC</label>
                            <input
                              type="text"
                              value={editForm.cnic || ''}
                              onChange={(e) => setEditForm({ ...editForm, cnic: e.target.value })}
                              className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700 font-mono"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="font-semibold text-slate-500">Mobile Phone *</label>
                            <input
                              type="text"
                              required
                              value={editForm.phone || ''}
                              onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                              className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700 font-mono"
                            />
                          </div>
                          <div>
                            <label className="font-semibold text-slate-500">Patient Type</label>
                            <select
                              value={editForm.patient_type || 'OPD'}
                              onChange={(e) => setEditForm({ ...editForm, patient_type: e.target.value })}
                              className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                            >
                              <option>OPD</option>
                              <option>IPD</option>
                              <option>EPD</option>
                              <option>Package Patient</option>
                            </select>
                          </div>
                          <div>
                            <label className="font-semibold text-slate-500">Status</label>
                            <select
                              value={editForm.patient_status || 'Registered'}
                              onChange={(e) => setEditForm({ ...editForm, patient_status: e.target.value })}
                              className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                            >
                              <option>Registered</option>
                              <option>Waiting</option>
                              <option>Admitted</option>
                              <option>Emergency</option>
                              <option>Package Active</option>
                              <option>Discharged</option>
                            </select>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="font-semibold text-slate-500">Category</label>
                            <select
                              value={editForm.category || 'Self-Pay'}
                              onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                              className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                            >
                              <option value="Self-Pay">Self-Pay</option>
                              <option value="Panel">Approved Panel</option>
                            </select>
                          </div>
                          {editForm.category === 'Panel' && (
                            <>
                              <div>
                                <label className="font-semibold text-slate-500">Approved Panel</label>
                                <select
                                  value={editForm.panel_name || ''}
                                  onChange={(e) => setEditForm({ ...editForm, panel_name: e.target.value })}
                                  className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                                >
                                  <option value="">Select Panel...</option>
                                  {panels.map((p) => (
                                    <option key={p.id} value={p.name}>{p.name}</option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="font-semibold text-slate-500">Panel Ref / Emp No</label>
                                <input
                                  type="text"
                                  value={editForm.panel_ref_no || ''}
                                  onChange={(e) => setEditForm({ ...editForm, panel_ref_no: e.target.value })}
                                  className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                                />
                              </div>
                            </>
                          )}
                        </div>

                        <div>
                          <div className="flex items-center justify-between">
                            <label className="font-semibold text-slate-500">Consultant Doctor</label>
                            <label className="flex items-center gap-1.5 text-[11px] text-blue-600 font-bold cursor-pointer">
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
                              value={editForm.temp_consultant_name || ''}
                              onChange={(e) => setEditForm({ ...editForm, temp_consultant_name: e.target.value })}
                              placeholder="Enter Temporary Doctor Name"
                              className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                            />
                          ) : (
                            <select
                              value={editForm.consultant_id || ''}
                              onChange={(e) => setEditForm({ ...editForm, consultant_id: e.target.value ? Number(e.target.value) : null })}
                              className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                            >
                              <option value="">Not Assigned</option>
                              {doctors.map((d) => (
                                <option key={d.id} value={d.id}>{d.name} ({d.specialty})</option>
                              ))}
                            </select>
                          )}
                        </div>

                        <div>
                          <label className="font-semibold text-slate-500">Address</label>
                          <input
                            type="text"
                            value={editForm.address || ''}
                            onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                            className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                          />
                        </div>

                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setIsEditing(false)}
                            className="px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg font-semibold text-slate-600 dark:text-slate-300"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={savingEdit}
                            className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg shadow"
                          >
                            <Save className="w-3.5 h-3.5" />
                            {savingEdit ? 'Saving...' : 'Save Changes'}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/40">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Full Name</span>
                          <span className="font-bold text-slate-900 dark:text-white">
                            {patient.prefix || 'Mr.'} {patient.name} {patient.surname || ''}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/40">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">S/o or W/o</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {patient.guardian_name ? `${patient.relation_type || 'S/o'} ${patient.guardian_name}` : '—'}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/40">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">CNIC</span>
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                            {patient.cnic || '—'}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/40">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Mobile Phone</span>
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                            {patient.phone || '—'}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/40">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Billing Category / Panel</span>
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                            {patient.category === 'Panel' && patient.panel_name
                              ? `${patient.panel_name}${patient.panel_ref_no ? ` (${patient.panel_ref_no})` : ''}`
                              : patient.category || 'Self-Pay'}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/40">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Gender / DOB / Blood</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {patient.gender} • {patient.dob} • {patient.blood_group || '—'}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/40 sm:col-span-2">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Address</span>
                          <span className="text-slate-700 dark:text-slate-300">
                            {patient.address || 'Address not registered'}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/40">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Registered On</span>
                          <span className="font-mono text-slate-700 dark:text-slate-300">
                            {patient.created_at?.split(' ')[0] || '—'}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Recent Activity summary */}
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                    <h3 className="font-semibold text-sm text-slate-900 dark:text-white">Recent Clinical Engagements</h3>
                    <div className="space-y-2">
                      {consultations.slice(0, 2).map((c) => (
                        <div key={c.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 text-sm flex justify-between items-center">
                          <div>
                            <span className="font-semibold text-slate-900 dark:text-white">{c.doctor_name}</span>
                            <span className="text-xs text-slate-500 ml-2">({c.created_at})</span>
                            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">Dx: {c.diagnosis || 'General Consultation'}</p>
                          </div>
                          <button
                            onClick={() => setActiveTab('consultations')}
                            className="text-xs text-blue-600 hover:underline"
                          >
                            View Rx &rarr;
                          </button>
                        </div>
                      ))}
                      {consultations.length === 0 && (
                        <p className="text-xs text-slate-400 italic">No previous consultations recorded yet.</p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Consultations Tab */}
              {activeTab === 'consultations' && (
                <div className="space-y-4">
                  {consultations.length === 0 ? (
                    <div className="text-center py-12 text-slate-400 text-sm">No clinical consultations recorded yet.</div>
                  ) : (
                    consultations.map((c) => (
                      <div key={c.id} className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm space-y-3">
                        <div className="flex items-start justify-between">
                          <div>
                            <h4 className="font-bold text-slate-900 dark:text-white text-base">{c.doctor_name}</h4>
                            <p className="text-xs text-slate-500">{c.specialty} • {c.created_at}</p>
                          </div>
                          <span className="text-xs font-semibold px-2.5 py-1 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300 rounded-md">
                            Completed
                          </span>
                        </div>

                        {c.vitals && Object.keys(c.vitals).length > 0 && (
                          <div className="flex flex-wrap gap-2 text-xs">
                            {c.vitals.bp && <span className="px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded font-medium">BP: {c.vitals.bp}</span>}
                            {c.vitals.hr && <span className="px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded font-medium">HR: {c.vitals.hr} bpm</span>}
                            {c.vitals.temp && <span className="px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded font-medium">Temp: {c.vitals.temp} °F</span>}
                            {c.vitals.spo2 && <span className="px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded font-medium">SpO2: {c.vitals.spo2}%</span>}
                            {c.vitals.weight && <span className="px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded font-medium">Wt: {c.vitals.weight} kg</span>}
                          </div>
                        )}

                        <div className="text-sm">
                          <p><strong className="text-slate-700 dark:text-slate-300">Diagnosis:</strong> {c.diagnosis}</p>
                          {c.chief_complaint && (
                            <p className="text-slate-600 dark:text-slate-400 mt-1"><strong className="text-slate-700 dark:text-slate-300">Complaint:</strong> {c.chief_complaint}</p>
                          )}
                          {c.clinical_notes && (
                            <p className="text-slate-600 dark:text-slate-400 mt-1"><strong className="text-slate-700 dark:text-slate-300">Notes:</strong> {c.clinical_notes}</p>
                          )}
                        </div>

                        {c.prescriptions && c.prescriptions.length > 0 && (
                          <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                            <p className="text-xs font-semibold uppercase text-slate-500 mb-2">Prescribed Medications</p>
                            <div className="space-y-1.5">
                              {c.prescriptions.map((p, idx) => (
                                <div key={idx} className="flex items-center justify-between p-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 text-xs">
                                  <span className="font-semibold text-slate-900 dark:text-white">💊 {p.medicine_name} ({p.dosage})</span>
                                  <span className="text-slate-500">{p.frequency} for {p.duration}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* Lab Reports & Cloudflare R2 Tab */}
              {activeTab === 'labs' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between p-3 rounded-xl bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800 text-xs">
                    <span className="text-blue-800 dark:text-blue-300 font-medium">
                      ☁️ Documents & Lab PDFs stored securely on <strong>Cloudflare R2</strong> storage (with local fallback).
                    </span>
                  </div>

                  {labOrders.length === 0 ? (
                    <div className="text-center py-12 text-slate-400 text-sm">No laboratory tests ordered for this patient.</div>
                  ) : (
                    labOrders.map((lo) => (
                      <div key={lo.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <h4 className="font-bold text-slate-900 dark:text-white text-sm">{lo.test_name}</h4>
                            <span className={`text-xs px-2 py-0.5 rounded font-semibold ${
                              lo.status === 'Completed'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                            }`}>
                              {lo.status}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-1">
                            Category: {lo.category} | Fee: Rs. {Number(lo.fee).toLocaleString()} | Ordered: {lo.created_at}
                          </p>
                          {lo.result_value && (
                            <p className="text-xs text-slate-700 dark:text-slate-300 mt-1.5 font-mono bg-slate-50 dark:bg-slate-800/60 p-2 rounded border border-slate-100 dark:border-slate-800">
                              <strong>Result:</strong> {lo.result_value} {lo.unit} (Normal: {lo.normal_range})
                            </p>
                          )}
                          {lo.remarks && (
                            <p className="text-xs text-slate-500 mt-1 italic">Remarks: {lo.remarks}</p>
                          )}
                        </div>

                        {lo.report_file_url ? (
                          <a
                            href={lo.report_file_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg shadow-sm transition whitespace-nowrap self-start md:self-center"
                          >
                            <Download className="w-3.5 h-3.5" />
                            View R2 PDF
                          </a>
                        ) : (
                          <span className="text-xs text-slate-400 italic self-start md:self-center">
                            PDF Pending Fulfillment
                          </span>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* Admissions Tab */}
              {activeTab === 'admissions' && (
                <div className="space-y-4">
                  {admissions.length === 0 ? (
                    <div className="text-center py-12 text-slate-400 text-sm">No inpatient admission history recorded.</div>
                  ) : (
                    admissions.map((adm) => (
                      <div key={adm.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-900 dark:text-white text-sm">
                            Room {adm.room_number} ({adm.ward_category})
                          </span>
                          <span className={`text-xs px-2 py-0.5 rounded font-semibold ${
                            adm.status === 'Active'
                              ? 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300 animate-pulse'
                              : 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300'
                          }`}>
                            {adm.status}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500">
                          Admitted: {adm.admitted_at} | Tariff: Rs. {Number(adm.daily_rate).toLocaleString()}/day
                          {adm.discharged_at && ` | Discharged: ${adm.discharged_at} (${adm.total_days} days)`}
                        </p>
                        <p className="text-xs text-slate-700 dark:text-slate-300">
                          <strong>Diagnosis:</strong> {adm.diagnosis}
                        </p>
                        {adm.inpatient_prescriptions && (
                          <p className="text-xs text-slate-600 dark:text-slate-400">
                            <strong>Inpatient Rx:</strong> {adm.inpatient_prescriptions}
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* Billing Ledger Tab */}
              {activeTab === 'billing' && (
                <div className="space-y-6">
                  {/* Financial Summary */}
                  <div className="grid grid-cols-3 gap-3">
                    <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                      <p className="text-xs text-slate-500 font-semibold">Total Invoiced</p>
                      <p className="text-lg font-bold text-slate-900 dark:text-white mt-1">Rs. {totalBilled.toLocaleString()}</p>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                      <p className="text-xs text-slate-500 font-semibold">Total Paid</p>
                      <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-1">Rs. {totalPaid.toLocaleString()}</p>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                      <p className="text-xs text-slate-500 font-semibold">Outstanding Balance</p>
                      <p className={`text-lg font-bold mt-1 ${balanceDue > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600'}`}>
                        Rs. {balanceDue.toLocaleString()}
                      </p>
                    </div>
                  </div>

                  {/* Invoices List */}
                  <div className="space-y-4">
                    {invoices.length === 0 ? (
                      <div className="text-center py-12 text-slate-400 text-sm">No invoices recorded for this patient.</div>
                    ) : (
                      invoices.map((inv) => {
                        const due = Number(inv.total_amount) - Number(inv.paid_amount);
                        return (
                          <div key={inv.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm space-y-3">
                            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                              <div>
                                <span className="font-mono font-bold text-slate-900 dark:text-white text-sm">
                                  {inv.invoice_no}
                                </span>
                                <span className="text-xs text-slate-500 ml-2">({inv.created_at})</span>
                              </div>
                              <span className={`text-xs px-2.5 py-0.5 rounded-full font-semibold ${
                                inv.payment_status === 'Paid'
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                                  : inv.payment_status === 'Partial'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                                  : 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300'
                              }`}>
                                {inv.payment_status}
                              </span>
                            </div>

                            {/* Itemized lines */}
                            <div className="space-y-1 text-xs">
                              {inv.items?.map((it, idx) => (
                                <div key={idx} className="flex justify-between text-slate-600 dark:text-slate-300">
                                  <span>{it.item_description} x {it.quantity}</span>
                                  <span className="font-mono font-medium">Rs. {Number(it.total_price).toLocaleString()}</span>
                                </div>
                              ))}
                            </div>

                            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-sm">
                              <div>
                                <span className="text-slate-500 text-xs">Paid: Rs. {Number(inv.paid_amount).toLocaleString()} | </span>
                                <strong className="text-slate-900 dark:text-white font-mono">
                                  Total: Rs. {Number(inv.total_amount).toLocaleString()}
                                </strong>
                              </div>

                              {inv.payment_status !== 'Paid' && (
                                <div className="flex items-center gap-2">
                                  {payingInvoiceId === inv.id ? (
                                    <div className="flex items-center gap-2">
                                      <input
                                        type="number"
                                        placeholder={`Rs. ${due.toFixed(0)}`}
                                        value={payAmount}
                                        onChange={(e) => setPayAmount(e.target.value)}
                                        className="w-24 px-2 py-1 text-xs border rounded dark:bg-slate-800 dark:border-slate-700 font-mono"
                                      />
                                      <button
                                        onClick={() => handlePay(inv.id, due)}
                                        className="px-2.5 py-1 text-xs font-semibold bg-emerald-600 text-white rounded hover:bg-emerald-700"
                                      >
                                        Confirm
                                      </button>
                                      <button
                                        onClick={() => setPayingInvoiceId(null)}
                                        className="text-xs text-slate-400 hover:text-slate-600"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      onClick={() => {
                                        setPayingInvoiceId(inv.id);
                                        setPayAmount(due.toFixed(2));
                                      }}
                                      className="px-3 py-1 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition"
                                    >
                                      Record Payment
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
      {patient && (
        <ReceptionistBookModal
          isOpen={isBookModalOpen}
          onClose={() => setIsBookModalOpen(false)}
          preselectedPatient={patient}
          onBooked={() => {
            if (onUpdate) onUpdate();
          }}
        />
      )}
    </>,
    document.body
  );
}
