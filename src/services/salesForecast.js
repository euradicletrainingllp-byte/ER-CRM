/**
 * Sales forecast (Dashboard → Sales). Pure functions, no I/O.
 *
 * This FY  = Revenue + Order Book not yet in Revenue + Open Proposals × WIN_RATE + last-year gap
 *   Revenue        sessions dated in this FY (delivered + scheduled + tentative)
 *   Order Book     Σ balance of live POs (PO value − linked sessions); Closed, Expired and negative balances are left out
 *   Open Proposals latest version of every In Process proposal, BD Proposal Value
 *   Last-year gap  for Jan–Mar, and for any other quarter still to come: max(0, last year's quarter − already in this
 *                  year's quarter). Only the gap is added, so sessions already dated there are not counted twice.
 * Later FY = previous FY's forecast × (1 + growth), never below what is already dated in that FY
 *   growth         (this FY's forecast ÷ revenue of the oldest of the last 3 FYs) ^ (1 ÷ years between) − 1
 */
export const WIN_RATE = 0.34;
export const YEARS_AHEAD = 3;
const YEARS_BACK = 3;
const Q_MONTHS = ['Apr–Jun', 'Jul–Sep', 'Oct–Dec', 'Jan–Mar'];
const sum = l => l.reduce((t, v) => t + (Number(v) || 0), 0);

/**
 * fy / curQ      current FY start year · current quarter (0 = Apr–Jun)
 * quartersOf(y)  [Q1..Q4] revenue of a FY, or null when unknown
 * poBook         [{ st, balance }] · openProposals [{ value }]
 */
export function buildSalesForecast({ fy, curQ, quartersOf, poBook = [], openProposals = [], winRate = WIN_RATE, yearsAhead = YEARS_AHEAD }) {
  const totalOf = y => sum(quartersOf(y) || []);
  const cur = quartersOf(fy) || [0, 0, 0, 0], last = quartersOf(fy - 1) || [0, 0, 0, 0];

  const revenue = sum(cur);
  const openPos = poBook.filter(r => r.balance > 0 && !/^(closed|expired)$/i.test(r.st || ''));
  const expiredBalance = sum(poBook.filter(r => r.balance > 0 && /^expired$/i.test(r.st || '')).map(r => r.balance));
  const orderBook = sum(openPos.map(r => r.balance));
  const openValue = sum(openProposals.map(p => p.value));
  const proposals = openValue * winRate;
  const gaps = [0, 1, 2, 3].filter(q => q === 3 || q > curQ)
    .map(q => ({ q, label: Q_MONTHS[q], last: last[q] || 0, booked: cur[q] || 0, gap: Math.max(0, (last[q] || 0) - (cur[q] || 0)) }));
  const gap = sum(gaps.map(g => g.gap));
  const total = revenue + orderBook + proposals + gap;

  const past = [];
  for (let y = fy - YEARS_BACK; y < fy; y++) { const t = totalOf(y); if (t > 0) past.push({ fy: y, total: t }); }
  const base = past[0] || null;
  const growth = base && total > 0 ? (total / base.total) ** (1 / (fy - base.fy)) - 1 : 0;

  const future = [];
  let prev = total;
  for (let i = 1; i <= yearsAhead; i++) {
    const booked = totalOf(fy + i), est = prev * (1 + growth), t = Math.max(est, booked);
    future.push({ fy: fy + i, prev, booked, total: t, estimate: t - booked, growthPct: prev ? (t / prev - 1) * 100 : 0 });
    prev = t;
  }
  const lastTotal = totalOf(fy - 1);
  return { fy, winRate, revenue, orderBook, openPos, expiredBalance, openValue, proposals, gaps, gap, gapLabel: gaps.map(g => g.label).join(', '),
    total, growthPct: lastTotal ? (total / lastTotal - 1) * 100 : null, past, base, growth, future };
}

/** This FY's sessions that are not linked to any PO, for clients that still have a PO balance (possible double count). */
export function unlinkedOverlap(openPos, sessions, linkedIds, clientKey) {
  const bal = new Map();
  openPos.forEach(r => { const k = clientKey(r.po.client); if (k) bal.set(k, (bal.get(k) || 0) + r.balance); });
  const rows = sessions.filter(e => e.price > 0 && bal.has(clientKey(e.company)) && !linkedIds.has(String(e.engagementKey)));
  const by = new Map();
  rows.forEach(e => { const k = clientKey(e.company); by.set(k, (by.get(k) || 0) + e.price); });
  return { rows, value: sum([...by].map(([k, v]) => Math.min(v, bal.get(k)))) };
}
