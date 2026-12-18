import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Link, useLocation } from 'react-router-dom';
import StatusBadge from '../components/StatusBadge.jsx';
import { sectorOf } from '../services/directoryCache.js';
import { ErrorState } from '../components/LoadingState.jsx';
import {
  peekList, ecHasExtraCols, ecHasInvoiceNo, ecHasBillCols,
  getAllEngagementsCached, peekAllEngagements,
} from '../services/api.js';
import {
  saveEcFinance, PAYMENT_OPTIONS, normPayment,
} from '../services/syncWithEC.js';
import { usePermissions } from '../hooks/usePermissions.js';
import { getOpsChecklist, peekOpsPrograms } from '../services/opsV2Data.js';   // invoice owner = Ops v2 "Invoice raised" step
import ExportButton from '../components/ExportButton.jsx';
import PendingFieldsBar, { revealField } from '../components/PendingFieldsBar.jsx';
import { pendingItems, FIN_RULES } from '../config/pendingFields.js';
import { GST_LOCKED_ZERO, gstForExcel } from '../services/gstRule.js';
import { money, gstOf, tdsOf, receivableOf, expectedOf, applyCreditShares, GST_RATE, TDS_RATE, creditNotesOf, creditTotalOf, collectedOf, invoiceTotal, invoiceExTravel, invoiceNoOf } from '../services/money.js';
import { getPOs, peekPOs, poConfigured, poUsage, poStatus, splitIdx } from '../services/poApi.js';

/**
 * Finance Tracker
 * ───────────────
 * Lists Engagement Calendar rows (the master for finance) by month window,
 * exactly like the Engagement Calendar page. Rows are referenced and ordered by S No
 * (the Index column stays hidden — it is only the key the Excel flows save with).
 * Finance edits Payment status, Invoice date, Amount Received, Received Date,
 * Travel, Stay & Misc and GST — saved to the Engagement Calendar and copied in
 * the same save to the Ops Checklist row with the same Index (when there is one).
 * If that copy fails, the Engagement Calendar change is undone.
 * Invoice POC / Invoice Comments are edited only in the Ops Checklist (shown here read-only).
 */

// ─── Helpers ─────────────────────────────────────────────────────────────────
const pad2 = n => String(n).padStart(2, '0');
const todayIso = () => { const t = new Date(); return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`; };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fyOf = d => { const y = +String(d).slice(0, 4), m = +String(d).slice(5, 7); return m >= 4 ? y : y - 1; };
const fyName = y => `FY ${y}-${String(y + 1).slice(2)}`;
const ymName = ym => `${MON[+ym.slice(5) - 1]} ${ym.slice(0, 4)}`;
const isoStart = e => (/^\d{4}-\d{2}/.test(String(e.startDate || '')) ? String(e.startDate) : '');

const addDays = (iso, n) => {
  if (!iso) return null;
  const d = new Date(iso + 'T00:00:00Z');
  if (isNaN(d)) return null;
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const toIso = d => {
  if (!d) return '';
  const s = String(d).trim();
  const num = Number(s);
  if (!isNaN(num) && num > 25000) {
    const dt = new Date(Math.round((num - 25569) * 86400 * 1000));
    return isNaN(dt) ? '' : dt.toISOString().slice(0, 10);
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
};
const fmtDate = d => { const s = toIso(d); return s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(2, 4)}` : (d ? String(d) : '—'); };
const dueColor = due => {
  if (!due) return 'var(--muted)';
  const diff = (new Date(due) - new Date(todayIso())) / 86400000;
  return diff < 0 ? 'var(--red)' : diff <= 3 ? '#f59e0b' : 'var(--green)';
};
// Amounts: money() reads "1,50,000", "₹ 50,000", "1.5 L" and ignores dates typed next to the amount
const num = v => money(v);
const inr = v => (v === '' || v == null ? '—' : '₹ ' + num(v).toLocaleString('en-IN', { maximumFractionDigits: 2 }));
// Total still expected from the client: Price + GST (18%) − TDS (10%) + Travel, Stay & Misc
/** NA / Pro Bono / Cancelled = not billed → nothing to receive. */
export const notBilled = e => normPayment(e?.payment) === 'NA' || isProBono(e) || /cancel/i.test(String(e?.status ?? ''));
export const totalOf = e => (notBilled(e) ? 0 : expectedOf(e));
const keyOf = r => String(r?.engagementKey ?? '').trim();   // hidden save key (Excel flows)
const snoOf = r => String(r?.sno ?? '').trim();             // reference shown to people
const validYear = v => { const y = Number(String(v).slice(0, 4)); return y >= 2000 && y <= 2099; };

// ─── Finance stage (from Engagement Calendar values) ────────────────────────
const STAGES = {
  'Invoice Overdue':  { color: '#b91c1c', bg: '#fee2e2' },
  'To Invoice':       { color: '#9a3412', bg: '#ffedd5' },
  'Upcoming':         { color: '#475569', bg: '#f1f5f9' },
  'Payment Overdue':  { color: '#b91c1c', bg: '#fee2e2' },
  'Awaiting Payment': { color: '#1d4ed8', bg: '#dbeafe' },
  'Partly Received':  { color: '#7c3aed', bg: '#ede9fe' },
  'Received':         { color: '#065f46', bg: '#dcfce7' },
  'Pro Bono':         { color: '#3E3264', bg: '#f3eef7' },
  'Not Applicable':   { color: '#6b7280', bg: '#f3f4f6' },
  'Cancelled':        { color: '#6b7280', bg: '#f3f4f6' },
};
export function financeDates(e) {
  const invDue = addDays(toIso(e.endDate) || toIso(e.startDate), 1);
  const payDue = toIso(e.invoice) ? addDays(toIso(e.invoice), 30) : null;
  return { invDue, payDue };
}
/** "Pro bono" anywhere in payment / contract / status / price / comments = not billed. */
export const isProBono = e => normPayment(e?.payment) === 'Pro Bono' || ['payment', 'contract', 'poStatus', 'status', 'price', 'comments'].some(k => /pro\s*-?\s*bono/i.test(String(e?.[k] ?? '')));
export function financeStage(e) {
  const { invDue, payDue } = financeDates(e);
  const today = todayIso();
  const p = normPayment(e.payment);
  if (/cancel/i.test(String(e.status ?? ''))) return 'Cancelled';
  if (p === 'Received') return 'Received';
  if (isProBono(e)) return 'Pro Bono';
  if (p === 'NA') return 'Not Applicable';
  if (p === 'Partly Received') return 'Partly Received';
  if (p === 'Invoice Raised' || toIso(e.invoice)) return payDue && payDue < today ? 'Payment Overdue' : 'Awaiting Payment';
  if (!invDue) return 'To Invoice';
  if (invDue < today) return 'Invoice Overdue';
  if (invDue === today) return 'To Invoice';
  return 'Upcoming';
}
/** Days past the payment term (invoice date + 30 days); 0 when not overdue. Paid / NA / Cancelled are never overdue. */
export function overdueDays(e) {
  const inv = toIso(e.invoice);
  if (!inv) return 0;
  const p = normPayment(e.payment);
  if (p === 'Received' || p === 'NA' || isProBono(e) || /cancel/i.test(String(e.status ?? ''))) return 0;
  const due = addDays(inv, 30);
  const days = Math.floor((new Date(todayIso()) - new Date(due)) / 86400000);
  return days > 0 ? days : 0;
}
/** Travel, Stay & Misc still to collect: travel billed (Travel Invoice raised / dated / numbered), not marked Yes / NA.
 *  Payment = Paid / Received / NA closes the whole engagement, travel included (10 Dec 2026). */
export function travelDue(e) {
  const t = money(e?.travelExpenses);
  if (!(t > 0) || /cancel/i.test(String(e?.status ?? '')) || isProBono(e)) return 0;
  if (['Received', 'NA'].includes(normPayment(e?.payment))) return 0;
  if (/^(yes|na|n\/a)$/i.test(String(e?.travelReceived ?? '').trim())) return 0;
  return travelBilled(e) ? Math.max(0, t - money(e?.travelReceivedAmount)) : 0;
}
/** Travel billed on its own invoice: Travel Invoice Raised = Yes, a Travel Invoice Date or a Travel Invoice No. */
export const travelBilled = e => !!(/^yes$/i.test(String(e?.travelInvoiceRaised ?? '').trim()) || toIso(e?.travelInvoiceDate) || String(e?.travelInvoiceNo ?? '').trim());
/** Days past the travel payment term (Travel Invoice Date, else Invoice date, + 30 days); 0 when not overdue. */
export function travelOverdueDays(e) {
  if (!travelDue(e)) return 0;
  const d = toIso(e.travelInvoiceDate) || toIso(e.invoice);
  if (!d) return 0;
  const days = Math.floor((new Date(todayIso()) - new Date(addDays(d, 30))) / 86400000);
  return days > 0 ? days : 0;
}
/* ─── KPI amounts — Finance Dashboard formulas (27 Nov 2026: the Dashboard is the reference) ───
 * Mirrors FinanceLiveDashboard.jsx (pk · dues · toInvoice). Change both together.
 *  Revenue    Price of rows whose revenue date is in the period: Delivery = Start Date (status not cancel/lost/drop/postpone/hold),
 *             Invoice = Invoice date (not cancelled). Basis = the Dashboard's "Revenue by" toggle.
 *  To raise   all years: not raised, not closed, ended / delivered / To Invoice — Price + GST − TDS + travel
 *  Yet / Overdue  all years: raised, not closed, Price + GST (+ travel on the same invoice) − received — TDS NOT deducted;
 *             travel on its own invoice is a separate due. Overdue = invoice date + 30 days crossed.
 *  Collected  Amount Received (not cancelled) with Received Date in the period (no Received Date → Invoice date)
 *  % collected = Collected ÷ Price + GST of rows invoiced in the period */
const FIN_CLOSED = ['Received', 'Cancelled', 'Not Applicable', 'Pro Bono'];
const FIN_NOT_REVENUE = /cancel|lost|drop|postpon|hold/i;
const FIN_BASIS_KEY = 'ercrm.dash.finance.basis.v1';   // shared with the Dashboard toggle
export const readFinBasis = () => { try { return localStorage.getItem(FIN_BASIS_KEY) === 'invoice' ? 'invoice' : 'delivery'; } catch { return 'delivery'; } };
export const writeFinBasis = b => { try { localStorage.setItem(FIN_BASIS_KEY, b); } catch { /* storage blocked */ } };
const cleanTxt = v => String(v ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
export function dashboardKpis(list, range, basis = 'delivery', today = todayIso()) {
  const inR = d => !!d && d >= range.from && d <= range.to;
  const rows = list.map(e => {
    const stage = financeStage(e), inv = toIso(e.invoice), start = toIso(e.startDate);
    return { e, stage, inv, start, end: toIso(e.endDate) || start, p: normPayment(e.payment), invNo: invoiceNoOf(e), cancelled: stage === 'Cancelled',
      price: num(e.price), net: invoiceExTravel(e), due: invoiceExTravel(e) + num(e.travelExpenses), amount: expectedOf(e),
      got: collectedOf(e).gross, rec: toIso(e.receivedDate), notRevenue: FIN_NOT_REVENUE.test(cleanTxt(e.status)) };
  });
  const isRaised = r => !!(r.inv || r.invNo || ['Invoice Raised', 'Partly Received'].includes(r.p));
  const revDate = r => (basis === 'invoice' ? (r.inv && !r.cancelled ? r.inv : '') : (r.start && !r.notRevenue ? r.start : ''));
  const revRows = rows.filter(r => inR(revDate(r)));
  const invRows = rows.filter(r => r.inv && !r.cancelled && inR(r.inv));
  const paid = rows.filter(r => !r.cancelled && r.got > 0 && (r.rec ? inR(r.rec) : inR(r.inv)));
  const dues = rows.flatMap(r => {
    const out = [], sep = travelBilled(r.e), prog = sep ? r.net : r.due;
    if (isRaised(r) && !FIN_CLOSED.includes(r.stage) && prog - r.got > 0) { const past = r.inv ? overdueDays(r.e) : 0; out.push({ open: prog - r.got, past }); }
    const t = sep ? travelDue(r.e) : 0;
    if (t > 0) out.push({ open: t, past: travelOverdueDays(r.e) });
    return out;
  });
  const raise = rows.filter(r => r.amount > 0 && !isRaised(r) && !FIN_CLOSED.includes(r.stage)
    && (['Invoice Overdue', 'To Invoice'].includes(r.stage) || /^delivered$/i.test(cleanTxt(r.e.status)) || (r.end && r.end < today)));
  const sum = (l, f) => l.reduce((t, x) => t + f(x), 0);
  const yet = dues.filter(d => !(d.past > 0)), od = dues.filter(d => d.past > 0);
  const collected = sum(paid, r => r.got), invoiced = sum(invRows, r => r.net);
  return {
    revenue: sum(revRows, r => r.price), gst: sum(revRows, r => gstOf(r.e)), travel: sum(revRows, r => num(r.e.travelExpenses)), tds: sum(revRows, r => tdsOf(r.e)), n: revRows.length,
    raise: sum(raise, r => r.amount), raiseN: raise.length, raiseLate: raise.filter(r => r.stage === 'Invoice Overdue').length,
    raiseProg: new Set(raise.map(r => `${cleanTxt(r.e.company).toLowerCase()}|${cleanTxt(r.e.topic).toLowerCase()}`)).size,
    yet: sum(yet, d => d.open), yetN: yet.length, od: sum(od, d => d.open), odN: od.length, oldest: od.reduce((m, d) => Math.max(m, d.past), 0),
    collected, paidN: paid.length, invoiced, collPct: invoiced > 0 ? Math.round((collected / invoiced) * 100) : null,
  };
}
function TravelTag({ e, big }) {
  const bal = travelDue(e);
  if (!bal) return null;
  const late = travelOverdueDays(e);
  return (
    <span title={`Travel, Stay & Misc not received: ${inr(bal)}${late ? ` · travel invoice + 30 days crossed ${late} day${late > 1 ? 's' : ''} ago` : ''}`} style={{
      fontSize: big ? 11 : 10, fontWeight: 800, color: late ? '#fff' : '#b45309', background: late ? '#dc2626' : '#fef3c7', borderRadius: 10,
      padding: big ? '3px 10px' : '2px 8px', whiteSpace: 'nowrap', letterSpacing: 0.3,
    }}>✈ TRAVEL {late ? `OVERDUE · ${late}d` : 'PENDING'} · {inr(bal)}</span>
  );
}
function OverdueTag({ days, big }) {
  if (!days) return null;
  return (
    <span title={`Invoice date + 30 days crossed ${days} day${days > 1 ? 's' : ''} ago`} style={{
      fontSize: big ? 11 : 10, fontWeight: 800, color: '#fff', background: '#dc2626', borderRadius: 10,
      padding: big ? '3px 10px' : '2px 8px', whiteSpace: 'nowrap', letterSpacing: 0.3,
    }}>OVERDUE · {days}d</span>
  );
}

function StageBadge({ stage }) {
  const s = STAGES[stage] || STAGES.Upcoming;
  return <span style={{ fontSize: 10, fontWeight: 700, color: s.color, background: s.bg, borderRadius: 10, padding: '2px 8px', whiteSpace: 'nowrap' }}>{stage}</span>;
}

/** Automatic Payment status when dates / amounts are entered (only moves forward). */
function autoPayment(next) {
  const p = normPayment(next.payment);
  const total = totalOf(next), got = num(next.amountReceived);
  if (p === 'NA' || p === 'Pro Bono') return next.payment;
  if (toIso(next.receivedDate) || got > 0) {
    if (total > 0 && got > 0 && got < total) return 'Partly Received';
    if (toIso(next.receivedDate) || (total > 0 && got >= total)) return 'Received';
  }
  if (toIso(next.invoice) && (!p || p === 'Invoice Not Raised')) return 'Invoice Raised';
  return next.payment;
}

const Field = ({ label, children, full }) => (
  <div style={full ? { gridColumn: '1 / -1' } : undefined}>
    <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600, marginBottom: 2 }}>{label}</div>
    {children}
  </div>
);
const Val = ({ children, style }) => <div style={{ fontWeight: 500, ...style }}>{children || '—'}</div>;
const Section = ({ children }) => (
  <div style={{ gridColumn: '1 / -1', fontSize: 11, fontWeight: 800, letterSpacing: 0.5, textTransform: 'uppercase', color: 'var(--primary)', borderBottom: '1px solid var(--border)', paddingBottom: 4, marginTop: 4 }}>{children}</div>
);

// ─── Detail panel ────────────────────────────────────────────────────────────
// Travel billing (Engagement Calendar columns added 30 Oct 2026). Price breakup is edited in the Engagement Calendar.
const EXTRA_KEYS = ['travelInvoiceRaised', 'travelInvoiceDate', 'travelReceived', 'travelReceivedAmount', 'travelReceivedDate'];
const BILL_KEYS = ['travelInvoiceNo', 'cancelledInvoiceNo', 'creditNotes', 'creditNoteTotal'];
const EDIT_KEYS = ['payment', 'invoiceNo', 'invoice', 'amountReceived', 'receivedDate', 'travelExpenses', ...EXTRA_KEYS, ...BILL_KEYS];   // GST is calculated (18% of Price)
const fromRow = e => ({
  payment: e.payment ?? '', invoiceNo: e.invoiceNo ?? '', invoice: toIso(e.invoice), amountReceived: e.amountReceived ?? '',
  receivedDate: toIso(e.receivedDate), travelExpenses: e.travelExpenses ?? '',
  ...Object.fromEntries(EXTRA_KEYS.map(k => [k, k.endsWith('Date') ? toIso(e[k]) : (e[k] ?? '')])),
  ...Object.fromEntries(BILL_KEYS.map(k => [k, e[k] ?? ''])),
});


function FinancePanel({ ec, link, canEdit, onEdit, saving, focusN }) {
  const [tab, setTab] = useState('finance');
  // Opened from the pending-fields bar → make sure the Finance tab (with the inputs) is showing
  useEffect(() => { if (focusN) setTab('finance'); }, [focusN]);
  const [form, setForm] = useState(() => fromRow(ec));

  // Keep the boxes in step with the row (e.g. after an undo) — but never the box being typed in
  useEffect(() => {
    const el = typeof document !== 'undefined' ? document.activeElement : null;
    const busy = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') ? el.name : '';
    const r = fromRow(ec);
    setForm(f => Object.fromEntries(EDIT_KEYS.map(k => [k, k === busy ? f[k] : r[k]])));
  }, [ec.payment, ec.invoiceNo, ec.invoice, ec.amountReceived, ec.receivedDate, ec.travelExpenses, ec.gst, ...EXTRA_KEYS.map(k => ec[k]), ...BILL_KEYS.map(k => ec[k])]);   // eslint-disable-line react-hooks/exhaustive-deps

  const live = { ...ec, ...form };
  const stage = financeStage(live);
  const { invDue, payDue } = financeDates(live);
  const total = totalOf(live);
  const balance = total - num(live.amountReceived);

  // Autosave: every change goes to the page, which combines quick changes into one save
  const edit = k => e => {
    const v = e.target.value;
    if (k.endsWith('Date') || k === 'invoice') { if (v && !validYear(v)) { setForm(f => ({ ...f, [k]: v })); return; } }
    const next = { ...form, [k]: v };
    const pay = k === 'payment' ? v : autoPayment({ ...ec, ...next });
    const changes = { [k]: v };
    if (k !== 'payment' && pay !== form.payment) { next.payment = pay; changes.payment = pay; }
    // Travel billing moves forward on its own: a travel invoice date → Raised; an amount received → Yes / Partly
    if (k === 'travelInvoiceDate' && v && !next.travelInvoiceRaised) { next.travelInvoiceRaised = 'Yes'; changes.travelInvoiceRaised = 'Yes'; }
    if (k === 'travelReceivedAmount' && money(v) > 0 && !['Yes', 'NA'].includes(next.travelReceived)) {
      const st = money(v) >= money(ec.travelExpenses) ? 'Yes' : 'Partly';
      next.travelReceived = st; changes.travelReceived = st;
    }
    // Keep the Excel GST column in step with the rule (18% of Price) whenever this engagement is saved
    const gstCalc = gstOf(ec);
    if (money(ec.price) > 0 && Math.abs(money(ec.gst) - gstCalc) > 0.5) changes.gst = String(gstCalc);
    setForm(next);
    onEdit(ec, changes);
  };
  // Several fields at once (credit notes list + its total)
  const setMany = obj => { setForm(f => ({ ...f, ...obj })); onEdit(ec, obj); };
  // GST: Auto = 18% of Price (recalculated on every save) · No GST = 0, never overwritten
  const setGstMode = mode => onEdit(ec, { gst: mode === 'zero' ? '0' : String(gstForExcel({ ...ec, gst: '' })) });
  const cnList = creditNotesOf(form);
  const [cnDraft, setCnDraft] = useState({ no: '', date: '', amount: '', reason: '' });
  const saveCn = list => setMany({ creditNotes: list.length ? JSON.stringify(list) : '', creditNoteTotal: list.length ? String(list.reduce((t, c) => t + money(c.amount), 0)) : '' });
  // PO covering this engagement (PO Tracker, by Index)
  const [pos, setPos] = useState(() => peekPOs() || []);
  useEffect(() => { if (poConfigured() && !pos.length) getPOs().then(setPos).catch(() => {}); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const myPOs = pos.filter(po => splitIdx(po.indexes).includes(String(ec.engagementKey)));

  const p = normPayment(form.payment);
  const oc = link.state === 'ok' ? link.oc : null;

  return (
    <div className="card" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div className="card-header" style={{ flexShrink: 0, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="card-title" style={{ fontSize: 15 }}>{ec.company}</div>
          <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 2 }}>
            S No {snoOf(ec) || '—'} · {ec.egId} · {fmtDate(ec.startDate)}{ec.endDate && ec.endDate !== ec.startDate ? ` → ${fmtDate(ec.endDate)}` : ''}
          </div>
          {ec.topic && <div style={{ fontSize: 12, marginTop: 2 }}>{ec.topic}</div>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 11, marginTop: 4, color: 'var(--muted)' }}>
            {['To Invoice', 'Invoice Overdue', 'Upcoming'].includes(stage) && invDue && <span style={{ color: dueColor(invDue), fontWeight: 600 }}>🧾 Invoice by {fmtDate(invDue)}</span>}
            {toIso(live.invoice) && <span>🧾 Invoiced {fmtDate(live.invoice)}</span>}
            {['Awaiting Payment', 'Payment Overdue', 'Partly Received'].includes(stage) && payDue && <span style={{ color: dueColor(payDue), fontWeight: 600 }}>💳 Payment due {fmtDate(payDue)}</span>}
            {toIso(live.receivedDate) && <span>💳 Received {fmtDate(live.receivedDate)}</span>}
          </div>
          <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            <StatusBadge value={ec.status} />
            {ec.contract && <span className="badge badge-gray">📄 {ec.contract}{ec.poStatus ? ` · ${ec.poStatus}` : ''}</span>}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
          <StageBadge stage={stage} />
          <OverdueTag days={overdueDays(live)} big />
          <TravelTag e={live} big />
          {saving && <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600 }}>⏳ Saving…</span>}
          {total > 0 && <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--primary)' }} title="Price + GST (18%) − TDS (10%) + Travel, Stay & Misc">{inr(total)}</div>}
          {total > 0 && <div style={{ fontSize: 10, color: 'var(--muted)', fontWeight: 600 }}>to receive · after TDS</div>}
        </div>
      </div>

      <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', flexShrink: 0, padding: '0 16px' }}>
        {[['finance', '💰 Finance'], ['details', '📋 Engagement Info']].map(([t, label]) => (
          <button key={t} onClick={() => setTab(t)} style={{
            border: 'none', background: 'none', padding: '8px 14px', cursor: 'pointer', fontSize: 12,
            fontWeight: tab === t ? 700 : 500, color: tab === t ? 'var(--primary)' : 'var(--muted)',
            borderBottom: tab === t ? '2px solid var(--primary)' : '2px solid transparent', marginBottom: -1,
          }}>{label}</button>
        ))}
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>
        {tab === 'finance' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 24px', fontSize: 13 }}>
            <Section>Invoice</Section>
            <Field label="Payment Status">
              {canEdit ? (
                <select name="payment" className="form-input" style={{ fontSize: 12 }} value={form.payment} onChange={edit('payment')}>
                  <option value="">— select —</option>
                  {PAYMENT_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
                  {form.payment && !PAYMENT_OPTIONS.includes(form.payment) && <option value={form.payment}>{form.payment} (old value)</option>}
                </select>
              ) : <Val>{ec.payment}</Val>}
            </Field>
            <Field label="Invoice Due Date (TAT)">
              <Val style={{ color: p && p !== 'Invoice Not Raised' ? 'var(--muted)' : dueColor(invDue) }}>{fmtDate(invDue)}</Val>
            </Field>
            {ecHasInvoiceNo() && (
              <Field label="Invoice No">
                {canEdit
                  ? <input name="invoiceNo" className="form-input" style={{ fontSize: 12 }} value={form.invoiceNo} onChange={edit('invoiceNo')} placeholder="Same no. for rows on one invoice" />
                  : <Val>{ec.invoiceNo}</Val>}
              </Field>
            )}
            <Field label="Invoice Date">
              {canEdit
                ? <input name="invoice" type="date" className="form-input" style={{ fontSize: 12 }} value={form.invoice} onChange={edit('invoice')} />
                : <Val>{toIso(ec.invoice) ? fmtDate(ec.invoice) : ''}</Val>}
            </Field>
            <Field label="Payment Due Date (TAT)">
              <Val style={{ color: p === 'Received' ? 'var(--muted)' : dueColor(payDue) }}>{payDue ? fmtDate(payDue) : 'Set invoice date first'}</Val>
            </Field>

            <Section>Payment</Section>
            <Field label="Amount Received (₹)">
              {canEdit
                ? <input name="amountReceived" type="number" min="0" step="0.01" className="form-input" style={{ fontSize: 12 }} value={form.amountReceived} onChange={edit('amountReceived')} placeholder="0" />
                : <Val>{ec.amountReceived ? inr(ec.amountReceived) : ''}</Val>}
            </Field>
            <Field label="Received Date">
              {canEdit
                ? <input name="receivedDate" type="date" className="form-input" style={{ fontSize: 12 }} value={form.receivedDate} onChange={edit('receivedDate')} />
                : <Val>{toIso(ec.receivedDate) ? fmtDate(ec.receivedDate) : ''}</Val>}
            </Field>
            <Field label="Balance">
              <Val style={{ fontWeight: 700, color: balance > 0 && num(live.amountReceived) > 0 ? '#7c3aed' : undefined }}>{total ? inr(balance) : ''}</Val>
            </Field>

            <Section>Commercials</Section>
            <Field label="Price (INR) 🔒"><Val>{ec.price ? inr(ec.price) : ''}</Val></Field>
            <Field label="Travel, Stay & Misc (₹)">
              {canEdit
                ? <input name="travelExpenses" type="number" min="0" step="0.01" className="form-input" style={{ fontSize: 12 }} value={form.travelExpenses} onChange={edit('travelExpenses')} placeholder="0" />
                : <Val>{ec.travelExpenses ? inr(ec.travelExpenses) : ''}</Val>}
            </Field>
            <Field label={`GST (${GST_RATE * 100}% of Price)`}>
              {canEdit && num(ec.price) > 0
                ? <select name="gstMode" className="form-input" style={{ fontSize: 12 }} value={GST_LOCKED_ZERO(ec) ? 'zero' : 'auto'} onChange={e => setGstMode(e.target.value)}
                    title="Auto: 18% of Price, recalculated whenever this engagement is saved. No GST: 0, never overwritten.">
                    <option value="auto">Auto · {inr(gstForExcel({ ...ec, gst: '' }))}</option>
                    <option value="zero">No GST · ₹0 (locked)</option>
                  </select>
                : <Val>{num(ec.price) ? inr(gstOf(ec)) : ''}</Val>}
            </Field>
            <Field label={`TDS (${TDS_RATE * 100}% of Price) · auto`}><Val style={{ color: '#b45309' }}>{num(ec.price) ? `− ${inr(tdsOf(ec))}` : ''}</Val></Field>
            <Field label="Amount to be Received (Price + GST − TDS)">
              <Val style={{ fontWeight: 800, color: 'var(--primary)' }}>{num(ec.price) ? inr(receivableOf(ec)) : ''}</Val>
            </Field>
            <Field label="Total to Receive (incl. Travel)"><Val style={{ fontWeight: 700 }}>{total ? inr(total) : ''}</Val></Field>

            {ecHasExtraCols() ? (() => {
              const inp = (k, type = 'number', ph = '0') => (canEdit
                ? <input name={k} type={type} {...(type === 'number' ? { min: 0, step: '0.01' } : {})} className="form-input" style={{ fontSize: 12 }} value={form[k]} onChange={edit(k)} placeholder={ph} />
                : <Val>{type === 'number' ? (form[k] ? inr(form[k]) : '') : type === 'date' ? (form[k] ? fmtDate(form[k]) : '') : form[k]}</Val>);
              const sel = (k, opts) => (canEdit
                ? <select name={k} className="form-input" style={{ fontSize: 12 }} value={form[k]} onChange={edit(k)}><option value="">—</option>{opts.map(o => <option key={o}>{o}</option>)}</select>
                : <Val>{form[k]}</Val>);
              const travelBal = money(live.travelExpenses) - money(live.travelReceivedAmount);
              return (<>
                <Section>Travel, Stay &amp; Misc Billing</Section>
                <Field label="Travel Invoice Raised">{sel('travelInvoiceRaised', ['Yes', 'No', 'NA'])}</Field>
                <Field label="Travel Invoice Date">{inp('travelInvoiceDate', 'date')}</Field>
                <Field label="Travel Amount Received">{sel('travelReceived', ['Yes', 'No', 'Partly', 'NA'])}</Field>
                <Field label="Travel Received Amount (₹)">{inp('travelReceivedAmount')}</Field>
                <Field label="Travel Received Date">{inp('travelReceivedDate', 'date')}</Field>
                <Field label="Travel Balance">
                  <Val style={{ fontWeight: 700, color: travelBal > 0 && live.travelInvoiceRaised === 'Yes' ? '#b91c1c' : undefined }}>{money(live.travelExpenses) ? inr(Math.max(0, travelBal)) : ''}</Val>
                </Field>
              </>);
            })() : (
              <Field label="Travel billing" full>
                <Val style={{ color: 'var(--muted)', fontWeight: 400 }}>Add the Travel Invoice Raised … Travel Received Date columns to the Engagement Calendar table to use these fields.</Val>
              </Field>
            )}

            <Section>Invoices, Credit Notes &amp; PO</Section>
            {ecHasBillCols() ? (<>
              <Field label="Travel Invoice No">{canEdit ? <input name="travelInvoiceNo" className="form-input" style={{ fontSize: 12 }} value={form.travelInvoiceNo} onChange={edit('travelInvoiceNo')} placeholder="ER/0xx/26-27" /> : <Val>{form.travelInvoiceNo}</Val>}</Field>
              <Field label="Cancelled Invoice No">{canEdit ? <input name="cancelledInvoiceNo" className="form-input" style={{ fontSize: 12 }} value={form.cancelledInvoiceNo} onChange={edit('cancelledInvoiceNo')} placeholder="ER/0xx/26-27" /> : <Val>{form.cancelledInvoiceNo}</Val>}</Field>
              <Field label={`Credit Notes${cnList.length ? ` · total ${inr(creditTotalOf(form))}` : ''}`} full>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {cnList.length === 0 && <Val style={{ color: 'var(--muted)', fontWeight: 400 }}>No credit notes</Val>}
                  {cnList.map((c, i) => (
                    <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, background: '#F8F9FB', border: '1px solid var(--border)', borderRadius: 8, padding: '6px 10px' }}>
                      <b>{c.no || '—'}</b><span>{c.date ? fmtDate(c.date) : ''}</span><span style={{ flex: 1, color: 'var(--muted)' }}>{c.reason}</span><b>{inr(money(c.amount))}</b>
                      {canEdit && <button type="button" className="btn btn-sm" style={{ padding: '0 6px' }} title="Remove" onClick={() => saveCn(cnList.filter((_, j) => j !== i))}>×</button>}
                    </div>))}
                  {canEdit && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr 1.6fr auto', gap: 6 }}>
                      <input className="form-input" style={{ fontSize: 12 }} placeholder="CN no." value={cnDraft.no} onChange={e => setCnDraft(d => ({ ...d, no: e.target.value }))} />
                      <input className="form-input" style={{ fontSize: 12 }} type="date" value={cnDraft.date} onChange={e => setCnDraft(d => ({ ...d, date: e.target.value }))} />
                      <input className="form-input" style={{ fontSize: 12 }} type="number" min="0" placeholder="Amount ₹" value={cnDraft.amount} onChange={e => setCnDraft(d => ({ ...d, amount: e.target.value }))} />
                      <input className="form-input" style={{ fontSize: 12 }} placeholder="Reason" value={cnDraft.reason} onChange={e => setCnDraft(d => ({ ...d, reason: e.target.value }))} />
                      <button type="button" className="btn btn-sm btn-primary" disabled={!cnDraft.no || !(money(cnDraft.amount) > 0)}
                        onClick={() => { saveCn([...cnList, { ...cnDraft, amount: money(cnDraft.amount) }]); setCnDraft({ no: '', date: '', amount: '', reason: '' }); }}>Add</button>
                    </div>)}
                </div>
              </Field>
            </>) : (
              <Field label="Credit notes" full><Val style={{ color: 'var(--muted)', fontWeight: 400 }}>Add the Travel Invoice No, Cancelled Invoice No, Credit Notes and Credit Note Total (INR) columns to the Engagement Calendar table to use these fields.</Val></Field>
            )}
            <Field label="Purchase Order" full>
              {!poConfigured() ? <Val style={{ color: 'var(--muted)', fontWeight: 400 }}>PO Tracker not connected yet</Val>
                : myPOs.length === 0 ? <Val style={{ color: 'var(--muted)', fontWeight: 400 }}>Not linked to a PO (link it in PO Tracker by Index {ec.engagementKey})</Val>
                : myPOs.map(po => { const all = peekAllEngagements() || []; const u = poUsage(po, all.length ? all : [ec]); return (
                  <Val key={po.poId}><Link to={`/po?po=${encodeURIComponent(po.poId)}`}>{po.poNumber || po.poId}</Link> · {poStatus(po, u)} · used {inr(u.used)}{u.booked > 0 ? ` + booked ${inr(u.booked)}` : ''} of {inr(money(po.value))} · <b style={{ color: u.balance < 0 ? '#b91c1c' : undefined }}>balance {inr(u.balance)}</b></Val>); })}
            </Field>

            <Section>Ops Checklist</Section>
            {oc?.invoicePoc || oc?.invoiceComment ? (
              <>
                <Field label="Invoice owner 🔒"><Val>{oc.invoicePoc}</Val></Field>
                <Field label="Invoice step comment 🔒" full><Val style={{ fontStyle: oc.invoiceComment ? 'italic' : 'normal' }}>{oc.invoiceComment}</Val></Field>
                <div style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--muted)' }}>🔒 From the "Invoice raised" step in Ops Checklist v2.</div>
              </>
            ) : (
              <div style={{ gridColumn: '1 / -1', fontSize: 12, color: 'var(--muted)' }}>
                {link.state === 'loading' ? '⏳ Loading the Ops Checklist…' : 'No Ops Checklist v2 invoice step for this engagement.'}
              </div>
            )}
          </div>
        )}

        {tab === 'details' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 24px', fontSize: 13 }}>
            {[
              ['S No', snoOf(ec)], ['EG.ID', ec.egId], ['Company', ec.company], ['Status', ec.status],
              ['Start Date', fmtDate(ec.startDate)], ['End Date', fmtDate(ec.endDate)], ['Topic', ec.topic],
              ['Sector', sectorOf(ec)], ['Service Type', ec.serviceType], ['Offering', ec.offering], ['No. of Days', ec.day],
              ['Location', ec.location], ['Consultant 1', ec.consultant1], ['Consultant 2', ec.consultant2],
              ['Contract Type', ec.contract], ['Contract Status', ec.poStatus], ['Comments', ec.comments],
            ].map(([label, val]) => <Field key={label} label={label}><Val>{val}</Val></Field>)}
          </div>
        )}
      </div>
    </div>
  );
}

/** Ops Checklist v2 program for an EC row (same Index) — read-only, for the invoice owner. */
function linkFor(ec, opsList) {
  if (opsList == null) return { state: 'loading' };
  const k = keyOf(ec);
  const oc = k ? opsList.find(o => String(o.engagementKey) === String(k)) : null;
  return oc ? { state: 'ok', oc } : { state: 'none' };
}

// ─── Page ────────────────────────────────────────────────────────────────────
export default function FinanceTracker({ onRefreshed }) {
  // Whole Engagement Calendar, filtered by FY and month (saved per browser)
  const [fyF, setFyF] = useState(() => { try { return localStorage.getItem('ercrm.fin.fy') || 'all'; } catch { return 'all'; } });
  const [monthF, setMonthF] = useState('all');
  useEffect(() => { try { localStorage.setItem('ercrm.fin.fy', fyF); } catch {} }, [fyF]);
  const rangeLabel = monthF !== 'all' ? ymName(monthF) : fyF === 'all' ? 'All years' : fyName(+fyF);

  const [data, setData] = useState(() => peekAllEngagements() || []);
  const [rangeLoading, setRangeLoading] = useState(() => !peekAllEngagements());
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState(null);
  const [ops, setOps] = useState(() => peekOpsPrograms() || null);
  const [search, setSearch] = useState('');
  const [stageF, setStageF] = useState('All');
  const [selected, setSelected] = useState(null);
  const [toast, setToast] = useState('');
  const [savingKeys, setSavingKeys] = useState(() => new Set());
  const [focusN, setFocusN] = useState(0);

  const { canEdit, canAccess } = usePermissions();
  const canEditFin = canEdit('finance');

  const toastTimer = useRef(null);
  const showToast = msg => {
    clearTimeout(toastTimer.current);
    setToast(msg);
    const m = String(msg);
    toastTimer.current = setTimeout(() => setToast(''), m.includes('⚠') || m.includes('❌') ? 12000 : 2500);
  };

  // Stale-while-revalidate load of the window (saved copy first, fresh copy in the background)
  const requestId = useRef(0);
  const load = useCallback(async ({ force = false, keepCurrent = false } = {}) => {
    const id = ++requestId.current;
    let hasData = keepCurrent;
    if (!keepCurrent) {
      const cached = peekAllEngagements();
      if (cached) { setData(cached); setRangeLoading(false); hasData = true; }
      else { setData([]); setRangeLoading(true); }
    }
    setSyncing(true); setError(null);
    try {
      const rows = await getAllEngagementsCached({ force });
      if (id !== requestId.current) return;
      setData(rows); setRangeLoading(false);
      onRefreshed?.(new Date().toLocaleTimeString());
    } catch (e) {
      if (id !== requestId.current) return;
      if (hasData) showToast('⚠ Could not refresh from Excel — showing the last saved copy.');
      else { setError(e); setRangeLoading(false); }
    } finally { if (id === requestId.current) setSyncing(false); }
  }, [onRefreshed]);

  const loadRef = useRef(load);
  loadRef.current = load;
  // A background read of the full table finished — swap the fresh rows in (no network call)
  useEffect(() => {
    const h = () => loadRef.current?.({ keepCurrent: true });
    window.addEventListener('ercrm:ec-loaded', h);
    return () => window.removeEventListener('ercrm:ec-loaded', h);
  }, []);
  useEffect(() => { load(); }, []);
  useEffect(() => { getOpsChecklist().then(setOps).catch(() => setOps(o => o || [])); }, []);
  // Ops Checklist v2 program per engagement (same Index)
  const linkOf = ec => linkFor(ec, ops);

  // FY / month options from the data (latest first)
  const fyOptions = useMemo(() => [...new Set(data.map(isoStart).filter(Boolean).map(fyOf))].sort((x, y) => y - x), [data]);
  const monthOptions = useMemo(() => [...new Set(data.map(isoStart).filter(d => d && (fyF === 'all' || fyOf(d) === +fyF)).map(d => d.slice(0, 7)))].sort().reverse(), [data, fyF]);
  const pickFy = v => { setFyF(v); setMonthF('all'); };
  const goThisMonth = () => { const t = todayIso(); setFyF(String(fyOf(t))); setMonthF(t.slice(0, 7)); };

  // Undated rows show only under "All years"
  const shared = useMemo(() => applyCreditShares(data), [data]);   // one credit note on several rows → counted once
  const rows = useMemo(() => shared.filter(e => {
    const d = isoStart(e);
    if (!d) return fyF === 'all' && monthF === 'all';
    return (fyF === 'all' || fyOf(d) === +fyF) && (monthF === 'all' || d.startsWith(monthF));
  }).map(e => ({ ...e, _stage: financeStage(e) })),
  [shared, fyF, monthF]);

  const filtered = useMemo(() => rows.filter(r => {
    const q = search.toLowerCase();
    const mQ = !q || [r.company, r.topic, r.egId, r.sno, r.consultant1, r.invoiceNo].some(v => String(v ?? '').toLowerCase().includes(q));
    const mS = stageF === 'All'
      || (stageF === 'Needs Action' ? (['Invoice Overdue', 'To Invoice', 'Payment Overdue'].includes(r._stage) || overdueDays(r) > 0 || travelOverdueDays(r) > 0)
      : stageF === 'All To Invoice' ? ['Invoice Overdue', 'To Invoice'].includes(r._stage)
      : stageF === 'All Awaiting Payment' ? ['Awaiting Payment', 'Payment Overdue', 'Partly Received'].includes(r._stage) || travelDue(r) > 0
      : stageF === 'Overdue (30+ days)' ? overdueDays(r) > 0 || travelOverdueDays(r) > 0
      : stageF === 'Not Billed' ? ['Pro Bono', 'Not Applicable'].includes(r._stage)
      : r._stage === stageF);
    return mQ && mS;
  }).sort((a, b) => String(a.startDate || '9999').localeCompare(String(b.startDate || '9999')) || (Number(snoOf(a)) || 1e9) - (Number(snoOf(b)) || 1e9)),
  [rows, search, stageF]);

  // Next upcoming (or ongoing) delivery in the list — auto-scrolled to the middle, like the Engagement Calendar
  const [scrollNonce, setScrollNonce] = useState(0);
  const rowRefs = useRef({});
  const scrolledFor = useRef('');
  const nextUpKey = useMemo(() => {
    const today = todayIso(); let best = null;
    filtered.forEach(e => {
      const st = isoStart(e); if (!st || /cancel/i.test(e.status || '')) return;
      const end = String(e.endDate || '') >= st ? String(e.endDate) : st;
      if (end < today) return;
      if (!best || st < isoStart(best)) best = e;
    });
    return best ? keyOf(best) : null;
  }, [filtered]);
  useEffect(() => {
    // Wait until the fresh Excel copy has replaced the saved one, so a re-render can't cancel the scroll
    if (rangeLoading || syncing || !nextUpKey) return;
    const token = `${fyF}|${monthF}|${scrollNonce}`;
    if (scrolledFor.current === token) return;
    const t = setTimeout(() => {
      const el = rowRefs.current[nextUpKey]; if (!el) return;
      scrolledFor.current = token;
      el.scrollIntoView({ behavior: scrollNonce ? 'smooth' : 'auto', block: 'center' });
    }, 120);
    return () => clearTimeout(t);
  }, [rangeLoading, syncing, nextUpKey, fyF, monthF, scrollNonce]);

  // Hand-off from Dashboard → Finance (double-tap an engagement): open it here for editing
  const finLoc = useLocation();
  const handoff = useRef((() => { if (finLoc.state?.openFin) return finLoc.state.openFin; try { const k = sessionStorage.getItem('ercrm.fin.open'); sessionStorage.removeItem('ercrm.fin.open'); return k; } catch { return null; } })());
  useEffect(() => {
    const k = handoff.current; if (!k || !data.length) return;
    const row = data.find(e => keyOf(e) === k);
    if (!row) return;
    handoff.current = null;
    const d = isoStart(row);
    setFyF(d ? String(fyOf(d)) : 'all'); setMonthF('all'); setStageF('All'); setSearch('');
    setSelected(k); setFocusN(n => n + 1);
    scrolledFor.current = `${d ? String(fyOf(d)) : 'all'}|all|${scrollNonce}`;   // keep the auto-scroll from moving away
    setTimeout(() => rowRefs.current[k]?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 450);
  }, [data]);   // eslint-disable-line react-hooks/exhaustive-deps


  // KPI counts follow the period and the search. The stage filter is not applied to the
  // cards — the cards ARE the stage filter (click to filter), so applying it would zero the others.
  const kpiRows = useMemo(() => {
    const q = search.toLowerCase();
    return !q ? rows : rows.filter(r => [r.company, r.topic, r.egId, r.sno, r.consultant1, r.invoiceNo].some(v => String(v ?? '').toLowerCase().includes(q)));
  }, [rows, search]);
  const count = (...st) => kpiRows.filter(r => st.includes(r._stage)).length;
  // Overdue filters: cards also show the pending amount of the overdue rows
  const overdueF = ['Needs Action', 'Invoice Overdue', 'Payment Overdue', 'Overdue (30+ days)'].includes(stageF);
  const pendingOf = list => list.reduce((s, r) => s + Math.max(0, totalOf(r) - num(r.amountReceived)), 0);
  const odInvoice = overdueF ? pendingOf(kpiRows.filter(r => r._stage === 'Invoice Overdue')) : 0;
  const odPayment = overdueF ? pendingOf(kpiRows.filter(r => overdueDays(r) > 0)) : 0;
  const tapCard = st => { setStageF(st); requestAnimationFrame(() => document.querySelector('.fin-list-scroll')?.scrollTo({ top: 0 })); };
  const activeCard = (...st) => (st.includes(stageF) ? { outline: '2px solid #AA78A6', outlineOffset: -2 } : {});
  const notBilledN = kpiRows.filter(r => ['Pro Bono', 'Not Applicable'].includes(r._stage)).length;
  const pendSub = v => overdueF && <div className="kpi-sub" style={{ color: 'var(--red)', fontWeight: 600 }}>Pending {inr(v)}</div>;

  // Amount cards (5 Nov 2026) — follow the FY / month filter and the search, like the counts
  const [revBasis, setRevBasis] = useState(readFinBasis);   // same "Revenue by" choice as the Finance Dashboard
  const pickBasis = b => { setRevBasis(b); writeFinBasis(b); };
  const fin = useMemo(() => {
    const q = search.toLowerCase();
    const base = !q ? shared : shared.filter(e => [e.company, e.topic, e.egId, e.sno, e.consultant1, e.invoiceNo].some(v => String(v ?? '').toLowerCase().includes(q)));
    const range = monthF !== 'all' ? { from: `${monthF}-01`, to: `${monthF}-31` }
      : fyF !== 'all' ? { from: `${fyF}-04-01`, to: `${+fyF + 1}-03-31` } : { from: '0000-01-01', to: '9999-12-31' };
    return {
      ...dashboardKpis(base, range, revBasis),
      nb: kpiRows.filter(r => ['Pro Bono', 'Not Applicable'].includes(r._stage)).reduce((t, r) => t + num(r.price), 0),
    };
  }, [shared, kpiRows, search, fyF, monthF, revBasis]);
  const L = v => { const n = Number(v) || 0; return n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(2)} L` : `₹${Math.round(n).toLocaleString('en-IN')}`; };
  const share = v => (fin.revenue > 0 ? Math.max(0, (v / fin.revenue) * 100) : 0);

  // Pending-fields bar: engagements with finance details due but empty, in the list order
  const pendingBar = useMemo(() => pendingItems(filtered.filter(r => keyOf(r)), FIN_RULES, r => ({
    id: keyOf(r), serial: snoOf(r), title: r.company || '(no company)',
    subtitle: [r.egId, r.topic, fmtDate(r.startDate)].filter(Boolean).join(' · '),
  })), [filtered]);
  const openPending = (it, f) => { setSelected(it.id); setFocusN(n => n + 1); revealField(f.key, f.label); };

  // Reminders popup: invoice due (end date + 1) until invoiced, payment due (invoice date + 30) until received
  const dueBar = useMemo(() => filtered.filter(r => keyOf(r)).map(r => {
    const { invDue, payDue } = financeDates(r);
    const tasks = [];
    if (['To Invoice', 'Invoice Overdue', 'Upcoming'].includes(r._stage) && invDue) tasks.push({ key: 'invoice', label: 'Raise invoice', due: invDue });
    if (['Awaiting Payment', 'Payment Overdue', 'Partly Received'].includes(r._stage) && payDue) tasks.push({ key: 'receivedDate', label: r._stage === 'Partly Received' ? 'Collect balance' : 'Collect payment', due: payDue });
    return {
      id: keyOf(r), serial: snoOf(r), title: r.company || '(no company)',
      subtitle: [r.egId, r.topic, totalOf(r) ? inr(totalOf(r)) : ''].filter(Boolean).join(' · '), tasks, row: r,
    };
  }).filter(x => x.tasks.length), [filtered]);
  const openDue = (it, t) => { setSelected(it.id); setFocusN(n => n + 1); revealField(t.key, t.key === 'invoice' ? 'Invoice Date' : 'Received Date'); };
  const sel = selected != null ? data.find(e => keyOf(e) === selected) : null;

  // ── Saving: one combined save per engagement, 1.2 s after the last change ─
  const pendingRef = useRef(new Map());   // Index → { ec, before, changes, timer }
  const runningRef = useRef(new Map());   // Index → promise
  const setSaving = (key, on) => setSavingKeys(prev => {
    if (prev.has(key) === on) return prev;
    const n = new Set(prev); on ? n.add(key) : n.delete(key); return n;
  });
  const patchRow = (key, values) => setData(prev => prev.map(e => (keyOf(e) === key ? { ...e, ...values } : e)));

  const runSave = async (key, p) => {
    const res = await saveEcFinance({ ec: p.ec, changes: p.changes })
      .catch(e => ({ ok: false, reason: String(e?.message || e) }));
    if (res.ok) {
      showToast(`✓ ${p.ec.company} saved`);
    } else {
      patchRow(key, p.before);   // screen goes back to what Excel holds
      showToast(`❌ ${p.ec.company}: not saved — ${res.reason}`);
    }
  };

  const flush = key => {
    const p = pendingRef.current.get(key);
    if (!p) return;
    clearTimeout(p.timer);
    pendingRef.current.delete(key);
    const job = (runningRef.current.get(key) || Promise.resolve()).catch(() => {}).then(() => runSave(key, p));
    runningRef.current.set(key, job);
    job.finally(() => {
      if (runningRef.current.get(key) === job) runningRef.current.delete(key);
      if (!pendingRef.current.has(key) && !runningRef.current.has(key)) setSaving(key, false);
    });
  };

  const handleEdit = (ec, changes) => {
    const key = keyOf(ec);
    if (!key) { showToast(`❌ ${ec.company}: S No ${snoOf(ec) || '—'} has no link ID (Index) in the Engagement Calendar, so it cannot be saved.`); return; }
    const p = pendingRef.current.get(key) || { ec, before: {}, changes: {} };
    for (const k of Object.keys(changes)) if (!(k in p.before)) p.before[k] = ec[k] ?? '';
    p.changes = { ...p.changes, ...changes };
    clearTimeout(p.timer);
    p.timer = setTimeout(() => flush(key), 1200);
    pendingRef.current.set(key, p);
    patchRow(key, changes);
    setSaving(key, true);
  };

  // Leaving the page sends waiting edits; closing the tab mid-save asks first
  useEffect(() => {
    const warn = e => { if (pendingRef.current.size || runningRef.current.size) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => { window.removeEventListener('beforeunload', warn); [...pendingRef.current.keys()].forEach(flush); };
  }, []);


  const exportCols = [
    { label: 'S No', get: r => snoOf(r) }, { label: 'EG ID', key: 'egId' }, { label: 'Company', key: 'company' },
    { label: 'Topic', key: 'topic' }, { label: 'Start Date', get: r => fmtDate(r.startDate) }, { label: 'End Date', get: r => fmtDate(r.endDate) },
    { label: 'Status', key: 'status' }, { label: 'Finance Stage', key: '_stage' },
    { label: 'Price (INR)', key: 'price' }, { label: 'Travel, Stay & Misc', key: 'travelExpenses' }, { label: 'GST (18%)', get: r => (num(r.price) ? gstOf(r) : '') }, { label: 'TDS (10%)', get: r => (num(r.price) ? tdsOf(r) : '') },
    { label: 'Amount to be Received (Price + GST − TDS)', get: r => (num(r.price) ? receivableOf(r) : '') },
    { label: 'Total to Receive (incl. Travel)', get: r => totalOf(r) || '' }, { label: 'Payment Status', key: 'payment' },
    { label: 'Invoice No', key: 'invoiceNo' },
    { label: 'Invoice Date', get: r => (toIso(r.invoice) ? fmtDate(r.invoice) : '') },
    { label: 'Payment Due Date', get: r => { const d = financeDates(r).payDue; return d ? fmtDate(d) : ''; } },
    { label: 'Days Overdue', get: r => overdueDays(r) || '' },
    { label: 'Amount Received', key: 'amountReceived' }, { label: 'Received Date', get: r => (toIso(r.receivedDate) ? fmtDate(r.receivedDate) : '') },
    { label: 'Balance', get: r => (totalOf(r) ? totalOf(r) - num(r.amountReceived) : '') },
    { label: 'Invoice Owner (Ops v2)', get: r => linkOf(r).oc?.invoicePoc ?? '' },
    { label: 'Invoice Step Comment (Ops v2)', get: r => linkOf(r).oc?.invoiceComment ?? '' },
    ...(ecHasExtraCols() ? [
      { label: 'Travel Invoice Raised', key: 'travelInvoiceRaised' },
      { label: 'Travel Invoice Date', get: r => (toIso(r.travelInvoiceDate) ? fmtDate(r.travelInvoiceDate) : '') }, { label: 'Travel Amount Received', key: 'travelReceived' },
      { label: 'Travel Received Amount (INR)', key: 'travelReceivedAmount' }, { label: 'Travel Received Date', get: r => (toIso(r.travelReceivedDate) ? fmtDate(r.travelReceivedDate) : '') },
    ] : []),
  ];

  if (error && !data.length) return <ErrorState error={error} onRetry={() => load({ force: true })} />;

  const overdueTag = n => n > 0 && <span style={{ fontSize: 11, color: 'var(--red)', fontWeight: 700, marginLeft: 6 }}>{n} overdue</span>;

  return (
    <div className="tracker-page">
      {toast && (
        <div style={{ position: 'fixed', top: 70, right: 24, maxWidth: 520, zIndex: 999, fontSize: 13, fontWeight: 600, color: '#fff', padding: '10px 20px', borderRadius: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
          background: toast.startsWith('❌') ? '#b91c1c' : toast.startsWith('⚠') ? '#b45309' : toast.startsWith('✓') ? '#15803d' : 'var(--primary)' }}>
          {toast}
        </div>
      )}

      {/* KPIs — amounts first, counts as tag lines; click a card to filter the list */}
      <div className="fin-kpis">
        <div className={`fin-kpi hero${stageF === 'All' ? ' on' : ''}`} onClick={() => tapCard('All')} title={revBasis === 'invoice' ? 'Price (INR, excl. GST & travel) of rows whose Invoice date is in this period, cancelled excluded' : 'Price (INR, excl. GST & travel) of sessions starting in this period — cancelled / lost / dropped / postponed / on hold excluded'}>
          <div className="fk-lb">Total Revenue · {rangeLabel}</div>
          <div className="fk-vl">{L(fin.revenue)}</div>
          <div className="fk-sb">{fin.n} engagement{fin.n === 1 ? '' : 's'} · + GST {L(fin.gst)} · Travel {L(fin.travel)}</div>
          <div className="fk-basis" onClick={ev => ev.stopPropagation()}>By <button type="button" className={revBasis === 'delivery' ? 'on' : ''} onClick={() => pickBasis('delivery')}>Delivery</button><button type="button" className={revBasis === 'invoice' ? 'on' : ''} onClick={() => pickBasis('invoice')}>Invoice</button> month</div>
          {(kpiRows.length !== rows.length || filtered.length !== kpiRows.length) && <div className="fk-sb dim">{filtered.length !== kpiRows.length ? `${filtered.length} in list · ` : ''}of {rows.length} in period</div>}
        </div>
        <div className={`fin-kpi gold${['All To Invoice', 'Invoice Overdue', 'To Invoice'].includes(stageF) ? ' on' : ''}`} onClick={() => tapCard(overdueF ? 'Invoice Overdue' : 'All To Invoice')} title="All years: Price + GST − TDS + travel of sessions ended / delivered with no invoice raised (same as the Finance Dashboard)">
          <div className="fk-lb">To be Raised</div>
          <div className="fk-vl">{L(fin.raise)}</div>
          <div className="fk-sb">{fin.raiseProg} program{fin.raiseProg === 1 ? '' : 's'} · {fin.raiseN} session{fin.raiseN === 1 ? '' : 's'}{fin.raiseLate > 0 && <b className="fk-red"> · {fin.raiseLate} past invoice date</b>}</div>
        </div>
        <div className={`fin-kpi blue${['All Awaiting Payment', 'Awaiting Payment', 'Partly Received'].includes(stageF) ? ' on' : ''}`} onClick={() => tapCard('All Awaiting Payment')} title="All years: unpaid balance (Price + GST + travel − received; TDS not deducted) on invoices within the 30-day credit period. Travel on its own invoice counts as a separate due.">
          <div className="fk-lb">Billed · Yet to Receive</div>
          <div className="fk-vl">{L(fin.yet)}</div>
          <div className="fk-sb">{fin.yetN} invoice{fin.yetN === 1 ? '' : 's'} within 30 days · all years</div>
        </div>
        <div className={`fin-kpi coral${['Overdue (30+ days)', 'Payment Overdue'].includes(stageF) ? ' on' : ''}`} onClick={() => tapCard('Overdue (30+ days)')} title="All years: unpaid balance (TDS not deducted) where invoice date + 30 days has passed">
          <div className="fk-lb">Billed · Overdue</div>
          <div className="fk-vl">{L(fin.od)}</div>
          <div className="fk-sb">{fin.odN} invoice{fin.odN === 1 ? '' : 's'}{fin.oldest > 0 && <b className="fk-red"> · oldest {fin.oldest}d late</b>}</div>
        </div>
        <div className={`fin-kpi green${stageF === 'Received' ? ' on' : ''}`} onClick={() => tapCard('Received')} title="Amount Received (cancelled excluded) with a Received Date in this period (Invoice date when no Received Date) · % = of Price + GST invoiced in this period">
          <div className="fk-lb">Collected · {rangeLabel}</div>
          <div className="fk-vl">{L(fin.collected)}</div>
          <div className="fk-sb">{fin.paidN} payment{fin.paidN === 1 ? '' : 's'}{fin.collPct != null && ` · ${fin.collPct}% of ${L(fin.invoiced)} invoiced`}</div>
        </div>
        <div className={`fin-kpi grey sm${stageF === 'Not Billed' ? ' on' : ''}`} onClick={() => tapCard('Not Billed')} title="Payment Status NA or Pro Bono — not billed">
          <div className="fk-lb">Not Billed</div>
          <div className="fk-vl">{notBilledN}</div>
          <div className="fk-sb">NA · Pro Bono · {L(fin.nb)}</div>
        </div>
      </div>
      {fin.revenue > 0 && (
        <div className="fin-flow" title="Share of total revenue (price) in each state">
          {[['gold', fin.raise, 'To be raised'], ['blue', fin.yet, 'Yet to receive'], ['coral', fin.od, 'Overdue'], ['green', fin.collected, 'Collected']].map(([c, v, l]) =>
            v > 0 && <span key={c} className={c} style={{ flexGrow: share(v) }} title={`${l}: ${L(v)}`}>{share(v) >= 7 ? `${l} ${Math.round(share(v))}%` : ''}</span>)}
        </div>
      )}

      {!rangeLoading && (
        <PendingFieldsBar items={pendingBar} dueItems={dueBar} onPick={openPending} onPickDue={openDue} canEdit={canEditFin} storageKey="finance" noun="engagement" />
      )}


      <div className="grid-sidebar" style={{ flex: 1, overflow: 'hidden', minHeight: 0 }}>
        {/* LEFT — engagement list */}
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
          <div className="filter-bar" style={{ flexShrink: 0, flexWrap: 'wrap' }}>
            <select className="form-input" value={fyF} onChange={e => pickFy(e.target.value)} title="Financial year (by session start)">
              <option value="all">All years</option>{fyOptions.map(y => <option key={y} value={y}>{fyName(y)}</option>)}
            </select>
            <select className="form-input" value={monthF} onChange={e => setMonthF(e.target.value)} title="Month (by session start)">
              <option value="all">All months</option>{monthOptions.map(m => <option key={m} value={m}>{ymName(m)}</option>)}
            </select>
            {monthF !== todayIso().slice(0, 7) && <button className="btn btn-outline btn-sm" onClick={goThisMonth}>This month</button>}
            <input className="form-input wide" placeholder="🔍 Company, topic, EG.ID, S No, Invoice No…" value={search} onChange={e => setSearch(e.target.value)} />
            <select className="form-input" value={stageF} onChange={e => setStageF(e.target.value)}>
              {['All', 'Overdue (30+ days)', 'Needs Action', 'All To Invoice', 'All Awaiting Payment', 'Not Billed', ...Object.keys(STAGES)].map(s => <option key={s}>{s}</option>)}
            </select>
            {nextUpKey && <button className="btn btn-outline btn-sm" onClick={() => setScrollNonce(n => n + 1)} title="Scroll to the next upcoming delivery">⏭ Next up</button>}
            <button className="btn btn-outline btn-sm" onClick={() => load({ force: true, keepCurrent: true })} disabled={syncing} title={syncing ? 'Refreshing from Excel…' : 'Refresh'}>{syncing ? '⟳' : '↺'}</button>
            {canAccess('po') && <Link className="btn btn-outline btn-sm" to="/po" title="Open the PO Tracker">🧾 PO Tracker</Link>}
            <ExportButton page="finance" filename={`Finance Tracker ${rangeLabel}`} sheetName="Finance Tracker" rows={() => filtered} columns={exportCols} disabled={rangeLoading} />
          </div>

          <div className="card" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <div className="card-header" style={{ flexShrink: 0 }}>
              <span className="card-title">💰 Engagements</span>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{syncing && !rangeLoading ? '⟳ ' : ''}{filtered.length} of {rows.length}</span>
            </div>
            <div className="fin-list-scroll" style={{ flex: 1, overflowY: 'auto' }}>
              {rangeLoading
                ? Array.from({ length: 6 }).map((_, i) => <div key={i} className="ec-skel" style={{ height: 64, margin: '8px 12px', borderRadius: 8, background: '#f1f5f9' }} />)
                : filtered.length === 0
                  ? <div style={{ padding: 32, textAlign: 'center', color: 'var(--muted)' }}>No engagements in {rangeLabel}</div>
                  : filtered.map(r => {
                      const key = keyOf(r);
                      const isSel = selected === key;
                      const { invDue, payDue } = financeDates(r);
                      const total = totalOf(r);
                      const late = overdueDays(r);
                      const tLate = travelOverdueDays(r), tDue = travelDue(r);
                      const isNext = key && key === nextUpKey;
                      return (
                        <div key={key || `${r.egId}|${r.sno}`} ref={el => { if (key) rowRefs.current[key] = el; }} onClick={() => key && setSelected(isSel ? null : key)} style={{
                          boxShadow: isNext ? 'inset 0 0 0 2px #e8760a' : undefined,
                          padding: '10px 14px', borderBottom: '1px solid var(--border)', cursor: 'pointer',
                          background: isSel ? '#f0f7ff' : late || tLate ? '#fef2f2' : tDue ? '#fffbeb' : 'transparent',
                          borderLeft: isSel ? '3px solid var(--accent)' : late || tLate ? '3px solid #dc2626' : tDue ? '3px solid #f59e0b' : '3px solid transparent',
                        }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', background: 'var(--border)', borderRadius: 4, padding: '1px 6px', flexShrink: 0 }}>{snoOf(r) || '—'}</span>
                                <span style={{ fontWeight: 700, fontSize: 13 }}>{r.company}</span>
                                {isNext && <span style={{ fontSize: 10, fontWeight: 800, color: '#fff', background: '#e8760a', borderRadius: 20, padding: '1px 8px', flexShrink: 0 }}>⏭ Next up</span>}
                              </div>
                              <div style={{ fontSize: 11, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.topic}>{r.topic}</div>
                            </div>
                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                              {savingKeys.has(key) && <span title="Saving…" style={{ fontSize: 11, marginRight: 4 }}>⏳</span>}
                              <StageBadge stage={r._stage} />
                              {late > 0 && <div style={{ marginTop: 4 }}><OverdueTag days={late} /></div>}
                              {tDue > 0 && <div style={{ marginTop: 4 }}><TravelTag e={r} /></div>}
                              {total > 0 && <div style={{ fontSize: 12, fontWeight: 700, marginTop: 4 }}>{inr(total)}</div>}
                            </div>
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
                            <span>📅 {fmtDate(r.startDate)}{r.endDate && r.endDate !== r.startDate ? ` → ${fmtDate(r.endDate)}` : ''}</span>
                            {r.egId && <span style={{ fontFamily: 'monospace' }}>{r.egId}</span>}
                            {['To Invoice', 'Invoice Overdue', 'Upcoming'].includes(r._stage) && invDue && <span style={{ color: dueColor(invDue), fontWeight: 600 }}>🧾 Invoice by {fmtDate(invDue)}</span>}
                            {toIso(r.invoice) && <span>🧾 Invoiced {fmtDate(r.invoice)}{r.invoiceNo ? ` · ${r.invoiceNo}` : ''}</span>}
                            {['Awaiting Payment', 'Payment Overdue', 'Partly Received'].includes(r._stage) && payDue && <span style={{ color: late ? '#dc2626' : dueColor(payDue), fontWeight: late ? 800 : 600 }}>💳 Payment due {fmtDate(payDue)}{late ? ` · ${late} days overdue` : ''}</span>}
                            {num(r.amountReceived) > 0 && <span>💰 {inr(r.amountReceived)} received</span>}
                          </div>
                        </div>
                      );
                    })}
            </div>
          </div>
        </div>

        {/* RIGHT — detail panel */}
        <div style={{ height: '100%', overflowY: 'auto' }}>
          {sel
            ? <FinancePanel key={keyOf(sel)} ec={sel} link={linkOf(sel)} canEdit={canEditFin} onEdit={handleEdit} saving={savingKeys.has(keyOf(sel))} focusN={focusN} />
            : (
              <div className="card" style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--muted)' }}>
                <div style={{ fontSize: 40, marginBottom: 12 }}>👈</div>
                <div style={{ fontWeight: 600, color: 'var(--primary)', marginBottom: 4 }}>Select an engagement</div>
                <div style={{ fontSize: 13 }}>Click any engagement on the left to update its invoice and payment details</div>
              </div>
            )}
        </div>
      </div>
    </div>
  );
}
