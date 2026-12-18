/** Draft editing for one Admin Panel table: edit freely, then save only the cells that changed. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, Save, Undo2, X } from 'lucide-react';
import { ADMIN_TABLES, adminCreate, adminDelete, adminList, adminUpdate } from '../../services/adminApi.js';
import { setAccess, todayIso } from '../../services/accessState.js';
import { getAuditUser, normVal } from '../../services/auditLogger.js';

const idOf = (r, key) => String(r[key] ?? '').trim();
const eq = (a, b) => normVal(a).toLowerCase() === normVal(b).toLowerCase();
const cell = v => (typeof v === 'boolean' ? String(v) : v ?? '');

/** stamp: columns filled on every save ('updated') or only on a new row ('created'). */
export function useDraftTable(table, { stamp = 'updated' } = {}) {
  const key = ADMIN_TABLES[table].key;
  const [base, setBase] = useState([]);
  const [rows, setRows] = useState([]);
  const [state, setState] = useState('loading');     // loading | ok | error
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setState('loading'); setError('');
    try {
      const list = (await adminList(table)).filter(r => idOf(r, key));
      setBase(list); setRows(list); setAccess({ [table]: list }); setState('ok');
    } catch (e) { setError(e.message); setState('error'); }
  }, [table, key]);
  useEffect(() => { load(); }, [load]);

  const dirty = useMemo(() => {
    const was = new Map(base.map(r => [idOf(r, key), r]));
    return rows.map(r => {
      const b = was.get(idOf(r, key));
      const patch = b ? Object.fromEntries(Object.entries(r).filter(([k, v]) => !eq(v, b[k]))) : r;
      return Object.keys(patch).length ? { id: idOf(r, key), isNew: !b, patch, row: r } : null;
    }).filter(Boolean);
  }, [rows, base, key]);

  /** Change a row; `fallback` is the full row to start from when the person / item has none yet. */
  const set = (id, patch, fallback) => setRows(list => (list.some(r => idOf(r, key) === id)
    ? list.map(r => (idOf(r, key) === id ? { ...r, ...patch } : r)) : [...list, { ...fallback, [key]: id, ...patch }]));

  const save = async () => {
    const by = getAuditUser().email || '', on = todayIso(), failed = [];
    let saved = base;
    for (const d of dirty) {
      const extra = stamp === 'updated' ? { 'Updated By': by, 'Updated On': on } : d.isNew ? { 'Created By': by, 'Created On': on } : {};
      const send = Object.fromEntries(Object.entries({ ...d.patch, ...extra }).map(([k, v]) => [k, cell(v)]).filter(([, v]) => !d.isNew || v !== ''));
      try {
        if (d.isNew) await adminCreate(table, send); else await adminUpdate(table, d.id, send);
        const row = { ...d.row, ...extra };
        saved = d.isNew ? [...saved, row] : saved.map(r => (idOf(r, key) === d.id ? row : r));
        setRows(list => list.map(r => (idOf(r, key) === d.id ? { ...r, ...extra } : r)));
      } catch (e) { failed.push(`${d.id}: ${e.message}`); }
    }
    setBase(saved); setAccess({ [table]: saved });
    return failed;
  };
  const remove = async id => {
    if (base.some(r => idOf(r, key) === id)) await adminDelete(table, id);
    const left = base.filter(r => idOf(r, key) !== id);
    setBase(left); setRows(l => l.filter(r => idOf(r, key) !== id)); setAccess({ [table]: left });
  };
  return { rows, base, dirty, state, error, set, save, remove, load, discard: () => setRows(base) };
}

/** Save bar shared by the control tabs. `check` returns a message to stop the save, `confirmText` one to ask first. */
export function SaveBar({ drafts, title, note, check, confirmText, onDirty, children }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const n = drafts.reduce((a, d) => a + d.dirty.length, 0);
  const loading = drafts.some(d => d.state === 'loading');
  const errors = drafts.filter(d => d.state === 'error');
  useEffect(() => { onDirty?.(n > 0); return () => onDirty?.(false); }, [n]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!n) return;
    const h = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [n]);
  const save = async () => {
    const stop = check?.();
    if (stop) { setMsg({ ok: false, text: stop }); return; }
    const ask = confirmText?.();
    if (ask && !window.confirm(ask)) return;
    setBusy(true); setMsg(null);
    const failed = [];
    for (const d of drafts) if (d.dirty.length) failed.push(...await d.save());
    setBusy(false);
    setMsg(failed.length ? { ok: false, text: 'Some changes were not saved.', list: failed } : { ok: true, text: 'Saved to Admin Panel.xlsx.' });
  };
  return (
    <>
      <div className="ac-bar">
        <div><b>{title}</b>{note && <span>{note}</span>}</div>
        <div className="ac-bar-r">
          {n > 0 && <span className="ad-status dirty">{n} unsaved</span>}
          {children}
          <button type="button" className="btn btn-outline btn-sm ad-ib" onClick={() => drafts.forEach(d => d.load())} disabled={busy || loading || n > 0} title={n ? 'Save or discard first' : 'Read again from Excel'}><RefreshCw size={13} className={loading ? 'ad-spin' : ''} />Reload</button>
          <button type="button" className="btn btn-outline btn-sm ad-ib" onClick={() => { drafts.forEach(d => d.discard()); setMsg(null); }} disabled={!n || busy}><Undo2 size={13} />Discard</button>
          <button type="button" className="btn btn-cta btn-sm ad-ib" onClick={save} disabled={!n || busy}><Save size={13} />{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
      {errors.map((d, i) => <div key={i} className="ad-banner bad"><AlertTriangle size={16} /><div><b>Could not read this from Excel.</b><div>{d.error}</div></div></div>)}
      {msg && <div className={`ad-banner ${msg.ok ? 'ok' : 'bad'}`}>{msg.ok ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}<div><b>{msg.text}</b>{msg.list?.map(x => <div key={x}>{x}</div>)}</div>
        <button type="button" className="ad-x" onClick={() => setMsg(null)} aria-label="Close"><X size={14} /></button></div>}
    </>
  );
}

/** Pick people; value and result are "a@x.com; b@x.com". */
export function PeoplePick({ label, value, users, empty, onChange }) {
  const picked = String(value ?? '').split(/[;,\s]+/).map(x => x.toLowerCase()).filter(x => x.includes('@'));
  const all = [...users.map(u => [u.email, u.name || u.email]), ...picked.filter(e => !users.some(u => u.email === e)).map(e => [e, e])];
  const name = e => all.find(([x]) => x === e)?.[1];
  const flip = e => onChange((picked.includes(e) ? picked.filter(x => x !== e) : [...picked, e]).join('; '));
  return (
    <details className="ac-pick" name="ac-pick">
      <summary aria-label={label}>{!picked.length ? empty : picked.length > 2 ? `${picked.length} people` : picked.map(name).join(', ')}</summary>
      <div>{all.map(([e, n]) => <label key={e}><input type="checkbox" checked={picked.includes(e)} onChange={() => flip(e)} />{n}</label>)}</div>
    </details>
  );
}
