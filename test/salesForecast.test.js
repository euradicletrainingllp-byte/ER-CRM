import { describe, it, expect } from 'vitest';
import { buildSalesForecast, unlinkedOverlap } from '../src/services/salesForecast.js';

const Q = { 2023: [25, 25, 25, 25], 2024: [30, 30, 30, 30], 2025: [40, 40, 40, 36], 2026: [60, 50, 60, 31], 2027: [4, 0, 0, 0] };
const run = (x = {}) => buildSalesForecast({ fy: 2026, curQ: 2, quartersOf: y => Q[y] || null,
  poBook: [{ st: 'Active', balance: 50 }, { st: 'Active', balance: -5 }, { st: 'Expired', balance: 9 }, { st: 'Closed', balance: 7 }], openProposals: [{ value: 100 }, { value: 0 }], ...x });

describe('sales forecast', () => {
  it('adds the four factors; only the Jan–Mar gap', () => {
    const f = run();
    expect([f.revenue, f.orderBook, f.gap, f.expiredBalance]).toEqual([201, 50, 5, 9]);
    expect(f.proposals).toBeCloseTo(34);
    expect(f.total).toBeCloseTo(290);
  });
  it('gap is never negative, and covers later quarters early in the year', () => {
    expect(run({ quartersOf: y => (y === 2026 ? [60, 50, 60, 90] : Q[y]) }).gap).toBe(0);
    expect(run({ curQ: 0, quartersOf: y => (y === 2026 ? [20, 10, 0, 0] : Q[y]) }).gap).toBe(30 + 40 + 36);
  });
  it('later years compound the 3-year average growth, never below dated sessions', () => {
    const f = run(), g = (290 / 100) ** (1 / 3) - 1;
    expect(f.growth).toBeCloseTo(g);
    expect(f.future.map(y => y.fy)).toEqual([2027, 2028, 2029]);
    expect(f.future[2].total).toBeCloseTo(290 * (1 + g) ** 3);
    expect(run({ quartersOf: y => (y === 2027 ? [9999, 0, 0, 0] : Q[y]) }).future[0].total).toBe(9999);
  });
  it('flags unlinked sessions of clients with a PO balance', () => {
    const o = unlinkedOverlap([{ po: { client: 'Ford' }, balance: 10 }], [{ company: 'Ford', price: 25, engagementKey: '1' }, { company: 'Ford', price: 5, engagementKey: '2' }, { company: 'LG', price: 5, engagementKey: '3' }], new Set(['2']), x => x);
    expect([o.rows.length, o.value]).toEqual([1, 10]);
  });
});
