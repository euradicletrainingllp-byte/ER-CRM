/**
 * Development Categories — the fixed list used by Program Interest (Lead Tracker) and
 * Development Category (Solution Tracker). Categories added in the CRM live in Excel
 * (Client_Directory.xlsx → CategoryTable) — see services/categoriesApi.js.
 */
export const DEV_CATEGORIES = [
  'Power Skills Enablement',
  'Leadership Development',
  'DEI & Culture Building',
  'Consulting & Talent Management',
  'Digital & Business Transformation',
  'Commercial & Sales Enablement (CSE)',
  'Creative Solutions (CS)',
  'Assessment & Development Centers',
];

const txt = v => String(v ?? '').replace(/\s+/g, ' ').trim();
/** Compare key: "Commercial and Sales Enablement" = "Commercial & Sales Enablement (CSE)". */
export const categoryKey = v => txt(v).toLowerCase().replace(/\(.*?\)/g, '').replace(/&/g, 'and').replace(/centres?\b/g, 'centers').replace(/[^a-z0-9]/g, '');

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    p = c;
  }
  return p[b.length];
}
const PRESET = new Map(DEV_CATEGORIES.map(c => [categoryKey(c), c]));

/** Old spellings / typos of the 8 categories → the standard name. Anything else is returned unchanged. */
export function canonicalCategory(v) {
  const s = txt(v), k = categoryKey(s);
  if (!k) return s;
  if (PRESET.has(k)) return PRESET.get(k);
  if (k.length >= 10) for (const [pk, name] of PRESET) if (lev(k, pk) <= 2) return name;
  return s;
}

/** Category in `list` that the new name repeats (same words, a typo, or only part of an existing name) — or ''. */
export function similarCategory(name, list = DEV_CATEGORIES) {
  const k = categoryKey(name);
  if (!k) return '';
  return list.find(c => { const ck = categoryKey(c); return ck === k || (k.length >= 6 && (lev(ck, k) <= 2 || ck.startsWith(k) || ck.endsWith(k))); }) || '';
}

/** Program Interest cell ("A; B") ↔ list. */
export const splitCategories = v => [...new Set(txt(v).split(/\s*;\s*/).map(canonicalCategory).filter(Boolean))];
export const joinCategories = list => [...new Set(list.map(txt).filter(Boolean))].join('; ');
