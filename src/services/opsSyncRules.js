/**
 * opsSyncRules.js — which tracker answers which Ops Checklist step (pure functions, no I/O).
 *
 * A rule returns:
 *   { state: 'done' | 'open' | 'na', source, on?: ISO date, why, noDate?: 'today', soft?: true }
 *   null       the tracker has no record for this program → the step stays manual
 *   undefined  the tracker could not be read → keep whatever the step shows now
 * soft = open, but Operations may still tick it (Payment follow-up: a follow-up can be done before the payment comes).
 *
 * Ownership: OpsTaskTable "Filled From" = tracker that filled the step · "Override Reason" = set manually, not synced.
 * Reopening, NA, locking and override need both columns (hasCols). Without them steps are only filled.
 */
import { toISO, resolveStep } from './opsV2Engine.js';

const s = v => String(v ?? '').trim();
const norm = v => s(v).replace(/\s+/g, ' ').toLowerCase();
const has = (v, list) => list.includes(norm(v));
const latest = list => list.map(toISO).filter(Boolean).sort().pop() || '';
const earliest = list => list.map(toISO).filter(Boolean).sort()[0] || '';

export const SOURCE = { ec: 'Engagement Calendar', finance: 'Finance Tracker', po: 'PO Tracker', travel: 'Travel Desk', cdt: 'Content Dev Tracker', vendor: 'Vendor Services', clients: 'Client Directory' };
/** Where the tag on a step leads. Travel Desk is a tab of the Ops page. */
export const SOURCE_ROUTE = { [SOURCE.ec]: '/engagement', [SOURCE.finance]: '/finance', [SOURCE.po]: '/po', [SOURCE.cdt]: '/content-dev', [SOURCE.vendor]: '/vendors' };

const PO_OK = ['received', 'under contract', 'sow', 'under sow', 'email confirmation', 'email', 'complimentary'];
const PAID = ['paid', 'received'];
const INVOICED = [...PAID, 'invoice raised', 'partly received', 'partially received'];
const NO_INVOICE = ['na', 'n/a', 'pro bono', 'complimentary'];   // never invoiced → Operations decides
const LIVE = ['scheduled', 'delivered', 're-schedule', 'rescheduled'];
const BOOKED = ['Booked', 'Shared', 'Completed'];
const SHARED = ['Shared', 'Completed'];

const done = (source, why, on = '', extra = {}) => ({ state: 'done', source, why, on: toISO(on), ...extra });
const open = (source, why, extra = {}) => ({ state: 'open', source, why, ...extra });

const travelRule = (statuses, dateCol, word) => ({ trips, failed }) => {
  if (failed.travel) return undefined;
  const active = trips.filter(t => s(t['Booking Status']) !== 'Cancelled');
  if (!active.length) return null;
  const ready = active.filter(t => statuses.includes(s(t['Booking Status'])));
  return ready.length === active.length ? done(SOURCE.travel, `${active.length} trip(s) ${word}`, latest(active.map(t => t[dateCol])))
    : open(SOURCE.travel, `${ready.length} of ${active.length} trip(s) ${word}`);
};
const contentRule = (requiredKey, label) => ({ cdt, failed, today }) => {
  if (failed.cdt) return undefined;
  if (!cdt) return null;
  if (norm(cdt[requiredKey]) === 'no') return { state: 'na', source: SOURCE.cdt, why: `${label} Required = No` };
  const on = toISO(cdt.completionDate);
  return on && on <= today ? done(SOURCE.cdt, `completed ${on}`, on) : open(SOURCE.cdt, 'no Completion Date yet');
};
/** Vendor Services rows raised from one checklist step. */
export function servicesForStep(task, vendors = []) {
  const ids = s(task?.['Vendor Service IDs']).split(/[;,]/).map(x => x.trim()).filter(Boolean);
  return vendors.filter(v => (s(v.opsTaskId) && s(v.opsTaskId) === s(task.TaskID)) || ids.includes(s(v.serviceId))
    || (s(v.engagementKey) === s(task['EC Index']) && s(v.description).startsWith(`${s(task.Step)} — `)));   // no link columns in Excel yet
}
/** Steps bought from a vendor (travel and stay go through trips). */
export const isVendorStep = step => !!s(step?.vendorCategory) && !['Travel', 'Stay'].includes(s(step.vendorCategory));
const vendorRule = statuses => ({ task, vendors, failed }) => {
  if (failed.vendors) return undefined;
  const mine = servicesForStep(task, vendors);
  if (!mine.length || !mine.some(v => s(v.serviceStatus))) return null;
  const ready = mine.filter(v => statuses.includes(s(v.serviceStatus)));
  const last = statuses[0];
  return ready.length === mine.length ? done(SOURCE.vendor, `${mine.map(v => v.serviceId).join(', ')} ${last}`, '', { noDate: 'today' })
    : open(SOURCE.vendor, `${ready.length} of ${mine.length} service(s) ${last}`);
};
const paid = soft => ({ ec }) => {
  if (has(ec.payment, NO_INVOICE)) return null;
  return has(ec.payment, PAID) ? done(SOURCE.finance, `payment ${s(ec.payment)}`, ec.receivedDate)
    : open(SOURCE.finance, `payment ${s(ec.payment) || 'not recorded'}`, soft ? { soft: true } : {});
};

/** Step Library StepID → rule. Every other step is manual. */
export const STEP_RULES = {
  'OPS-001': ({ ec }) => (norm(ec.status).startsWith('cancel') ? null
    : has(ec.status, LIVE) ? done(SOURCE.ec, `status ${s(ec.status)}`) : open(SOURCE.ec, `status ${s(ec.status) || 'blank'}`)),
  'OPS-002': ({ ec, pos, failed }) => {
    if (failed.po) return undefined;
    const linked = pos.filter(p => s(p.poNumber) || toISO(p.receivedDate));
    if (linked.length) return done(SOURCE.po, `PO ${linked.map(p => s(p.poNumber) || s(p.poId)).join(', ')}`, earliest(linked.map(p => p.receivedDate)));
    return has(ec.poStatus, PO_OK) ? done(SOURCE.ec, `PO status ${s(ec.poStatus)}`) : open(SOURCE.ec, `PO status ${s(ec.poStatus) || 'blank'}`);
  },
  'OPS-006': travelRule(BOOKED, 'Booked On', 'booked'),
  'OPS-007': travelRule(BOOKED, 'Booked On', 'booked'),
  'OPS-008': travelRule(SHARED, 'Shared With Traveller On', 'shared'),
  'OPS-009': ({ cdt, failed }) => {
    if (failed.cdt) return undefined;
    const items = cdt?.preWorkItems || [];
    if (!items.length) return null;
    const ready = items.filter(x => toISO(x.done));
    return ready.length === items.length ? done(SOURCE.cdt, `${items.length} pre-work item(s) done`, latest(items.map(x => x.done)))
      : open(SOURCE.cdt, `${ready.length} of ${items.length} pre-work item(s) done`);
  },
  'OPS-014': contentRule('evRequired', 'EV'),
  'OPS-015': contentRule('pmRequired', 'PM'),
  'OPS-018': vendorRule(['Confirmed', 'Delivered']),
  'OPS-019': vendorRule(['Delivered']),
  'OPS-020': vendorRule(['Delivered']),
  'OPS-030': ({ ec }) => {
    const on = toISO(ec.invoice);
    if (on || has(ec.payment, INVOICED)) return done(SOURCE.finance, on ? `invoice date ${on}` : `payment ${s(ec.payment)}`, on);
    return has(ec.payment, NO_INVOICE) ? null : open(SOURCE.finance, 'invoice not raised');
  },
  'OPS-031': paid(true),
  'OPS-032': paid(false),
};

/** What the trackers say about one task row (undefined also when the step has no rule). */
export function resultFor(task, { ec, src = {}, stepsById = {}, today }) {
  if (s(task['Custom Step']) === 'Yes') return undefined;
  const rule = STEP_RULES[resolveStep(task, stepsById)?.id];
  if (!rule) return undefined;
  const k = s(task['EC Index']) || s(ec.engagementKey);
  return rule({ ec, task, today, failed: src.failed || {}, pos: src.posBy?.[k] || [], cdt: src.cdtBy?.[k] || null, vendors: src.vendors || [], trips: src.tripsBy?.[k] || [] });
}

const isNA = t => s(t.Applicable) === 'NA' || s(t.Status) === 'NA';
const byOldSync = t => /Auto-filled from EC/.test(s(t.Comments));   // filled before "Filled From" existed

/** Changes one task needs to match its tracker, or null. Entries made by Operations are never changed. */
export function syncPatch(t, res, { today, createdOn = '', hasCols = false } = {}) {
  if (!res || s(t['Override Reason'])) return null;
  const filled = s(t['Filled From']); const isDone = s(t.Status) === 'Done' && !isNA(t);
  const tag = hasCols && filled !== res.source ? { 'Filled From': res.source } : {};
  const some = p => (Object.keys(p).length ? p : null);

  if (res.state === 'done') {
    if (isNA(t) && !filled) return null;
    let on = toISO(res.on);
    if (on && today && on > today) on = today;
    const cur = toISO(t['Completed On']);
    if (isDone) {
      if (!filled && !byOldSync(t) && on && cur && on !== cur) return null;    // Operations recorded another date
      const date = on || cur || toISO(createdOn) || today;
      return some({ ...(date !== cur ? { 'Completed On': date } : {}), ...tag });
    }
    const p = { Status: 'Done', 'Completed On': on || (res.noDate === 'today' ? today : toISO(createdOn) || today), ...tag };
    if (isNA(t)) p.Applicable = 'Yes';
    if (!hasCols) { const note = `Auto-filled from ${res.source} (${res.why})`; p.Comments = s(t.Comments) ? `${s(t.Comments)} · ${note}` : note; }
    return p;
  }
  if (!hasCols) return null;
  if (res.state === 'na') return isNA(t) || (isDone && !filled) ? null : { Applicable: 'NA', Status: 'NA', 'Completed On': '', 'Filled From': res.source };
  return filled && (isDone || isNA(t)) ? { Applicable: 'Yes', Status: 'Not Started', 'Completed On': '', 'Filled From': '' } : null;   // tracker went back → reopen
}

/** "Resume sync" / "Follow": the tracker's answer replaces the manual one. */
export function followPatch(t, res, opts) {
  const base = { 'Override Reason': '', 'Filled From': res.source };
  return { ...base, ...(syncPatch({ ...t, ...base }, res, { ...opts, hasCols: true }) || (res.state === 'open' ? { 'Filled From': '' } : {})) };
}

/**
 * How a step is shown: { source, kind, why, override }
 *   'locked'  follows the tracker (Done / NA read-only; while open, only the tracker can complete it)
 *   'manual'  a tracker covers it, but Operations' own entry is kept · 'override' set manually with a reason · '' plain manual step
 */
export function stepLink(row, res, hasCols) {
  const filled = s(row['Filled From']); const override = s(row['Override Reason']);
  const out = { source: res?.source || filled, why: res?.why || '', override, res };
  if (override) return { ...out, kind: 'override' };
  if (res === null || (!res && !filled)) return { ...out, kind: '' };
  const settled = s(row.Status) === 'Done' || isNA(row);
  if (filled) return { ...out, kind: hasCols ? 'locked' : 'manual' };
  if (res.soft) return { ...out, kind: '' };
  return { ...out, kind: hasCols && !settled ? 'locked' : 'manual' };
}
export const hasSyncCols = rows => (rows || []).some(r => 'Filled From' in r && 'Override Reason' in r);
