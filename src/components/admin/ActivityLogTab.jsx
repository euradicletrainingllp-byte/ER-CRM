/**
 * Admin Panel → Activity log tab: who did what, in which tracker, with old → new values.
 * Reads the SharePoint list CRM ACTIVITY LOG through the CRM Activity Log flow (action `query`).
 * The flow returns the date range; the other filters run in the browser, so they are instant.
 * When a range holds more than LOG_CAP rows, the filters are sent to the flow as well.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronRight, Download, RefreshCw, Search, X } from 'lucide-react';
import { queryActivityLog, logEvent } from '../../services/auditLogger.js';
import { downloadXlsx } from '../../utils/exportExcel.js';
import {
  ACTION_GROUPS, LOG_CAP, LOG_TRACKERS, STORE_OF, actionLabel, changesOf, countEntries, filterEntries, rangeOf, toEntries, trackerName,
} from '../../services/activityLog.js';

const PAGE_SIZE = 100;
const RANGES = [['1', 'Today'], ['7', '7 days'], ['30', '30 days'], ['custom', 'Custom']];
const EMPTY = { user: '', tracker: '', action: '', result: '', q: '', noise: false };
const COUNTS = [['people', 'Active people'], ['created', 'Created'], ['updated', 'Updated'], ['deleted', 'Deleted'], ['failed', 'Failed'], ['logins', 'Sign-ins']];
const SERVER_ACTION = { exported: 'EXPORT' };   // groups made of exactly one logged action

const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayText = t => new Date(t).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const timeText = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const tone = e => (e.failed || /DELETE|REMOVED|DENIED|FAILED/.test(e.action) ? 'bad' : /CREATE|ADDED/.test(e.action) ? 'new' : /UPDATE|CHANGE/.test(e.action) ? 'edit' : 'plain');

export default function ActivityLogTab({ users }) {
  const [preset, setPreset] = useState('7');
  const [cFrom, setCFrom] = useState(() => isoDay(new Date(Date.now() - 6 * 864e5)));
  const [cTo, setCTo] = useState(() => isoDay(new Date()));
  const [f, setF] = useState(EMPTY);
  const [rows, setRows] = useState([]);
  const [state, setState] = useState('loading');       // loading | ok | error
  const [capped, setCapped] = useState('');            // range key that holds more than LOG_CAP rows
  const [full, setFull] = useState(false);             // the last answer itself reached LOG_CAP
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const reqNo = useRef(0);

  const range = useMemo(() => rangeOf(preset, cFrom, cTo), [preset, cFrom, cTo, tick]);
  const rangeKey = range ? `${range.from}|${range.to}|${f.noise}` : '';
  const narrow = capped === rangeKey
    ? { user: f.user, module: STORE_OF[f.tracker] || '', logAction: SERVER_ACTION[f.action] || '', result: f.result } : null;
  const narrowKey = JSON.stringify(narrow);
  const set = patch => { setF(p => ({ ...p, ...patch })); setLimit(PAGE_SIZE); setOpen(null); };

  const load = useCallback(async () => {
    if (!range) return;
    const n = ++reqNo.current;
    setState('loading');
    const r = await queryActivityLog({ from: range.from, to: range.to, category: '', hideReads: !f.noise, ...(narrow || {}) });
    if (n !== reqNo.current) return;                   // a newer request is on its way
    setState(r.ok ? 'ok' : 'error');
    if (!r.ok) { setRows([]); setFull(false); return; }
    setRows(r.rows);
    const isFull = r.rows.length >= LOG_CAP;
    setFull(isFull);
    if (isFull && !narrow) setCapped(rangeKey);
  }, [rangeKey, narrowKey, tick]);                     // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  const entries = useMemo(() => toEntries(rows), [rows]);
  const scoped = useMemo(() => filterEntries(entries, { ...f, action: '', result: '', ...(range || {}) }), [entries, f, range]);
  const shown = useMemo(() => filterEntries(entries, { ...f, ...(range || {}) }), [entries, f, range]);
  const counts = useMemo(() => countEntries(scoped), [scoped]);
  const people = useMemo(() => {
    const m = new Map(users.map(u => [u.email, u.name || u.email]));
    entries.forEach(e => { if (e.email && !m.has(e.email)) m.set(e.email, e.who); });
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [users, entries]);

  const pickCount = k => {
    if (k === 'people') return;
    if (k === 'failed') set({ result: f.result === 'FAILED' ? '' : 'FAILED', action: '' });
    else set({ action: f.action === k ? '' : k, result: f.action === k ? '' : 'SUCCESS' });
  };
  const isOn = k => (k === 'failed' ? f.result === 'FAILED' : f.action === k);
  const filtered = f.user || f.tracker || f.action || f.result || f.q;

  const exportRows = () => {
    downloadXlsx({
      filename: 'CRM Activity Log', sheetName: 'Activity', rows: shown,
      columns: [
        { label: 'Date', get: e => isoDay(new Date(e.at)) }, { label: 'Time', get: e => timeText(e.at) },
        { label: 'Person', get: e => e.who }, { label: 'Email', get: e => e.email }, { label: 'Tracker', get: e => trackerName(e.tracker) },
        { label: 'Action', get: e => actionLabel(e.action) }, { label: 'Result', get: e => (e.failed ? 'Failed' : 'Success') },
        { label: 'Record', get: e => e.record }, { label: 'Changed fields', get: e => e.fields },
        { label: 'Old → New', get: e => { const c = changesOf(e.src); return (c.raw || c.fields.map(x => `${x.field}: ${x.old || '—'} → ${x.now || '—'}`).join('\n')).slice(0, 32000); } },
        { label: 'Error', get: e => e.error },
      ],
    });
    logEvent({ Category: 'DATA', Action: 'EXPORT', Module: 'permissions', RecordLabel: `CRM Activity Log (${shown.length} rows)` });
  };

  return (
    <div className="al">
      <div className="al-bar">
        <div className="ad-seg al-range">
          {RANGES.map(([k, l]) => <button key={k} type="button" className={preset === k ? 'on lv-edit' : ''} aria-pressed={preset === k} onClick={() => { setPreset(k); setLimit(PAGE_SIZE); setOpen(null); }}>{l}</button>)}
        </div>
        {preset === 'custom' && (
          <span className="al-dates">
            <input type="date" className="form-input" aria-label="From date" value={cFrom} max={cTo} onChange={e => setCFrom(e.target.value)} />
            to
            <input type="date" className="form-input" aria-label="To date" value={cTo} min={cFrom} onChange={e => setCTo(e.target.value)} />
          </span>
        )}
        <select className="form-input" aria-label="Person" value={f.user} onChange={e => set({ user: e.target.value })}>
          <option value="">All people</option>
          {people.map(([e, n]) => <option key={e} value={e}>{n}</option>)}
        </select>
        <select className="form-input" aria-label="Action" value={f.action} onChange={e => set({ action: e.target.value })}>
          <option value="">All actions</option>
          {ACTION_GROUPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select className="form-input" aria-label="Result" value={f.result} onChange={e => set({ result: e.target.value })}>
          <option value="">All results</option><option value="SUCCESS">Success</option><option value="FAILED">Failed</option>
        </select>
        <label className="ad-search al-search"><Search size={14} /><input value={f.q} onChange={e => set({ q: e.target.value })} placeholder="Client, proposal ID, field…" aria-label="Search records" /></label>
        <button type="button" className="btn btn-outline btn-sm ad-ib" onClick={() => setTick(t => t + 1)} disabled={state === 'loading'}><RefreshCw size={13} className={state === 'loading' ? 'ad-spin' : ''} />Refresh</button>
        <button type="button" className="btn btn-outline btn-sm ad-ib" onClick={exportRows} disabled={!shown.length}><Download size={13} />Export</button>
      </div>

      <div className="al-chips" role="group" aria-label="Tracker">
        {[['', 'All trackers'], ...LOG_TRACKERS].map(([k, l]) => (
          <button key={k} type="button" className={f.tracker === k ? 'on' : ''} aria-pressed={f.tracker === k} onClick={() => set({ tracker: k })}>{l}</button>
        ))}
      </div>

      <div className="al-counts">
        {COUNTS.map(([k, l]) => (
          <button key={k} type="button" className={isOn(k) ? 'on' : ''} disabled={k === 'people'} aria-pressed={isOn(k)} onClick={() => pickCount(k)}>
            <b className={counts[k] && (k === 'failed' || k === 'deleted') ? 'bad' : ''}>{counts[k].toLocaleString('en-IN')}</b><span>{l}</span>
          </button>
        ))}
      </div>

      {state === 'error' && (
        <div className="ad-banner bad"><AlertTriangle size={16} /><div><b>The activity log could not be read.</b><div>Check the latest run of the CRM Activity Log flow in Power Automate, then press Refresh.</div></div></div>
      )}
      {full && state === 'ok' && (
        <div className="ad-banner warn"><AlertTriangle size={16} /><div><b>Only the latest {LOG_CAP.toLocaleString('en-IN')} entries are loaded.</b><div>Counts may be incomplete. Pick a shorter date range, or a person or tracker.</div></div></div>
      )}
      {!range && <div className="ad-banner warn"><AlertTriangle size={16} /><div><b>Pick a valid start and end date.</b></div></div>}

      <div className="card al-card">
        <div className="al-top">
          <span>{state === 'loading' ? 'Loading the log…' : `${shown.length.toLocaleString('en-IN')} ${shown.length === 1 ? 'entry' : 'entries'}`}</span>
          {filtered && <button type="button" className="al-clear" onClick={() => set({ ...EMPTY, noise: f.noise })}><X size={12} />Clear filters</button>}
          <label className="al-noise"><input type="checkbox" checked={f.noise} onChange={e => set({ noise: e.target.checked })} />Show page views and data loads</label>
        </div>
        <div className="al-scroll">
          <table className="al-table">
            <thead><tr><th>Time</th><th>Person</th><th>Tracker</th><th>Action</th><th>Record</th><th>Changed fields</th></tr></thead>
            <tbody>
              {shown.slice(0, limit).map((e, i) => {
                const newDay = i === 0 || dayText(shown[i - 1].at) !== dayText(e.at);
                const isOpen = open === e.id;
                return (
                  <Fragment key={e.id}>
                    {newDay && <tr className="al-day"><td colSpan={6}>{dayText(e.at)}</td></tr>}
                    <tr className={`al-row${isOpen ? ' open' : ''}`} onClick={() => setOpen(isOpen ? null : e.id)}>
                      <td><button type="button" className="al-tgl" aria-expanded={isOpen} aria-label={`Details of ${actionLabel(e.action)} at ${timeText(e.at)}`}><ChevronRight size={13} />{timeText(e.at)}</button></td>
                      <td title={e.email}>{e.who}</td>
                      <td>{trackerName(e.tracker)}</td>
                      <td><span className={`al-act ${tone(e)}`}>{actionLabel(e.action)}{e.failed && !/FAILED|DENIED/.test(e.action) ? ' · failed' : ''}</span></td>
                      <td className="al-rec" title={e.record}>{e.record || '—'}</td>
                      <td className="al-fld" title={e.fields}>{e.fields || '—'}</td>
                    </tr>
                    {isOpen && <tr className="al-detail"><td colSpan={6}><Details e={e} /></td></tr>}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          {state === 'ok' && !shown.length && (
            <div className="al-empty"><b>No activity found</b>{entries.length ? 'Nothing matches these filters.' : 'The log returned no entries for these dates. If that looks wrong, check the Filter Query in the flow’s query case.'}</div>
          )}
        </div>
        {shown.length > limit && <button type="button" className="al-more" onClick={() => setLimit(l => l + PAGE_SIZE)}>Show {Math.min(PAGE_SIZE, shown.length - limit)} more of {(shown.length - limit).toLocaleString('en-IN')}</button>}
      </div>
    </div>
  );
}

function Details({ e }) {
  const c = changesOf(e.src);
  const before = e.action !== 'CREATE' && e.action !== 'PERMISSION_USER_ADDED';
  const after = e.action !== 'DELETE' && e.action !== 'PERMISSION_USER_REMOVED';
  const hasOld = !!String(e.src.OldValues || '').trim();
  return (
    <div className="al-d">
      {e.error && <div className="al-err"><b>Error</b> {e.error}</div>}
      {c.raw && <pre>{c.raw}</pre>}
      {c.fields.length > 0 && (
        <table>
          <thead><tr><th>Field</th>{before && <th>Before</th>}{after && <th>After</th>}</tr></thead>
          <tbody>{c.fields.map(x => (
            <tr key={x.field}><th scope="row">{x.field}</th>
              {before && <td className="old">{hasOld ? x.old || 'empty' : 'not recorded'}</td>}{after && <td className="now">{x.now || 'empty'}</td>}</tr>
          ))}</tbody>
        </table>
      )}
      {!c.raw && !c.fields.length && !e.error && <span className="ad-muted">No field values were recorded for this entry.</span>}
      <div className="ad-muted">{e.email}{e.route && ` · from ${e.route}`}{e.src.RecordId && ` · record ${e.src.RecordId}`}</div>
    </div>
  );
}
