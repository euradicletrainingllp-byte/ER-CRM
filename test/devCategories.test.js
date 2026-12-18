import { describe, it, expect } from 'vitest';
import { DEV_CATEGORIES, canonicalCategory, similarCategory, splitCategories, joinCategories } from '../src/config/devCategories.js';

describe('development categories', () => {
  it('maps old spellings to the standard name', () => {
    expect(canonicalCategory('Commercial and Sales Enablemet')).toBe('Commercial & Sales Enablement (CSE)');
    expect(canonicalCategory('Creative Solutions')).toBe('Creative Solutions (CS)');
    expect(canonicalCategory('Assessment & Development Centres')).toBe('Assessment & Development Centers');
    expect(canonicalCategory('Negotiation')).toBe('Negotiation');
    for (const c of DEV_CATEGORIES) expect(canonicalCategory(c)).toBe(c);
  });
  it('blocks near-duplicates but allows a really new one', () => {
    expect(similarCategory('leadership  developmnt')).toBe('Leadership Development');
    expect(similarCategory('Leadership')).toBe('Leadership Development');
    expect(similarCategory('AI Readiness')).toBe('');
  });
  it('round-trips the Program Interest cell', () => {
    const two = [DEV_CATEGORIES[0], DEV_CATEGORIES[5]];
    expect(splitCategories(joinCategories(two))).toEqual(two);
    expect(splitCategories('Leadership, Negotiation')).toEqual(['Leadership, Negotiation']);
  });
});
