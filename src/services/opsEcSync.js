/**
 * opsEcSync.js — Engagement Calendar (EC) → Ops Checklist v2 sync rules (pure functions, no I/O).
 *
 * 1. Link check   — a checklist (EngagementTable) is linked to its EC row by EC Index. The link is trusted
 *                   only when the EC row is the same program (same company and same start date or topic).
 *                   Otherwise it is reported with a suggested EC Index and NOT synced.
 * 2. Program data — Company, EG.ID, dates, Topic, Sector, Service Type, Offering, Location, Days,
 *                   Consultants, EC Status, Contract Type / Status are copied from the EC when they differ.
 * 3. Status       — EC Cancelled → Checklist "Closed"; EC Delivered → "Delivered" (from Not Started / In Preparation).
 * 4. Steps        — every step with a rule in opsSyncRules.js follows its tracker (EC, Finance, PO, Travel Desk,
 *                   Content Dev, Vendor Services). Completed On = the tracker's date, else Checklist Created On.
 *                   Facilitator calendar block (OPS-004) and Feedback report (OPS-026) stay manual.
 * 5. Client SPOC  — PO Tracker, else the Client Directory primary contact (blank cells only). Participants from the EC.
 */
import { toISO } from './opsV2Engine.js';
import { resultFor, syncPatch } from './opsSyncRules.js';

const s = v => String(v ?? '').trim();
const norm = v => s(v).replace(/\s+/g, ' ').toLowerCase();
const num = v => { const n = Number(String(v ?? '').replace(/[^\d.-]/g, '')); return Number.isFinite(n) ? n : 0; };
const has = (v, list) => list.includes(norm(v));

// EC data error guard: some EC rows hold a status word in a Consultant column ("Delivered") — never copy it.
const NOT_A_PERSON = ['delivered', 'scheduled', 'cancelled', 'tentative', 'postponed', 're-schedule', 'na', 'n/a', '-', '0'];
const person = v => (NOT_A_PERSON.includes(norm(v)) ? '' : s(v));

/** EngagementTable column ← EC value. */
export const EC_FIELDS = [
  ['EG.ID', ec => (/^EG\.ID \d+$/.test(s(ec.egId)) ? '' : s(ec.egId))],   // skip the list-position fallback
  ['Company', ec => s(ec.company)],
  ['Start Date', ec => toISO(ec.startDate)],
  ['End Date', ec => toISO(ec.endDate) || toISO(ec.startDate)],
  ['Topic', ec => s(ec.topic)],
  ['Sector', ec => s(ec.sector)],
  ['Service Type', ec => s(ec.serviceType)],
  ['Offering', ec => s(ec.offering)],
  ['Location', ec => s(ec.locationRaw || ec.location)],
  ['Days', ec => (num(ec.day) ? String(num(ec.day)) : '')],
  ['Consultant 1', ec => person(ec.consultant1)],
  ['Consultant 2', ec => person(ec.consultant2)],
  ['Consultant 3', ec => person(ec.consultant3)],
  ['EC Status', ec => s(ec.status)],
  ['Contract Type', ec => s(ec.contract)],
  ['Contract Status', ec => s(ec.poStatus)],
];
const same = (field, a, b) => (field === 'Days' ? num(a) === num(b)
  : /Date$/.test(field) ? toISO(a) === toISO(b) : norm(a) === norm(b));

/** Same program? company must match; then start date or topic. */
export function sameProgram(eng, ec) {
  if (!ec || norm(eng?.Company) !== norm(ec.company)) return false;
  return toISO(eng['Start Date']) === toISO(ec.startDate) || norm(eng.Topic) === norm(ec.topic);
}

/** EC row for a checklist: { ec, how: 'index' | 'mismatch' | 'missing', suggest? } */
export function linkFor(eng, ecRows, byKey = indexEc(ecRows)) {
  const k = s(eng?.['EC Index']);
  const ec = byKey[k];
  if (ec && sameProgram(eng, ec)) {
    // Same company + date but another topic: only trusted when no other EC row of that company/date has this topic
    const topicOk = norm(eng.Topic) === norm(ec.topic);
    const twin = !topicOk && ecRows.some(x => x !== ec && norm(x.company) === norm(ec.company) && toISO(x.startDate) === toISO(ec.startDate));
    if (topicOk || !twin) return { ec, how: 'index' };
  }
  const cands = ecRows.filter(x => norm(x.company) === norm(eng?.Company)
    && (norm(x.topic) === norm(eng?.Topic) || toISO(x.startDate) === toISO(eng?.['Start Date'])));
  const best = cands.find(x => norm(x.topic) === norm(eng?.Topic) && toISO(x.startDate) === toISO(eng?.['Start Date']))
    || (cands.filter(x => norm(x.topic) === norm(eng?.Topic)).length === 1 ? cands.find(x => norm(x.topic) === norm(eng?.Topic)) : null)
    || (cands.length === 1 ? cands[0] : null);                         // several candidates, no exact topic → let a person choose
  return { ec: null, how: ec ? 'mismatch' : 'missing', current: ec || null, suggest: best ? s(best.engagementKey) : '', candidates: cands.map(x => s(x.engagementKey)) };
}
export const indexEc = rows => Object.fromEntries((rows || []).map(r => [s(r.engagementKey), r]));

/** EngagementTable patch from the EC (only changed fields) → { patch, changes: [[field, from, to]] } */
export function engPatchFromEc(eng, ec, { poSpoc = '', dirSpoc = '' } = {}) {
  const patch = {}; const changes = [];
  for (const [f, get] of EC_FIELDS) {
    const v = get(ec);
    if (f === 'EG.ID' && !v) continue;
    if (!same(f, eng[f], v)) { patch[f] = v; changes.push([f, s(eng[f]), v]); }
  }
  const put = (f, v) => { if (s(v) && norm(eng[f]) !== norm(v)) { patch[f] = v; changes.push([f, s(eng[f]), s(v)]); } };
  if (num(ec.pax) > 0 && num(eng['No of Participants']) !== num(ec.pax)) put('No of Participants', num(ec.pax));   // EC blank → the checklist's own number stays
  put('Client SPOC', s(poSpoc) || (s(eng['Client SPOC']) ? '' : s(dirSpoc)));
  const st = norm(ec.status); const cs = s(eng['Checklist Status']) || 'Not Started';
  if (st.startsWith('cancel') && cs !== 'Closed') { patch['Checklist Status'] = 'Closed'; changes.push(['Checklist Status', cs, 'Closed']); }
  else if (st === 'delivered' && ['Not Started', 'In Preparation'].includes(cs)) { patch['Checklist Status'] = 'Delivered'; changes.push(['Checklist Status', cs, 'Delivered']); }
  return { patch, changes };
}

// ── Steps ─────────────────────────────────────────────────────────────────────
/** Task patches for one program → [{ id, patch, why }]. opts: { src, stepsById, hasCols, results } (results is filled: TaskID → rule result). */
export function autoFillPatches(taskRows, ec, createdOn, today, { src = {}, stepsById = {}, hasCols = false, results = {} } = {}) {
  const out = [];
  for (const t of taskRows || []) {
    const res = resultFor(t, { ec, src, stepsById, today });
    if (res !== undefined) results[s(t.TaskID)] = res;
    const patch = syncPatch(t, res, { today, createdOn, hasCols });
    if (patch) out.push({ id: s(t.TaskID), patch, why: res.why });
  }
  return out;
}

/**
 * Whole plan for every checklist (or only `keys`). src = opsSources.indexSources().
 * dupTaskIds: TaskIDs that appear twice (never patched — Excel would hit the wrong row).
 * results: TaskID → rule result, for the tags on the page.
 */
export function planEcSync({ engagements = [], tasks = [], ecRows = [], dupTaskIds = [], today, src = {}, stepsById = {}, hasCols = false, keys = null }) {
  const byKey = indexEc(ecRows);
  const dup = new Set(dupTaskIds.map(s));
  const only = keys ? new Set(keys.map(s)) : null;
  const tasksBy = {};
  for (const t of tasks) (tasksBy[s(t['EC Index'])] ||= []).push(t);
  const plan = { programs: [], mismatches: [], missing: [], results: {}, checked: [] };
  for (const eng of engagements) {
    const k = s(eng['EC Index']);
    if (!k || (only && !only.has(k))) continue;
    plan.checked.push(k);
    const link = linkFor(eng, ecRows, byKey);
    if (!link.ec) { (link.how === 'missing' ? plan.missing : plan.mismatches).push({ k, eng, ...link }); continue; }
    const { patch, changes } = engPatchFromEc(eng, link.ec, {
      poSpoc: (src.posBy?.[k] || []).map(p => s(p.spoc)).find(Boolean), dirSpoc: src.spocOf?.(eng.Company) });
    const fills = autoFillPatches((tasksBy[k] || []).filter(t => !dup.has(s(t.TaskID))), link.ec, eng['Checklist Created On'], today,
      { src, stepsById, hasCols, results: plan.results });
    if (changes.length || fills.length) plan.programs.push({ k, eng, ec: link.ec, patch, changes, fills,
      datesChanged: changes.some(([f]) => f === 'Start Date' || f === 'End Date') });
  }
  return plan;
}

/** New checklist: steps the trackers already answer start as Done / NA (completion = tracker date, else opening day). */
export function autoFillNewTasks(rows, ec, createdOn, opts = {}) {
  const fills = autoFillPatches(rows, ec, createdOn, createdOn, opts);
  const by = Object.fromEntries(fills.map(f => [f.id, f.patch]));
  return rows.map(r => (by[s(r.TaskID)] ? { ...r, ...by[s(r.TaskID)] } : r));
}
