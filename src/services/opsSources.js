/**
 * opsSources.js — reads every tracker the Ops Checklist follows (rules: opsSyncRules.js).
 * A tracker that cannot be read is named in `failed`; its steps then keep what they show now.
 */
import FLOW_URLS from '../config/powerAutomate.js';
import { getAllEngagementsCached, getContentDevTracker, peekList } from './api.js';
import { getPOs, poConfigured, splitIdx } from './poApi.js';
import { getVendorServices } from './leadsVendorsApi.js';
import { getClientDirectory, peekClientDirectory, clientsConfigured } from './clientsApi.js';
import { contactsOf } from './directoryCache.js';

const s = v => String(v ?? '').trim();
let lastFailed = {};          // failures of the last fresh read — a saved older copy is never trusted to reopen a step

/**
 * fresh: true  → read Excel now (page load, refresh)
 * fresh: false → copies already loaded in this session (opening an engagement)
 * trips: TravelTable rows held by the Ops page (null = table not there); trips.stale = saved copy, not used.
 */
export async function loadSources({ fresh = true, trips = [], directory = false } = {}) {
  const failed = {};
  const read = async (name, on, peek, get) => {
    if (!on) return [];
    if (!fresh && lastFailed[name]) { failed[name] = lastFailed[name]; return []; }
    const copy = fresh ? null : peek();
    if (copy) return copy;
    try { return (await get()) || []; } catch (e) { failed[name] = String(e?.message || e); return []; }
  };
  const [ecRows, pos, cdt, vendors] = await Promise.all([
    read('ec', true, () => null, () => getAllEngagementsCached({ force: fresh })),
    read('po', poConfigured(), () => peekList('po'), getPOs),
    read('cdt', !!FLOW_URLS.CONTENT_DEV_CRUD, () => peekList('cdt'), getContentDevTracker),
    read('vendors', !!FLOW_URLS.VENDOR_CRUD, () => peekList('vendors'), getVendorServices),
    // Client Directory (5 tables): only for the Client SPOC name; its failure changes no step
    clientsConfigured() && (directory || !peekClientDirectory()) ? getClientDirectory().catch(() => null) : null,
  ]);
  if (fresh) lastFailed = { ...failed };
  if (trips?.stale) failed.travel = String(trips.stale);
  return indexSources({ ecRows, pos, cdt, vendors, trips: trips || [], failed, spocOf: primaryContact });
}

/** Primary contact of a client in the Client Directory, or ''. */
function primaryContact(company) {
  const p = contactsOf(s(company)).find(c => /yes/i.test(c.primary) && !/former|left/i.test(c.status));
  return s(p?.fullName);
}

/** Rows → lookups by EC Index. */
export function indexSources({ ecRows = [], pos = [], cdt = [], vendors = [], trips = [], failed = {}, spocOf = () => '' }) {
  const group = (rows, keys) => { const out = {}; for (const r of rows) for (const k of keys(r)) (out[k] ||= []).push(r); return out; };
  return {
    ecRows, vendors, failed, spocOf,
    posBy: group(pos, p => splitIdx(p.indexes)),
    cdtBy: Object.fromEntries(cdt.filter(r => s(r.engagementKey)).map(r => [s(r.engagementKey), r])),
    tripsBy: group(trips, t => [s(t['EC Index'])].filter(Boolean)),
  };
}
