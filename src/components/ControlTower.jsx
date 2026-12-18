/**
 * Client Directory → two added views. The existing views are unchanged.
 *   ControlTower   page tab: portfolio tiles, six work areas, interaction log, daily focus (services/controlTower.js)
 *   Account360     client tab: the six-section account summary
 */
import { useMemo, useState } from 'react';
import { ShieldCheck, FileText, ReceiptText, CalendarDays, Wallet, Users, MessageSquare, Crosshair, Building2, Pencil, Plus } from 'lucide-react';
import KpiListModal, { inrS } from './KpiListModal.jsx';
import { buildControlTower, wonWithoutDates, poAwaited, lastTouchOf, npsOf, RULES } from '../services/controlTower.js';
import { actionOfInteraction, isOpen, hasFollowUp } from '../services/followUps.js';
import { splitIdx } from '../services/poApi.js';
import { columnReady } from '../services/clientsApi.js';
import { collectedOf } from '../services/money.js';
import { consultantsOf } from '../services/client360.js';
import '../styles/controlTower.css';

const txt = v => String(v ?? '').trim();
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtD = (v, year = true) => { const m = txt(v).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]} ${MON[+m[2] - 1]}${year ? ` ${m[1]}` : ''}` : ''; };
const n2 = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/* [icon, title, page that must be readable, source, [[queue, label, tone, how]]] */
const buildAreas = () => [      // a function: the day counts come from Admin Panel → Settings
  [ShieldCheck, 'Empanelment & compliance', 'clients', 'Client Directory', [
    ['empPending', 'Pending with client or procurement', 'warn', 'Empanelment Status = Pending.'],
    ['empExpiring', `Expired or expiring in ${RULES.empanelWarnDays} days`, 'bad', `Empanelment Status = Expired, or Valid Until falls in the next ${RULES.empanelWarnDays} days (or has passed).`],
    ['rates', 'Rate agreement to renew', 'warn', `Contract End Date within ${RULES.contractWarnDays} days, or already passed and not marked Expired / Not required.`]]],
  [FileText, 'Proposals & commercials', 'bd', 'BD Tracker', [
    ['open', 'In process', '', 'Latest version of every In Process proposal.'],
    ['noReply', `No client reply for ${RULES.noReplyDays}+ days`, 'bad', `In Process proposals submitted to the client ${RULES.noReplyDays} or more days ago.`],
    ['won', 'Won this FY', '', 'Latest version, Won, dated in this FY.'], ['lost', 'Lost this FY', '', 'Latest version, Lost, dated in this FY.']]],
  [ReceiptText, 'Purchase orders', 'po', 'PO Tracker, Engagement Calendar', [
    ['poAwaited', 'PO awaited', 'bad', "This FY's sessions with a price, not linked to a PO in the PO Tracker, and Contract Status Pending or blank."],
    ['poBalance', 'POs with balance left to schedule', '', 'Open POs whose value is more than their linked sessions.'],
    ['poExpiring', `Expiring in ${RULES.poExpiryDays} days`, 'warn', `Active POs with Valid To in the next ${RULES.poExpiryDays} days.`]]],
  [CalendarDays, 'Programs & delivery', 'engagement', 'Engagement Calendar, BD Tracker', [
    ['datesPending', 'Won, dates pending', 'warn', 'Won proposals with no session in the Engagement Calendar (matched by Proposal Link, else by program topic).'],
    ['sessions', `Sessions in next ${RULES.sessionsAheadDays} days`, '', `Scheduled and tentative sessions starting in the next ${RULES.sessionsAheadDays} days.`],
    ['issues', 'Open issues', 'bad', 'Clients with text in Open Issue.']]],
  [Wallet, 'Invoicing & collections', 'finance', 'Finance Tracker', [
    ['toInvoice', 'Session over, invoice not raised', 'warn', 'Finance stage To Invoice or Invoice Overdue.'],
    ['overdue', 'Overdue payments', 'bad', 'Invoices unpaid more than 30 days after the invoice date.'],
    ['invIssue', 'Invoice queries open', 'warn', 'Clients with text in Invoice Issue.']]],
  [Users, 'Relationships & meetings', 'clients', 'Client Directory', [
    ['followUps', `Follow-ups due in ${RULES.followUpDays} days`, '', `Next Follow-up Date in the next ${RULES.followUpDays} days, or overdue.`],
    ['noContact', `No contact for ${RULES.noContactDays}+ days`, 'bad', `Existing clients whose last interaction or session is ${RULES.noContactDays}+ days old, or not recorded.`],
    ['risk', 'Accounts at risk', 'bad', 'Relationship Health = Red.']]],
];

export function ControlTower({ clients, total, kidsOf, w, showMoney, canSee, filtered, onViewLog, onOpenClient, unlinked }) {
  const t = useMemo(() => buildControlTower({ clients, kidsOf, index: w.index, ecRows: w.world?.rows.ec || [], showMoney }), [clients, kidsOf, w.index, w.world, showMoney]);
  const AREAS = useMemo(buildAreas, []);
  const [list, setList] = useState(null);
  const can = page => page === 'clients' || (page === 'finance' ? showMoney : canSee(page));
  const ready = !!w.index, wait = page => !ready && page !== 'clients';
  const open = (title, items, how) => setList({ title, items, how });
  const log = useMemo(() => clients.flatMap(c => kidsOf(c.clientId).interactions.map(i => ({ ...i, c }))).sort((a, b) => txt(b.date).localeCompare(txt(a.date))).slice(0, 6), [clients, kidsOf]);

  const poActs = [...t.q('poAwaited'), ...t.q('poExpiring')];
  const tiles = [
    ['clients', 'Active accounts', t.q('active'), '', `of ${total} in the directory`, '', 'Client Type = Existing.'],
    ['bd', 'Open proposals', t.q('open'), '', 'awaiting client decision', '', 'Latest version of every In Process proposal.'],
    ['bd', 'Programs to schedule', t.q('datesPending'), '', 'won, dates pending', '', 'Won proposals with no session in the Engagement Calendar (matched by Proposal Link, else by program topic).'],
    ['po', 'Open PO actions', poActs, '', 'PO awaited or expiring', poActs.length ? 'bad' : '', 'PO awaited + POs expiring in 30 days.'],
    ['finance', 'Receivables', t.q('due'), inrS(t.outstanding), `${inrS(t.overdue)} overdue`, t.overdue > 0 ? 'bad' : '', 'Invoiced and not yet received, net of TDS (Finance Tracker).'],
  ].filter(([p]) => can(p));
  const focus = [['Overdue actions', 'lateActions', 'Open actions past their due date.', 'clients'], ['Follow-ups today', 'today', 'Next Follow-up Date = today.', 'clients'],
    ['Programs with dates pending', 'datesPending', 'Won proposals with no session in the Engagement Calendar.', 'bd'], ['Client issues open', 'issues', 'Clients with text in Open Issue.', 'clients']].filter(f => can(f[3]));

  return (
    <div className="tracker-scroll cl-scroll"><div className="ct">
      {w.failed.length > 0 && <div className="ct-note warn">Some trackers could not be read, so counts may be low: {w.failed.join(' | ')}</div>}
      {(filtered || unlinked > 0) && <div className="ct-note">{filtered && <span>Showing {clients.length} of {total} clients (search and filters apply).</span>} {unlinked > 0 && <span>{n2(unlinked, 'client name')} in the trackers {unlinked === 1 ? 'is' : 'are'} not in the directory and not counted here.</span>}</div>}
      <div className="ct-tiles">{tiles.map(([p, l, items, val, sub, tone, how]) => (
        <button type="button" key={l} className={`ct-tile${tone && !wait(p) ? ` ${tone}` : ''}`} onClick={() => open(l, items, how)}><span>{l}</span><b>{wait(p) ? '…' : val || items.length}</b><em>{sub}</em></button>))}</div>

      <div className="ct-areas">{AREAS.map(([I, title, page, src, rows]) => (
        <section key={title} className="ct-card"><h2><I size={18} />{title}</h2>
          {!can(page) ? <p className="ct-muted">No access to this tracker.</p> : rows.map(([k, label, tone, how]) => { const items = t.q(k); return (
            <button type="button" key={k} className="ct-row" onClick={() => open(label, items, how)}><span>{label}</span><b className={items.length ? tone : 'zero'}>{wait(page) ? '…' : items.length}</b></button>); })}
          <small>{src}</small></section>))}</div>

      <div className="ct-bottom">
        <section className="ct-card ct-log"><h2><MessageSquare size={18} />Interaction log, all accounts<button type="button" className="ct-link" onClick={onViewLog}>View all</button></h2>
          {!log.length ? <p className="ct-muted">No interactions logged yet. Use “Log interaction” above.</p> : <div className="table-wrap"><table className="lv-table"><thead><tr><th>Date</th><th>Client / POC</th><th>Channel</th><th>Topic</th><th>Decision / next step</th><th>Linked to</th></tr></thead>
            <tbody>{log.map(i => <tr key={i.interactionId} onClick={() => onOpenClient(i.c.clientId)} style={{ cursor: 'pointer' }}><td>{fmtD(i.date, false)}</td><td><b>{i.c.name}</b><br />{i.clientAttendees}</td><td>{i.type || '—'}</td>
              <td>{i.topic || txt(i.summary).slice(0, 60)}</td><td>{[i.outcome, i.nextStep].filter(Boolean).join(' · ').slice(0, 110) || '—'}</td><td>{i.linkedTo ? <span className="ct-chip">{i.linkedTo}</span> : '—'}</td></tr>)}</tbody></table></div>}</section>
        <section className="ct-focus"><h2><Crosshair size={18} />Daily focus</h2>
          {focus.map(([l, k, how, p]) => <button type="button" key={k} onClick={() => open(l, t.q(k), how)}><span>{l}</span><b>{wait(p) ? '…' : t.q(k).length}</b></button>)}</section>
      </div>
      {list && <KpiListModal title={list.title} items={list.items} how={list.how} onClose={() => setList(null)} />}
    </div></div>
  );
}

/** Rows for the Control Tower Excel export: one line per item in the work areas. */
export function towerRows(args, can) {
  const t = buildControlTower(args);
  return buildAreas().filter(a => can(a[2])).flatMap(([, title, , , rows]) => rows.flatMap(([k, label]) => t.q(k).map(i => ({ area: title, item: label, client: i.client, name: i.name, detail: i.sub, status: i.badge || '', value: i.right ?? '' }))));
}
export const TOWER_COLS = [['area', 'Area'], ['item', 'Item'], ['client', 'Client'], ['name', 'Record'], ['detail', 'Details'], ['status', 'Status'], ['value', 'Value']].map(([key, label]) => ({ key, label }));

/** Follow-up state of one interaction: Mark done button, or when it was closed. Nothing for logs made before follow-ups had actions. */
export function FollowUpState({ it, actions, canDo, busy, onDone }) {
  const a = actionOfInteraction(it.interactionId, actions);
  if (!a) return null;
  if (isOpen(a)) return canDo ? <button type="button" className="ct-done" disabled={busy} onClick={() => onDone(a)}>Mark done</button> : <span className="ct-chip">Open</span>;
  return <span className="ct-chip ok" title={a.context}>{a.status}{a.closedOn ? ` ${fmtD(a.closedOn, false)}` : ''}</span>;
}

/* ─── Account 360 ─── */
const Fld = ({ l, children, tone }) => <div className="ct-fld"><span>{l}</span><b className={tone || ''}>{children === '' || children == null || children === false ? '—' : children}</b></div>;
const Sec = ({ I, t, link, onLink, src, children }) => (
  <section className="ct-card ct-sec"><h2><I size={18} />{t}{link && <button type="button" className="ct-link" onClick={onLink}>{link}</button>}</h2><div className="ct-flds">{children}</div><small>{src}</small></section>);

export function Account360({ c, kids, sm, bucket, showMoney, canSee, perm, loading, onEdit, onAdd, onEditKid, onTab, saving, onFollowUpDone, onToggleAction }) {
  if (!sm || !bucket) return <div className="lv-empty" style={{ margin: 14 }}>{loading ? 'Reading the trackers…' : 'Tracker data could not be loaded. Use “Re-read trackers” above.'}</div>;
  const people = kids.contacts.filter(p => !['Former contact', 'Left organisation'].includes(p.status));
  const poc = people.find(p => p.primary === 'Yes') || people[0];
  const logs = [...kids.interactions].sort((a, b) => txt(b.date).localeCompare(txt(a.date)));
  const done = bucket.ec.filter(e => /deliver|complet/i.test(txt(e.status))).sort((a, b) => txt(b.startDate).localeCompare(txt(a.startDate)));
  const nx = sm.next, pending = wonWithoutDates(sm, bucket), awaited = poAwaited(bucket, new Set(bucket.po.flatMap(p => splitIdx(p.indexes))));
  const po = [...bucket.po].sort((a, b) => txt(b.poDate).localeCompare(txt(a.poDate)))[0];
  const paid = bucket.ec.filter(e => txt(e.receivedDate) && collectedOf(e).gross > 0).sort((a, b) => txt(b.receivedDate).localeCompare(txt(a.receivedDate)))[0];
  const firm = sm.upcoming.filter(e => !/tentative/i.test(txt(e.status))).length, nps = npsOf(bucket.ec);
  const toInv = sm.dues.filter(d => /invoice/i.test(d.stage)).length, raised = bucket.ec.filter(e => txt(e.invoice)).length;
  const touch = lastTouchOf(c, kids, sm), last = logs[0];
  const bd = showMoney || canSee('bd'), pm = showMoney || canSee('po');
  const noCols = perm.update && !columnReady('clients', 'empanelStatus');
  const edit = perm.update ? 'Edit' : '';
  return (
    <div className="ct a360">
      {noCols && <div className="ct-note">Empanelment, engagement level, risk, preferred consultant and issue fields can be filled once their columns are added to ClientTable in Excel.</div>}
      <div className="ct-secs">
        <Sec I={Building2} t="1. Client profile" link={edit} onLink={onEdit} src="Client Directory, Engagement Calendar">
          <Fld l="Primary POC">{poc && [poc.fullName, poc.designation].filter(Boolean).join(', ')}</Fld>
          <Fld l="Email / phone">{poc && [poc.email, poc.mobile].filter(Boolean).join(' · ')}</Fld>
          <Fld l="Other stakeholders">{people.length > 1 ? n2(people.length - 1, 'contact') : ''}</Fld>
          <Fld l="Business units">{c.businessUnit}</Fld><Fld l="Locations">{c.locations || c.hqCity}</Fld>
          <Fld l="Programs delivered">{sm.delivered ? `${n2(sm.delivered, 'session')}, ${n2(new Set(done.map(e => txt(e.topic))).size, 'program')}` : ''}</Fld>
          <Fld l="Preferred consultant">{c.preferredConsultant}</Fld><Fld l="Geography">{c.geography}</Fld>
        </Sec>
        <Sec I={Users} t="2. Relationship" link={edit} onLink={onEdit} src="Client Directory, interaction log">
          <Fld l="Account owner (KAM)">{c.owner}</Fld><Fld l="Client since">{c.clientSince || sm.firstSession.slice(0, 4)}</Fld>
          <Fld l="Last contact">{touch && `${fmtD(touch)}${last && txt(last.date).startsWith(touch) && last.type ? `, ${last.type}` : ''}`}</Fld>
          <Fld l="Last program">{done[0] && `${txt(done[0].topic)}, ${fmtD(done[0].startDate, false)}`}</Fld>
          <Fld l="Client engagement" tone={{ High: 'ok', Low: 'bad', Medium: 'warn' }[c.engagementLevel]}>{c.engagementLevel}</Fld>
          <Fld l="Growth opportunity">{c.opportunities}</Fld>
          <Fld l="Relationship risk" tone={c.health === 'Red' ? 'bad' : ''}>{c.riskReason || (c.health === 'Red' ? 'Health is Red' : '')}</Fld>
          <Fld l="Next action">{!hasFollowUp(c) ? '' : <>{[c.nextAction, fmtD(c.nextFollowUp, false)].filter(Boolean).join(', ')}{perm.update && hasFollowUp(c) && <> <button type="button" className="ct-done" disabled={saving} onClick={onFollowUpDone}>Mark done</button></>}</>}</Fld>
        </Sec>
        <Sec I={ShieldCheck} t="3. Empanelment & commercial" link="Open proposals" onLink={() => onTab('bd')} src="Client Directory, BD Tracker, PO Tracker">
          <Fld l="Empanelment status" tone={{ Active: 'ok', Pending: 'warn', Expired: 'bad' }[c.empanelStatus]}>{c.empanelStatus}</Fld><Fld l="Valid until">{fmtD(c.empanelUntil)}</Fld>
          {showMoney && <><Fld l="Standard day rate">{Number(c.dayRate) ? inrS(c.dayRate) : ''}</Fld><Fld l="Billing terms">{c.payDays !== '' && c.payDays != null ? `${c.payDays} days ${txt(c.payBasis).toLowerCase()}` : ''}</Fld></>}
          <Fld l="Proposals">{sm.proposals ? `${sm.won} won, ${sm.lost} lost, ${sm.open} open` : 'None'}</Fld>
          {bd && <Fld l="Open proposal value">{sm.open ? inrS(sm.openValue) : ''}</Fld>}
          <Fld l="POs" tone={awaited.length ? 'warn' : ''}>{`${bucket.po.length} received, ${awaited.length} awaited`}</Fld>
          <Fld l="Latest PO">{po && [po.poNumber || po.poId, pm && Number(po.value) ? inrS(po.value) : '', po.scope].filter(Boolean).join(', ')}</Fld>
        </Sec>
        <Sec I={CalendarDays} t="4. Programs & delivery" link="Open engagements" onLink={() => onTab('ec')} src="Engagement Calendar, Ops Checklist">
          <Fld l="Ongoing programs">{new Set(sm.upcoming.map(e => txt(e.topic))).size || ''}</Fld><Fld l="Upcoming program">{nx && `${fmtD(nx.startDate, false)}, ${txt(nx.topic) || 'topic not set'}`}</Fld>
          <Fld l="Confirmed dates">{firm ? n2(firm, 'session') : ''}</Fld><Fld l="Dates pending" tone={pending.length ? 'warn' : ''}>{pending.length ? n2(pending.length, 'program') : 'None'}</Fld>
          <Fld l="Consultant assigned" tone={nx && !consultantsOf(nx).length ? 'bad' : ''}>{nx && (consultantsOf(nx).join(', ') || 'Not assigned')}</Fld><Fld l="Operations POC">{sm.opsUpcoming[0]?.internalPoc}</Fld>
          <Fld l="Open issue" tone={c.openIssue ? 'bad' : ''}>{c.openIssue}</Fld><Fld l="Feedback / NPS">{[sm.feedbackAvg != null && `${sm.feedbackAvg} of 5`, nps != null && `NPS ${nps}`].filter(Boolean).join(', ')}</Fld>
        </Sec>
        {showMoney && <Sec I={Wallet} t="5. Finance & invoicing" link="Open finance" onLink={() => onTab('finance')} src="Finance Tracker, Client Directory">
          <Fld l="Invoices">{`${raised} raised, ${toInv} to raise`}</Fld><Fld l="Outstanding">{inrS(sm.outstanding)}</Fld>
          <Fld l="Overdue" tone={sm.overdue ? 'bad' : ''}>{sm.overdue ? `${inrS(sm.overdue)}, ${sm.maxOverdue} days` : 'None'}</Fld>
          <Fld l="Last payment">{paid && `${inrS(collectedOf(paid).gross)}, ${fmtD(paid.receivedDate)}`}</Fld>
          <Fld l="Billing process / POC">{[c.portal, c.invoiceContact].filter(Boolean).join(', ')}</Fld>
          <Fld l="Invoice issue / owner" tone={c.invoiceIssue ? 'bad' : ''}>{[c.invoiceIssue, c.invoiceIssueOwner].filter(Boolean).join(', ')}</Fld>
        </Sec>}
        <section className="ct-card ct-sec"><h2><MessageSquare size={18} />{showMoney ? 6 : 5}. Interactions & next actions{perm.create && <button type="button" className="ct-link" onClick={() => onAdd('interactions')}><Plus size={13} />Log</button>}</h2>
          {!logs.length ? <p className="ct-muted">No interactions logged yet.</p> : <div className="table-wrap"><table className="lv-table"><thead><tr><th>Date / channel</th><th>Topic</th><th>Decision</th><th>Next action / date</th><th>Linked to</th><th /></tr></thead>
            <tbody>{logs.slice(0, 4).map(i => <tr key={i.interactionId}><td>{fmtD(i.date, false)}<br /><span className="lv-muted">{i.type}</span></td><td>{i.topic || txt(i.summary).slice(0, 50)}</td><td>{txt(i.outcome).slice(0, 90) || '—'}</td>
              <td>{i.nextStep || '—'}<br /><span className="lv-muted">{fmtD(i.nextFollowUp, false)}</span> <FollowUpState it={i} actions={kids.actions} canDo={perm.update} busy={saving} onDone={onToggleAction} /></td><td>{i.linkedTo ? <span className="ct-chip">{i.linkedTo}</span> : '—'}</td>
              <td>{perm.update && <button type="button" className="cl-icon-btn" aria-label="Edit interaction" title="Edit" onClick={() => onEditKid('interactions', i)}><Pencil size={14} /></button>}</td></tr>)}</tbody></table></div>}
          <small>Interaction log</small></section>
      </div>
    </div>
  );
}
