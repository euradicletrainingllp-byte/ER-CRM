/**
 * liveSettings.js — applies SettingsTable values to the rules the CRM calculates with.
 * A missing or invalid value falls back to the default below. Open pages pick a change up when reopened.
 */
import { getAccess, subscribeAccess } from './accessState.js';
import { RULES } from './controlTower.js';
import { RISK_RULES } from './founderInsights.js';
import { setTaxRates } from './money.js';

const days = (fallback, set, used) => ({ type: 'days', fallback, set, used });
export const SETTINGS = {
  noReplyDays:       days(30, v => { RULES.noReplyDays = v; }, 'Control Tower'),
  noContactDays:     days(60, v => { RULES.noContactDays = v; }, 'Control Tower'),
  followUpDays:      days(7,  v => { RULES.followUpDays = v; }, 'Control Tower'),
  sessionsAheadDays: days(14, v => { RULES.sessionsAheadDays = v; }, 'Control Tower'),
  contractWarnDays:  days(60, v => { RULES.contractWarnDays = v; }, 'Control Tower'),
  empanelWarnDays:   days(60, v => { RULES.empanelWarnDays = v; }, 'Control Tower'),
  poExpiryDays:      days(30, v => { RULES.poExpiryDays = v; }, 'Control Tower'),
  staleDays:         days(60, v => { RISK_RULES.staleDays = v; }, "Founder's Desk"),
  invoiceLateDays:   days(7,  v => { RISK_RULES.invoiceLateDays = v; }, "Founder's Desk"),
  gstRate: { type: 'rate', fallback: 0.18, set: v => setTaxRates({ gst: v }), used: 'Finance, dashboards' },
  tdsRate: { type: 'rate', fallback: 0.10, set: v => setTaxRates({ tds: v }), used: 'Finance, dashboards' },
};

/** Number when valid, else null. Days: whole, 1–365. Rate: 0–0.5 (0% to 50%). */
export function readSetting(key, value) {
  const def = SETTINGS[key], t = String(value ?? '').trim(), n = Number(t);
  if (!def || t === '' || !Number.isFinite(n)) return null;
  return def.type === 'rate' ? (n >= 0 && n <= 0.5 ? n : null) : (Number.isInteger(n) && n >= 1 && n <= 365 ? n : null);
}

export function applySettings() {
  const rows = new Map(getAccess().settings.map(r => [String(r.Key ?? '').trim(), r.Value]));
  for (const [k, d] of Object.entries(SETTINGS)) d.set(readSetting(k, rows.get(k)) ?? d.fallback);
}
applySettings();
subscribeAccess(applySettings);
