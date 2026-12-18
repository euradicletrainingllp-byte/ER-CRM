/**
 * adminApi.js — generic CRUD for every table in "Admin Panel.xlsx"
 * through ONE Power Automate flow (FLOW_URLS.ADMIN_CRUD).
 *
 * Body sent: { action, table, keyColumn, keyValue, row }
 * Adding a new admin table = create the Excel Table + add it to ADMIN_TABLES.
 * No flow change needed. Row keys must match the Excel headers exactly.
 * Flow guide: project doc claude/flow-admin-crud-generic.md
 */
import FLOW_URLS from '../config/powerAutomate';
import { logEvent, normVal } from './auditLogger.js';
import { writeBlock } from './accessState.js';

/** Registry of admin tables: Excel table name + its unique key column. */
export const ADMIN_TABLES = {
  permissions:   { table: 'PermissionsTable',      key: 'Email' },
  departments:   { table: 'DepartmentTable',       key: 'DeptID' },     // DeptID, Department, Description, Head Email, Active
  deptMembers:   { table: 'DeptMemberTable',       key: 'MemberID' },   // MemberID, Email, Name, DeptID, Department, Is Primary, Added On (one row per user × department)
  features:      { table: 'FeatureFlagTable',      key: 'FeatureKey' },
  notifications: { table: 'NotificationRuleTable', key: 'RuleID' },
  settings:      { table: 'SettingsTable',         key: 'Key' },
  controls:      { table: 'UserControlTable',      key: 'Email' },
  announcements: { table: 'AnnouncementTable',     key: 'AnnouncementID' },
};

export const isAdminCrudReady = () => String(FLOW_URLS.ADMIN_CRUD || '').startsWith('http');

const cfg = t => {
  const c = typeof t === 'string' ? ADMIN_TABLES[t] : t;
  if (!c?.table) throw new Error(`Unknown admin table: ${t}`);
  return c;
};

const post = body => crudPost('ADMIN_CRUD', body);

// ── Activity log (19 Dec 2026): every create / update / delete made through crudPost ──
// PermissionsTable is skipped: PermissionsContext already logs each changed right.
// Silent = logged only; these saves never sent notification emails and still do not.
const AUDIT_FLOW = { ADMIN_CRUD: { Category: 'ADMIN', Module: 'permissions' }, OPS_V2_CRUD: { Category: 'CRUD', Module: 'ops' } };
const AUDIT_WRITE = { create: 'CREATE', update: 'UPDATE', delete: 'DELETE' };
const TABLE_LABEL = {
  DepartmentTable: 'Department', DeptMemberTable: 'Department member', StepTable: 'Step library', EngagementTable: 'Engagement',
  OpsTaskTable: 'Checklist task', ListTable: 'List value', TravelTable: 'Trip', UserControlTable: 'User control',
  FieldRuleTable: 'Field rule', NotificationRuleTable: 'Notification rule', SettingsTable: 'Setting',
  FeatureFlagTable: 'Feature flag', DropdownTable: 'Dropdown value', AnnouncementTable: 'Announcement',
};
const LABEL_COLS = ['Company', 'Client', 'Topic', 'Program', 'Traveller', 'Step', 'Department', 'Name', 'Email', 'List', 'Label', 'Feature Name', 'Tracker Name', 'Title', 'Value'];
const lastRows = new Map();              // `${flow}|${table}` → rows of the last read (gives the "before" values)
const plain = k => String(k).replace(/_x([0-9a-fA-F]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const same = (a, b) => normVal(a).toLowerCase() === normVal(b).toLowerCase();   // Excel TRUE = "true"

function auditCrud(flowKey, body, data, startedAt, error) {
  try {
    const scope = AUDIT_FLOW[flowKey];
    if (!scope || !body?.table) return;
    const cacheKey = `${flowKey}|${body.table}`;
    if (body.action === 'get') {
      const list = Array.isArray(data) ? data : data?.value;
      if (!error && Array.isArray(list)) lastRows.set(cacheKey, list.map(r => ({ ...r })));
      return;
    }
    const Action = AUDIT_WRITE[body.action];
    if (!Action || body.table === 'PermissionsTable') return;
    const rows = lastRows.get(cacheKey) || [];
    const row = body.row || {};
    const at = body.keyColumn ? rows.findIndex(r => String(r[body.keyColumn] ?? '').trim() === String(body.keyValue).trim()) : -1;
    const prev = at >= 0 ? rows[at] : null;
    const shown = Object.fromEntries(Object.entries({ ...prev, ...row }).map(([k, v]) => [plain(k), v]));
    const id = String(body.keyValue ?? Object.values(row)[0] ?? '');
    const names = [...new Set(LABEL_COLS.map(c => String(shown[c] ?? '').trim()).filter(Boolean))].slice(0, 2);
    const base = { ...scope, Action, RecordId: id, DurationMs: Math.round(performance.now() - startedAt),
      RecordLabel: [TABLE_LABEL[body.table] || body.table, id, ...names].filter(Boolean).join(' · ') };
    if (error) {
      logEvent({ ...base, Result: 'FAILED', ErrorMessage: String(error?.message || error).slice(0, 2000) }, { silent: true });
      return;
    }
    const OldValues = {}, NewValues = {};
    if (Action === 'DELETE') {
      for (const [k, v] of Object.entries(prev || {})) if (!k.startsWith('@odata') && k !== 'ItemInternalId' && normVal(v) !== '') OldValues[plain(k)] = v;
    } else {
      for (const [k, v] of Object.entries(row)) {
        if (prev ? same(prev[k], v) : normVal(v) === '') continue;
        NewValues[plain(k)] = v;
        if (prev) OldValues[plain(k)] = prev[k] ?? '';
      }
    }
    logEvent({ ...base, ChangedFields: Action === 'DELETE' ? '' : (Object.keys(NewValues).join(', ') || '(no change)'),
      OldValues: Object.keys(OldValues).length ? OldValues : '', NewValues: Object.keys(NewValues).length ? NewValues : '' }, { silent: true });
    if (Action === 'CREATE') lastRows.set(cacheKey, [...rows, { ...row }]);
    else if (prev && Action === 'UPDATE') Object.assign(prev, row);
    else if (prev) rows.splice(at, 1);
  } catch { /* logging must never break a save */ }
}

/** Generic-CRUD caller shared by every workbook flow that uses the
 *  { action, table, keyColumn, keyValue, row } contract. */
export async function crudPost(flowKey, body, timeoutMs, retries) {
  const blocked = writeBlock(body?.action);            // suspended account or maintenance mode
  if (blocked) throw new Error(blocked);
  const startedAt = performance.now();
  try {
    const data = await crudPostRaw(flowKey, body, timeoutMs, retries);
    auditCrud(flowKey, body, data, startedAt, null);
    return data;
  } catch (err) {
    auditCrud(flowKey, body, null, startedAt, err);
    throw err;
  }
}

async function crudPostRaw(flowKey, body, timeoutMs = 90_000, retries = 1) {
  const url = String(FLOW_URLS[flowKey] || '');
  if (!url.startsWith('http')) throw new Error(`FLOW_NOT_CONFIGURED:${flowKey}`);
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.status === 502 && attempt < retries) { await new Promise(r => setTimeout(r, 3000)); continue; }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`${flowKey}: ${body.action} on ${body.table} failed: ${res.status}${text ? ' — ' + text.slice(0, 200) : ''}`);
      }
      const text = await res.text();
      try { return text ? JSON.parse(text) : null; } catch { return text; }
    } catch (err) {
      clearTimeout(timer);
      if (attempt < retries && err.name === 'AbortError') { await new Promise(r => setTimeout(r, 3000)); continue; }
      if (err.name === 'AbortError') throw new Error(`Request timed out — ${flowKey} flow is taking too long`);
      throw err;
    }
  }
}

export const clean = r => {
  const o = {};
  for (const [k, v] of Object.entries(r || {})) if (!k.startsWith('@odata') && k !== 'ItemInternalId') o[k] = v;
  return o;
};

export async function adminList(t) {
  const { table } = cfg(t);
  const data = await post({ action: 'get', table });
  const list = Array.isArray(data) ? data : (data?.value || []);
  return list.map(clean);
}

export const adminCreate = (t, row) => post({ action: 'create', table: cfg(t).table, row });

export function adminUpdate(t, keyValue, row) {
  const { table, key } = cfg(t);
  return post({ action: 'update', table, keyColumn: key, keyValue: String(keyValue), row });
}

export function adminDelete(t, keyValue) {
  const { table, key } = cfg(t);
  return post({ action: 'delete', table, keyColumn: key, keyValue: String(keyValue) });
}

/** Run async jobs with limited parallelism (Excel connector dislikes bursts). */
export async function runLimited(jobs, limit = 3) {
  const out = []; let i = 0;
  const worker = async () => { while (i < jobs.length) { const n = i++; out[n] = await jobs[n](); } };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  return out;
}
