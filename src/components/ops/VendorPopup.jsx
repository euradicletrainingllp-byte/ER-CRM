/**
 * VendorPopup — vendor services of one checklist step (printing, delivery, books, kits), opened from the step.
 * Same VendorServiceTable rows as the Vendor Services page. Every button saves the typed details first.
 * Requested → "Mark confirmed" → "Mark delivered" (needs the Service Status column).
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { VendorPicker } from '../pickers/index.jsx';
import { BILLABLE_OPTIONS, isBillable } from '../../config/leadVendorOptions.js';
import { vendorTotals } from '../../services/leadsVendorsApi.js';

const s = v => String(v ?? '').trim();
const CLS = { Requested: 'yellow', Confirmed: 'info', Delivered: 'green' };
const NEXT = { Requested: ['Confirmed', 'Mark confirmed'], Confirmed: ['Delivered', 'Mark delivered'] };
const KEYS = ['vendorName', 'vendorContact', 'details', 'serviceDate', 'cost', 'billable', 'vendorInvoiceNo', 'vendorInvoiceDate', 'vendorInvoiceLink', 'comments'];

/** Description = "<step> — <details>": the first part links the service to its step, so only the details are edited. */
const toForm = (v, prefix) => ({
  ...Object.fromEntries(KEYS.map(k => [k, s(v[k])])),
  details: s(v.description).startsWith(prefix) ? s(v.description).slice(prefix.length) : s(v.description),
  cost: String(Number(v.total) || vendorTotals(v).total || ''),
});
/** Changed form values → VendorServiceTable fields (same rules as the Vendor Services form). */
function toPatch(f, saved, v, prefix) {
  const p = {};
  for (const k of KEYS) if (s(f[k]) !== s(saved[k])) p[k] = s(f[k]);
  if ('details' in p) { p.description = s(v.description) && !s(v.description).startsWith(prefix) ? p.details : `${prefix}${p.details}`; delete p.details; }
  if ('cost' in p) { Object.assign(p, { amount: p.cost, total: p.cost, quantity: '', unit: '', rate: '', gst: '' }); delete p.cost; }
  if ('billable' in p) p.clientBilling = !isBillable(p.billable) ? 'Not applicable' : ['', 'Not applicable'].includes(s(v.clientBilling)) ? 'To bill' : v.clientBilling;
  if (p.vendorInvoiceNo && s(v.paymentStatus) === 'Invoice awaited') p.paymentStatus = 'To pay';
  return p;
}

function ServiceForm({ v, isNew, prefix, canEdit, canDelete, hasStatus, busy, onAdd, onSave, onRemove, onDirty, onClose }) {
  const saved = toForm(v, prefix);
  const [f, setF] = useState(saved);
  const [working, setWorking] = useState(false);
  const patch = toPatch(f, saved, v, prefix); const dirty = Object.keys(patch).length > 0;
  const set = (k, val) => { const n = { ...f, [k]: val }; setF(n); onDirty(Object.keys(toPatch(n, saved, v, prefix)).length > 0); };
  const st = s(v.serviceStatus) || 'Requested';
  const [next, label] = (!isNew && hasStatus && NEXT[st]) || [];
  const missing = canEdit && next ? [!s(f.vendorName) && 'Vendor Name', !Number(f.cost) && 'Total Cost'].filter(Boolean) : [];
  const off = working || !!busy;
  const run = async fn => { setWorking(true); try { if (await fn()) onDirty(false); } finally { setWorking(false); } };
  const input = (k, text, p = {}) => <label>{text}<input className="form-input" disabled={!canEdit} value={f[k]} onChange={e => set(k, e.target.value)} {...p} /></label>;
  return (
    <form onSubmit={e => { e.preventDefault(); if (off) return; if (isNew) run(() => onAdd({ ...v, ...patch })); else if (dirty) run(() => onSave(v.serviceId, patch)); }}>
      <div className="ov2-trip-fields">
        <label>Vendor Name{canEdit ? <VendorPicker value={f.vendorName} onChange={x => set('vendorName', x)} onPick={x => { if (x?.contact && !f.vendorContact) setF(y => ({ ...y, vendorName: x.name || y.vendorName, vendorContact: x.contact })); }} />
          : <input className="form-input" disabled value={f.vendorName} />}</label>
        {input('vendorContact', 'Vendor Contact', { placeholder: 'Name / phone / email' })}
        <label className="wide">What is needed<textarea className="form-input" rows={2} disabled={!canEdit} value={f.details} onChange={e => set('details', e.target.value)} /></label>
        {input('serviceDate', 'Needed by', { type: 'date' })}
        {input('cost', 'Total Cost (₹, incl. GST)', { inputMode: 'decimal', onChange: e => set('cost', e.target.value.replace(/[^0-9.]/g, '')) })}
        <label className="wide">Billable to Client<select className="form-input" disabled={!canEdit} value={f.billable} onChange={e => set('billable', e.target.value)}>
          {[...new Set([f.billable, ...BILLABLE_OPTIONS].filter(Boolean))].map(o => <option key={o}>{o}</option>)}</select></label>
      </div>
      <details className="ov2-trip-more"><summary>More details (vendor invoice, comments)</summary>
        <div className="ov2-trip-fields">
          {input('vendorInvoiceNo', 'Vendor Invoice No')}{input('vendorInvoiceDate', 'Vendor Invoice Date', { type: 'date' })}
          <label className="wide">Vendor Invoice Link<input className="form-input" disabled={!canEdit} value={f.vendorInvoiceLink} placeholder="https://…" onChange={e => set('vendorInvoiceLink', e.target.value)} /></label>
          <label className="wide">Comments<textarea className="form-input" rows={2} disabled={!canEdit} value={f.comments} onChange={e => set('comments', e.target.value)} /></label>
        </div>
      </details>
      {!isNew && <div className="ov2-muted">{v.serviceId} · {v.category} · Vendor payment: {s(v.paymentStatus) || '—'} · <Link className="ov2-link sm" to="/vendors">Billing and payment in Vendor Services</Link></div>}
      {!isNew && !hasStatus && <div className="ov2-trip-miss">Add the “Service Status” column to VendorServiceTable to mark services confirmed or delivered here.</div>}
      {missing.length > 0 && <div className="ov2-trip-miss">Missing: {missing.join(', ')}</div>}
      <div className="ov2-modal-foot">
        {!isNew && canDelete && st === 'Requested' && <button type="button" className="ov2-link sm ov2-trip-cancel" disabled={off}
          onClick={() => window.confirm(`Remove ${v.serviceId} from Vendor Services? This cannot be undone.`) && run(() => onRemove(v.serviceId))}>Remove request</button>}
        {off && <span className="ov2-muted">{busy || 'Saving…'}</span>}
        <button type="button" className="btn btn-outline btn-sm" onClick={onClose}>Close</button>
        {canEdit && <button className={`btn btn-sm ${next ? 'btn-outline' : 'btn-cta'}`} disabled={off || (!isNew && !dirty)}>{isNew ? 'Add request' : 'Save'}</button>}
        {canEdit && next && <button type="button" className="btn btn-cta btn-sm" disabled={off} onClick={() => run(() => onSave(v.serviceId, { ...patch, serviceStatus: next }))}>{label}</button>}
      </div>
    </form>
  );
}

export default function VendorPopup({ eng, step, sub, services, draft, canCreate, canEdit, canDelete, hasStatus, busy, msg, onAdd, onSave, onRemove, onClose }) {
  const [id, setId] = useState(''); const [adding, setAdding] = useState(false); const [dirty, setDirty] = useState(false);
  const cur = services.find(v => v.serviceId === id) || services[0];
  const isNew = canCreate && (adding || !cur);
  const leave = fn => { if (!dirty || window.confirm('The typed details are not saved. Leave anyway?')) { setDirty(false); fn(); } };
  const close = () => { if (!busy) leave(onClose); };
  const v = isNew ? draft : cur;
  return (
    <div className="modal-overlay" onClick={close}>
      <div className="modal-box ov2-modal ov2-trip-pop" role="dialog" aria-label={`Vendor services · ${step}`} onClick={e => e.stopPropagation()}>
        <div className="modal-title">{step}<div className="ov2-muted">{s(eng.Company)} · {s(eng.Topic)}{sub ? ` · ${sub}` : ''}</div></div>
        {msg && <div className="ov2-trip-msg">{msg}</div>}
        {services.length > 0 && (
          <div className="ov2-trip-tabs">
            {services.map(x => <button key={x.serviceId} type="button" className={!isNew && x === cur ? 'on' : ''} disabled={!!busy} onClick={() => leave(() => { setId(x.serviceId); setAdding(false); })}>
              {s(x.vendorName) || x.serviceId}{hasStatus && <span className={`badge badge-${CLS[s(x.serviceStatus)] || 'yellow'}`}>{s(x.serviceStatus) || 'Requested'}</span>}</button>)}
            {canCreate && !isNew && <button type="button" className="add" disabled={!!busy} onClick={() => leave(() => setAdding(true))}>+ Service</button>}
          </div>
        )}
        {v ? <ServiceForm key={isNew ? 'new' : v.serviceId} v={v} isNew={isNew} prefix={`${step} — `} canEdit={isNew || canEdit} canDelete={canDelete} hasStatus={hasStatus} busy={busy}
            onAdd={async x => { const n = await onAdd(x); if (n) { setId(n); setAdding(false); } return !!n; }} onSave={onSave} onRemove={onRemove} onDirty={setDirty} onClose={close} />
          : <div className="ov2-empty">No vendor service added yet.</div>}
      </div>
    </div>
  );
}
