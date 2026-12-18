/**
 * PO Tracker (/po) — every client PO: value, date received, engagements it covers (EC Index), used and balance.
 * Used = Σ Price (INR) of the linked Engagement Calendar rows marked Delivered; Booked = linked rows not yet Delivered
 * (cancelled / lost excluded). Balance = Value − Used − Booked. Used and Balance are written to Excel on each save.
 * PO Link may hold several links — one field each in the form, one button each in the list (stored comma separated in one cell).
 */
import { useState, useEffect, useMemo, Fragment } from 'react';
import { useMsal } from '@azure/msal-react';
import { useLocation } from 'react-router-dom';
import { LoadingState, ErrorState } from '../components/LoadingState.jsx';
import ExportButton from '../components/ExportButton.jsx';
import { useExcelFilters, CollapsibleFilterBar, FILTER_COLUMNS } from '../components/ExcelFilter.jsx';
import { EngagementCard } from './EngagementCalendar.jsx';
import { usePermissions } from '../hooks/usePermissions.js';
import { getAllEngagementsCached, peekAllEngagements } from '../services/api.js';
import { ClientPicker, ContactPicker, ProposalPicker } from '../components/pickers/index.jsx';
import { LinkInput } from '../components/LinkButton.jsx';
import { fillNonEmpty, clientIndustry } from '../services/directoryCache.js';
import { getPOs, peekPOs, addPO, updatePO, deletePO, nextPoId, poConfigured, poUsage, poStatus, splitIdx, splitLinks, joinLinks, PO_STATUS } from '../services/poApi.js';

const inr = v => '₹ ' + Math.round(Number(v) || 0).toLocaleString('en-IN');
const fmtD = d => (/^\d{4}-\d{2}-\d{2}/.test(d || '') ? new Date(d.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const today = () => new Date().toISOString().slice(0, 10);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const isoOk = d => /^\d{4}-\d{2}/.test(d || '');
const fyOf = d => { if (!isoOk(d)) return ''; const y = +d.slice(0, 4), m = +d.slice(5, 7), f = m >= 4 ? y : y - 1; return `FY ${f}-${String(f + 1).slice(2)}`; };
const yearOf = d => (isoOk(d) ? d.slice(0, 4) : '');
const monthOf = d => (isoOk(d) ? MON[+d.slice(5, 7) - 1] : '');
const ymOf = d => (isoOk(d) ? `${d.slice(0, 7)} · ${MON[+d.slice(5, 7) - 1]}` : '');
const recv = r => r.receivedDate || r.poDate;
const uniq = a => [...new Set(a.filter(Boolean))];
const band = r => (r.u.balance < 0 ? 'Over-booked (balance < 0)' : r.u.pct >= 100 ? '100% used' : r.u.pct >= 90 ? '90–99%' : r.u.pct >= 50 ? '50–89%' : r.u.pct > 0 ? '1–49%' : '0% used');
const valueBand = v => { v = Number(v) || 0; return v < 100000 ? '< ₹1 L' : v < 500000 ? '₹1–5 L' : v < 2500000 ? '₹5–25 L' : v < 10000000 ? '₹25 L–1 Cr' : '≥ ₹1 Cr'; };
// Excel-style filters on PO rows (every dropdown narrows by the others)
const PO_FILTERS = [
  { key: 'status', label: 'Status', get: r => r.shown },
  { key: 'client', label: 'Client', get: r => r.client },
  { key: 'industry', label: 'Industry', get: r => clientIndustry(r.client) || '' },
  { key: 'fy', label: 'Received FY', get: r => fyOf(recv(r)), order: 'desc' },
  { key: 'year', label: 'Received Year', get: r => yearOf(recv(r)), order: 'desc' },
  { key: 'month', label: 'Received Month', get: r => monthOf(recv(r)), order: 'month' },
  { key: 'ym', label: 'Month-Year', get: r => ymOf(recv(r)), order: 'desc' },
  { key: 'poFy', label: 'PO Date FY', get: r => fyOf(r.poDate), order: 'desc' },
  { key: 'validTo', label: 'Valid To', get: r => (r.validTo ? ymOf(r.validTo) : 'No end date'), order: 'desc' },
  { key: 'util', label: 'Utilisation', get: band },
  { key: 'valueBand', label: 'PO Value', get: r => valueBand(r.value) },
  { key: 'flags', label: 'Flags', get: r => [r.shown === 'Active' && r.left != null && r.left <= 30 ? 'Expiring ≤ 30 days' : '', r.u.missing.length ? 'Index not found' : '', !r.u.ids.length ? 'No engagements linked' : '', r.u.booked > 0 ? 'Has booked (not delivered)' : '', !splitLinks(r.link).length ? 'No PO link' : ''] },
  { key: 'gst', label: 'GST Included', get: r => r.gstIncluded },
  { key: 'proposal', label: 'Proposal ID', get: r => r.proposalId },
  { key: 'egStatus', label: 'Engagement Status', get: r => r.u.rows.map(e => e.status) },
  { key: 'program', label: 'Program', get: r => r.u.rows.map(e => e.topic) },
  { key: 'consultant', label: 'Consultant', get: r => r.u.rows.flatMap(e => [e.consultant1, e.consultant2, e.consultant3]) },
  { key: 'egFy', label: 'Engagement FY', get: r => r.u.rows.map(e => fyOf(e.startDate)), order: 'desc' },
  { key: 'createdBy', label: 'Created By', get: r => r.createdBy },
];
// Engagement Calendar filters + FY for the unlinked-engagements card
const UNLINKED_FILTERS = [{ key: 'fy', label: 'FY', get: e => fyOf(e.startDate), order: 'desc' }, ...FILTER_COLUMNS];
const daysTo = d => (d ? Math.round((new Date(d + 'T00:00:00') - new Date(today() + 'T00:00:00')) / 864e5) : null);
const BADGE = { Active: ['#3E3264', '#f3eef7'], 'Fully Used': ['#0AC44B', '#F0FFF4'], Expired: ['#E98272', '#FFF5F5'], Closed: ['#6B7280', '#F2F2F2'] };
const EMPTY = { poId: '', poNumber: '', client: '', poDate: '', receivedDate: '', proposalId: '', scope: '', value: '', gstIncluded: 'No', validFrom: '', validTo: '', indexes: '', status: 'Active', link: '', spoc: '', remarks: '', createdBy: '' };

/** One field per PO link. Pasting several links into a field spreads them over separate fields. */
export function POLinksField({ value, onChange }) {
  const [links, setLinks] = useState(() => { const l = splitLinks(value); return l.length ? l : ['']; });
  const apply = next => { const l = next.length ? next : ['']; setLinks(l); onChange(joinLinks(l)); };
  const edit = (i, v) => {
    const parts = (v.match(/https?:\/\//gi) || []).length > 1 ? splitLinks(v) : [v];
    apply([...links.slice(0, i), ...(parts.length > 1 ? parts : [v]), ...links.slice(i + 1)]);
  };
  return (
    <div className="form-field full"><label className="form-label">PO Links</label>
      {links.map((l, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--navy)', width: 36, flexShrink: 0 }}>PO {i + 1}</span>
          <LinkInput className="form-input" value={l} onChange={v => edit(i, v)} />
          {(links.length > 1 || l) && <button type="button" className="btn btn-sm btn-secondary" title="Remove this link" aria-label={`Remove PO link ${i + 1}`} onClick={() => apply(links.filter((_, x) => x !== i))}>✕</button>}
        </div>))}
      <button type="button" className="btn btn-sm btn-secondary" style={{ alignSelf: 'flex-start' }} disabled={!links[links.length - 1].trim()} onClick={() => setLinks([...links, ''])}>+ Add link</button>
    </div>
  );
}

function POForm({ initial, ec, onSave, onClose, saving }) {
  const [f, setF] = useState(initial);
  const [q, setQ] = useState('');
  const set = k => e => setF(x => ({ ...x, [k]: e.target.value }));
  const sel = splitIdx(f.indexes);
  const toggle = i => setF(x => { const s = splitIdx(x.indexes); return { ...x, indexes: (s.includes(i) ? s.filter(v => v !== i) : [...s, i]).join('; ') }; });
  const u = poUsage(f, ec);
  const pick = useMemo(() => {
    const k = (q || f.client).trim().toLowerCase();
    return ec.filter(e => e.engagementKey && (sel.includes(String(e.engagementKey)) || (k && `${e.company} ${e.topic} ${e.engagementKey} ${e.egId}`.toLowerCase().includes(k))))
      .sort((a, b) => (sel.includes(String(b.engagementKey)) - sel.includes(String(a.engagementKey))) || String(b.startDate || '').localeCompare(String(a.startDate || ''))).slice(0, 60);
  }, [ec, q, f.client, f.indexes]);   // eslint-disable-line react-hooks/exhaustive-deps
  const fld = (label, k, type = 'text', req) => (
    <div className="form-field"><label className="form-label">{label}{req && <span className="required">*</span>}</label>
      <input className="form-input" type={type} value={f[k] ?? ''} onChange={set(k)} /></div>);
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-box" style={{ width: 760, maxWidth: '96vw', maxHeight: '92vh', overflowY: 'auto' }} onClick={e => e.stopPropagation()}>
        <div className="modal-title">{initial.poId ? `Edit ${initial.poId}` : 'New PO'}</div>
        <div className="form-grid">
          {fld('PO Number', 'poNumber', 'text', true)}
          <div className="form-field"><label className="form-label">Client<span className="required">*</span></label>
            <ClientPicker value={f.client} onChange={v => setF(x => ({ ...x, client: v }))} /></div>
          {fld('PO Date', 'poDate', 'date')}{fld('PO Received Date', 'receivedDate', 'date')}
          {fld('PO Value (INR, excl. GST)', 'value', 'number', true)}
          <div className="form-field"><label className="form-label">GST Included</label><select className="form-input" value={f.gstIncluded} onChange={set('gstIncluded')}><option>No</option><option>Yes</option></select></div>
          {fld('Valid From', 'validFrom', 'date')}{fld('Valid To', 'validTo', 'date')}
          <div className="form-field"><label className="form-label">Proposal ID (BD)</label>
            <ProposalPicker value={f.proposalId} client={f.client} onChange={v => setF(x => ({ ...x, proposalId: v }))}
              onPick={p => setF(x => fillNonEmpty(x, { client: x.client || p.client }))} /></div>
          <div className="form-field"><label className="form-label">Client SPOC</label>
            <ContactPicker client={f.client} value={f.spoc} onChange={v => setF(x => ({ ...x, spoc: v }))} /></div>
          <div className="form-field"><label className="form-label">Status</label><select className="form-input" value={f.status} onChange={set('status')}>{PO_STATUS.map(s => <option key={s}>{s}</option>)}</select></div>
          <POLinksField value={f.link} onChange={v => setF(x => ({ ...x, link: v }))} />
          <div className="form-field full"><label className="form-label">Description / Scope</label><input className="form-input" value={f.scope} onChange={set('scope')} /></div>
          <div className="form-field full">
            <label className="form-label">Engagements covered ({sel.length}) · used {inr(u.used)} (delivered) · booked {inr(u.booked)} · balance <b style={{ color: u.balance < 0 ? 'var(--error)' : undefined }}>{inr(u.balance)}</b></label>
            <input className="form-input" placeholder="Search client, program, Index or EG ID (defaults to the client)" value={q} onChange={e => setQ(e.target.value)} />
            <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, marginTop: 6 }}>
              {pick.length === 0 && <div style={{ padding: 12, fontSize: 12, color: 'var(--muted)' }}>Type to find engagements</div>}
              {pick.map(e => { const id = String(e.engagementKey), on = sel.includes(id); return (
                <label key={id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #F2F2F2', fontSize: 12, cursor: 'pointer', background: on ? '#f6eff6' : undefined }}>
                  <input type="checkbox" checked={on} onChange={() => toggle(id)} />
                  <span style={{ flex: 1 }}><b>{e.topic || '(No program)'}</b> · {e.company} · {fmtD(e.startDate)} · Index {id}{e.status ? ` · ${e.status}` : ''}</span>
                  <b>{Number(e.price) ? inr(e.price) : '—'}</b>
                </label>); })}
            </div>
            {u.missing.length > 0 && <div style={{ fontSize: 11, color: 'var(--error)', marginTop: 4 }}>Index not found in the Engagement Calendar: {u.missing.join(', ')}</div>}
          </div>
          <div className="form-field full"><label className="form-label">Remarks</label><input className="form-input" value={f.remarks} onChange={set('remarks')} /></div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 20 }}>
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-cta" disabled={saving || !f.poNumber || !f.client || !(Number(f.value) > 0)} onClick={() => onSave(f)}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}

export default function POTracker({ onRefreshed }) {
  const { accounts } = useMsal();
  const me = accounts[0]?.name || accounts[0]?.username || '';
  const { canEdit, canCreate, canDelete } = usePermissions();
  const location = useLocation();
  const [pos, setPos] = useState(() => peekPOs() || []);
  const [ec, setEc] = useState(() => peekAllEngagements() || []);
  const [loading, setLoading] = useState(!pos.length);
  const [err, setErr] = useState('');
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState('');
  const [uScope, setUScope] = useState('Delivered');   // unlinked card: Delivered | All (excl. cancelled)
  const [openPo, setOpenPo] = useState(() => new Set());
  const togglePo = id => setOpenPo(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const load = async () => {
    setErr('');
    try { const [p, e] = await Promise.all([getPOs(), getAllEngagementsCached()]); setPos(p); setEc(e || []); onRefreshed?.(new Date().toLocaleTimeString()); }
    catch (e) { setErr(e.message || String(e)); } finally { setLoading(false); }
  };
  useEffect(() => { if (poConfigured()) load(); else setLoading(false); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const id = new URLSearchParams(location.search).get('po'); const p = id && pos.find(x => x.poId === id); if (p && canEdit('po')) setForm(p); }, [location.search, pos.length]);   // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => pos.map(p => { const u = poUsage(p, ec); return { ...p, u, shown: poStatus(p, u), left: daysTo(p.validTo) }; }), [pos, ec]);
  const searched = useMemo(() => rows.filter(r => !q || `${r.poNumber} ${r.poId} ${r.client} ${r.scope} ${r.proposalId} ${r.indexes} ${r.u.rows.map(e => `${e.egId} ${e.topic}`).join(' ')}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => String(recv(b)).localeCompare(String(recv(a)))), [rows, q]);
  const fs = useExcelFilters(searched, PO_FILTERS);
  const list = fs.filtered;
  const egRows = () => list.flatMap(r => r.u.rows.map(e => ({ ...e, po: r })));
  const act = list.filter(r => r.shown === 'Active');
  const k = { value: list.reduce((s, r) => s + (Number(r.value) || 0), 0), used: list.reduce((s, r) => s + r.u.used, 0), booked: list.reduce((s, r) => s + r.u.booked, 0) };
  const linked = useMemo(() => new Set(pos.flatMap(p => splitIdx(p.indexes))), [pos]);
  const unlinkedAll = useMemo(() => ec.filter(e => e.engagementKey && (uScope === 'Delivered' ? /^delivered$/i.test(String(e.status || '').trim()) : !/cancel|lost|drop/i.test(String(e.status || ''))) && !linked.has(String(e.engagementKey))
    && (!q || `${e.company} ${e.topic} ${e.egId} ${e.engagementKey}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || ''))), [ec, linked, q, uScope]);
  const ufs = useExcelFilters(unlinkedAll, UNLINKED_FILTERS);
  const unlinked = ufs.filtered;
  const expiring = act.filter(r => r.left != null && r.left <= 30).length, near = act.filter(r => r.u.pct >= 90).length;

  const save = async f => {
    setSaving(true);
    try {
      const fresh = await getPOs().catch(() => pos);
      const isNew = !f.poId;
      const u = poUsage(f, ec);
      const rec = { ...f, poId: f.poId || nextPoId(fresh), createdBy: f.createdBy || me, used: u.used, balance: u.balance,
        status: (f.status === 'Active' || f.status === 'Fully Used') && Number(f.value) > 0 ? (u.used >= Number(f.value) ? 'Fully Used' : 'Active') : f.status };
      if (isNew && fresh.some(p => p.poNumber && p.poNumber.trim().toLowerCase() === rec.poNumber.trim().toLowerCase())) throw new Error(`PO Number ${rec.poNumber} already exists.`);
      await (isNew ? addPO(rec) : updatePO(rec));
      setForm(null); await load();
    } catch (e) { alert('Could not save the PO: ' + (e.message || e)); } finally { setSaving(false); }
  };
  const remove = async r => { if (!confirm(`Delete ${r.poNumber || r.poId}? This cannot be undone.`)) return; try { await deletePO(r.poId); await load(); } catch (e) { alert('Delete failed: ' + (e.message || e)); } };

  if (!poConfigured()) return <div className="card" style={{ padding: 24 }}><h3>PO Tracker not connected yet</h3><p style={{ color: 'var(--muted)' }}>Create the "CRM PO CRUD" flow and paste its URL into <code>src/config/powerAutomate.js → PO_CRUD</code>.</p></div>;
  if (loading) return <LoadingState message="Loading POs…" />;
  if (err && !pos.length) return <ErrorState message={err} onRetry={load} />;

  return (
    <div>
      <div style={{ position: 'sticky', top: -16, zIndex: 50, background: 'var(--bg)', margin: '-16px 0 0', padding: '16px 0 12px' }}>
      <div className="kpi-grid" style={{ marginBottom: 12 }}>
        <div className="kpi-card accent" onClick={() => fs.setColumnFilter('status', new Set(['Active']))} style={{ cursor: 'pointer' }}><div className="kpi-label">Active POs</div><div className="kpi-value">{rows.filter(r => r.shown === 'Active').length}</div><div className="kpi-sub">{expiring} expiring ≤ 30 days · {near} ≥ 90% used</div></div>
        <div className="kpi-card"><div className="kpi-label">PO Value</div><div className="kpi-value">{inr(k.value)}</div><div className="kpi-sub">{list.length} PO(s) shown</div></div>
        <div className="kpi-card blue"><div className="kpi-label">Used</div><div className="kpi-value">{inr(k.used)}</div><div className="kpi-sub">{k.value ? Math.round((k.used / k.value) * 100) : 0}% of value · delivered · {inr(k.booked)} booked</div></div>
        <div className="kpi-card green"><div className="kpi-label">Balance</div><div className="kpi-value">{inr(k.value - k.used - k.booked)}</div><div className="kpi-sub">Value − used (delivered) − booked</div></div>
      </div>
      <div className="card" style={{ marginBottom: 0 }}>
        <CollapsibleFilterBar state={fs} storageKey="po">
          <input className="form-input" style={{ flex: '1 1 220px', maxWidth: 320 }} placeholder="Search PO, client, scope, EG ID, program…" value={q} onChange={e => setQ(e.target.value)} />
          <span style={{ fontSize: 12, color: 'var(--muted)', whiteSpace: 'nowrap' }}>{list.length} of {rows.length} POs</span>
          <div style={{ flex: 1 }} />
          <ExportButton page="po" filename="PO Engagements" sheetName="PO Engagements" rows={egRows}
            columns={[['PO ID', e => e.po.poId], ['PO Number', e => e.po.poNumber], ['PO Client', e => e.po.client], ['PO Status', e => e.po.shown], ['EG ID', 'egId'], ['Index', 'engagementKey'], ['Client', 'company'], ['Program', 'topic'], ['Status', 'status'], ['Start Date', 'startDate'], ['End Date', 'endDate'], ['FY', e => fyOf(e.startDate)], ['Days', 'day'], ['Location / Mode', 'location'], ['Consultant 1', 'consultant1'], ['Consultant 2', 'consultant2'], ['Price (INR)', 'price'], ['Invoice Date', 'invoice'], ['Payment Status', 'payment']].map(([label, g]) => ({ label, get: typeof g === 'function' ? g : r => r[g] }))} />
          <ExportButton page="po" filename="PO Tracker" sheetName="POs" rows={() => list}
            columns={[['PO ID', 'poId'], ['PO Number', 'poNumber'], ['Client', 'client'], ['Industry', r => clientIndustry(r.client) || ''], ['PO Date', 'poDate'], ['Received', 'receivedDate'], ['Value', 'value'], ['Used (delivered)', r => r.u.used], ['Booked', r => r.u.booked], ['Balance', r => r.u.balance], ['Status', 'shown'], ['Valid To', 'validTo'], ['EG IDs', r => [...new Set(r.u.rows.map(e => e.egId).filter(Boolean))].join(', ')], ['Proposal ID', 'proposalId'], ['Scope', 'scope'], ['PO Link(s)', r => splitLinks(r.link).join('\n')], ['Received FY', r => fyOf(recv(r))], ['Utilisation', band], ['Engagements', r => r.u.ids.length], ['Programs', r => uniq(r.u.rows.map(e => e.topic)).join(', ')], ['GST Included', 'gstIncluded'], ['Client SPOC', 'spoc'], ['Remarks', 'remarks']].map(([label, g]) => ({ label, get: typeof g === 'function' ? g : r => r[g] }))} />
          {canCreate('po') && <button className="btn btn-cta" onClick={() => setForm({ ...EMPTY })}>+ New PO</button>}
        </CollapsibleFilterBar>
      </div>
      </div>
      <div className="card">
        <div className="table-wrap"><table>
          <thead><tr><th>PO</th><th>Client</th><th>Received</th><th>Valid To</th><th style={{ textAlign: 'right' }}>Value</th><th style={{ minWidth: 220 }}>Used / Booked / Balance</th><th>Engagements</th><th>Status</th><th /></tr></thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={9} style={{ textAlign: 'center', color: 'var(--muted)', padding: 24 }}>No POs</td></tr>}
            {list.map(r => { const [fg, bg] = BADGE[r.shown] || BADGE.Closed; const id = r.poId || r.poNumber, isOpen = openPo.has(id); return (<Fragment key={id}>
              <tr onDoubleClick={() => canEdit('po') && setForm(r)} style={{ cursor: canEdit('po') ? 'pointer' : undefined, background: isOpen ? '#f8faff' : undefined }}>
                <td><button type="button" onClick={() => togglePo(id)} title={isOpen ? 'Hide engagements' : 'Show engagements'} disabled={!r.u.ids.length}
                  style={{ border: 0, background: 'none', cursor: r.u.ids.length ? 'pointer' : 'default', color: r.u.ids.length ? 'var(--navy)' : '#cbd5e1', fontSize: 12, padding: '0 6px 0 0', verticalAlign: 'top' }}>{isOpen ? '▼' : '▶'}</button>
                  <b>{r.poNumber || '—'}</b><div style={{ fontSize: 11, color: 'var(--muted)' }}>{r.poId}{r.proposalId ? ` · P.ID ${r.proposalId}` : ''}</div></td>
                <td>{r.client}<div style={{ fontSize: 11, color: 'var(--muted)' }}>{r.scope}</div></td>
                <td>{fmtD(r.receivedDate || r.poDate)}</td>
                <td>{fmtD(r.validTo)}{r.left != null && r.shown === 'Active' && r.left <= 30 && <div style={{ fontSize: 11, color: 'var(--error)' }}>{r.left < 0 ? 'expired' : `${r.left} days left`}</div>}</td>
                <td style={{ textAlign: 'right' }}>{inr(r.value)}</td>
                <td><div title={`Used (delivered) ${r.u.pct}% · Booked ${r.u.bookedPct}%`} style={{ display: 'flex', height: 6, background: '#F2F2F2', borderRadius: 3, overflow: 'hidden' }}>
                    <div style={{ width: `${Math.min(100, r.u.pct)}%`, height: 6, background: r.u.committedPct > 100 ? 'var(--error)' : 'var(--navy)' }} />
                    <div style={{ width: `${Math.max(0, Math.min(100 - Math.min(100, r.u.pct), r.u.bookedPct))}%`, height: 6, background: r.u.committedPct > 100 ? 'var(--error)' : 'var(--mauve)', opacity: 0.55 }} /></div>
                  <div style={{ fontSize: 11, marginTop: 3 }}>{inr(r.u.used)} used ({r.u.pct}%){r.u.booked > 0 && <> · {inr(r.u.booked)} booked</>} · <b style={{ color: r.u.balance < 0 ? 'var(--error)' : undefined }}>{inr(r.u.balance)}</b> left</div></td>
                <td title={r.u.rows.map(e => `${e.engagementKey}: ${e.topic}`).join('\n')} onClick={() => r.u.ids.length && togglePo(id)} style={{ cursor: r.u.ids.length ? 'pointer' : undefined, color: r.u.ids.length ? 'var(--navy)' : undefined, textDecoration: r.u.ids.length ? 'underline dotted' : undefined }}>{r.u.ids.length}{r.u.missing.length ? <span style={{ color: 'var(--error)' }}> ({r.u.missing.length} not found)</span> : ''}</td>
                <td><span style={{ fontSize: 11, fontWeight: 600, color: fg, background: bg, borderRadius: 10, padding: '2px 8px' }}>{r.shown}</span></td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {splitLinks(r.link).map((url, i, all) => <a key={url} className="btn btn-sm btn-secondary" style={{ marginRight: 4 }} href={url} target="_blank" rel="noreferrer" title={url}>{all.length > 1 ? `PO ${i + 1}` : 'PO'}</a>)}
                  {canEdit('po') && <button className="btn btn-sm btn-secondary" onClick={() => setForm(r)}>Edit</button>}{' '}
                  {canDelete('po') && <button className="btn btn-sm btn-secondary" onClick={() => remove(r)}>Delete</button>}
                </td>
              </tr>
              {isOpen && <tr><td colSpan={9} style={{ background: '#f8faff', padding: '10px 14px 4px 28px' }}>
                {[...r.u.rows].sort((a, b) => String(a.startDate || '').localeCompare(String(b.startDate || ''))).map(e => <EngagementCard key={e.engagementKey} eng={e} canEditEng={false} />)}
                {r.u.missing.length > 0 && <div style={{ fontSize: 11, color: 'var(--error)', marginBottom: 8 }}>Index not found in the Engagement Calendar: {r.u.missing.join(', ')}</div>}
              </td></tr>}
            </Fragment>); })}
          </tbody>
        </table></div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>{uScope === 'Delivered' ? 'Delivered engagements' : 'Engagements'} not linked to any PO ({unlinked.length}{ufs.activeFilters ? ` of ${unlinkedAll.length}` : ''})</h3>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{inr(unlinked.reduce((s, e) => s + (Number(e.price) || 0), 0))}</span>
          <div style={{ flex: 1 }} />
          <select className="form-input" style={{ width: 'auto' }} value={uScope} onChange={e => setUScope(e.target.value)}>
            <option value="Delivered">Delivered only</option><option value="All">All statuses (excl. cancelled)</option>
          </select>
          <ExportButton page="po" filename={`Unlinked Engagements${uScope === 'Delivered' ? ' (Delivered)' : ''}`} sheetName="Unlinked" rows={() => unlinked}
            columns={[['EG ID', 'egId'], ['Index', 'engagementKey'], ['Client', 'company'], ['Program', 'topic'], ['Status', 'status'], ['Start Date', 'startDate'], ['End Date', 'endDate'], ['FY', e => fyOf(e.startDate)], ['Consultant 1', 'consultant1'], ['Contract Type', 'contract'], ['Contract Status', 'poStatus'], ['Price (INR)', 'price'], ['Payment Status', 'payment']].map(([label, g]) => ({ label, get: typeof g === 'function' ? g : r => r[g] }))} />
        </div>
        <div style={{ marginBottom: 10 }}><CollapsibleFilterBar state={ufs} storageKey="po-unlinked" /></div>
        <div className="table-wrap" style={{ maxHeight: 420, overflowY: 'auto' }}><table>
          <thead><tr><th>EG ID</th><th>Client</th><th>Program</th><th>Status</th><th>Start</th><th>End</th><th style={{ textAlign: 'right' }}>Price</th></tr></thead>
          <tbody>
            {unlinked.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--muted)', padding: 24 }}>{ufs.activeFilters ? 'No unlinked engagements match these filters' : 'Every engagement in scope is linked to a PO'}</td></tr>}
            {unlinked.map(e => (
              <tr key={e.engagementKey}>
                <td><b>{e.egId || '—'}</b></td><td>{e.company}</td><td>{e.topic || '(No program)'}</td>
                <td>{e.status}</td><td>{fmtD(e.startDate)}</td><td>{fmtD(e.endDate)}</td><td style={{ textAlign: 'right' }}>{inr(e.price)}</td>
              </tr>))}
          </tbody>
        </table></div>
      </div>
      {form && <POForm initial={form} ec={ec} saving={saving} onSave={save} onClose={() => setForm(null)} />}
    </div>
  );
}
