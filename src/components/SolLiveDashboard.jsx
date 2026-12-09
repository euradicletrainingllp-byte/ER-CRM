/**
 * Solutioning dashboard — rebuilt 6 Nov 2026 for an L&D solutioning view.
 *
 * Fair comparisons only
 *   Last FY is still the fixed Dashboard Report (full year, its own counting) until FY 2025-26 is added to the
 *   Solution Tracker. So last year is compared by PACE (same months) and by SHARE (% mix) — never raw totals.
 *   As soon as the tracker holds last-FY rows, those are used instead of the fixed numbers (same rules both years).
 *
 * 7 Nov 2026: every chart / KPI counts UNIQUE SOLUTIONS (Proposal ID + Solution Topic, highest version that has it), not proposals. Each item keeps its own
 *   Development Category / Line / Type of Service / Engagement Type and Solution Value; date, FY, status come from its proposal line.
 *   Turnaround stays per proposal (it is a time measure). The fixed report has no item counts, so last FY uses tracker rows only.
 * Live definitions (Solution Tracker)
 *   Proposal line  Proposal ID + version (proposalData.js). Monthly Proposal Status & Pace counts the latest version of each Proposal ID (shared component).
 *   Proposal       latest version of a Proposal ID — used for win rate, deal value, heatmap, pipeline.
 *   Status         BD Status Won / Closed / Confirmed → won · Lost / Dropped / Rejected → lost · else open
 *   Value          Solution Value (same as the Solution Tracker)
 *   Turnaround     Date of Discussion → Date of Submission to Client (else by Sol team), first version
 *   On time        submitted on or before the Client Expected date
 *   IP reuse       solution items whose Solution Topic is used in 2+ proposals
 */
import { useEffect, useMemo, useState } from 'react';
import {
  ChartBox, Kpi, SourceNote, NV, GD, GN, RD, CURRENT_FY, fyLong, fyTiny, todayISO, clean, keyOf,
} from './erdCharts.jsx';
import { buildProposalLines, isNA, toISODate, versionNo } from './proposalData.js';
import ProposalStatusPace, { itemPace } from './ProposalStatusPace.jsx';
import { ensureDirectory, findClient, getDirectory, onDirectoryChange } from '../services/directoryCache.js';
import KpiListModal, { solItem } from './KpiListModal.jsx';
import { LIVE_FROM_FY, SOL_BASELINE } from '../config/dashboardBaseline.js';
import { onAuditEvent, queryActivityLog, recentSaves } from '../services/auditLogger.js';

const NR = 'Not recorded';
const MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
const L = v => { const n = Number(v) || 0; return n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(2)} L` : `₹${Math.round(n).toLocaleString('en-IN')}`; };
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
const days = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
const slot = iso => (+iso.slice(5, 7) + 8) % 12;
const label = v => clean(v) || NR;

const DIMS = [
  ['developmentCategory', 'Development Category'], ['lineOfService', 'Line of Service'], ['typeOfService', 'Type of Service'],
  ['industry', 'Industry'], ['engagementType', 'Engagement Type'], ['customization', 'Program Type'],
];

function Tabs({ value, options, onChange }) {
  return <div className="sl-tabs">{options.map(([k, l]) => <button key={k} type="button" className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>;
}

export default function SolLiveDashboard({ solutions, refreshing }) {
  const [unit, setUnit] = useState('item');           // 'item' = unique solution items · 'prop' = proposals (latest version / lines)
  const [scope, setScope] = useState('fy');          // 'fy' = this FY (YTD) · 'all' = every proposal in the tracker
  const [winDim, setWinDim] = useState('developmentCategory');
  const [drill, setDrill] = useState(null);           // { title, items, how } — tap any figure to list its proposals
  const show = (title, items, how) => setDrill({ title, items, how });
  const prevFy = CURRENT_FY - 1;

  /* ── Client Directory: Industry for proposals whose tracker row has none ── */
  const [dir, setDir] = useState(getDirectory);
  useEffect(() => { ensureDirectory(); return onDirectoryChange(setDir); }, []);

  /* ── Data ── */
  const lines = useMemo(() => buildProposalLines(solutions || [], { industryOf: c => findClient(c, dir)?.industry })
    .map(p => ({ ...p, value: p.solValue || 0, valueNA: p.solNA })), [solutions, dir]);
  const latest = useMemo(() => lines.filter(l => l.isLatest), [lines]);
  // Solution items: one per Solution Topic row; dims + value from the row, date / FY / status from its proposal line
  const rawItems = useMemo(() => [...lines.flatMap(l => (l.itemRows || []).map((r, i) => ({ ...l, key: `${l.key}|${i}`, isSolItem: true, programTopic: l.topic, topic: clean(r.solutionTopic),
    developmentCategory: clean(r.developmentCategory) || l.developmentCategory, lineOfService: clean(r.lineOfService) || l.lineOfService,
    typeOfService: clean(r.typeOfService) || l.typeOfService, engagementType: clean(r.engagementType) || l.engagementType,
    value: Number(String(r.solutionValue ?? '').replace(/[^0-9.]/g, '')) || 0, valueNA: isNA(r.solutionValue) })))
], [lines]);
  // Unique solutions: a topic repeated in a later version (V2, V3 …) of the same Proposal ID counts once — only the
  // highest version that carries it is kept. Rows inside one version are never merged (two items may share a topic).
  const items = useMemo(() => {
    const tk = it => `${it.id}|${it.topic.toLowerCase().replace(/\s+/g, ' ')}`;
    const top = new Map(); rawItems.forEach(it => { const k = tk(it); if (!(top.get(k) >= it.version)) top.set(k, it.version); });
    return rawItems.filter(it => it.version === top.get(tk(it)));
  }, [rawItems]);
  const solPace = useMemo(() => itemPace(rawItems, items), [rawItems, items]);
  const latestItems = useMemo(() => items.filter(l => l.isLatest), [items]);
  const isItem = unit === 'item', Us = isItem ? 'solution items' : 'proposals', UC = isItem ? 'Solution items' : 'Proposals';
  // Drill rows: solution items show as items; proposal lines as proposals — both open the Solution Tracker
  const pi = p => solItem(p, !!p.isSolItem);
  const base = isItem ? items : lines, latestBase = isItem ? latestItems : latest;   // every chart below reads these
  const latestById = useMemo(() => new Map(latest.map(l => [l.id, l])), [latest]);
  const inScope = l => (scope === 'all' ? true : l.fy === CURRENT_FY);
  const scoped = useMemo(() => latestBase.filter(inScope), [latestBase, scope]);   // eslint-disable-line react-hooks/exhaustive-deps
  const scopeName = scope === 'all' ? 'all tracker data' : `${fyTiny(CURRENT_FY)} YTD`;
  const prevLive = useMemo(() => base.filter(l => l.fy === prevFy), [base, prevFy]);
  // The fixed report counts proposals only — used for last FY in proposal view while the tracker has no last-FY rows
  const prevBase = !isItem && !prevLive.length ? SOL_BASELINE[prevFy] || null : null;

  /* ── Status helpers on latest-version proposals ── */
  const stat = list => {
    const won = list.filter(p => p.pipeline === 'closed'), lost = list.filter(p => p.pipeline === 'lost'), open = list.filter(p => p.pipeline === 'process');
    const valued = list.filter(p => p.value > 0), wonValued = won.filter(p => p.value > 0);
    return { n: list.length, won: won.length, lost: lost.length, open: open.length, rate: pct(won.length, won.length + lost.length + open.length),
      value: valued.reduce((t, p) => t + p.value, 0), avg: valued.length ? valued.reduce((t, p) => t + p.value, 0) / valued.length : 0,
      wonAvg: wonValued.length ? wonValued.reduce((t, p) => t + p.value, 0) / wonValued.length : 0 };
  };
  const all = useMemo(() => stat(scoped), [scoped]);   // eslint-disable-line react-hooks/exhaustive-deps
  const baseRate = prevBase ? pct(prevBase.summary.closed, prevBase.summary.closed + prevBase.summary.lost + (prevBase.summary.process || 0)) : null;

  /* ── Turnaround & revisions (per Proposal ID, from the raw rows) ── */
  const team = useMemo(() => {
    const byId = new Map();
    (solutions || []).forEach(r => { const id = clean(r.proposalId); if (!id) return; if (!byId.has(id)) byId.set(id, []); byId.get(id).push(r); });
    const latestById = new Map(latest.map(l => [l.id, l]));
    const out = [];
    byId.forEach((rows, id) => {
      const lt = latestById.get(id); if (!lt || !inScope(lt)) return;
      const minV = Math.min(...rows.map(r => versionNo(r.proposalVersion)));
      const first = rows.filter(r => versionNo(r.proposalVersion) === minV);
      const minD = (list, k) => list.map(r => toISODate(r[k])).filter(Boolean).sort()[0] || '';
      const disc = minD(rows, 'dateOfDiscussion'), toCl = minD(first, 'submissionToClient'), bySol = minD(first, 'submissionBySolTeam'), exp = minD(rows, 'clientExpectedDate');
      const sub = toCl || bySol;
      const tat = disc && sub ? days(disc, sub) : null;
      out.push({ id, line: lt, disc, sub, exp, tat: tat != null && tat >= 0 && tat <= 365 ? tat : null,
        solTat: disc && bySol && days(disc, bySol) >= 0 ? days(disc, bySol) : null,
        clTat: bySol && toCl && days(bySol, toCl) >= 0 ? days(bySol, toCl) : null,
        onTime: exp && sub ? sub <= exp : null });
    });
    const avg = (list, k) => { const v = list.map(x => x[k]).filter(x => x != null); return v.length ? v.reduce((t, x) => t + x, 0) / v.length : null; };
    const timed = out.filter(x => x.onTime != null);
    // Monthly turnaround (by discussion month, this FY)
    const mAvg = Array(12).fill(null), mOn = Array(12).fill(null);
    MONTHS.forEach((_, i) => {
      const m = out.filter(x => x.disc && slot(x.disc) === i && (scope === 'all' || x.line.fy === CURRENT_FY));
      const t = m.filter(x => x.tat != null); if (t.length) mAvg[i] = Math.round(t.reduce((s, x) => s + x.tat, 0) / t.length * 10) / 10;
      const o = m.filter(x => x.onTime != null); if (o.length) mOn[i] = Math.round((o.filter(x => x.onTime).length / o.length) * 100);
    });
    // Revisions
    const ids = [...new Set(lines.filter(l => inScope(latestById.get(l.id) || l)).map(l => l.id))];
    const versions = ids.map(id => lines.filter(l => l.id === id).length);
    const revised = ids.filter((id, i) => versions[i] > 1);
    const change = revised.map(id => {
      const ls = lines.filter(l => l.id === id).sort((a, b) => a.version - b.version);
      const v1 = ls[0].solFull, fin = ls[ls.length - 1].solFull;
      return v1 > 0 && fin > 0 ? (fin - v1) / v1 : null;
    }).filter(x => x != null);
    return { revisedIds: revised, versionsById: new Map(ids.map((id, i) => [id, versions[i]])), list: out, avgTat: avg(out, 'tat'), avgSol: avg(out, 'solTat'), avgCl: avg(out, 'clTat'), onTimePct: pct(timed.filter(x => x.onTime).length, timed.length), timedN: timed.length,
      tatN: out.filter(x => x.tat != null).length, mAvg, mOn,
      avgVersions: versions.length ? versions.reduce((t, v) => t + v, 0) / versions.length : 0, revisedPct: pct(revised.length, ids.length), revisedN: revised.length,
      valueChange: change.length ? change.reduce((t, v) => t + v, 0) / change.length : null, changeN: change.length,
      vDist: [1, 2, 3].map(n => versions.filter(v => (n === 3 ? v >= 3 : v === n)).length) };
  }, [solutions, latest, lines, scope]);   // eslint-disable-line react-hooks/exhaustive-deps

  /* ── IP library: solution topics ── */
  const ip = useMemo(() => {
    const latestById = new Map(latest.map(l => [l.id, l]));
    const t = new Map();
    (solutions || []).forEach(r => {
      const raw = clean(r.solutionTopic); if (!raw) return;
      const k = raw.toLowerCase().replace(/\s+/g, ' ');
      const id = clean(r.proposalId), lt = latestById.get(id);
      if (!t.has(k)) t.set(k, { label: raw, ids: new Set(), scopeIds: new Set(), clients: new Set(), won: new Set(), lost: new Set(), items: 0 });
      const g = t.get(k); g.ids.add(id);
      if (lt && inScope(lt)) {
        g.scopeIds.add(id); g.items += 1; if (lt.client) g.clients.add(keyOf(lt.client));
        if (lt.pipeline === 'closed') g.won.add(id); else if (lt.pipeline === 'lost') g.lost.add(id);
      }
    });
    const topics = [...t.values()].filter(g => g.scopeIds.size > 0);
    const items = topics.reduce((s, g) => s + g.items, 0), reusedItems = topics.filter(g => g.ids.size > 1).reduce((s, g) => s + g.items, 0);
    const reusedBy = new Map();
    topics.filter(g => g.ids.size > 1).forEach(g => g.scopeIds.forEach(id => reusedBy.set(id, [...(reusedBy.get(id) || []), g.label])));
    const top = topics.sort((a, b) => b.scopeIds.size - a.scopeIds.size || b.clients.size - a.clients.size).slice(0, 15);
    return { reusedBy, top, distinct: topics.length, reused: topics.filter(g => g.ids.size > 1).length, items, reusePct: pct(reusedItems, items) };
  }, [solutions, latest, scope]);   // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Journey share ── */
  const journey = useMemo(() => {
    const filled = scoped.filter(p => clean(p.engagementType));
    const j = filled.filter(p => /journey/i.test(p.engagementType)).length;
    const bj = prevBase?.engagementType?.find(([l]) => /journey/i.test(l))?.[1] || 0;
    const bt = prevBase?.engagementType?.reduce((t, r) => t + r[1], 0) || 0;
    return { pct: pct(j, filled.length), n: j, of: filled.length, base: pct(bj, bt) };
  }, [scoped, prevBase]);

  /* ── What we win: by dimension ── */
  const winRows = useMemo(() => {
    const m = new Map();
    scoped.forEach(p => { const lb = label(p[winDim]); const k = keyOf(lb); if (!m.has(k)) m.set(k, { label: lb, list: [] }); m.get(k).list.push(p); });
    return [...m.values()].map(g => ({ label: g.label, list: g.list, ...stat(g.list) })).sort((a, b) => (a.label === NR) - (b.label === NR) || b.n - a.n);
  }, [scoped, winDim]);   // eslint-disable-line react-hooks/exhaustive-deps
  const winMax = Math.max(1, ...winRows.map(r => r.n));


  /* ── Heatmap: Industry × Development Category ── */
  const heat = useMemo(() => {
    const rowsM = new Map(), colsM = new Map(), cells = new Map();
    scoped.forEach(p => {
      const r = label(p.industry), c = label(p.developmentCategory);
      rowsM.set(r, (rowsM.get(r) || 0) + 1); colsM.set(c, (colsM.get(c) || 0) + 1);
      const k = `${r}|${c}`; if (!cells.has(k)) cells.set(k, []); cells.get(k).push(p);
    });
    const order = m => [...m.entries()].sort((a, b) => (a[0] === NR) - (b[0] === NR) || b[1] - a[1]).map(([k]) => k);
    const rows = order(rowsM).slice(0, 12), cols = order(colsM).slice(0, 8);
    const max = Math.max(1, ...[...cells.values()].map(v => v.length));
    return { rows, cols, max, cell: (r, c) => { const l = cells.get(`${r}|${c}`) || []; return l.length ? { ...stat(l), list: l } : null; }, rowTot: r => rowsM.get(r) || 0 };
  }, [scoped]);   // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Pipeline age (open proposals, any date) ── */
  const age = useMemo(() => {
    const open = latestBase.filter(p => p.pipeline === 'process').map(p => ({ ...p, age: p.date ? days(p.date, todayISO) : null }));
    const bands = [['0–30 days', 0, 30, 'ok'], ['31–60', 31, 60, 'a1'], ['61–90', 61, 90, 'a2'], ['90+', 91, 1e9, 'a3']].map(([lb, a, b, c]) => {
      const l = open.filter(p => p.age != null && p.age >= a && p.age <= b).sort((x, y) => y.age - x.age); return { lb, c, list: l, n: l.length, v: l.reduce((t, p) => t + p.value, 0) };
    });
    return { bands, oldest: open.filter(p => p.age != null).sort((a, b) => b.age - a.age).slice(0, 8), n: open.length, undated: open.filter(p => p.age == null).length };
  }, [latestBase]);

  /* ── Data gaps ── */
  const gaps = useMemo(() => [
    ['Development Category', p => p.developmentCategory], ['Industry', p => p.industry], ['Line of Service', p => p.lineOfService],
    ['Type of Service', p => p.typeOfService], ['Engagement Type', p => p.engagementType], ['Program Type', p => p.customization],
    ['Solution Value', p => (p.value > 0 || p.valueNA ? 'x' : '')], ['Proposal date', p => (p.undated ? '' : 'x')],
  ].map(([lb, f]) => { const miss = scoped.filter(p => !clean(f(p))); return { lb, n: miss.length, pct: pct(miss.length, scoped.length) || 0, list: miss }; })
    .sort((a, b) => b.n - a.n), [scoped]);

  /* ── Top KPI row (16 Nov 2026): solutions, top programs, customization, top line of service ── */
  const topKpi = useMemo(() => {
    const tk = it => `${it.id}|${it.topic.toLowerCase().replace(/\s+/g, ' ')}`;
    const vers = new Map(); rawItems.forEach(it => { const k = tk(it); if (!vers.has(k)) vers.set(k, new Set()); vers.get(k).add(it.version); });
    const uniq = items.filter(inScope), revised = uniq.filter(it => vers.get(tk(it)).size > 1);
    const rank = (list, f) => {
      const m = new Map(); list.forEach(x => { const v = clean(f(x)); if (!v) return; const k = keyOf(v); const g = m.get(k) || { label: v, list: [] }; g.list.push(x); m.set(k, g); });
      return [...m.values()].sort((a, b) => b.list.length - a.list.length);
    };
    const programs = rank(latest.filter(inScope), p => p.topic), los = rank(scoped, p => p.lineOfService);
    const typed = scoped.filter(p => clean(p.customization)), cnt = re => typed.filter(p => re.test(p.customization)).length;
    return { uniq, revised, programs, los, typed, cust: cnt(/custom/i), newC: cnt(/new/i), std: cnt(/standard/i) };
  }, [rawItems, items, latest, scoped, scope]);   // eslint-disable-line react-hooks/exhaustive-deps
  const naCount = scoped.filter(p => !(p.value > 0) && p.valueNA).length;
  /* ── Live change feed (10 Dec 2026): every Solution / BD Tracker save in the last 7 days, from CRM ACTIVITY LOG ──
     Log rows: flow "CRM Activity Log" action `query` (refreshed every minute) + saves made in this browser (instant). */
  const [logRows, setLogRows] = useState(() => recentSaves().filter(r => r.Module === 'solution').map(r => ({ ...r, _local: true })));
  const [logOk, setLogOk] = useState(null);
  const [chgKind, setChgKind] = useState('all');
  const [rd, setRd] = useState(7);   // Recent-activity window: 7 / 15 / 30 days (toggle in the band)
  useEffect(() => {
    let alive = true;
    const load = () => queryActivityLog({ days: 30, module: 'solution' }).then(r => {
      if (!alive) return; setLogOk(r.ok);
      if (r.ok) setLogRows(prev => { const m = new Map(prev.filter(x => x._local).map(x => [x.LogId, x])); r.rows.forEach(x => m.set(x.LogId, x)); return [...m.values()]; });
    });
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60 * 1000);
    const onFocus = () => setLogRows(prev => { const m = new Map(prev.map(x => [x.LogId, x])); recentSaves().forEach(r => { if (r.Module === 'solution' && !m.has(r.LogId)) m.set(r.LogId, { ...r, _local: true }); }); return [...m.values()]; });
    window.addEventListener('focus', onFocus);
    const off = onAuditEvent(row => {
      if (row.Category !== 'CRUD' || row.Module !== 'solution' || !['CREATE', 'UPDATE', 'DELETE'].includes(row.Action)) return;
      setLogRows(prev => (prev.some(x => x.LogId === row.LogId) ? prev : [{ ...row, _local: true }, ...prev]));
    });
    return () => { alive = false; clearInterval(t); off(); window.removeEventListener('focus', onFocus); };
  }, []);
  const changes = useMemo(() => {
    const from = Date.now() - rd * 864e5;
    const js = v => { if (v && typeof v === 'object') return v; try { return v ? JSON.parse(v) : {}; } catch { return {}; } };
    const fmt = (k, v) => { const t = String(v ?? '').trim(); if (!t) return '—'; return /value|price|cost/i.test(k) && Number(t) ? L(t) : t.length > 40 ? `${t.slice(0, 39)}…` : t; };
    const out = [];
    logRows.forEach(r => {
      const at = Date.parse(r.TimestampUTC || r.Created || '');
      if (!(at >= from) || String(r.Result || 'SUCCESS') !== 'SUCCESS' || r.ChangedFields === '(no change)') return;
      const oldV = js(r.OldValues), newV = js(r.NewValues);
      const stKey = Object.keys(newV).find(k => /^bd\s*status$/i.test(k.trim()));
      const st = stKey ? String(newV[stKey] || '') : '';
      const stTo = /won|closed|confirm|converted/i.test(st) ? 'won' : /lost|drop|reject|declin|cancel/i.test(st) ? 'lost' : st ? 'open' : '';
      const kind = r.Action === 'CREATE' ? 'new' : r.Action === 'DELETE' ? 'deleted' : stKey ? 'status'
        : Object.keys(newV).some(k => /value|price|cost/i.test(k)) ? 'value' : 'edit';
      const keys = Object.keys(newV).filter(k => !/^(s\s*no|sno|bd s no|sol s no|status date)$/i.test(k.trim()));
      const detail = r.Action === 'UPDATE'
        ? (keys.length ? keys.slice(0, 4).map(k => `${k}: ${fmt(k, oldV[k])} → ${fmt(k, newV[k])}`).join(' · ') + (keys.length > 4 ? ` · +${keys.length - 4} more` : '') : r.ChangedFields || '')
        : r.Action === 'CREATE' ? `Added${newV['Solution Topic'] ? ` · ${newV['Solution Topic']}` : ''}` : 'Row deleted';
      out.push({ id: r.LogId, at, who: r.UserName || r.UserEmail || '', label: r.RecordLabel || r.RecordId || '', pid: String(r.RecordLabel || '').split(' · ')[0].trim(), kind, stTo, detail });
    });
    return out.sort((a, b) => b.at - a.at);
  }, [logRows, rd]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Day a proposal turned Won / Lost: Status Date, else the latest logged BD Status change to that outcome
  const isoDay = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const decidedOn = (p, to) => p.statusDate || (() => { const c = changes.find(x => x.stTo === to && x.pid && x.pid === String(p.id)); return c ? isoDay(c.at) : ''; })();
  const CHG = [['all', 'All'], ['status', 'Status'], ['value', 'Value'], ['new', 'Added'], ['edit', 'Other edits'], ['deleted', 'Deleted']];
  const chgShown = chgKind === 'all' ? changes : changes.filter(c => c.kind === chgKind);
  const tm = t => new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  /* ── Recent activity (3 Dec 2026): progress last 7 days · shared last 15 days · won / lost last 7 days ── */
  const recent = useMemo(() => {
    const since = n => { const d = new Date(`${todayISO}T00:00:00`); d.setDate(d.getDate() - (n - 1)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const within = n => d => !!d && d >= since(n) && d <= todayISO;
    const in7 = within(rd), in15 = within(rd);
    const byValue = l => [...l].sort((a, b) => (b.value || 0) - (a.value || 0));
    const p7 = latestBase.filter(p => in7(p.date));
    const typed = p7.filter(p => clean(p.customization));
    const progs = new Map(); latest.filter(p => in7(p.date)).forEach(p => { const v = clean(p.topic); if (!v) return; const k = keyOf(v); const g = progs.get(k) || { label: v, list: [] }; g.list.push(p); progs.set(k, g); });
    const journeyOf = p7.filter(p => clean(p.engagementType));
    return {
      from7: since(rd), from15: since(rd),
      p7, st7: stat(p7), programs: [...progs.values()].sort((a, b) => b.list.length - a.list.length),
      typed, cust: typed.filter(p => /custom/i.test(p.customization)).length,
      journey: { n: journeyOf.filter(p => /journey/i.test(p.engagementType)).length, of: journeyOf.length },
      // every send counts — a revised version (V2, V3 …) sent again shows again
      shared: byValue((isItem ? rawItems : lines).filter(p => in15(p.shareDate))),
      won: byValue(latestBase.filter(p => p.pipeline === 'closed' && in7(decidedOn(p, 'won')))),
      lost: byValue(latestBase.filter(p => p.pipeline === 'lost' && in7(decidedOn(p, 'lost')))),
    };
  }, [latestBase, latest, rawItems, lines, isItem, changes, rd]);   // eslint-disable-line react-hooks/exhaustive-deps

  const dm = iso => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '');
  const RecentCard = ({ title, tone, list, dateOf, how, empty }) => {
    const total = list.reduce((t, p) => t + (p.value || 0), 0);
    const row = p => ({ ...pi(p), right: `${p.value ? L(p.value) : 'no value'} · ${dm(dateOf(p))}` });
    return (
      <div className="card flex-card fr-card"><h3>{title}</h3>
        <div className="fr-tiles" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <div className={`fr-tile sl-click ${tone}`} onClick={() => show(title, () => list.map(row), how)}><div className="fr-tile-lb">{UC}</div><div className="fr-tile-vl">{list.length}</div></div>
          <div className={`fr-tile ${tone}`}><div className="fr-tile-lb">Revenue</div><div className="fr-tile-vl">{total ? L(total) : '--'}</div></div>
        </div>
        <div className="s-scroll" style={{ maxHeight: 260 }}>
          {list.map(p => (
            <div key={p.key} className="sl-old sl-click" onClick={() => show(`${p.client || p.id} · ${p.id}`, [row(p)], how)}>
              <div><b>{p.client || p.id}</b><span>{p.topic || '—'} · {p.id} V{p.version}{p.version > 1 ? ' · revised' : ''} · {dm(dateOf(p))}</span></div>
              <em>{p.value ? L(p.value) : '--'}</em>
            </div>
          ))}
          {list.length === 0 && <div className="erd-empty">{empty}</div>}
        </div>
      </div>
    );
  };

  const top3 = g => g.slice(0, 3).map(x => `${x.label} (${x.list.length})`).join(' · ') || 'none recorded';


  return (
    <div className="erd" style={{ opacity: refreshing ? 0.85 : 1, transition: 'opacity .2s' }}>
      <div className="pg-hdr"><h2>Solutioning</h2><p>What we propose, what we win, how fast we turn proposals around and how much of our IP we reuse</p></div>
      <SourceNote live={`${fyLong(LIVE_FROM_FY)} onward from the Solution Tracker`} fixed={prevBase ? `${fyLong(prevFy)} from the Dashboard Report (full year) — compared only by pace and % share until it is added to the tracker` : 'all years from the tracker'} />

      <div className="erd-bar">
        <label>Show</label>
        <div className="erd-seg">
          {[['fy', `${fyTiny(CURRENT_FY)} (YTD)`], ['all', 'All tracker data']].map(([k, l]) => (
            <button key={k} type="button" className={scope === k ? 'on' : ''} aria-pressed={scope === k} onClick={() => setScope(k)}>{l}</button>
          ))}
        </div>
        <label>Count</label>
        <div className="erd-seg">
          {[['item', 'Solution items'], ['prop', 'Proposals']].map(([k, l]) => (
            <button key={k} type="button" className={unit === k ? 'on' : ''} aria-pressed={unit === k} onClick={() => setUnit(k)}>{l}</button>
          ))}
        </div>
        <span className="sl-note">Pace always compares {fyTiny(prevFy)} with {fyTiny(CURRENT_FY)}</span>
      </div>

      <div className="kg g5">
        <Kpi tone="tl" label={`Total Solutions · ${scope === 'all' ? 'all' : 'YTD'}`} list={() => topKpi.uniq.map(pi)} value={topKpi.uniq.length}
          sub={`${topKpi.uniq.length - topKpi.revised.length} unique · ${topKpi.revised.length} revised (in 2+ versions)`}
          how="Unique solutions = Proposal ID + Solution Topic, counted once across versions. Revised = those carried in more than one version of the proposal." />
        <Kpi tone="nv" label="Top Programs" list={() => topKpi.programs.slice(0, 3).flatMap(g => g.list).map(pi)} value={topKpi.programs[0]?.label || '--'}
          sub={top3(topKpi.programs)} how={`Program Topic ranked by number of proposals (latest version) · ${scopeName}.`} />
        <Kpi tone="gd" label="% Customization" list={() => topKpi.typed.filter(p => /custom/i.test(p.customization)).map(pi)} value={pct(topKpi.cust, topKpi.typed.length) != null ? `${pct(topKpi.cust, topKpi.typed.length)}%` : '--'}
          sub={`${topKpi.cust} customized · ${topKpi.newC} new creation · ${topKpi.std} standard of ${topKpi.typed.length}`} how={`${UC} whose Program Type is Customized ÷ ${Us} with a Program Type · ${scopeName}.`} />
        <Kpi tone="nv" label={isItem ? 'Avg Item Value' : 'Avg Proposal Value'} list={() => scoped.filter(p => p.value > 0).sort((a, b) => b.value - a.value).map(p => pi(p))} value={all.avg ? L(all.avg) : '--'}
          sub={all.wonAvg ? `won deals avg ${L(all.wonAvg)}` : `${scoped.filter(p => p.value > 0).length} valued ${Us}`} how={`Average Solution Value per ${Us.slice(0, -1)} (latest version) that has a value.`} />
        <Kpi tone="rd" label="Journey Share" list={() => scoped.filter(p => /journey/i.test(p.engagementType)).map(p => pi(p))} value={journey.pct != null ? `${journey.pct}%` : '--'}
          sub={`${journey.n} of ${journey.of} ${Us}${journey.base != null && scope === 'fy' ? ` · ${fyTiny(prevFy)}: ${journey.base}%` : ''}`} how={`${UC} whose Engagement Type is a learning journey ÷ ${Us} with an Engagement Type.`} />
      </div>

      <div className="cg c1">
        <ProposalStatusPace {...solPace} unit="item" valueName="Solution Value" itemOf={pi} />
      </div>

      <div className="s-band"><span className="s-band-tag bd">Last {rd} Days</span><span className="s-band-txt">Progress · {dm(recent.from7)} – {dm(todayISO)} · {Us} by proposal date, latest version</span><div className="sl-range"><Tabs value={rd} options={[[7, '7 days'], [15, '15 days'], [30, '30 days']]} onChange={setRd} /></div></div>
      <div className="kg g5">
        <Kpi tone="tl" label={`Solutions Added · ${rd}d`} list={() => recent.p7.map(pi)} value={recent.st7.n}
          sub={`${recent.st7.open} in process · ${recent.st7.won} won · ${recent.st7.lost} lost`} how={`${UC} (latest version) whose proposal date falls in the last ${rd} days.`} />
        <Kpi tone="nv" label={`Top Programs · ${rd}d`} list={() => recent.programs.slice(0, 3).flatMap(g => g.list).map(pi)} value={recent.programs[0]?.label || '--'}
          sub={top3(recent.programs)} how={`Program Topic ranked by number of proposals (latest version) dated in the last ${rd} days.`} />
        <Kpi tone="gd" label={`% Customization · ${rd}d`} list={() => recent.typed.filter(p => /custom/i.test(p.customization)).map(pi)} value={pct(recent.cust, recent.typed.length) != null ? `${pct(recent.cust, recent.typed.length)}%` : '--'}
          sub={`${recent.cust} customized of ${recent.typed.length}`} how={`${UC} whose Program Type is Customized ÷ ${Us} with a Program Type · last ${rd} days.`} />
        <Kpi tone="nv" label={`Value Added · ${rd}d`} list={() => recent.p7.filter(p => p.value > 0).sort((a, b) => b.value - a.value).map(pi)} value={recent.st7.value ? L(recent.st7.value) : '--'}
          sub={recent.st7.avg ? `avg ${L(recent.st7.avg)}` : 'no values yet'} how={`Total Solution Value of ${Us} (latest version) dated in the last ${rd} days.`} />
        <Kpi tone="rd" label={`Journey Share · ${rd}d`} list={() => recent.p7.filter(p => /journey/i.test(p.engagementType)).map(pi)} value={pct(recent.journey.n, recent.journey.of) != null ? `${pct(recent.journey.n, recent.journey.of)}%` : '--'}
          sub={`${recent.journey.n} of ${recent.journey.of} ${Us}`} how={`${UC} whose Engagement Type is a learning journey ÷ ${Us} with an Engagement Type · last ${rd} days.`} />
      </div>

      <div className="cg c3">
        <RecentCard title={`Solutions Shared · Last ${rd} Days`} tone="w1" list={recent.shared} dateOf={p => p.shareDate} empty={`Nothing sent to clients since ${dm(recent.from15)}`}
          how={`Each version sent to the client in the last ${rd} days (Date of Submission to Client, else by Sol team). A revised version sent again counts again.`} />
        <RecentCard title={`Wins · Last ${rd} Days`} tone="ok" list={recent.won} dateOf={p => decidedOn(p, p.pipeline === 'lost' ? 'lost' : 'won')} empty={`No wins since ${dm(recent.from7)}`}
          how={`Latest version whose BD Status turned Won in the last ${rd} days (Status Date, else the BD Status change in the activity log).`} />
        <RecentCard title={`Lost · Last ${rd} Days`} tone="a2" list={recent.lost} dateOf={p => decidedOn(p, p.pipeline === 'lost' ? 'lost' : 'won')} empty={`No losses since ${dm(recent.from7)}`}
          how={`Latest version whose BD Status turned Lost in the last ${rd} days (Status Date, else the BD Status change in the activity log). Replaced older versions are not counted.`} />
      </div>

      <div className="cg c1">
        <div className="card"><div className="sl-head"><div><h3>Proposal Changes · Last {rd} Days</h3>
          <div className="cs">{logOk === false ? 'Showing saves from this browser only · add the "query" branch to the CRM Activity Log flow to see everyone\'s changes' : `Every Solution / BD Tracker save · ${new Set(changes.map(c => c.who)).size} people · updates every minute`}</div></div>
          <Tabs value={chgKind} options={CHG.map(([k, l]) => [k, `${l} (${k === 'all' ? changes.length : changes.filter(c => c.kind === k).length})`])} onChange={setChgKind} /></div>
          <div className="s-scroll" style={{ maxHeight: 360 }}>
            {chgShown.map(c => (
              <div key={c.id} className="sl-chg" title={c.detail}>
                <div><b><i className={c.stTo === 'won' || c.stTo === 'lost' ? c.stTo : c.kind}>{c.kind === 'status' ? (c.stTo === 'won' ? 'WON' : c.stTo === 'lost' ? 'LOST' : 'STATUS') : CHG.find(x => x[0] === c.kind)[1].toUpperCase()}</i>{c.label || '—'}</b><span>{c.detail}</span></div>
                <em>{tm(c.at)}<br />{c.who}</em>
              </div>
            ))}
            {chgShown.length === 0 && <div className="erd-empty">{logOk === null ? 'Loading changes…' : `No changes in the last ${rd} days`}</div>}
          </div>
        </div>
      </div>

      <div className="s-band"><span className="s-band-tag bd">Win Analysis</span><span className="s-band-txt">What we win · {scopeName} · {Us}, latest version of each proposal</span></div>
      <div className="cg c1">
        <div className="card"><div className="sl-head"><div><h3>What We Win</h3><div className="cs">{UC} by status and win rate</div></div><Tabs value={winDim} options={DIMS} onChange={setWinDim} /></div>
          {winRows.length === 0 ? <div className="erd-empty">No {Us} in {scopeName}</div> : (
            <div className="s-scroll" style={{ maxHeight: 440 }}>
              <div className="sl-win sl-win-hd"><span>{DIMS.find(d => d[0] === winDim)[1]}</span><span>Proposals · won / open / lost</span><span className="r">Win rate</span></div>
              {winRows.map(r => (
                <div key={r.label} className={`sl-win sl-click${r.label === NR ? ' notrec' : ''}`} onClick={() => show(`${DIMS.find(d => d[0] === winDim)[1]}: ${r.label}`, () => r.list.slice().sort((a, b) => b.value - a.value).map(pi), `Latest version of each proposal in ${scopeName} with this ${DIMS.find(d => d[0] === winDim)[1]}. Win rate = won ÷ total (won + lost + in process).`)}>
                  <span className="sl-win-lb" title={r.label}>{r.label}</span>
                  <span className="sl-win-bar"><span className="sl-win-track" style={{ width: `${(r.n / winMax) * 100}%` }}>
                    {r.won > 0 && <i className="won" style={{ flexGrow: r.won }} title={`${r.won} won`}>{r.won}</i>}
                    {r.open > 0 && <i className="open" style={{ flexGrow: r.open }} title={`${r.open} open`}>{r.open}</i>}
                    {r.lost > 0 && <i className="lost" style={{ flexGrow: r.lost }} title={`${r.lost} lost`}>{r.lost}</i>}
                  </span><em>{r.n}</em></span>
                  <span className="r"><b className={`sl-rate ${r.rate == null ? '' : r.rate >= 50 ? 'hi' : r.rate >= 30 ? 'mid' : 'lo'}`}>{r.rate != null ? `${r.rate}%` : '—'}</b></span>
                </div>
              ))}
            </div>
          )}
          <div className="fr-legend"><span><i style={{ background: GN }} />Won</span><span><i style={{ background: GD }} />Open</span><span><i style={{ background: RD }} />Lost</span><span className="sl-note">Win rate = won ÷ total (won + lost + in process)</span></div>
        </div>
      </div>

      <div className="cg c1">
        <div className="card"><h3>Industry × Development Category</h3><div className="cs">Where demand comes from · number = {Us}, shade = volume, dot = win rate (green ≥ 50% · amber 30–49% · red &lt; 30%) · {scopeName}</div>
          {heat.rows.length === 0 ? <div className="erd-empty">No {Us} in {scopeName}</div> : (
            <div className="sl-heat-wrap">
              <table className="sl-heat">
                <thead><tr><th>Industry</th>{heat.cols.map(c => <th key={c} title={c}><span>{c}</span></th>)}<th className="tot">Total</th></tr></thead>
                <tbody>{heat.rows.map(r => (
                  <tr key={r}><td className="rl" title={r}>{r}</td>
                    {heat.cols.map(c => { const x = heat.cell(r, c); const a = x ? 0.12 + 0.78 * (x.n / heat.max) : 0;
                      return <td key={c} className={x ? 'sl-click' : ''} onClick={x ? () => show(`${r} × ${c}`, () => x.list.map(pi), `Proposals (latest version, ${scopeName}) with Industry = ${r} and Development Category = ${c}.`) : undefined} style={x ? { background: `rgba(0,128,140,${a})`, color: a > 0.5 ? '#fff' : '#0D1B35' } : undefined}
                        title={x ? `${r} · ${c}\n${x.n} ${Us} · ${x.won} won · ${x.lost} lost${x.value ? ` · ${L(x.value)}` : ''}` : ''}>
                        {x ? <>{x.n}{x.rate != null && <i className={`sl-dot ${x.rate >= 50 ? 'hi' : x.rate >= 30 ? 'mid' : 'lo'}`} />}</> : ''}</td>; })}
                    <td className="tot">{heat.rowTot(r)}</td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="s-band"><span className="s-band-tag ec">Solutioning Team</span><span className="s-band-txt">Revisions and IP reuse · {scopeName}</span></div>
      <div className="cg c1">
        <div className="card flex-card"><h3>Process Health</h3><div className="cs">Where the time goes and how often proposals are revised</div>
          <div className="sl-stats">
            <div className="sl-click" onClick={() => show('Revised proposals', () => team.revisedIds.map(id => latestById.get(id)).filter(Boolean).map(p => ({ ...pi(p), right: `${team.versionsById.get(p.id)} versions` })), 'Number of versions (V1, V2 …) per proposal ID; listed: proposals with more than one version.')}><span>Avg versions</span><b>{team.avgVersions ? team.avgVersions.toFixed(1) : '—'}</b></div>
            <div className="sl-click" onClick={() => show('Revised proposals', () => team.revisedIds.map(id => latestById.get(id)).filter(Boolean).map(p => ({ ...pi(p), right: `${team.versionsById.get(p.id)} versions` })), 'Proposals with a V2 or later ÷ all proposals in scope.')}><span>Proposals revised</span><b>{team.revisedPct != null ? `${team.revisedPct}%` : '—'}</b></div>
          </div>
          <div className="sl-sub">Versions per proposal</div>
          <div className="sl-vbars">
            {['V1 only', 'V2', 'V3+'].map((lb, i) => { const tot = team.vDist.reduce((t, v) => t + v, 0) || 1; return (
              <div key={lb}><span>{lb}</span><span className="sl-vtrack"><i className={`v${i}`} style={{ width: `${(team.vDist[i] / tot) * 100}%` }} /></span><b>{team.vDist[i]}</b></div>); })}
          </div>
          <div className="sl-sub">Value change V1 → final version</div>
          <div className={`sl-change ${team.valueChange == null ? '' : team.valueChange < 0 ? 'down' : 'up'}`}>
            {team.valueChange == null ? 'No revised proposals with values on both versions' : <><b>{team.valueChange >= 0 ? '+' : ''}{Math.round(team.valueChange * 100)}%</b> average across {team.changeN} revised proposal{team.changeN === 1 ? '' : 's'}</>}
          </div>
        </div>
      </div>

      <div className="cg c32">
        <div className="card flex-card"><h3>IP Library — Most-used Solution Topics</h3><div className="cs">Topics proposed most often · clients reached and win rate · {scopeName}</div>
          {ip.top.length === 0 ? <div className="erd-empty">No solution topics recorded</div> : (
            <div className="s-scroll" style={{ maxHeight: 420 }}>
              {ip.top.map((g, i) => { const max = ip.top[0].scopeIds.size || 1, rate = pct(g.won.size, g.scopeIds.size); return (
                <div key={g.label} className="sl-ip sl-click" onClick={() => show(`Solution topic: ${g.label}`, () => [...g.scopeIds].map(id => latestById.get(id)).filter(Boolean).map(pi), `Proposals (${scopeName}) with a solution item named "${g.label}". Reused = the topic appears in more than one proposal at any date.`)}>
                  <span className="sc-rank" style={i < 3 ? { background: NV, color: '#fff' } : undefined}>{i + 1}</span>
                  <span className="sl-ip-lb" title={g.label}>{g.label}{g.ids.size > 1 && <em className="sl-reuse">reused</em>}</span>
                  <span className="sl-ip-track"><i style={{ width: `${(g.scopeIds.size / max) * 100}%` }} /></span>
                  <span className="sl-num r">{g.scopeIds.size} prop.</span>
                  <span className="sl-num r">{g.clients.size} client{g.clients.size === 1 ? '' : 's'}</span>
                  <span className="r"><b className={`sl-rate ${rate == null ? '' : rate >= 50 ? 'hi' : rate >= 30 ? 'mid' : 'lo'}`}>{rate != null ? `${rate}%` : '—'}</b></span>
                </div>); })}
            </div>
          )}
        </div>
        <div className="card flex-card fr-card"><h3>Open Pipeline Age</h3><div className="cs">{age.n} {Us} In Process (latest version, any date){age.undated ? ` · ${age.undated} undated` : ''}</div>
          <div className="fr-tiles" style={{ gridTemplateColumns: '1fr 1fr' }}>
            {age.bands.map(b => <div key={b.lb} className={`fr-tile sl-click ${b.c}`} onClick={() => show(`Open ${Us} · ${b.lb}`, () => b.list.map(p => ({ ...pi(p), right: `${p.age} days` })), 'In Process proposals (latest version), age = days since the proposal date.')}><div className="fr-tile-lb">{b.lb}</div><div className="fr-tile-vl">{b.n}</div><div className="fr-tile-sb">{b.v ? L(b.v) : 'no value'}</div></div>)}
          </div>
          <div className="sl-sub">Oldest open {Us}</div>
          <div className="s-scroll" style={{ maxHeight: 220 }}>
            {age.oldest.map(p => (
              <div key={p.key} className="sl-old sl-click" onClick={() => show(`${p.client || p.id} · ${p.id}`, [{ ...pi(p), right: `${p.age} days` }], 'Open for this many days since the proposal date. Double-tap the row to edit it in the BD Tracker.')}><div><b>{p.client || p.id}</b><span>{p.topic || '—'} · {p.id}</span></div><em className={p.age > 90 ? 'lo' : p.age > 60 ? 'mid' : ''}>{p.age}d</em></div>
            ))}
            {age.oldest.length === 0 && <div className="erd-empty">No dated open {Us}</div>}
          </div>
        </div>
      </div>

      <div className="cg c1">
        <div className="card"><h3>Data Gaps — {scopeName}</h3><div className="cs">{UC} (latest version) missing a field the charts above rely on · fill these in the Solution Tracker to sharpen every view</div>
          <div className="sl-gaps">
            {gaps.map(g => (
              <div key={g.lb} className={`sl-gap sl-click ${g.pct >= 30 ? 'lo' : g.pct >= 10 ? 'mid' : 'hi'}`} onClick={() => show(`Missing ${g.lb}`, () => g.list.map(pi), `Proposals (latest version, ${scopeName}) with no ${g.lb}. Double-tap one to fill it in.`)}>
                <div className="sl-gap-top"><span>{g.lb}</span><b>{g.n}</b></div>
                <div className="sl-gap-track"><i style={{ width: `${g.pct}%` }} /></div>
                <div className="sl-gap-sb">{g.pct}% of {scoped.length} {Us}{g.lb === 'Solution Value' && naCount ? ` · ${naCount} marked NA (no value, not a gap)` : ''}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {drill && <KpiListModal title={drill.title} items={drill.items} how={drill.how} onClose={() => setDrill(null)} />}
    </div>
  );
}
