/**
 * Development Categories added in the CRM — Client_Directory.xlsx → CategoryTable
 * (columns: Category ID, Category, Added By, Added On), through the CLIENTS_CRUD flow.
 * Until that table and its Key map entry exist the CRM simply offers the 8 fixed categories.
 * Renaming / removing a category is done in Excel.
 */
import { _callFlow as callFlow, _getField as getField, _rememberList as rememberList, _withDecodedKeys as withDecodedKeys, peekList } from './api.js';
import { DEV_CATEGORIES, similarCategory } from '../config/devCategories.js';

const TABLE = 'CategoryTable', LIST = 'dev-categories', MISSING = 'ercrm.categories.missing';
const txt = v => String(v ?? '').replace(/\s+/g, ' ').trim();
const rowsOf = d => (Array.isArray(d?.value) ? d.value : Array.isArray(d) ? d : []);
let probe = null;

async function read() {
  const rows = rowsOf(await callFlow('CLIENTS_CRUD', { action: 'get', table: TABLE })).map(withDecodedKeys)
    .map(r => ({ id: txt(getField(r, 'Category ID', 'Category_ID', 'CategoryID')), name: txt(getField(r, 'Category')) })).filter(r => r.name);
  try { localStorage.removeItem(MISSING); } catch { /* ignore */ }
  return rememberList(LIST, rows) || rows;
}

/** Fixed categories + added ones. */
export function categoryList() {
  const extra = (peekList(LIST) || []).map(r => r.name);
  return [...DEV_CATEGORIES, ...extra.filter((n, i) => extra.indexOf(n) === i && !DEV_CATEGORIES.includes(n))];
}

/** Loads the added categories once per session. A missing table is not asked for again for an hour. */
export function ensureCategories() {
  if (probe) return probe;
  try { if (Date.now() - Number(localStorage.getItem(MISSING) || 0) < 36e5) return Promise.resolve(); } catch { /* ignore */ }
  probe = read().then(() => {}).catch(() => { try { localStorage.setItem(MISSING, String(Date.now())); } catch { /* ignore */ } });
  return probe;
}

/** Adds a category for everyone. Resolves to its name; throws with a clear message on a near-duplicate. */
export async function addCategory(name, by = '') {
  const n = txt(name).replace(/;/g, ',');
  if (n.length < 3) throw new Error('Type the category name first.');
  let rows;
  try { rows = await read(); }
  catch (e) {
    throw new Error(/unknown table|not ?found|40[04]|no table/i.test(String(e?.message || e))
      ? 'New categories cannot be saved yet: CategoryTable is not set up in Client_Directory.xlsx (see docs/CHANGELOG.md, 18 Dec 2026).'
      : `The category list could not be read from Excel. ${e?.message || e}`);
  }
  const dup = similarCategory(n, categoryList());
  if (dup) throw Object.assign(new Error(`Already covered by “${dup}”.`), { existing: dup });
  const max = Math.max(0, ...rows.map(r => Number(r.id.replace(/\D/g, '')) || 0));
  const id = `CAT-${String(max + 1).padStart(3, '0')}`;
  await callFlow('CLIENTS_CRUD', { action: 'create', table: TABLE, sno: id, 'Category ID': id, Category: n, 'Added By': by, 'Added On': new Date().toISOString().slice(0, 10) });
  rememberList(LIST, [...rows, { id, name: n }]);
  return n;
}
