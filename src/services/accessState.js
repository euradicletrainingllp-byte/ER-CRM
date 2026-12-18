/**
 * accessState.js — live admin controls from Admin Panel.xlsx, shared by the whole CRM.
 *   controls      UserControlTable       status, access end date, export right per person
 *   settings      SettingsTable          reminder days, GST / TDS (applied by liveSettings.js)
 *   features      FeatureFlagTable       maintenance mode, Excel export, announcement banner
 *   notifications NotificationRuleTable  who gets which tracker email (used by notifier.js)
 *   announcements AnnouncementTable      banners
 * No network code here (accessApi.js loads the tables), so api.js and notifier.js can import it safely.
 * A missing table or row never locks anyone out: the CRM then behaves as it did before these controls.
 * These are controls in the CRM screens; the Power Automate flows do not check the caller yet.
 */
import { ADMIN_EMAIL } from '../config/permissions.js';
import { normVal } from './auditLogger.js';

const CACHE = 'ercrm.access.v1';
const EMPTY = { controls: [], settings: [], features: [], notifications: [], announcements: [], departments: null, at: 0 };
export const s = v => String(v ?? '').trim();
export const truthy = v => ['true', '1', 'yes'].includes(s(v).toLowerCase());
export const dateOf = v => { const d = normVal(v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : ''; };
export const emailsOf = v => s(v).split(/[;,\s]+/).map(x => x.toLowerCase()).filter(x => x.includes('@'));
const lower = v => s(v).toLowerCase();
export const todayIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// ── Store ────────────────────────────────────────────────────────────────────
let state = EMPTY;
try { const c = JSON.parse(localStorage.getItem(CACHE) || 'null'); if (c && Array.isArray(c.controls)) state = { ...EMPTY, ...c }; } catch { /* no cache */ }
const subs = new Set();
export const getAccess = () => state;
export function subscribeAccess(fn) { subs.add(fn); return () => subs.delete(fn); }
export function setAccess(patch) {
  state = { ...state, ...patch };
  try { localStorage.setItem(CACHE, JSON.stringify({ ...state, controls: state.controls.map(({ Notes, ...r }) => r) })); } catch { /* storage blocked */ }
  for (const fn of subs) { try { fn(); } catch { /* ignore */ } }
}

// ── Signed-in person ─────────────────────────────────────────────────────────
let me = '';
export const setAccessUser = email => { me = lower(email); };

/** Local testing only (npm run dev): open the CRM with ?as=person@euradicle.com to see it as that
 *  person, ?as=off to stop. Saving is switched off meanwhile. Not part of the production build. */
export function viewAsEmail() {
  if (!import.meta.env?.DEV || typeof window === 'undefined') return '';
  try {
    const q = new URLSearchParams(window.location.search).get('as');
    if (q === 'off') sessionStorage.removeItem('ercrm.viewAs'); else if (q) sessionStorage.setItem('ercrm.viewAs', lower(q));
    return sessionStorage.getItem('ercrm.viewAs') || '';
  } catch { return ''; }
}

// ── People ───────────────────────────────────────────────────────────────────
const isAdmin = email => lower(email) === ADMIN_EMAIL.toLowerCase();
const controlOf = email => state.controls.find(r => lower(r.Email) === lower(email));

/** 'active' | 'suspended' | 'expired'. The end date itself is still a working day. Admin is always active. */
export function statusOf(email, row = controlOf(email), today = todayIso()) {
  if (!row || isAdmin(email)) return 'active';
  if (lower(row.Status) === 'suspended') return 'suspended';
  const end = dateOf(row['Access Expires On']);
  return end && end < today ? 'expired' : 'active';
}

// ── Switches ─────────────────────────────────────────────────────────────────
const flag = key => state.features.find(r => lower(r.FeatureKey) === key);
/** On for this person? No row = on. Allowed Emails blank = everyone. */
export function featureOn(key, email) {
  const f = flag(key);
  if (!f) return true;
  if (!truthy(f.Enabled)) return false;
  const only = emailsOf(f['Allowed Emails']);
  return !only.length || only.includes(lower(email)) || isAdmin(email);
}
/** Maintenance: everyone is read-only except the admin and the people in Allowed Emails. */
export const maintenanceOn = () => { const f = flag('maintenance-mode'); return !!f && truthy(f.Enabled); };
export const maintenanceText = () => s(flag('maintenance-mode')?.Message) || 'CRM is being updated. Viewing works; saving is paused.';
export const isReadOnly = email => maintenanceOn() && !isAdmin(email) && !emailsOf(flag('maintenance-mode')['Allowed Emails']).includes(lower(email));
export function mayExport(email) {
  if (isAdmin(email)) return true;
  const c = controlOf(email);
  return featureOn('excel-export', email) && (!c || s(c['Can Export']) === '' || truthy(c['Can Export']));
}

/** Reason a save must not go out, or ''. Checked by callFlow (api.js) and crudPost (adminApi.js). */
export function writeBlock(action) {
  if (!['create', 'update', 'delete'].includes(action) || !me) return '';
  if (statusOf(me) !== 'active') return 'Not saved: CRM access for this account is paused.';
  if (isReadOnly(me)) return `Not saved: ${maintenanceText()}`;
  if (viewAsEmail()) return 'Not saved: saving is off while viewing as another person.';
  return '';
}

// ── Notifications ────────────────────────────────────────────────────────────
/** Rule of a tracker, or null when the table has none (notifier defaults apply). */
export function notifyRule(tracker) {
  const r = state.notifications.find(x => lower(x.Tracker) === tracker);
  if (!r) return null;
  const on = truthy(r.Active);
  return {
    actions: on ? [['On Create', 'CREATE'], ['On Update', 'UPDATE'], ['On Delete', 'DELETE']].filter(([c]) => truthy(r[c])).map(([, a]) => a) : [],
    mode: lower(r['Recipient Mode']) || 'viewers', extra: emailsOf(r['Extra Recipients']), excluded: emailsOf(r['Excluded Recipients']),
    includeActor: truthy(r['Include Actor']),
  };
}
/** Head of the person's primary department ('' when not set). */
export function departmentHeadOf(email) {
  const d = state.departments; if (!d) return '';
  const mine = d.members.filter(m => m.email === lower(email));
  const id = (mine.find(m => m.primary) || mine[0])?.deptId;
  return d.departments.find(x => x.id === id && x.active)?.head || '';
}

// ── Announcements ────────────────────────────────────────────────────────────
export function announcementsFor(email, today = todayIso()) {
  if (!featureOn('announcements', email)) return [];
  return state.announcements.filter(a => {
    if (!s(a.AnnouncementID) || !truthy(a.Active) || !(s(a.Title) || s(a.Message))) return false;
    const from = dateOf(a['Show From']), until = dateOf(a['Show Until']);
    if ((from && today < from) || (until && today > until)) return false;
    const type = lower(a['Audience Type']), value = s(a['Audience Value']);
    if (type === 'user') return emailsOf(value).includes(lower(email));
    if (type === 'department') return !!state.departments?.members.some(m => m.deptId === value && m.email === lower(email));
    return true;
  });
}
export const needsDepartments = (st = state) =>
  st.notifications.some(r => lower(r['Recipient Mode']) === 'department head') || st.announcements.some(a => truthy(a.Active) && lower(a['Audience Type']) === 'department');
