// frontend/src/components/HospitalBillModal.tsx
'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Printer, Receipt, CheckCircle2 } from 'lucide-react';
import { getPatients, getHospitalBillTemplate, createHospitalBill, getActiveShift } from '@/lib/api';
import { Patient, HospitalBillRow, Invoice } from '@/lib/types';
import { useAuth } from '@/context/AuthContext';

interface HospitalBillModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated?: () => void;
  initialPatientId?: number | null;
}

export function printHospitalBillSheet(inv: Invoice) {
  const esc = (v: unknown) =>
    String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const patName = [inv.prefix, inv.patient_name, inv.patient_surname].filter(Boolean).join(' ');
  const totalRs = Number(inv.total_amount || 0);
  const subtotal = Number(inv.subtotal || 0);
  const discount = Number(inv.discount || 0);
  const advDeducted = Number(inv.advance_deducted || 0);
  const paidAmt = Number(inv.paid_amount || 0);
  const refundAmt = Number(inv.refund_amount || 0);
  const balanceDue = Math.max(0, totalRs - paidAmt);

  const rowsHtml = (inv.items || [])
    .map(
      (it) => `
      <tr>
        <td>${esc(it.item_description)}</td>
        <td class="num">${Number(it.unit_price).toLocaleString()}</td>
        <td class="num">${it.quantity}</td>
        <td class="num strong">Rs. ${Number(it.total_price).toLocaleString()}</td>
      </tr>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>SEHAT-Bill-${esc(inv.invoice_no)}</title>
  <style>
    @page { size: A4; margin: 12mm; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 11px; margin: 0; }
    .hdr { display: flex; justify-content: space-between; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 10px; }
    .hdr h1 { font-size: 16px; margin: 0; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 16px; margin-bottom: 10px; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #333; padding: 4px 7px; text-align: left; }
    th { background: #f3f4f6; text-align: center; font-weight: 700; }
    .num { text-align: right; font-family: monospace; }
    .strong { font-weight: 700; }
    .totals { width: 320px; margin-left: auto; margin-top: 8px; border-collapse: collapse; }
    .totals td { border: 1px solid #333; padding: 4px 8px; }
    .sig { margin-top: 32px; display: flex; justify-content: space-between; font-size: 11px; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <h1>SEHAT MEDICAL &amp; TRAUMA CENTRE</h1>
      <div>Hospital Inpatient / Final Bill Receipt</div>
    </div>
    <div style="text-align:right;">
      <div><strong>Bill No:</strong> ${esc(inv.invoice_no)}</div>
      <div><strong>Date:</strong> ${esc(inv.created_at)}</div>
    </div>
  </div>

  <div class="meta">
    <div><strong>Room/Bed No:</strong> ${esc(inv.room_label || '—')}</div>
    <div><strong>Patient:</strong> ${esc(patName)} (${esc(inv.ipd_no || inv.mr_no || '')})</div>
    <div><strong>Consultant Name:</strong> ${esc(inv.consultant_label || '—')}</div>
    <div><strong>Payment Method:</strong> ${esc(inv.payment_method)}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="text-align:left;">DESCRIPTION</th>
        <th style="width:90px;">Rate</th>
        <th style="width:70px;">Quantity</th>
        <th style="width:120px;">AMOUNT</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>

  <table class="totals">
    <tr><td><strong>Subtotal Rs:</strong></td><td class="num strong">${subtotal.toLocaleString()}</td></tr>
    <tr><td>Discount:</td><td class="num">${discount.toLocaleString()}</td></tr>
    <tr><td><strong>Total Rs:</strong></td><td class="num strong">${totalRs.toLocaleString()}</td></tr>
    ${advDeducted > 0 ? `<tr><td>Advances Applied:</td><td class="num">${advDeducted.toLocaleString()}</td></tr>` : ''}
    <tr><td><strong>RECEIVED AMOUNT:</strong></td><td class="num strong">${paidAmt.toLocaleString()}</td></tr>
    <tr>
      <td><strong>${refundAmt > 0 ? 'Refundable Amount:' : 'Balance Due:'}</strong></td>
      <td class="num strong">${refundAmt > 0 ? refundAmt.toLocaleString() : balanceDue.toLocaleString()}</td>
    </tr>
  </table>

  <div class="sig">
    <span>Cashier / Accountant Signature: ________________________</span>
    <span>Patient / Attendant Signature: ________________________</span>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 1500);
  }, 150);
}

export default function HospitalBillModal({ isOpen, onClose, onCreated, initialPatientId }: HospitalBillModalProps) {
  const { user } = useAuth();
  const [patients, setPatients] = useState<Patient[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<number>(initialPatientId || 0);
  const [loadingTemplate, setLoadingTemplate] = useState(false);

  const [admissionId, setAdmissionId] = useState<number | null>(null);
  const [roomLabel, setRoomLabel] = useState('');
  const [consultantLabel, setConsultantLabel] = useState('');
  const [availableAdvances, setAvailableAdvances] = useState(0);
  const [applyAdvances, setApplyAdvances] = useState(true);
  const [rows, setRows] = useState<HospitalBillRow[]>([]);
  const [discount, setDiscount] = useState('0');
  const [cashReceivedNow, setCashReceivedNow] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [saving, setSaving] = useState(false);
  const [savedInvoice, setSavedInvoice] = useState<Invoice | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSavedInvoice(null);
    getPatients()
      .then((r) => {
        const list = r.patients || [];
        setPatients(list);
        if (initialPatientId) {
          setSelectedPatientId(initialPatientId);
        } else if (list.length > 0 && !selectedPatientId) {
          setSelectedPatientId(list[0].id);
        }
      })
      .catch(console.error);
  }, [isOpen, initialPatientId]);

  useEffect(() => {
    if (!isOpen || !selectedPatientId) return;
    setLoadingTemplate(true);
    getHospitalBillTemplate(selectedPatientId)
      .then((res) => {
        setAdmissionId(res.admission_id);
        setRoomLabel(res.room_label || '');
        setConsultantLabel(res.consultant_label || '');
        setAvailableAdvances(res.available_advances || 0);
        setRows(res.rows || []);
        setDiscount('0');
        setCashReceivedNow('0');
      })
      .catch(console.error)
      .finally(() => setLoadingTemplate(false));
  }, [isOpen, selectedPatientId]);

  const updateRow = (idx: number, field: 'rate' | 'quantity', val: string) => {
    const num = Math.max(0, Number(val) || 0);
    setRows((prev) =>
      prev.map((r, i) => {
        if (i !== idx) return r;
        const nextRate = field === 'rate' ? num : Number(r.rate || 0);
        let nextQty = field === 'quantity' ? num : Number(r.quantity || 0);
        if (field === 'rate' && nextRate > 0 && nextQty === 0) {
          nextQty = 1;
        }
        return { ...r, rate: nextRate, quantity: nextQty };
      })
    );
  };

  const subtotal = rows.reduce((sum, r) => sum + Number(r.rate || 0) * Number(r.quantity || 0), 0);
  const discNum = Math.max(0, parseFloat(discount) || 0);
  const netTotal = Math.max(0, subtotal - discNum);
  const advApplied = applyAdvances ? availableAdvances : 0;
  const remainingAfterAdv = Math.max(0, netTotal - advApplied);
  const cashNowNum = Math.max(0, parseFloat(cashReceivedNow) || 0);
  const totalCredited = advApplied + cashNowNum;
  const refundAmt = Math.max(0, totalCredited - netTotal);
  const balanceDue = Math.max(0, netTotal - totalCredited);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatientId) return;
    setSaving(true);
    try {
      const shiftRes = user?.id ? await getActiveShift(user.id).catch(() => null) : null;
      const res = await createHospitalBill({
        patient_id: selectedPatientId,
        admission_id: admissionId,
        room_label: roomLabel,
        consultant_label: consultantLabel,
        rows: rows.map((r) => ({
          ...r,
          amount: Number(r.rate || 0) * Number(r.quantity || 0),
        })),
        discount: discNum,
        apply_advances: applyAdvances,
        cash_received_now: cashNowNum,
        payment_method: paymentMethod,
        shift_session_id: shiftRes?.active_shift?.id ?? null,
        collected_by: user?.id ?? null,
      });
      setSavedInvoice(res.invoice);
      if (onCreated) onCreated();
    } catch (err: any) {
      alert(err.message || 'Failed to save hospital bill');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-4xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[92vh]">
        <div className="flex items-center justify-between px-6 py-4 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Receipt className="w-5 h-5 text-emerald-600" />
            <div>
              <h3 className="font-black text-base text-slate-900 dark:text-white">
                SEHAT Hospital 28-Item Bill Sheet (Rs.)
              </h3>
              <p className="text-xs text-slate-500">
                Auto-fills Room &amp; A/C days, Lab total, and deducts IPD Advance deposits
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        {savedInvoice ? (
          <div className="p-8 text-center space-y-4">
            <CheckCircle2 className="w-14 h-14 text-emerald-600 mx-auto" />
            <div>
              <h4 className="text-lg font-black text-slate-900 dark:text-white">
                Hospital Bill {savedInvoice.invoice_no} Created!
              </h4>
              <p className="text-xs text-slate-500 mt-1">
                Total: <strong>Rs. {Number(savedInvoice.total_amount).toLocaleString()}</strong> • Paid/Advances:{' '}
                <strong>Rs. {Number(savedInvoice.paid_amount).toLocaleString()}</strong> • Status:{' '}
                <strong>{savedInvoice.payment_status}</strong>
              </p>
            </div>
            <div className="flex justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => printHospitalBillSheet(savedInvoice)}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow"
              >
                <Printer className="w-4 h-4" />
                Print / Save PDF Bill
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 border border-slate-200 dark:border-slate-700 text-xs font-semibold rounded-xl"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex flex-col flex-1 overflow-hidden">
            {/* Patient & Header Meta */}
            <div className="px-6 py-3 border-b border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="font-semibold text-slate-500">Select Patient *</label>
                <select
                  value={selectedPatientId}
                  onChange={(e) => setSelectedPatientId(Number(e.target.value))}
                  className="w-full mt-1 px-3 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700 font-semibold"
                >
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.ipd_no ? `${p.ipd_no} / ` : ''}{p.mr_no} — {p.prefix} {p.name} {p.surname}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-semibold text-slate-500">Room / Bed No</label>
                <input
                  type="text"
                  value={roomLabel}
                  onChange={(e) => setRoomLabel(e.target.value)}
                  className="w-full mt-1 px-3 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-500">Consultant Name</label>
                <input
                  type="text"
                  value={consultantLabel}
                  onChange={(e) => setConsultantLabel(e.target.value)}
                  className="w-full mt-1 px-3 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                />
              </div>
            </div>

            {/* 28-Item Charge Grid */}
            <div className="overflow-y-auto flex-1 px-6 py-3">
              {loadingTemplate ? (
                <div className="py-12 text-center text-xs text-slate-400">Loading patient room stay &amp; lab charges...</div>
              ) : (
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 uppercase text-[11px] sticky top-0">
                    <tr>
                      <th className="border border-slate-200 dark:border-slate-700 px-3 py-2 text-left">Description</th>
                      <th className="border border-slate-200 dark:border-slate-700 px-3 py-2 w-28 text-right">Rate (Rs.)</th>
                      <th className="border border-slate-200 dark:border-slate-700 px-3 py-2 w-24 text-right">Quantity</th>
                      <th className="border border-slate-200 dark:border-slate-700 px-3 py-2 w-32 text-right">Amount (Rs.)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, idx) => {
                      const amt = Number(r.rate || 0) * Number(r.quantity || 0);
                      return (
                        <tr key={idx} className={amt > 0 ? 'bg-emerald-50/40 dark:bg-emerald-950/10' : ''}>
                          <td className="border border-slate-200 dark:border-slate-800 px-3 py-1.5 font-semibold text-slate-800 dark:text-slate-200">
                            {r.description}
                          </td>
                          <td className="border border-slate-200 dark:border-slate-800 px-1.5 py-1">
                            <input
                              type="number"
                              min="0"
                              value={r.rate || ''}
                              onChange={(e) => updateRow(idx, 'rate', e.target.value)}
                              placeholder="0"
                              className="w-full px-2 py-1 text-right font-mono bg-transparent border border-slate-200 dark:border-slate-700 rounded"
                            />
                          </td>
                          <td className="border border-slate-200 dark:border-slate-800 px-1.5 py-1">
                            <input
                              type="number"
                              min="0"
                              value={r.quantity || ''}
                              onChange={(e) => updateRow(idx, 'quantity', e.target.value)}
                              placeholder="0"
                              className="w-full px-2 py-1 text-right font-mono bg-transparent border border-slate-200 dark:border-slate-700 rounded"
                            />
                          </td>
                          <td className="border border-slate-200 dark:border-slate-800 px-3 py-1.5 text-right font-mono font-bold">
                            {amt > 0 ? `Rs. ${amt.toLocaleString()}` : '0'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Footer Totals & Payment Collection */}
            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="space-y-2">
                {availableAdvances > 0 && (
                  <label className="flex items-center gap-2 cursor-pointer p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900">
                    <input
                      type="checkbox"
                      checked={applyAdvances}
                      onChange={(e) => setApplyAdvances(e.target.checked)}
                    />
                    <span className="font-bold text-emerald-800 dark:text-emerald-300">
                      Deduct Unapplied Advance Deposits (Rs. {availableAdvances.toLocaleString()})
                    </span>
                  </label>
                )}

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="font-semibold text-slate-500">Discount (Rs.)</label>
                    <input
                      type="number"
                      min="0"
                      value={discount}
                      onChange={(e) => setDiscount(e.target.value)}
                      className="w-full mt-1 px-2.5 py-1.5 border rounded-lg dark:bg-slate-900 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-500">Cash Received Now</label>
                    <div className="flex gap-1 mt-1">
                      <input
                        type="number"
                        min="0"
                        value={cashReceivedNow}
                        onChange={(e) => setCashReceivedNow(e.target.value)}
                        className="w-full px-2.5 py-1.5 border rounded-lg dark:bg-slate-900 dark:border-slate-700 font-mono font-bold"
                      />
                      {remainingAfterAdv > 0 && (
                        <button
                          type="button"
                          onClick={() => setCashReceivedNow(String(remainingAfterAdv))}
                          className="px-2 py-1 bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 rounded font-bold"
                          title="Fill remaining due"
                        >
                          Full
                        </button>
                      )}
                    </div>
                  </div>
                  <div>
                    <label className="font-semibold text-slate-500">Method</label>
                    <select
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                      className="w-full mt-1 px-2 py-1.5 border rounded-lg dark:bg-slate-900 dark:border-slate-700"
                    >
                      <option value="Cash">Cash</option>
                      <option value="Credit / Debit Card">Credit Card</option>
                      <option value="Bank Transfer">Bank Transfer</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="flex flex-col justify-between space-y-2">
                <div className="grid grid-cols-2 gap-1 text-right font-mono">
                  <span className="text-slate-500">Total Rs:</span>
                  <strong className="text-sm text-slate-900 dark:text-white">Rs. {netTotal.toLocaleString()}</strong>
                  <span className="text-slate-500">Advances + Received:</span>
                  <strong className="text-emerald-600">Rs. {totalCredited.toLocaleString()}</strong>
                  <span className="text-slate-500">{refundAmt > 0 ? 'Refundable:' : 'Balance Due:'}</span>
                  <strong className={refundAmt > 0 ? 'text-amber-600' : balanceDue > 0 ? 'text-red-600' : 'text-emerald-600'}>
                    Rs. {(refundAmt > 0 ? refundAmt : balanceDue).toLocaleString()}
                  </strong>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 font-semibold text-slate-500"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving || subtotal <= 0}
                    className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow disabled:opacity-50"
                  >
                    {saving ? 'Saving Bill...' : 'Save & Print 28-Item Bill'}
                  </button>
                </div>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body
  );
}
