/**
 * Development Category fields — fixed list, no free text.
 *   CategorySelect       one category  (Solution Tracker)
 *   CategoryMultiSelect  several, stored as "A; B" (Lead Tracker → Program Interest)
 * "+ Add new" saves the category to CategoryTable for everyone. A value typed before the list was
 * frozen stays visible (marked "old value") until somebody picks a category instead.
 */
import { useEffect, useState } from 'react';
import { useMsal } from '@azure/msal-react';
import { onListChange } from '../services/api.js';
import { categoryList, ensureCategories, addCategory } from '../services/categoriesApi.js';
import { canonicalCategory, splitCategories, joinCategories } from '../config/devCategories.js';

function useCategories() {
  const [list, setList] = useState(categoryList);
  useEffect(() => { const off = onListChange(n => { if (n === 'dev-categories') setList(categoryList()); }); ensureCategories(); return off; }, []);
  return list;
}

function AddNew({ onAdded, onClose }) {
  const { accounts } = useMsal();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const save = async () => {
    if (busy || !name.trim()) return;
    setBusy(true); setErr(null);
    try { onAdded(await addCategory(name, accounts[0]?.name || accounts[0]?.username || '')); }
    catch (e) { setErr(e); setBusy(false); }
  };
  return (
    <div style={{ marginTop: 6 }}>
      <div style={{ display: 'flex', gap: 6 }}>
        <input className="form-input" style={{ flex: 1, minWidth: 0 }} autoFocus value={name} placeholder="New category name" aria-label="New category name"
          onChange={e => { setName(e.target.value); setErr(null); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save(); } if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }} />
        <button type="button" className="btn btn-primary btn-sm" disabled={busy || !name.trim()} onClick={save}>{busy ? 'Adding…' : 'Add'}</button>
        <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
      {err && <div className="ep-err" style={{ margin: '6px 0 0' }}>{err.message}{err.existing && <> <button type="button" className="ep-use" onClick={() => onAdded(err.existing)}>Use it</button></>}</div>}
    </div>
  );
}

export function CategorySelect({ value, onChange, style, className }) {
  const list = useCategories();
  const [adding, setAdding] = useState(false);
  const v = canonicalCategory(value);
  return (
    <>
      <select className={className} style={style} value={v} onChange={e => (e.target.value === '__new__' ? setAdding(true) : onChange(e.target.value))}>
        <option value="">— Select —</option>
        {list.map(o => <option key={o} value={o}>{o}</option>)}
        {v && !list.includes(v) && <option value={v}>{v} (old value)</option>}
        <option value="__new__">+ Add new category…</option>
      </select>
      {adding && <AddNew onClose={() => setAdding(false)} onAdded={n => { setAdding(false); onChange(n); }} />}
    </>
  );
}

export function CategoryMultiSelect({ value, onChange }) {
  const list = useCategories();
  const [adding, setAdding] = useState(false);
  const sel = splitCategories(value);
  const toggle = c => onChange(joinCategories(sel.includes(c) ? sel.filter(x => x !== c) : [...sel, c]));
  return (
    <>
      <div className="cat-chips" role="group" aria-label="Program interest">
        {[...list, ...sel.filter(s => !list.includes(s))].map(c => {
          const on = sel.includes(c);
          return (
            <button type="button" key={c} className={`cat-chip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggle(c)}>
              {on ? '✓ ' : ''}{c}{!list.includes(c) ? ' (old value)' : ''}
            </button>
          );
        })}
        <button type="button" className="cat-chip add" onClick={() => setAdding(true)}>+ Add new</button>
      </div>
      {adding && <AddNew onClose={() => setAdding(false)} onAdded={n => { setAdding(false); onChange(joinCategories([...sel, n])); }} />}
    </>
  );
}
