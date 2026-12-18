/**
 * TripPopup — the trips of one program, opened from its travel / stay / itinerary step in the checklist.
 * Same TravelTable rows and rules as the Travel Desk tab. Every button saves the typed details first.
 * Requested → "Mark booked" → "Send itinerary" → "Close trip".
 */
import { useState } from 'react';
import { GROUPS, FIELDS, ST_CLS, norm, TripField } from './TravelDesk.jsx';
import { consultantsWithoutTrip, isActiveTrip, tripTotal, nightsOf } from '../../services/opsV2Travel.js';
import { toISO } from '../../services/opsV2Engine.js';

const s = v => String(v ?? '').trim();
const fmtD = iso => (iso ? new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '—');
const MAIN = ['From City', 'To City', 'Onward Date', 'Return Date', 'Hotel Name', 'Traveller Email', 'Travel Cost', 'Stay Cost'];
const DEF = Object.fromEntries(GROUPS.flatMap(([, fields]) => fields.map(x => [x[0], x])));
const MORE = FIELDS.filter(k => !MAIN.includes(k));
const NEXT = { Requested: ['Booked', 'Mark booked'], Booked: ['Shared', 'Send itinerary'], Shared: ['Completed', 'Close trip'] };

function missingFor(next, f) {
  if (next === 'Booked') return [!s(f['From City']) && 'From City', !s(f['Onward Date']) && 'Onward Date', !Number(f['Travel Cost']) && !Number(f['Stay Cost']) && 'costs (no Vendor Services rows will be created)'].filter(Boolean);
  if (next === 'Shared') return [!s(f['Traveller Email']) && 'Traveller Email (the itinerary goes only to the Ops owner)'].filter(Boolean);
  return [];
}

function TripForm({ trip, canEdit, busy, onSave, onStatus, onDirty, onClose, onDone, onCancelled }) {
  const saved = Object.fromEntries(FIELDS.map(k => [k, norm(k, trip[k])]));
  const [f, setF] = useState(saved);
  const [working, setWorking] = useState(false);
  const patchOf = v => Object.fromEntries(FIELDS.filter(k => s(v[k]) !== s(saved[k])).map(k => [k, v[k]]));
  const patch = patchOf(f); const dirty = Object.keys(patch).length > 0;
  const set = (k, v) => { const n = { ...f, [k]: v }; setF(n); onDirty(Object.keys(patchOf(n)).length > 0); };
  const st = s(trip['Booking Status']) || 'Requested';
  const [next, label] = NEXT[st] || [];
  const missing = canEdit ? missingFor(next, f) : [];
  const off = working || !!busy;

  async function run(status) {
    setWorking(true);
    try {
      if (dirty) { if (!(await onSave(trip, patch))) return; onDirty(false); }
      if (status) await onStatus({ ...trip, ...patch }, status);
      if (status === 'Cancelled') onCancelled(); else if (status === 'Completed') onDone();
    } finally { setWorking(false); }
  }
  return (
    <form onSubmit={e => { e.preventDefault(); if (dirty && !off) run(); }}>
      <div className="ov2-trip-fields">
        {MAIN.map(k => <TripField key={k} def={DEF[k]} value={f[k]} disabled={!canEdit} onChange={v => set(k, v)} />)}
      </div>
      <details className="ov2-trip-more"><summary>More details (times, flight no, PNR, address, billing, notes)</summary>
        <div className="ov2-trip-fields">{MORE.map(k => <TripField key={k} def={DEF[k]} value={f[k]} disabled={!canEdit} onChange={v => set(k, v)} />)}</div>
      </details>
      <div className="ov2-muted">Total ₹{Math.round(tripTotal(f)).toLocaleString('en-IN')}{nightsOf(f) ? ` · ${nightsOf(f)} night(s)` : ''}{s(trip['Vendor Service IDs']) ? ` · Vendor rows: ${s(trip['Vendor Service IDs'])}` : ''}</div>
      {missing.length > 0 && <div className="ov2-trip-miss">Missing: {missing.join(', ')}</div>}
      <div className="ov2-modal-foot">
        {canEdit && st !== 'Completed' && <button type="button" className="ov2-link sm ov2-trip-cancel" disabled={off} onClick={() => window.confirm(`Cancel the trip of ${s(trip.Traveller) || trip.TripID}?`) && run('Cancelled')}>Not travelling</button>}
        {(working || busy) && <span className="ov2-muted">{busy || 'Saving…'}</span>}
        <button type="button" className="btn btn-outline btn-sm" onClick={onClose}>Close</button>
        {canEdit && <button className={`btn btn-sm ${next ? 'btn-outline' : 'btn-cta'}`} disabled={!dirty || off}>Save</button>}
        {canEdit && next && <button type="button" className="btn btn-cta btn-sm" disabled={off} onClick={() => run(next)}>{label}</button>}
      </div>
    </form>
  );
}

function WhoForm({ eng, trips, busy, onAdd, onCancel }) {
  const free = consultantsWithoutTrip(eng, trips);
  const [off, setOff] = useState([]); const [other, setOther] = useState('');
  const names = [...free.filter(n => !off.includes(n)), s(other)].filter(Boolean);
  return (
    <form onSubmit={e => { e.preventDefault(); if (names.length && !busy) onAdd(names); }}>
      <div className="ov2-lbl">Who is travelling?</div>
      {free.map(n => <label key={n} className="ov2-trip-who"><input type="checkbox" checked={!off.includes(n)} onChange={() => setOff(o => (o.includes(n) ? o.filter(x => x !== n) : [...o, n]))} /> {n}</label>)}
      <input className="form-input wide" placeholder={free.length ? 'Someone else (name)' : 'Traveller name'} value={other} onChange={e => setOther(e.target.value)} />
      <div className="ov2-modal-foot">{busy && <span className="ov2-muted">{busy}</span>}
        <button type="button" className="btn btn-outline btn-sm" disabled={!!busy} onClick={onCancel}>Cancel</button>
        <button className="btn btn-cta btn-sm" disabled={!names.length || !!busy}>{names.length > 1 ? `Add ${names.length} trips` : 'Add trip'}</button>
      </div>
    </form>
  );
}

export default function TripPopup({ eng, step, trips, canEdit, busy, msg, onAdd, onSave, onStatus, onClose }) {
  const mine = trips.filter(t => s(t['EC Index']) === s(eng['EC Index']) && isActiveTrip(t));
  const [id, setId] = useState(''); const [adding, setAdding] = useState(false); const [dirty, setDirty] = useState(false);
  const trip = mine.find(t => t.TripID === id) || mine[0];
  const leave = fn => { if (!dirty || window.confirm('The typed details are not saved. Leave anyway?')) { setDirty(false); fn(); } };
  const close = () => { if (!busy) leave(onClose); };
  const who = canEdit && (adding || !trip);
  return (
    <div className="modal-overlay" onClick={close}>
      <div className="modal-box ov2-modal ov2-trip-pop" role="dialog" aria-label={`Trips · ${s(eng.Company)}`} onClick={e => e.stopPropagation()}>
        <div className="modal-title">{step}<div className="ov2-muted">{s(eng.Company)} · {s(eng.Topic)} · {fmtD(toISO(eng['Start Date']))} · {s(eng.Location) || '—'}</div></div>
        {msg && <div className="ov2-trip-msg">{msg}</div>}
        {mine.length > 0 && (
          <div className="ov2-trip-tabs">
            {mine.map(t => <button key={t.TripID} type="button" className={!who && t === trip ? 'on' : ''} disabled={!!busy} onClick={() => leave(() => { setId(t.TripID); setAdding(false); })}>
              {s(t.Traveller) || t.TripID}<span className={`badge badge-${ST_CLS[s(t['Booking Status'])] || 'yellow'}`}>{s(t['Booking Status']) || 'Requested'}</span></button>)}
            {canEdit && !who && <button type="button" className="add" disabled={!!busy} onClick={() => leave(() => setAdding(true))}>+ Traveller</button>}
          </div>
        )}
        {who ? <WhoForm eng={eng} trips={trips} busy={busy} onCancel={() => (trip ? setAdding(false) : onClose())}
            onAdd={async names => { const first = await onAdd(s(eng['EC Index']), names); if (first) { setId(first); setAdding(false); } }} />
          : trip ? <TripForm key={trip.TripID} trip={trip} canEdit={canEdit} busy={busy} onSave={onSave} onStatus={onStatus} onDirty={setDirty} onClose={close} onDone={onClose}
              onCancelled={() => { setId(''); if (mine.length < 2) onClose(); }} />
          : <div className="ov2-empty">No trip added yet.</div>}
      </div>
    </div>
  );
}
