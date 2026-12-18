/**
 * Client follow-ups kept in ActionTable (no extra columns). Pure functions, no I/O.
 * A follow-up typed in Log Interaction becomes an action: Context "From INT-0012", Status Open → Done, Closed On.
 * The client's Next Follow-up Date / Next Action always show its earliest open follow-up. A follow-up typed
 * straight on the client (or before 18 Dec 2026) has no action yet; it gets one when it is closed or joined by another.
 */
const txt = v => String(v ?? '').trim();
const iso = v => (txt(v).match(/^\d{4}-\d{2}-\d{2}/) || [''])[0];
const key = v => txt(v).toLowerCase().replace(/\s+/g, ' ');
export const DEFAULT_ACTION = 'Follow up';

export const isOpen = a => ['', 'Open', 'In progress'].includes(txt(a.status));
export const isFollowUp = a => /^(From INT-\d+|Client follow-up)/i.test(txt(a.context));
export const hasFollowUp = c => !!(iso(c?.nextFollowUp) || txt(c?.nextAction));
/** Next Step / date typed in Log Interaction that really asks for a follow-up ("No action needed", "None", "NA" with no date do not). */
export const needsFollowUp = (step, due) => !!iso(due) || (!!txt(step) && !/^(no (further |more )?(action|follow)|none|nil|n\.?\/?a\.?$|not (required|needed))/i.test(txt(step)));
export const ofClient = (c, actions) => (actions || []).filter(a => (txt(a.clientId) ? a.clientId === c.clientId : key(a.clientName) === key(c.name)));
const matches = (c, a) => iso(c.nextFollowUp) === iso(a.due) && key(c.nextAction || DEFAULT_ACTION) === key(a.action || DEFAULT_ACTION);

/** The open action that is the client's current follow-up — or null (none, or typed straight on the client). */
export const currentAction = (c, actions) => (hasFollowUp(c) ? ofClient(c, actions).find(a => isOpen(a) && matches(c, a)) || null : null);
/** The action made from one interaction (latest first when there are several) — or null. */
export const actionOfInteraction = (id, actions) => {
  const l = (actions || []).filter(a => new RegExp(`^From ${id}\\b`, 'i').test(txt(a.context)));
  return l.find(isOpen) || l[0] || null;
};
/** Everything still to follow up for a client: [{ label, due, owner, action|null }], each follow-up once. */
export function openFollowUps(c, actions) {
  const own = ofClient(c, actions), cur = currentAction(c, actions);
  const list = own.filter(a => isOpen(a) && (isFollowUp(a) || a === cur)).map(a => ({ label: txt(a.action) || DEFAULT_ACTION, due: iso(a.due), owner: txt(a.erOwner), action: a }));
  if (hasFollowUp(c) && !cur) list.push({ label: txt(c.nextAction) || DEFAULT_ACTION, due: iso(c.nextFollowUp), owner: txt(c.owner), action: null });
  return list.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
}
/** Context text when a follow-up is closed / re-opened. */
export const closeNote = (context, by) => `${openNote(context)}${by ? ` · Closed by ${by}` : ''}`;
export const openNote = context => txt(context).replace(/ · Closed by .*$/, '');

/**
 * Client fields to change so they show the earliest open follow-up. {} = nothing to change.
 * `touched` = follow-ups just closed / changed / deleted ({ action, due }). A follow-up typed on the client by hand is left alone.
 */
export function clientChanges(c, actions, touched = []) {
  const fu = ofClient(c, actions).filter(isFollowUp);
  if (hasFollowUp(c) && ![...fu, ...touched].some(a => a && matches(c, a))) return {};
  const next = fu.filter(isOpen).sort((a, b) => (iso(a.due) || '9999').localeCompare(iso(b.due) || '9999'))[0];
  const want = { nextFollowUp: next ? iso(next.due) : '', nextAction: next ? txt(next.action) : '' };
  return want.nextFollowUp === iso(c.nextFollowUp) && want.nextAction === txt(c.nextAction) ? {} : want;
}
