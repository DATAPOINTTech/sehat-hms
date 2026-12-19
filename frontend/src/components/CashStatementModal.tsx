// frontend/src/components/CashStatementModal.tsx
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { X, Printer, RefreshCw, FileSpreadsheet } from 'lucide-react';
import { getCashStatement, getShiftStaff } from '@/lib/api';
import { CashStatementRow } from '@/lib/types';

interface CashStatementModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultUserId?: number | string;
}

export default function CashStatementModal({ isOpen, onClose, defaultUserId = '' }: CashStatementModalProps) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [userId, setUserId] = useState<string>(defaultUserId ? String(defaultUserId) : '');
  const [staffList, setStaffList] = useState<{ id: number; username: string; full_name: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<{
    hospital_name: string;
    opening_balance: number;
    closing_balance: number;
    totals: { cash: number; credit_card: number; refund: number; payment: number; hand_over: number };
    rows: CashStatementRow[];
  } | null>(null);

  const loadStatement = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getCashStatement({ from: fromDate, to: toDate, user_id: userId || undefined });
      setData(res);
    } catch (e) {
      console.error('Statement error:', e);
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, userId]);

  useEffect(() => {
    if (!isOpen) return;
    loadStatement();
    getShiftStaff().then((r) => setStaffList(r.staff || [])).catch(() => {});
  }, [isOpen, loadStatement]);

  const handlePrint = () => {
    if (!data) return;
    const esc = (v: unknown) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    const rowsHtml = data.rows
      .map(
        (r) => `
        <tr>
          <td>${r.s_no}</td>
          <td>${esc(r.ref_no)}</td>
          <td>${esc(r.receipt_date)}</td>
          <td>${esc(r.service)}</td>
          <td class="num">${r.cash > 0 ? r.cash.toLocaleString() : ''}</td>
          <td class="num">${r.credit_card > 0 ? r.credit_card.toLocaleString() : ''}</td>
          <td class="num">${r.refund > 0 ? r.refund.toLocaleString() : ''}</td>
          <td class="num">${r.payment > 0 ? r.payment.toLocaleString() : ''}</td>
          <td class="num">${r.comp_crw > 0 ? r.comp_crw.toLocaleString() : ''}</td>
          <td class="num">${r.hand_over > 0 ? r.hand_over.toLocaleString() : '0'}</td>
          <td class="num strong">${r.cash_in_hand.toLocaleString()}</td>
          <td>${esc(r.user)}</td>
        </tr>`
      )
      .join('');

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Cash-Inflow-Outflow-Statement-${fromDate}-to-${toDate}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 10px; color: #111; margin: 0; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px; }
    .title { text-align: center; flex: 1; }
    .title h1 { font-size: 16px; margin: 0; letter-spacing: 0.4px; }
    .title h2 { font-size: 12px; margin: 3px 0; text-decoration: underline; }
    .meta { text-align: right; font-size: 10px; min-width: 150px; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
    th, td { border-bottom: 1px solid #d1d5db; padding: 4px 5px; text-align: left; }
    th { border-top: 2px solid #111; border-bottom: 2px solid #111; font-weight: 700; background: #f9fafb; }
    .num { text-align: right; font-family: monospace; }
    .strong { font-weight: 700; }
    tfoot td { border-top: 2px solid #111; font-weight: 700; background: #f3f4f6; }
  </style>
</head>
<body>
  <div class="top">
    <div style="min-width:150px;font-size:10px;">Opening Balance: <strong>Rs. ${data.opening_balance.toLocaleString()}</strong></div>
    <div class="title">
      <h1>${esc(data.hospital_name)}</h1>
      <h2>Cash Inflow / Outflow Statement</h2>
      <div>From: ${esc(fromDate)} To ${esc(toDate)}</div>
    </div>
    <div class="meta">
      <div>Date: ${esc(new Date().toLocaleDateString())}</div>
      <div>Time: ${esc(new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }))}</div>
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th>S No</th><th>Ref No.</th><th>Receipt Date</th><th>Service</th>
        <th class="num">Cash</th><th class="num">Credit Card</th><th class="num">Refund</th>
        <th class="num">Payment</th><th class="num">Comp CRW</th><th class="num">Hand over</th>
        <th class="num">Cash in Hand</th><th>User</th>
      </tr>
    </thead>
    <tbody>${rowsHtml || '<tr><td colspan="12" style="text-align:center;padding:16px;">No entries in selected period.</td></tr>'}</tbody>
    <tfoot>
      <tr>
        <td colspan="4">TOTALS</td>
        <td class="num">${data.totals.cash.toLocaleString()}</td>
        <td class="num">${data.totals.credit_card.toLocaleString()}</td>
        <td class="num">${data.totals.refund.toLocaleString()}</td>
        <td class="num">${data.totals.payment.toLocaleString()}</td>
        <td class="num">0</td>
        <td class="num">${data.totals.hand_over.toLocaleString()}</td>
        <td class="num">Rs. ${data.closing_balance.toLocaleString()}</td>
        <td></td>
      </tr>
    </tfoot>
  </table>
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
  };

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-6xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-4 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-5 h-5 text-blue-600" />
            <div>
              <h3 className="font-black text-base text-slate-900 dark:text-white">
                SEHAT MEDICAL &amp; TRAUMA CENTRE — Cash Inflow / Outflow Statement
              </h3>
              <p className="text-xs text-slate-500">
                Row-by-row running Cash in Hand ledger across Cash, Credit Card, Refunds, Doctor Payouts &amp; Over Close
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              disabled={!data}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-600">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="px-6 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <div>
              <label className="text-slate-500 font-semibold mr-1">From:</label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="text-slate-500 font-semibold mr-1">To:</label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="text-slate-500 font-semibold mr-1">Staff:</label>
              <select
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                className="px-2.5 py-1.5 border rounded-lg dark:bg-slate-800 dark:border-slate-700"
              >
                <option value="">All Users</option>
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} (@{s.username})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={loadStatement}
              className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-lg font-semibold"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Apply
            </button>
          </div>

          {data && (
            <div className="flex items-center gap-4 font-mono text-xs">
              <span>Opening: <strong>Rs. {data.opening_balance.toLocaleString()}</strong></span>
              <span className="text-emerald-600">Cash In: <strong>+{data.totals.cash.toLocaleString()}</strong></span>
              <span className="text-red-600">Out: <strong>-{(data.totals.refund + data.totals.payment + data.totals.hand_over).toLocaleString()}</strong></span>
              <span className="text-blue-600 font-black">Closing Cash in Hand: Rs. {data.closing_balance.toLocaleString()}</span>
            </div>
          )}
        </div>

        {/* Statement Table */}
        <div className="overflow-auto flex-1">
          {loading ? (
            <div className="py-16 text-center text-xs text-slate-400">Loading Cash Inflow / Outflow Statement...</div>
          ) : !data || data.rows.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-400">No cashflow entries found for this date range.</div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 uppercase text-[10px] font-bold sticky top-0">
                <tr>
                  <th className="px-3 py-2.5">S No</th>
                  <th className="px-3 py-2.5">Ref No.</th>
                  <th className="px-3 py-2.5">Receipt Date</th>
                  <th className="px-3 py-2.5">Service</th>
                  <th className="px-3 py-2.5 text-right">Cash</th>
                  <th className="px-3 py-2.5 text-right">Credit Card</th>
                  <th className="px-3 py-2.5 text-right">Refund</th>
                  <th className="px-3 py-2.5 text-right">Payment</th>
                  <th className="px-3 py-2.5 text-right">Hand over</th>
                  <th className="px-3 py-2.5 text-right">Cash in Hand</th>
                  <th className="px-3 py-2.5">User</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.rows.map((r) => (
                  <tr key={r.s_no} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-3 py-2 font-mono text-slate-500">{r.s_no}</td>
                    <td className="px-3 py-2 font-mono font-semibold">{r.ref_no}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-500">{r.receipt_date}</td>
                    <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">{r.service}</td>
                    <td className="px-3 py-2 text-right font-mono text-emerald-600 font-semibold">
                      {r.cash > 0 ? r.cash.toLocaleString() : ''}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-blue-600">
                      {r.credit_card > 0 ? r.credit_card.toLocaleString() : ''}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-red-600">
                      {r.refund > 0 ? r.refund.toLocaleString() : ''}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-rose-600 font-semibold">
                      {r.payment > 0 ? r.payment.toLocaleString() : ''}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-amber-600">
                      {r.hand_over > 0 ? r.hand_over.toLocaleString() : '0'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-black text-slate-900 dark:text-white">
                      {r.cash_in_hand.toLocaleString()}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {r.user}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
