/** accessApi.js — loads the admin control tables into accessState (through the Admin CRUD flow). */
import { ADMIN_TABLES, adminList, isAdminCrudReady, runLimited } from './adminApi.js';
import { fetchDepartments } from './departmentsApi.js';
import { getAccess, needsDepartments, setAccess } from './accessState.js';

const TABLES = ['controls', 'features', 'settings', 'notifications', 'announcements'];
export const ACCESS_REFRESH_MS = 15 * 60 * 1000;
let running = null;

/** A table that cannot be read keeps its last known rows. */
export function loadAccess() {
  if (!isAdminCrudReady()) return Promise.resolve();
  return (running ||= (async () => {
    try {
      const patch = { at: Date.now() };
      await runLimited(TABLES.map(t => async () => {
        try { patch[t] = (await adminList(t)).filter(r => String(r[ADMIN_TABLES[t].key] ?? '').trim()); }
        catch (e) { console.warn(`[Admin controls] ${t} not loaded: ${e.message}`); }
      }), 2);
      if (needsDepartments({ ...getAccess(), ...patch })) {
        try { patch.departments = await fetchDepartments(); } catch { /* keep the last list */ }
      }
      setAccess(patch);
    } finally { running = null; }
  })());
}
