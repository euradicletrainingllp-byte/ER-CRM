/**
 * KEY ACCOUNT CONTROL TOWER — counts and lists across all accounts (Client Directory → Control Tower tab).
 * Read-only, no I/O: works on the Client Directory tables + the Client 360 index of tracker rows.
 * Every queue holds list items for KpiListModal, so a count and the records behind it can never differ.
 */
import { clientSummary, emptyBucket, ecState, todayIso } from './client360.js';
import { openFollowUps } from './followUps.js';
import { poUsage, poStatus, splitIdx } from './poApi.js';
import { egItem, propItem, inrS } from '../components/KpiListModal.jsx';

export const RULES = { noReplyDays: 30, empanelWarnDays: 60, contractWarnDays: 60, poExpiryDays: 30, sessionsAheadDays: 14, noContactDays: 60, followUpDays: 7 };

const txt = v => String(v ?? '').trim();
const iso = v => (txt(v).match(/^\d{4}-\d{2}-\d{2}/) || [''])[0];
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);      // b − a
const fyOf = d => { const y = +d.slice(0, 4); return +d.slice(5, 7) >= 4 ? y : y - 1; };
const sum = (l, f) => l.reduce((t, x) => t + (Number(f(x)) || 0), 0);
const tokens = v => txt(v).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(w => w.length > 2);
function sameTopic(a, b) {
  const ta = tokens(a), tb = new Set(tokens(b));
  return !!ta.length && !!tb.size && ta.filter(w => tb.has(w)).length / Math.min(ta.length, tb.size) >= 0.5;
}

/** Won proposals (latest version) with no session in the Engagement Calendar: matched by Proposal Link, else by program topic. */
export function wonWithoutDates(sm, bucket, today = todayIso()) {
  const ec = bucket.ec.filter(e => ecState(e, today) !== 'Cancelled');
  return sm.lines.filter(l => l.isLatest && l.pipeline === 'closed')
    .filter(l => !ec.some(e => (l.link && txt(e.proposalLink) === l.link) || [l.topic, ...l.solTopics].some(t => sameTopic(t, e.topic))));
}

/** This FY's sessions whose PO is still awaited: not linked in the PO Tracker and Contract Status is Pending or blank. */
export function poAwaited(bucket, linked, today = todayIso()) {
  const fy = fyOf(today);
  return bucket.ec.filter(e => !['Cancelled', 'On hold'].includes(ecState(e, today)) && iso(e.startDate) && fyOf(iso(e.startDate)) === fy
    && Number(e.price) > 0 && !linked.has(txt(e.engagementKey)) && /^$|pending|await|correct|amend/i.test(txt(e.poStatus)));
}

/** Latest contact with the client: Last Interaction, the interaction log or a finished session. */
export const lastTouchOf = (c, kids, sm) => [iso(c.lastInteraction), ...kids.interactions.map(i => iso(i.date)), sm.lastDelivered].filter(Boolean).sort().pop() || '';

export function buildControlTower({ clients, kidsOf, index, ecRows = [], showMoney = false, today = todayIso() }) {
  const Q = {};
  const put = (k, item) => (Q[k] ||= []).push(item);
  const at = (c, sub, extra = {}) => ({ name: c.name, sub: [sub, c.owner && `KAM ${c.owner}`].filter(Boolean).join(' · '), go: { path: '/clients', state: { openClient: c.clientId } }, client: c.name, ...extra });
  const fy = fyOf(today);
  let outstanding = 0, overdue = 0, poBalance = 0;
  const linked = new Set();
  if (index) for (const b of index.byClient.values()) for (const p of b.po) splitIdx(p.indexes).forEach(i => linked.add(i));

  for (const c of clients) {
    const b = index ? index.bucket(c.clientId) : emptyBucket(), kids = kidsOf(c.clientId), sm = clientSummary(b, today);
    const tag = i => ({ ...i, client: c.name });
    if (c.clientType === 'Existing') put('active', at(c, [c.tier, c.industry].filter(Boolean).join(' · '), { badge: c.relStatus }));

    /* 1 · Empanelment & compliance */
    const until = iso(c.empanelUntil), est = txt(c.empanelStatus);
    if (/pending/i.test(est)) put('empPending', at(c, 'Empanelment pending'));
    if (/expired/i.test(est) || (until && days(today, until) <= RULES.empanelWarnDays && !/not required/i.test(est)))
      put('empExpiring', at(c, until ? `Valid until ${until}` : 'Expired', { badge: until && until >= today && !/expired/i.test(est) ? `${days(today, until)} days` : 'Overdue' }));
    const cend = iso(c.contractEnd);
    if (cend && days(today, cend) <= RULES.contractWarnDays && !['Expired', 'Not required'].includes(c.contractStatus)) put('rates', at(c, `Contract / rates end ${cend}`));

    /* 2 · Proposals & commercials */
    for (const l of sm.lines) {
      if (!l.isLatest) continue;
      if (l.pipeline === 'process') {
        put('open', tag(propItem(l)));
        const sent = l.shareDate || '';
        if (sent && days(sent, today) >= RULES.noReplyDays) put('noReply', tag({ ...propItem(l), sub: `P.ID ${l.id} V${l.version} · sent ${days(sent, today)} days ago` }));
      } else if (l.fy === fy) put(l.pipeline === 'closed' ? 'won' : 'lost', tag(propItem(l)));
    }

    /* 3 · Purchase orders */
    for (const e of poAwaited(b, linked, today)) put('poAwaited', tag(egItem(e)));
    for (const p of b.po) {
      const u = poUsage(p, ecRows), st = poStatus(p, u, today), item = { name: `${p.client} — PO ${p.poNumber || p.poId}`, go: { path: `/po?po=${encodeURIComponent(p.poId)}` }, client: c.name };
      if (!['Closed', 'Expired'].includes(st) && u.balance > 0) { poBalance += u.balance; put('poBalance', { ...item, sub: p.scope || '', badge: st, right: showMoney ? inrS(u.balance) : '' }); }
      const end = iso(p.validTo);
      if (st === 'Active' && end && days(today, end) <= RULES.poExpiryDays) put('poExpiring', { ...item, sub: `Valid to ${end}`, badge: `${days(today, end)} days` });
    }

    /* 4 · Programs & delivery */
    for (const l of wonWithoutDates(sm, b, today)) put('datesPending', tag(propItem(l)));
    for (const e of sm.upcoming) { const d = iso(e.startDate); if (d >= today && days(today, d) <= RULES.sessionsAheadDays) put('sessions', tag(egItem(e))); }
    if (txt(c.openIssue)) put('issues', at(c, txt(c.openIssue)));

    /* 5 · Invoicing & collections */
    outstanding += sm.outstanding; overdue += sm.overdue;
    for (const d of sm.dues) {
      if (/invoice/i.test(d.stage)) put('toInvoice', tag(egItem(d.e, inrS(d.balance), 'finance')));
      else { put('due', tag(egItem(d.e, inrS(d.balance), 'finance'))); if (d.overdueDays > 0) put('overdue', tag({ ...egItem(d.e, inrS(d.balance), 'finance'), badge: `Overdue ${d.overdueDays}d` })); }
    }
    if (txt(c.invoiceIssue)) put('invIssue', at(c, [txt(c.invoiceIssue), c.invoiceIssueOwner && `owner ${c.invoiceIssueOwner}`].filter(Boolean).join(' · ')));

    /* 6 · Relationships & meetings */
    for (const f of openFollowUps(c, kids.actions)) {
      if (f.due && days(today, f.due) <= RULES.followUpDays) put('followUps', at(c, `${f.label} · ${f.due}`, { badge: f.due < today ? 'Overdue' : f.due === today ? 'Today' : '' }));
      if (f.due === today) put('today', at(c, f.label));
      if (!f.action && f.due && f.due < today) put('lateActions', at(c, `${f.label} · due ${f.due}${f.owner ? ` · ${f.owner}` : ''}`, { badge: `Overdue ${days(f.due, today)}d` }));
    }
    if (c.clientType === 'Existing') {
      const t = lastTouchOf(c, kids, sm);
      if (!t || days(t, today) >= RULES.noContactDays) put('noContact', at(c, t ? `Last contact ${t}, ${days(t, today)} days ago` : 'No contact recorded'));
    }
    if (c.health === 'Red') put('risk', at(c, txt(c.riskReason) || 'Relationship Health is Red'));
    for (const a of kids.actions) if (['', 'Open', 'In progress'].includes(txt(a.status)) && iso(a.due) && iso(a.due) < today)
      put('lateActions', at(c, `${a.action} · due ${iso(a.due)}${a.erOwner ? ` · ${a.erOwner}` : ''}`, { badge: `Overdue ${days(iso(a.due), today)}d` }));
  }
  return { q: k => Q[k] || [], outstanding, overdue, poBalance };
}

/** Average NPS score of the sessions that have a number in the NPS column, or null. */
export function npsOf(rows) {
  const v = rows.map(e => txt(e.nps)).filter(x => /^-?\d+(\.\d+)?%?$/.test(x)).map(parseFloat);
  return v.length ? Math.round(sum(v, x => x) / v.length) : null;
}
