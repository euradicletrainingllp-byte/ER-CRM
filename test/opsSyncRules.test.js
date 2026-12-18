import { it, expect } from 'vitest';
import { resultFor, syncPatch, followPatch, stepLink, hasSyncCols, servicesForStep, isVendorStep } from '../src/services/opsSyncRules';
import { planEcSync, engPatchFromEc, autoFillNewTasks } from '../src/services/opsEcSync';
import { resolveStep, buildTimeline } from '../src/services/opsV2Engine';

const today = '2026-12-19';
const lib = Object.fromEntries([['OPS-001', 'Engagement confirmed & checklist opened', 10], ['OPS-002', 'Contract / PO confirmation', 20], ['OPS-003', 'Client SPOC & program brief', 30],
  ['OPS-020', 'Program book / novel ordered', 200], ['OPS-030', 'Invoice raised', 300], ['OPS-032', 'Payment received', 320]]
  .map(([id, step, seq]) => [id, { id, step, seq, anchor: seq >= 300 ? 'End' : 'Start' }]));
const ec = (x = {}) => ({ engagementKey: '10', company: 'Ford', topic: 'T', startDate: '2026-12-10', endDate: '2026-12-11', status: 'Scheduled', poStatus: 'Received', payment: '', ...x });
const task = (StepID, x = {}) => ({ TaskID: 'T-1', 'EC Index': '10', StepID, Status: 'Not Started', Applicable: 'Yes', 'Filled From': '', 'Override Reason': '', ...x });
const res = (StepID, src = {}, e = {}, t = {}) => resultFor(task(StepID, t), { ec: ec(e), src, today });
const opts = { today, createdOn: '2026-12-01', hasCols: true };

it('old checklists (StepID = Seq) match the library by step name', () => {
  expect(resolveStep({ StepID: 'OPS-030', Seq: 30, Step: 'Client SPOC & program brief' }, lib).id).toBe('OPS-003');
  expect(resolveStep({ StepID: 'OPS-300', Seq: '300', Step: 'Invoice raised' }, lib).id).toBe('OPS-030');
  expect(resolveStep({ StepID: 'OPS-020', Seq: 20, Step: 'Contract / PO confirmation' }, lib).id).toBe('OPS-002');
  expect(resolveStep({ StepID: 'OPS-030', Seq: 300, Step: 'renamed' }, lib).id).toBe('OPS-030');
  const r = (StepID, Seq, Step) => resultFor(task(StepID, { Seq, Step }), { ec: ec({ invoice: '2026-12-12' }), stepsById: lib, today });
  expect(r('OPS-030', 30, 'Client SPOC & program brief')).toBeUndefined();     // an invoice never ticks the SPOC step again
  expect(r('OPS-300', 300, 'Invoice raised').state).toBe('done');
  const [a] = buildTimeline([{ StepID: 'OPS-300', Seq: 300, Step: 'Invoice raised', 'TAT (days)': '+1', Status: 'Not Started' }], { 'Start Date': '2026-12-10', 'End Date': '2026-12-11' }, lib, today);
  expect(a.due).toBe('2026-12-12');                                             // from End Date
});

it('contract: PO date first, then EC status; unreadable PO Tracker decides nothing', () => {
  const posBy = { 10: [{ poId: 'PO-001', poNumber: '77', receivedDate: '2026-11-30' }] };
  expect(res('OPS-002', { posBy }, { poStatus: 'Pending' })).toMatchObject({ state: 'done', source: 'PO Tracker', on: '2026-11-30' });
  expect(res('OPS-002')).toMatchObject({ state: 'done', source: 'Engagement Calendar' });
  expect(res('OPS-002', {}, { poStatus: 'Pending' }).state).toBe('open');
  expect(res('OPS-002', { failed: { po: 'x' } })).toBeUndefined();
});

it('travel, content, pre-work and vendor rules', () => {
  const trip = (st, x) => ({ 'Booking Status': st, 'Booked On': '2026-12-02', ...x });
  expect(res('OPS-006', { tripsBy: { 10: [trip('Booked'), trip('Shared', { 'Booked On': '2026-12-05' }), trip('Cancelled')] } })).toMatchObject({ state: 'done', on: '2026-12-05' });
  expect(res('OPS-008', { tripsBy: { 10: [trip('Booked')] } }).state).toBe('open');
  expect(res('OPS-006')).toBeNull();
  const cdt = x => ({ cdtBy: { 10: x } });
  expect(res('OPS-014', cdt({ evRequired: 'No', pmRequired: 'Yes' })).state).toBe('na');
  expect(res('OPS-015', cdt({ pmRequired: 'Yes', completionDate: '2026-12-08' }))).toMatchObject({ state: 'done', on: '2026-12-08' });
  expect(res('OPS-015', cdt({ pmRequired: 'Yes', completionDate: '2027-01-08' })).state).toBe('open');
  expect(res('OPS-014')).toBeNull();
  expect(res('OPS-009', cdt({ preWorkItems: [{ done: '2026-12-01' }, { done: '' }] })).state).toBe('open');
  expect(res('OPS-009', cdt({ preWorkItems: [] }))).toBeNull();
  const v = serviceStatus => ({ vendors: [{ serviceId: 'VS-1', opsTaskId: 'T-1', serviceStatus }] });
  expect(res('OPS-018', v('Confirmed')).state).toBe('done');
  expect(res('OPS-019', v('Confirmed')).state).toBe('open');
  expect(res('OPS-019', v(''))).toBeNull();
});

it('finance: payment follow-up can still be ticked by hand; NA / Pro Bono stay manual', () => {
  expect(res('OPS-031')).toMatchObject({ state: 'open', soft: true });
  expect(stepLink(task('OPS-031'), res('OPS-031'), true).kind).toBe('');
  expect(res('OPS-030', {}, { payment: 'Pro Bono' })).toBeNull();
  expect(res('OPS-032', {}, { payment: 'Received', receivedDate: '2026-12-15' })).toMatchObject({ state: 'done', on: '2026-12-15' });
});

it('fills, follows a date change and reopens only what the sync filled', () => {
  const d = { state: 'done', source: 'Finance Tracker', on: '2026-12-12', why: '' }; const o = { state: 'open', source: 'Finance Tracker', why: '' };
  expect(syncPatch(task('OPS-030'), d, opts)).toEqual({ Status: 'Done', 'Completed On': '2026-12-12', 'Filled From': 'Finance Tracker' });
  const filled = task('OPS-030', { Status: 'Done', 'Completed On': '2026-12-12', 'Filled From': 'Finance Tracker' });
  expect(syncPatch(filled, d, opts)).toBeNull();
  expect(syncPatch(filled, { ...d, on: '2026-12-14' }, opts)).toEqual({ 'Completed On': '2026-12-14' });
  expect(syncPatch(filled, o, opts)).toMatchObject({ Status: 'Not Started', 'Completed On': '', 'Filled From': '' });
  expect(syncPatch(filled, undefined, opts)).toBeNull();                        // tracker unreadable
  const manual = task('OPS-030', { Status: 'Done', 'Completed On': '2026-12-01' });
  expect(syncPatch(manual, o, opts)).toBeNull();
  expect(syncPatch(manual, d, opts)).toBeNull();                                // other date typed by Operations
  expect(syncPatch(task('OPS-030', { Status: 'NA', Applicable: 'NA' }), d, opts)).toBeNull();
});

it('a tracker without its own date never moves a recorded date', () => {
  const d = { state: 'done', source: 'Vendor Services', on: '', noDate: 'today', why: '' };
  expect(syncPatch(task('OPS-019'), d, opts)['Completed On']).toBe(today);
  expect(syncPatch(task('OPS-019', { Status: 'Done', 'Completed On': '2026-12-05', 'Filled From': 'Vendor Services' }), d, opts)).toBeNull();
});

it('override stops the sync until it is resumed', () => {
  const d = { state: 'done', source: 'PO Tracker', on: '2026-12-02', why: '' };
  const t = task('OPS-002', { 'Override Reason': 'verbal approval' });
  expect(syncPatch(t, d, opts)).toBeNull();
  expect(stepLink(t, d, true).kind).toBe('override');
  expect(followPatch(t, d, opts)).toMatchObject({ 'Override Reason': '', Status: 'Done', 'Completed On': '2026-12-02', 'Filled From': 'PO Tracker' });
  expect(followPatch({ ...t, Status: 'Done' }, { state: 'open', source: 'PO Tracker' }, opts)).toMatchObject({ Status: 'Not Started', 'Filled From': '', 'Override Reason': '' });
});

it('without the two Excel columns steps are only filled, never reopened, set NA or locked', () => {
  const o = { ...opts, hasCols: false };
  const p = syncPatch(task('OPS-030'), { state: 'done', source: 'Finance Tracker', on: '2026-12-12', why: 'x' }, o);
  expect(p['Filled From']).toBeUndefined(); expect(p.Comments).toContain('Finance Tracker');
  expect(syncPatch(task('OPS-014'), { state: 'na', source: 'c' }, o)).toBeNull();
  expect(syncPatch(task('OPS-030', { Status: 'Done' }), { state: 'open', source: 'c' }, o)).toBeNull();
  expect(stepLink(task('OPS-030'), { state: 'open', source: 'c' }, false).kind).toBe('manual');
  expect(hasSyncCols([{ TaskID: 'T-1' }])).toBe(false);
});

it('plan for one engagement only; SPOC and participants', () => {
  const eng = k => ({ 'EC Index': k, Company: 'Ford', Topic: 'T', 'Start Date': '2026-12-10', 'End Date': '2026-12-11', 'Checklist Created On': '2026-12-01' });
  const plan = planEcSync({ engagements: [eng('10'), eng('11')], tasks: [task('OPS-001')], ecRows: [ec(), ec({ engagementKey: '11' })], today, hasCols: true, keys: ['10'],
    src: { posBy: { 10: [{ spoc: 'Asha' }] } } });
  expect(plan.checked).toEqual(['10']);
  expect(plan.programs[0].patch['Client SPOC']).toBe('Asha');
  expect(plan.results['T-1'].state).toBe('done');
  expect(engPatchFromEc({ ...eng('10'), 'Client SPOC': 'Ravi', 'No of Participants': 20 }, ec({ pax: 0 }), { dirSpoc: 'Asha' }).patch).not.toHaveProperty('Client SPOC');
  expect(engPatchFromEc({ ...eng('10'), 'No of Participants': 20 }, ec({ pax: 24 })).patch['No of Participants']).toBe(24);
});

it('a new checklist opens with known steps filled', () => {
  const [a, b] = autoFillNewTasks([task('OPS-001'), task('OPS-015', { TaskID: 'T-2' })], ec(), '2026-12-19', { src: { cdtBy: { 10: { pmRequired: 'No' } } }, hasCols: true });
  expect(a.Status).toBe('Done'); expect(b.Status).toBe('NA');
});

it('finds the vendor services of a step by task, ID list or description', () => {
  const t = task('OPS-018', { Step: 'Printing order', 'Vendor Service IDs': 'VS-2' });
  const v = [{ serviceId: 'VS-1', opsTaskId: 'T-1' }, { serviceId: 'VS-2' }, { serviceId: 'VS-3', engagementKey: '10', description: 'Printing order — 30 kits' }, { serviceId: 'VS-4', engagementKey: '11', description: 'Printing order — x' }];
  expect(servicesForStep(t, v).map(x => x.serviceId)).toEqual(['VS-1', 'VS-2', 'VS-3']);
  expect([isVendorStep({ vendorCategory: 'Courier / logistics' }), isVendorStep({ vendorCategory: 'Travel' }), isVendorStep(undefined)]).toEqual([true, false, false]);
});
