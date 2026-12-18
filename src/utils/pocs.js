/** "Additional Client POCs" cell (BD Tracker): JSON list of { name, designation, email, phone }; plain text typed in Excel = one name. */
export const blankPoc = () => ({ name: '', email: '', phone: '', designation: '' });
export function parsePocs(v) {
  const txt = String(v ?? '').trim();
  if (!txt) return [];
  try {
    const a = JSON.parse(txt);
    if (Array.isArray(a)) return a.map(p => ({ ...blankPoc(), ...Object.fromEntries(Object.entries(p || {}).map(([k, x]) => [k, String(x ?? '')])) }));
  } catch { /* typed straight into Excel as plain text */ }
  return [{ ...blankPoc(), name: txt }];
}
