import { describe, it, expect } from 'vitest';
import { needsFollowUp, currentAction, openFollowUps, clientChanges, closeNote, openNote, actionOfInteraction } from '../src/services/followUps.js';

const A = (id, action, due, x = {}) => ({ actionId: id, clientId: 'CL-001', action, due, status: 'Open', context: 'From INT-0001', ...x });
const C = (nextAction = '', nextFollowUp = '') => ({ clientId: 'CL-001', name: 'Ford', nextAction, nextFollowUp });

describe('client follow-ups', () => {
  it('closing the current one moves the client to the next, then to blank', () => {
    const a = A('AC-1', 'Send PO', '2026-12-20'), b = A('AC-2', 'Call back', '2026-12-28', { context: 'From INT-0002' });
    const c = C('Send PO', '2026-12-20');
    expect(currentAction(c, [a, b])).toBe(a);
    expect(clientChanges(c, [{ ...a, status: 'Done' }, b])).toEqual({ nextFollowUp: '2026-12-28', nextAction: 'Call back' });
    expect(clientChanges(C('Call back', '2026-12-28'), [{ ...a, status: 'Done' }, { ...b, status: 'Done' }])).toEqual({ nextFollowUp: '', nextAction: '' });
  });
  it('re-opening puts it back on the client', () => {
    expect(clientChanges(C(), [A('AC-1', 'Send PO', '2026-12-20')])).toEqual({ nextFollowUp: '2026-12-20', nextAction: 'Send PO' });
  });
  it('leaves a follow-up typed on the client alone, and lists each follow-up once', () => {
    const c = C('Share deck', '2026-12-19'), a = A('AC-1', 'Send PO', '2026-12-20');
    expect(clientChanges(c, [{ ...a, status: 'Done' }])).toEqual({});
    expect(clientChanges(c, [], [{ action: 'Share deck', due: '2026-12-19' }])).toEqual({ nextFollowUp: '', nextAction: '' });
    expect(openFollowUps(c, [a]).map(f => f.label)).toEqual(['Share deck', 'Send PO']);
    expect(openFollowUps(C('Send PO', '2026-12-20'), [a])).toHaveLength(1);
  });
  it('a blank next step counts as "Follow up"; other clients are ignored', () => {
    expect(currentAction(C('', '2026-12-20'), [A('AC-1', 'Follow up', '2026-12-20')])).toBeTruthy();
    expect(currentAction(C('', '2026-12-20'), [A('AC-1', 'Follow up', '2026-12-20', { clientId: 'CL-002' })])).toBeNull();
  });
  it('"No action needed" does not create a follow-up', () => {
    for (const x of ['No action needed', 'No action needed now', 'No action until they are back', 'None', 'NA', 'N/A', '']) expect(needsFollowUp(x, '')).toBe(false);
    for (const x of ['Follow up', 'Call', 'SK to follow up', 'Name the SPOC']) expect(needsFollowUp(x, '')).toBe(true);
    expect(needsFollowUp('None', '2026-12-23')).toBe(true);
  });
  it('closed-by note and interaction link', () => {
    expect(closeNote('From INT-0012', 'Revanth')).toBe('From INT-0012 · Closed by Revanth');
    expect(openNote('From INT-0012 · Closed by Revanth')).toBe('From INT-0012');
    expect(actionOfInteraction('INT-001', [A('AC-1', 'x', '', { context: 'From INT-0012' })])).toBeNull();
  });
});
