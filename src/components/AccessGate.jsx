/**
 * AccessGate — pauses the CRM for suspended / expired accounts and keeps the admin controls fresh.
 * AccessBanners — maintenance notice and announcements above every page.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useMsal } from '@azure/msal-react';
import { AlertTriangle, CheckCircle2, Eye, Info, UserX, Wrench, X } from 'lucide-react';
import { usePermissions } from '../hooks/usePermissions.js';
import { ACCESS_REFRESH_MS, loadAccess } from '../services/accessApi.js';
import { announcementsFor, getAccess, isReadOnly, maintenanceOn, maintenanceText, setAccessUser, statusOf, subscribeAccess, viewAsEmail } from '../services/accessState.js';
import '../services/liveSettings.js';
import { endAuditSession, firstTimeThisSession, flushSoon, logEvent } from '../services/auditLogger.js';
import { ADMIN_EMAIL } from '../config/permissions.js';
import '../styles/accessControls.css';

export const useAccess = () => useSyncExternalStore(subscribeAccess, getAccess);

export function AccessGate({ children }) {
  useAccess();
  const { email } = usePermissions();
  const { instance } = useMsal();
  setAccessUser(email);                      // the save guard in api.js needs it before any page loads
  const status = statusOf(email);

  useEffect(() => {
    loadAccess();
    const check = () => { if (document.visibilityState === 'visible' && Date.now() - getAccess().at > ACCESS_REFRESH_MS) loadAccess(); };
    const t = setInterval(check, 60 * 1000);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', check); };
  }, []);
  useEffect(() => {
    if (status !== 'active' && !viewAsEmail() && firstTimeThisSession(`paused:${email}`)) {
      logEvent({ Category: 'ACCESS', Action: 'PAGE_DENIED', Module: 'auth', RecordLabel: `Account ${status}`, Result: 'FAILED' });
    }
  }, [status, email]);

  if (status === 'active') return children;
  const signOut = async () => {
    logEvent({ Category: 'AUTH', Action: 'LOGOUT', Module: 'auth' });
    try { await flushSoon(); } catch { /* ignore */ }
    endAuditSession();
    instance.logoutRedirect({ postLogoutRedirectUri: window.location.origin });
  };
  return (
    <div className="ag-page">
      <div className="ag-box" role="alert">
        <UserX size={44} strokeWidth={1.5} />
        <h1>{status === 'expired' ? 'CRM access has ended' : 'CRM access is paused'}</h1>
        <p>Signed in as <b>{email}</b></p>
        <p>To restore access, contact <a href={`mailto:${ADMIN_EMAIL}`}>{ADMIN_EMAIL}</a>.</p>
        {viewAsEmail() ? <a className="btn btn-outline" href="/?as=off">Stop viewing as this person</a>
          : <button type="button" className="btn btn-outline" onClick={signOut}>Sign out</button>}
      </div>
    </div>
  );
}

const DISMISSED = 'ercrm.announce.closed.v1';
const readClosed = () => { try { const v = JSON.parse(localStorage.getItem(DISMISSED) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const ICON = { warning: AlertTriangle, success: CheckCircle2 };
/** Closing is remembered per browser; an edited announcement shows again. */
const closeKey = a => `${a.AnnouncementID}|${a.Title}|${a.Message}`;

export function AnnouncementBanner({ a, onClose }) {
  const type = String(a.Type || 'Info').toLowerCase();
  const I = ICON[type] || Info;
  return (
    <div className={`ag-banner ${type}`} role="status">
      <I size={16} /><div>{a.Title && <b>{a.Title}</b>}{a.Message && <span>{a.Message}</span>}</div>
      {onClose && <button type="button" onClick={onClose} aria-label="Close announcement"><X size={14} /></button>}
    </div>
  );
}

export function AccessBanners() {
  useAccess();
  const { email } = usePermissions();
  const [closed, setClosed] = useState(readClosed);
  const close = a => {
    const next = [...closed, closeKey(a)].slice(-50);
    setClosed(next);
    try { localStorage.setItem(DISMISSED, JSON.stringify(next)); } catch { /* ignore */ }
  };
  const as = viewAsEmail();
  return (
    <>
      {as && <div className="ag-banner view" role="status"><Eye size={16} /><div><b>Viewing as {as}</b><span>Local test view. Saving is off.</span></div><a href="/?as=off">Stop</a></div>}
      {maintenanceOn() && (
        <div className="ag-banner warning" role="status"><Wrench size={16} />
          <div><b>Maintenance mode</b><span>{maintenanceText()}{!isReadOnly(email) && ' This account can still save.'}</span></div></div>
      )}
      {announcementsFor(email).filter(a => !closed.includes(closeKey(a))).map(a => <AnnouncementBanner key={a.AnnouncementID} a={a} onClose={() => close(a)} />)}
    </>
  );
}
