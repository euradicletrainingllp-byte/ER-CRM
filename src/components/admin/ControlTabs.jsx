/**
 * Admin Panel → User status · Notifications · Settings · Announcements.
 * Each tab edits one or two tables of Admin Panel.xlsx; the rules themselves are in services/accessState.js.
 */
import { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { SaveBar, PeoplePick, useDraftTable } from './draftTable.jsx';
import { AnnouncementBanner } from '../AccessGate.jsx';
import { dateOf, emailsOf, s, statusOf, truthy } from '../../services/accessState.js';
import { SETTINGS, readSetting } from '../../services/liveSettings.js';
import { fetchDepartments, nextId } from '../../services/departmentsApi.js';
import { ADMIN_EMAIL } from '../../config/permissions.js';

const Check = ({ label, on, onChange, disabled }) => <input type="checkbox" aria-label={label} checked={on} disabled={disabled} onChange={e => onChange(e.target.checked)} />;
const admin = ADMIN_EMAIL.toLowerCase();

/* ── User status ─────────────────────────────────────────────────────────── */
const STATUS_TEXT = { active: 'Active', suspended: 'Suspended', expired: 'Access ended' };
export function UserStatusTab({ users, onDirty }) {
  const d = useDraftTable('controls');
  const rowOf = u => d.rows.find(r => s(r.Email).toLowerCase() === u.email);
  const set = (u, patch) => { const r = rowOf(u); d.set(r ? s(r.Email) : u.email, patch, { Name: u.name || '', Status: 'Active', 'Record Scope': 'All', 'Can Export': true }); };
  const newlyOff = () => users.filter(u => { const was = d.base.find(r => s(r.Email).toLowerCase() === u.email); return statusOf(u.email, rowOf(u)) !== 'active' && statusOf(u.email, was) === 'active'; });
  return (
    <div className="ac">
      <SaveBar drafts={[d]} onDirty={onDirty} title="User status" note="Pause someone’s CRM access without removing their permissions."
        confirmText={() => { const off = newlyOff(); return off.length ? `${off.map(u => u.name || u.email).join(', ')} will lose CRM access. Continue?` : ''; }} />
      <div className="card ac-card"><table className="ac-table">
        <thead><tr><th>Person</th><th>Now</th><th>Access</th><th>Last day of access</th><th>Excel export</th><th>Note</th></tr></thead>
        <tbody>{users.map(u => {
          const r = rowOf(u) || {}, fixed = u.email === admin, st = statusOf(u.email, r), end = dateOf(r['Access Expires On']);
          const paused = s(r.Status).toLowerCase() === 'suspended', off = fixed || d.state !== 'ok';
          return (
            <tr key={u.email}>
              <td><b>{u.name || u.email}</b><em>{u.email}</em></td>
              <td><span className={`ac-state ${st}`}>{STATUS_TEXT[st]}</span></td>
              {fixed ? <td colSpan={4} className="ad-muted">Admin account: always active, so nobody gets locked out of this panel.</td> : <>
                <td><div className="ad-seg">
                  <button type="button" disabled={off} aria-pressed={!paused} className={!paused ? 'on lv-edit' : ''} onClick={() => set(u, { Status: 'Active' })}>Active</button>
                  <button type="button" disabled={off} aria-pressed={paused} className={paused ? 'on ac-sus' : ''} onClick={() => set(u, { Status: 'Suspended' })}>Suspended</button></div></td>
                <td><span className="ac-date"><input type="date" className="form-input" aria-label={`Last day of access for ${u.name}`} disabled={off} value={end} onChange={e => set(u, { 'Access Expires On': e.target.value })} />
                  {end && <button type="button" className="ad-x" aria-label="Clear date" onClick={() => set(u, { 'Access Expires On': '' })}><X size={13} /></button>}</span></td>
                <td><Check label={`Excel export for ${u.name}`} disabled={off} on={s(r['Can Export']) === '' || truthy(r['Can Export'])} onChange={v => set(u, { 'Can Export': v })} /></td>
                <td><input className="form-input" aria-label={`Note for ${u.name}`} disabled={off} value={s(r.Notes) && r.Notes} onChange={e => set(u, { Notes: e.target.value })} placeholder="Optional" /></td>
              </>}
            </tr>
          );
        })}</tbody>
      </table></div>
      <p className="ad-muted ac-foot">A paused person is stopped the next time they open the CRM, or within about 15 minutes if it is already open. They also stop getting tracker emails. Export also needs Edit access on that tracker.</p>
    </div>
  );
}

/* ── Notifications ───────────────────────────────────────────────────────── */
export function NotificationsTab({ users, onDirty }) {
  const d = useDraftTable('notifications');
  return (
    <div className="ac">
      <SaveBar drafts={[d]} onDirty={onDirty} title="Email notifications" note="Which tracker changes send an email, and to whom."
        check={() => { const r = d.rows.find(x => truthy(x.Active) && s(x['Recipient Mode']) === 'Only listed' && !emailsOf(x['Extra Recipients']).length); return r ? `${r['Tracker Name']}: pick at least one person under “Also send to”, or change “Send to”.` : ''; }} />
      <div className="card ac-card ac-over"><table className="ac-table">
        <thead><tr><th>Tracker</th><th>Emails</th><th>Created</th><th>Updated</th><th>Deleted</th><th>Send to</th><th>Also send to</th><th>Never send to</th><th>Include the person who made the change</th></tr></thead>
        <tbody>{d.rows.map(r => {
          const id = s(r.RuleID), on = truthy(r.Active), name = s(r['Tracker Name']);
          if (s(r.Tracker) === 'ops') return <tr key={id}><td><b>{name}</b></td><td colSpan={8} className="ad-muted">Ops Checklist saves do not send emails yet.</td></tr>;
          const box = (col, label) => <td className="c"><Check label={`${name}: ${label}`} disabled={!on} on={truthy(r[col])} onChange={v => d.set(id, { [col]: v })} /></td>;
          return (
            <tr key={id} className={on ? '' : 'off'}>
              <td><b>{name}</b></td>
              <td><Check label={`${name} emails on`} on={on} onChange={v => d.set(id, { Active: v })} /></td>
              {box('On Create', 'created')}{box('On Update', 'updated')}{box('On Delete', 'deleted')}
              <td><select className="form-input" aria-label={`${name}: send to`} disabled={!on} value={s(r['Recipient Mode']) || 'Viewers'} onChange={e => d.set(id, { 'Recipient Mode': e.target.value })}>
                <option value="Viewers">Everyone with View access</option><option value="Department head">Head of their department</option><option value="Only listed">Only the people listed</option></select></td>
              <td><PeoplePick label={`${name}: also send to`} users={users} value={r['Extra Recipients']} empty="Nobody" onChange={v => d.set(id, { 'Extra Recipients': v })} /></td>
              <td><PeoplePick label={`${name}: never send to`} users={users} value={r['Excluded Recipients']} empty="Nobody" onChange={v => d.set(id, { 'Excluded Recipients': v })} /></td>
              {box('Include Actor', 'include the person who made the change')}
            </tr>
          );
        })}</tbody>
      </table></div>
      <p className="ad-muted ac-foot">“Head of their department” means the primary department of the person who made the change; if it has no head, the admin gets the email. The 30-minute Change Digest flow is separate and does not follow these rules.</p>
    </div>
  );
}

/* ── Settings and switches ───────────────────────────────────────────────── */
const SWITCHES = [
  ['maintenance-mode', 'Maintenance mode', 'Everyone can view, nobody can save. The admin can always save.', 'People who can still save', 'Admin only'],
  ['excel-export', 'Excel export', 'Export buttons across the trackers and dashboards.', 'Limit to', 'Everyone allowed'],
  ['announcements', 'Announcement banner', 'Shows active announcements above every page.', '', ''],
];
const pct = v => { const n = Number(v); return s(v) === '' || !Number.isFinite(n) ? s(v) : String(Math.round(n * 1e4) / 100); };
export function SettingsTab({ users, onDirty }) {
  const st = useDraftTable('settings'), fl = useDraftTable('features');
  const known = st.rows.filter(r => SETTINGS[s(r.Key)]);
  const groups = [...new Set(known.map(r => s(r.Group) || 'Other'))];
  const bad = r => readSetting(s(r.Key), r.Value) == null;
  return (
    <div className="ac">
      <SaveBar drafts={[fl, st]} onDirty={onDirty} title="Settings" note="Switches and the numbers behind reminders, risks and tax."
        check={() => { const r = known.find(bad); return r ? `${r.Label}: enter ${SETTINGS[s(r.Key)].type === 'rate' ? 'a rate from 0 to 50%' : 'whole days from 1 to 365'}.` : ''; }}
        confirmText={() => [
          fl.dirty.some(x => x.id === 'maintenance-mode' && truthy(x.patch.Enabled)) && 'Saving will be paused for everyone except the admin and the people picked.',
          st.dirty.some(x => /Rate$/.test(x.id) && 'Value' in x.patch) && 'The new tax rate changes calculated amounts on all records, including past ones.',
        ].filter(Boolean).join('\n\n')} />
      <div className="ac-cols">
        <section className="card ac-sec"><h3>Switches</h3>
          {SWITCHES.map(([k, name, what, pick, empty]) => {
            const r = fl.rows.find(x => s(x.FeatureKey) === k);
            if (!r) return <div key={k} className="ac-item"><div><b>{name}</b><span>{fl.state === 'ok' ? 'Row missing in FeatureFlagTable' : 'Loading…'}</span></div></div>;
            return (
              <div key={k} className="ac-item wrap">
                <div><b>{name}</b><span>{what}</span></div>
                <label className="ac-on"><Check label={name} on={truthy(r.Enabled)} onChange={v => fl.set(k, { Enabled: v })} />{truthy(r.Enabled) ? 'On' : 'Off'}</label>
                {pick && <div className="ac-sub"><span>{pick}</span><PeoplePick label={`${name}: ${pick}`} users={users} value={r['Allowed Emails']} empty={empty} onChange={v => fl.set(k, { 'Allowed Emails': v })} /></div>}
                {k === 'maintenance-mode' && <div className="ac-sub"><span>Message</span><input className="form-input" aria-label="Maintenance message" value={r.Message ?? ''} onChange={e => fl.set(k, { Message: e.target.value })} /></div>}
              </div>
            );
          })}
        </section>
        <section className="card ac-sec">
          {groups.map(g => <div key={g}><h3>{g}</h3>
            {known.filter(r => (s(r.Group) || 'Other') === g).map(r => {
              const k = s(r.Key), def = SETTINGS[k], rate = def.type === 'rate';
              return (
                <div key={k} className="ac-item">
                  <div><b>{s(r.Label)}</b><span>{rate ? 'Applies to all records, including past ones' : s(r.Description)} · {def.used}</span></div>
                  <label className={`ac-num${bad(r) ? ' bad' : ''}`}><input type="number" step={rate ? '0.1' : '1'} min={rate ? 0 : 1} aria-label={s(r.Label)} aria-invalid={bad(r)} value={rate ? pct(r.Value) : s(r.Value)}
                    onChange={e => st.set(k, { Value: rate && e.target.value !== '' ? String(Math.round(Number(e.target.value) * 100) / 1e4) : e.target.value })} />{rate ? '%' : 'days'}</label>
                </div>
              );
            })}</div>)}
          {!known.length && <p className="ad-muted">{st.state === 'ok' ? 'SettingsTable has no known settings.' : 'Loading…'}</p>}
        </section>
      </div>
      <p className="ad-muted ac-foot">New numbers apply when a page is next opened. Other people get them the next time they open the CRM, or within about 15 minutes.</p>
    </div>
  );
}

/* ── Announcements ───────────────────────────────────────────────────────── */
export function AnnouncementsTab({ users, onDirty }) {
  const d = useDraftTable('announcements', { stamp: 'created' });
  const [depts, setDepts] = useState([]);
  const [err, setErr] = useState('');
  useEffect(() => { fetchDepartments().then(r => setDepts(r.departments)).catch(() => {}); }, []);
  const add = () => d.set(nextId('AN', d.rows.map(r => r.AnnouncementID), 3), {}, { Title: '', Message: '', Type: 'Info', 'Audience Type': 'Everyone', 'Audience Value': '', 'Show From': '', 'Show Until': '', Active: true });
  const del = async r => {
    if (!window.confirm(`Delete “${s(r.Title) || r.AnnouncementID}”? This cannot be undone.`)) return;
    setErr(''); try { await d.remove(s(r.AnnouncementID)); } catch (e) { setErr(e.message); }
  };
  const check = () => {
    for (const r of d.rows) {
      const n = s(r.Title) || r.AnnouncementID, a = dateOf(r['Show From']), b = dateOf(r['Show Until']);
      if (!s(r.Title) && !s(r.Message)) return `${n}: add a title or a message.`;
      if (a && b && a > b) return `${n}: “Show until” is before “Show from”.`;
      if (s(r['Audience Type']) !== 'Everyone' && !s(r['Audience Value'])) return `${n}: choose who should see it.`;
    }
    return '';
  };
  return (
    <div className="ac">
      <SaveBar drafts={[d]} onDirty={onDirty} title="Announcements" note="Banners shown above every page." check={check}>
        <button type="button" className="btn btn-outline btn-sm ad-ib" onClick={add} disabled={d.state !== 'ok'}><Plus size={13} />New</button>
      </SaveBar>
      {err && <div className="ad-banner bad"><div><b>Not deleted.</b> {err}</div></div>}
      {d.state === 'ok' && !d.rows.length && <div className="card ac-sec ad-muted">No announcements yet. Press New to write one.</div>}
      {[...d.rows].reverse().map(r => {
        const id = s(r.AnnouncementID), set = p => d.set(id, p), type = s(r['Audience Type']) || 'Everyone';
        return (
          <section key={id} className="card ac-sec ac-ann">
            <div className="ac-ann-top"><label className="ac-on"><Check label={`Show ${id}`} on={truthy(r.Active)} onChange={v => set({ Active: v })} />{truthy(r.Active) ? 'On' : 'Off'}</label>
              <span className="ad-muted">{id}</span><button type="button" className="btn btn-outline btn-sm ad-ib ad-danger" onClick={() => del(r)}><Trash2 size={13} />Delete</button></div>
            <div className="ac-form">
              <label className="w2">Title<input className="form-input" maxLength={120} value={r.Title ?? ''} onChange={e => set({ Title: e.target.value })} /></label>
              <label>Style<select className="form-input" value={s(r.Type) || 'Info'} onChange={e => set({ Type: e.target.value })}><option>Info</option><option>Warning</option><option>Success</option></select></label>
              <label className="w3">Message<input className="form-input" maxLength={400} value={r.Message ?? ''} onChange={e => set({ Message: e.target.value })} /></label>
              <label>Show to<select className="form-input" value={type} onChange={e => set({ 'Audience Type': e.target.value, 'Audience Value': '' })}><option>Everyone</option><option value="Department">One department</option><option value="User">Selected people</option></select></label>
              {type === 'Department' && <label>Department<select className="form-input" value={s(r['Audience Value'])} onChange={e => set({ 'Audience Value': e.target.value })}><option value="">Choose…</option>{depts.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
              {type === 'User' && <div className="ac-f">People<PeoplePick label="People" users={users} value={r['Audience Value']} empty="Choose…" onChange={v => set({ 'Audience Value': v })} /></div>}
              <label>Show from<input type="date" className="form-input" value={dateOf(r['Show From'])} onChange={e => set({ 'Show From': e.target.value })} /></label>
              <label>Show until<input type="date" className="form-input" value={dateOf(r['Show Until'])} onChange={e => set({ 'Show Until': e.target.value })} /></label>
            </div>
            <AnnouncementBanner a={r} />
          </section>
        );
      })}
    </div>
  );
}
