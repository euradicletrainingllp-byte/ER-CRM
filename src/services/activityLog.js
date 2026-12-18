/**
 * activityLog.js — turns CRM ACTIVITY LOG rows into what the Admin Panel → Activity log tab shows.
 * Pure functions (tested in test/activityLog.test.js). Reading the log: queryActivityLog() in auditLogger.js.
 */
export const LOG_CAP = 5000;             // Top Count of "Get items" in the CRM Activity Log flow

export const LOG_TRACKERS = [
  ['bd', 'BD Tracker'], ['solution', 'Solution Tracker'], ['engagement', 'Engagement Calendar'], ['finance', 'Finance Tracker'],
  ['ops', 'Ops Checklist'], ['content-dev', 'Content Dev'], ['leads', 'Leads'], ['vendors', 'Vendors'], ['tasks', 'Projects'],
  ['consultants', 'Consultants'], ['po', 'PO Tracker'], ['clients', 'Clients'], ['admin', 'Admin Panel'],
];
const NAME = { ...Object.fromEntries(LOG_TRACKERS), auth: 'Sign-in', dashboard: 'Dashboard', founder: "Founder's Desk", tour: 'Platform tour' };
export const trackerName = k => NAME[k] || (k ? k[0].toUpperCase() + k.slice(1) : 'Other');

/** Excel store behind each tracker — the Module value saved in the log (for filtering in the flow).
 *  BD and Finance are left out: their rows sit under another tracker's Module too. */
export const STORE_OF = { ops: 'ops', 'content-dev': 'content-dev', leads: 'leads', vendors: 'vendors', tasks: 'tasks',
  consultants: 'consultants', po: 'po', clients: 'clients', admin: 'permissions' };

export const ACTION_LABEL = {
  CREATE: 'Created', UPDATE: 'Updated', DELETE: 'Deleted', EXPORT: 'Exported', RENUMBER: 'Renumbered', READ: 'Loaded data',
  PERMISSION_CHANGE: 'Access changed', PERMISSION_USER_ADDED: 'User added', PERMISSION_USER_REMOVED: 'User removed',
  LOGIN: 'Signed in', LOGIN_SSO: 'Signed in', SESSION_RESUMED: 'Reopened CRM', LOGOUT: 'Signed out', SESSION_END: 'Closed CRM',
  LOGIN_FAILED: 'Sign-in failed', ACCESS_DENIED_DOMAIN: 'Sign-in blocked', PAGE_DENIED: 'Page blocked', PAGE_VIEW: 'Opened page',
};
export const actionLabel = a => ACTION_LABEL[a] || String(a || '').replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase());

/** Filter groups: one choice covers several logged actions. */
export const ACTION_GROUPS = [
  ['created', 'Created', ['CREATE', 'PERMISSION_USER_ADDED']],
  ['updated', 'Updated', ['UPDATE', 'PERMISSION_CHANGE']],
  ['deleted', 'Deleted', ['DELETE', 'PERMISSION_USER_REMOVED']],
  ['exported', 'Exported', ['EXPORT']],
  ['logins', 'Signed in', ['LOGIN', 'LOGIN_SSO']],
  ['logouts', 'Signed out / closed', ['LOGOUT', 'SESSION_END']],
  ['blocked', 'Blocked', ['LOGIN_FAILED', 'ACCESS_DENIED_DOMAIN', 'PAGE_DENIED']],
];
const GROUP = Object.fromEntries(ACTION_GROUPS.map(([k, , a]) => [k, new Set(a)]));
const NOISE = new Set(['READ', 'PAGE_VIEW', 'SESSION_RESUMED', 'SESSION_END', 'TOUR_STARTED', 'TOUR_COMPLETED', 'TOUR_SKIPPED']);

/** Tracker of one row. Finance saves through the Engagement store and BD through the Solution store,
 *  so the page the change came from (Route) decides for those two. */
export function trackerOf(r) {
  const m = String(r.Module || ''), route = String(r.Route || '');
  if (m === 'engagement' && route.startsWith('/finance')) return 'finance';
  if (m === 'solution' && route.startsWith('/bd-tracker')) return 'bd';
  return m === 'permissions' ? 'admin' : m;
}

const parse = v => {
  if (v && typeof v === 'object') return v;
  try { const o = v ? JSON.parse(v) : {}; return o && typeof o === 'object' ? o : {}; } catch { return null; }   // null = text was cut
};
const show = v => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Old → New per field. A value cut at the list's size limit is returned as plain text. */
export function changesOf(r) {
  const o = parse(r.OldValues), n = parse(r.NewValues);
  if (!o || !n) return { fields: [], raw: [show(r.OldValues), show(r.NewValues)].filter(Boolean).join('  →  ') };
  const keys = [...new Set([...Object.keys(n), ...Object.keys(o)])];
  return { fields: keys.map(k => ({ field: k, old: show(o[k]), now: show(n[k]) })), raw: '' };
}

/** Log rows → view rows: newest first, one per LogId. */
export function toEntries(rows) {
  const seen = new Set(), out = [];
  for (const r of rows || []) {
    const at = Date.parse(r.TimestampUTC || r.Created || '');
    const id = r.LogId || `${r.ID ?? ''}|${r.TimestampUTC}|${r.Action}|${r.RecordId}`;
    if (!Number.isFinite(at) || seen.has(id)) continue;
    seen.add(id);
    const email = String(r.UserEmail || '').toLowerCase();
    out.push({
      id, at, email, who: r.UserName || email.split('@')[0] || 'Unknown', action: String(r.Action || ''), tracker: trackerOf(r),
      record: r.RecordLabel || r.RecordId || '', fields: r.ChangedFields || '', failed: r.Result === 'FAILED',
      error: r.ErrorMessage || '', route: r.Route || '', group: r.CorrelationId || '', src: r,
      noise: NOISE.has(r.Action) && r.Result !== 'FAILED' || r.ChangedFields === '(no change)',
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** f: { from, to, user, tracker, action, result, q, noise } — empty value = no filter. */
export function filterEntries(list, f = {}) {
  const q = String(f.q || '').trim().toLowerCase();
  return list.filter(e =>
    (f.noise || !e.noise || (f.action && GROUP[f.action]?.has(e.action)))
    && (!f.from || e.at >= f.from) && (!f.to || e.at <= f.to)
    && (!f.user || e.email === f.user)
    && (!f.tracker || e.tracker === f.tracker)
    && (!f.action || GROUP[f.action]?.has(e.action))
    && (!f.result || (f.result === 'FAILED') === e.failed)
    && (!q || `${e.record} ${e.src.RecordId || ''} ${e.who} ${e.fields}`.toLowerCase().includes(q)));
}

/** Failed saves are counted under Failed only, never as created / updated / deleted. */
export function countEntries(list) {
  const n = (k) => list.filter(e => !e.failed && GROUP[k].has(e.action)).length;
  return { people: new Set(list.map(e => e.email).filter(Boolean)).size, created: n('created'), updated: n('updated'),
    deleted: n('deleted'), failed: list.filter(e => e.failed).length, logins: n('logins') };
}

/** Start / end (ms) of a preset or custom range, in the viewer's own day. */
export function rangeOf(preset, customFrom, customTo, now = new Date()) {
  const day = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (preset === 'custom') {
    const p = s => { const [y, m, d] = String(s || '').split('-').map(Number); return y && m && d ? new Date(y, m - 1, d) : null; };
    const a = p(customFrom), b = p(customTo);
    if (!a || !b || a > b) return null;
    return { from: a.getTime(), to: new Date(b.getFullYear(), b.getMonth(), b.getDate() + 1).getTime() - 1 };
  }
  const s = day(now); s.setDate(s.getDate() - (Number(preset) - 1));
  return { from: s.getTime(), to: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - 1 };
}
