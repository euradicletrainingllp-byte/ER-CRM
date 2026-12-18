import { describe, it, expect, beforeEach, vi } from 'vitest';
const store = {};
global.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } };
const A = await import('../src/services/accessState.js');
const L = await import('../src/services/liveSettings.js');
const { RULES } = await import('../src/services/controlTower.js');
const M = await import('../src/services/money.js');
const { recipientsFor, setNotifyDirectory } = await import('../src/services/notifier.js');
const { crudPost } = await import('../src/services/adminApi.js');
const admin = 'revanth.ram@euradicle.com';
const flag = (k, on, allowed = '') => ({ FeatureKey: k, Enabled: on, 'Allowed Emails': allowed, Message: 'Back soon' });
beforeEach(() => { A.setAccessUser(''); A.setAccess({ controls: [], settings: [], features: [], notifications: [], announcements: [], departments: null }); });

describe('admin controls', () => {
  it('status: suspended, expired (end date inclusive), admin and unknown people stay active', () => {
    const st = r => A.statusOf('a@x.com', r, '2026-12-19');
    expect(st({ Status: 'Suspended' })).toBe('suspended');
    expect(st({ Status: 'Active', 'Access Expires On': '2026-12-18' })).toBe('expired');
    expect(st({ Status: 'Active', 'Access Expires On': '2026-12-19T00:00:00.000Z' })).toBe('active');
    expect(A.statusOf(admin, { Status: 'Suspended' })).toBe('active');
    expect(A.statusOf('new@x.com')).toBe('active');
  });
  it('maintenance blocks saves for everyone but the admin and allowed people', async () => {
    A.setAccess({ features: [flag('maintenance-mode', 'True', 'ok@x.com')] });
    A.setAccessUser('a@x.com');
    expect(A.writeBlock('get')).toBe('');
    expect(A.writeBlock('update')).toContain('Back soon');
    global.fetch = vi.fn();
    await expect(crudPost('OPS_V2_CRUD', { action: 'update', table: 'OpsTaskTable' })).rejects.toThrow('Back soon');
    expect(global.fetch).not.toHaveBeenCalled();
    A.setAccessUser('ok@x.com'); expect(A.writeBlock('update')).toBe('');
    A.setAccessUser(admin); expect(A.writeBlock('delete')).toBe('');
  });
  it('export right: person, switch and limit', () => {
    expect(A.mayExport('a@x.com')).toBe(true);
    A.setAccess({ controls: [{ Email: 'a@x.com', 'Can Export': 'False' }] });
    expect(A.mayExport('a@x.com')).toBe(false); expect(A.mayExport('b@x.com')).toBe(true);
    A.setAccess({ features: [flag('excel-export', true, 'c@x.com')] }); expect(A.mayExport('b@x.com')).toBe(false);
  });
  it('settings apply and fall back when invalid', () => {
    A.setAccess({ settings: [{ Key: 'noContactDays', Value: '45' }, { Key: 'noReplyDays', Value: 'abc' }, { Key: 'gstRate', Value: '0.12' }] });
    expect(RULES.noContactDays).toBe(45); expect(RULES.noReplyDays).toBe(30);
    expect(M.gstOf({ price: 1000 })).toBe(120);
    A.setAccess({ settings: [] }); expect(RULES.noContactDays).toBe(60); expect(M.gstOf({ price: 1000 })).toBe(180);
    expect(L.readSetting('gstRate', '18')).toBe(null);
  });
  it('notification recipients follow the rule and skip paused people', () => {
    setNotifyDirectory({ 'a@x.com': { crud: { bd: { read: true } } }, 'b@x.com': { crud: { bd: { read: true } } } });
    expect(recipientsFor('bd', 'a@x.com').sort()).toEqual(['a@x.com', 'b@x.com', admin]);
    const rule = o => A.setAccess({ notifications: [{ Tracker: 'bd', Active: true, 'On Create': true, 'Recipient Mode': 'Viewers', 'Include Actor': false, ...o }] });
    rule({ 'Extra Recipients': 'c@x.com', 'Excluded Recipients': admin });
    expect(recipientsFor('bd', 'a@x.com').sort()).toEqual(['b@x.com', 'c@x.com']);
    rule({ 'Recipient Mode': 'Only listed', 'Extra Recipients': 'c@x.com; b@x.com' });
    A.setAccess({ controls: [{ Email: 'b@x.com', Status: 'Suspended' }] });
    expect(recipientsFor('bd', 'a@x.com')).toEqual(['c@x.com']);
    rule({ 'Recipient Mode': 'Department head' });
    A.setAccess({ departments: { departments: [{ id: 'D1', head: 'h@x.com', active: true }], members: [{ email: 'a@x.com', deptId: 'D1', primary: true }] } });
    expect(recipientsFor('bd', 'a@x.com')).toEqual(['h@x.com']);
    expect(A.notifyRule('bd').actions).toEqual(['CREATE']);
  });
  it('announcements: dates and audience', () => {
    const a = o => ({ AnnouncementID: 'AN-1', Title: 'T', Active: 'True', 'Audience Type': 'Everyone', ...o });
    A.setAccess({ announcements: [a(), a({ Active: false }), a({ 'Show From': '2026-12-20' }), a({ 'Show Until': '2026-12-18' }), a({ 'Audience Type': 'User', 'Audience Value': 'b@x.com' })] });
    expect(A.announcementsFor('a@x.com', '2026-12-19')).toHaveLength(1);
    expect(A.announcementsFor('b@x.com', '2026-12-19')).toHaveLength(2);
  });
});
