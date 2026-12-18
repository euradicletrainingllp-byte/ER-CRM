import { describe, it, expect, vi, beforeEach } from 'vitest';
import FLOW_URLS from '../src/config/powerAutomate.js';
import { trackerOf, toEntries, filterEntries, countEntries, changesOf, rangeOf } from '../src/services/activityLog.js';
import { crudPost } from '../src/services/adminApi.js';
import { flush, onAuditEvent } from '../src/services/auditLogger.js';

const T = '2026-12-18T10:00:00.000Z';
const row = (o, i = 0) => ({ LogId: `l${i}`, TimestampUTC: T, UserEmail: 'A@x.com', UserName: 'A', Category: 'CRUD', Action: 'UPDATE', Module: 'bd', Result: 'SUCCESS', ChangedFields: 'Status', ...o });

describe('activity log view', () => {
  it('splits shared stores by page', () => {
    expect(trackerOf({ Module: 'engagement', Route: '/finance' })).toBe('finance');
    expect(trackerOf({ Module: 'engagement', Route: '/engagement' })).toBe('engagement');
    expect(trackerOf({ Module: 'solution', Route: '/bd-tracker' })).toBe('bd');
    expect(trackerOf({ Module: 'permissions', Route: '/admin' })).toBe('admin');
  });
  it('filters, hides noise, dedupes and counts', () => {
    const e = toEntries([row({}, 1), row({}, 1), row({ Action: 'CREATE', Module: 'leads', UserEmail: 'b@x.com' }, 2),
      row({ Action: 'READ' }, 3), row({ Action: 'DELETE', Result: 'FAILED' }, 4), row({ ChangedFields: '(no change)' }, 5)]);
    expect(e).toHaveLength(5);
    expect(filterEntries(e, {})).toHaveLength(3);
    expect(filterEntries(e, { noise: true })).toHaveLength(5);
    expect(filterEntries(e, { user: 'b@x.com', tracker: 'leads', action: 'created' })).toHaveLength(1);
    expect(filterEntries(e, { result: 'FAILED' })).toHaveLength(1);
    expect(countEntries(filterEntries(e, {}))).toEqual({ people: 2, created: 1, updated: 1, deleted: 0, failed: 1, logins: 0 });
  });
  it('reads old → new, and keeps text that was cut', () => {
    expect(changesOf({ OldValues: '{"Status":"Open"}', NewValues: '{"Status":"Won"}' }).fields).toEqual([{ field: 'Status', old: 'Open', now: 'Won' }]);
    expect(changesOf({ OldValues: '', NewValues: '{"a":"b…' }).raw).toContain('{"a"');
  });
  it('builds date ranges', () => {
    const now = new Date(2026, 11, 19, 3);
    expect(new Date(rangeOf('7', '', '', now).from).getDate()).toBe(13);
    expect(rangeOf('custom', '2026-12-05', '2026-12-01')).toBe(null);
  });
});

describe('crudPost writes to the log', () => {
  let sent, heard;
  beforeEach(() => {
    sent = []; heard = [];
    const store = {};
    global.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } };
    FLOW_URLS.AUDIT_LOG = 'https://example.test/log'; FLOW_URLS.ADMIN_CRUD = 'https://example.test/admin'; FLOW_URLS.OPS_V2_CRUD = 'https://example.test/ops';
    global.fetch = vi.fn(async (url, opt) => {
      const b = JSON.parse(opt.body);
      if (url.endsWith('/log')) { sent.push(...(b.events || [])); return { ok: true, status: 202, text: async () => '', json: async () => ({}) }; }
      if (b.keyValue === 'BAD') return { ok: false, status: 400, text: async () => 'no' };
      const t = b.action === 'get' ? JSON.stringify([{ TaskID: 'T-1', Step: 'Book venue', Status: 'Open', Done: 'True', 'EG_x002e_ID': '5' }]) : '{"ok":true}';
      return { ok: true, status: 200, text: async () => t };
    });
  });
  it('logs only changed fields with before values, without notifying listeners', async () => {
    const off = onAuditEvent(e => heard.push(e));
    await crudPost('OPS_V2_CRUD', { action: 'get', table: 'OpsTaskTable' });
    await crudPost('OPS_V2_CRUD', { action: 'update', table: 'OpsTaskTable', keyColumn: 'TaskID', keyValue: 'T-1', row: { Status: 'Done', Done: 'true', 'EG_x002e_ID': '6' } });
    await expect(crudPost('OPS_V2_CRUD', { action: 'update', table: 'OpsTaskTable', keyColumn: 'TaskID', keyValue: 'BAD', row: {} })).rejects.toThrow();
    await crudPost('ADMIN_CRUD', { action: 'create', table: 'DepartmentTable', row: { DeptID: 'DEP-09', Department: 'Legal' } });
    await crudPost('ADMIN_CRUD', { action: 'create', table: 'PermissionsTable', row: { Email: 'z@x.com' } });
    await flush(); off();
    expect(heard).toHaveLength(0);
    expect(sent).toHaveLength(3);
    expect(sent[0]).toMatchObject({ Module: 'ops', Category: 'CRUD', Action: 'UPDATE', RecordId: 'T-1', ChangedFields: 'Status, EG.ID', OldValues: '{"Status":"Open","EG.ID":"5"}' });
    expect(sent[1]).toMatchObject({ Result: 'FAILED', RecordId: 'BAD' });
    expect(sent[2]).toMatchObject({ Category: 'ADMIN', Module: 'permissions', RecordId: 'DEP-09', RecordLabel: 'Department · DEP-09 · Legal' });
  });
});
