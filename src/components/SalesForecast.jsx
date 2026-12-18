/** Sales Forecast — this FY and the next 3 (Dashboard → Sales). Calculation: services/salesForecast.js */
import { useMemo } from 'react';
import { ChartBox, Kpi, NV, PU, GD, bOpts, fmtInr, fmtShort, inrAxis, fyTiny, fyLong } from './erdCharts.jsx';
import { egItem, propItem, inrS } from './KpiListModal.jsx';
import { buildSalesForecast, unlinkedOverlap } from '../services/salesForecast.js';
import { splitIdx } from '../services/poApi.js';

const MV = '#AA78A6', LM = '#D9C3D7', LIGHT = 'rgba(124,92,191,0.28)';
const pct = v => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`);

export default function SalesForecast({ fy, curQ, quartersOf, sessions, poBook, openProposals, target, clientKey, show }) {
  const f = useMemo(() => buildSalesForecast({ fy, curQ, quartersOf, poBook, openProposals }), [fy, curQ, sessions, poBook, openProposals]);   // eslint-disable-line react-hooks/exhaustive-deps
  const overlap = useMemo(() => unlinkedOverlap(f.openPos, sessions.filter(e => e.fy === fy), new Set(poBook.flatMap(r => splitIdx(r.po.indexes))), clientKey),
    [f, sessions, poBook, fy, clientKey]);
  const win = `${Math.round(f.winRate * 100)}%`;
  const noValue = openProposals.filter(p => !(p.value > 0)).length;
  const g = (f.growth * 100).toFixed(1);

  const factors = useMemo(() => [
    { key: 'rev', label: 'Revenue', color: NV, value: f.revenue, calc: 'Delivered + scheduled + tentative sessions dated in this FY', src: 'Engagement Calendar',
      items: () => sessions.filter(e => e.fy === fy).map(e => egItem(e)) },
    { key: 'ob', label: 'Order Book', color: PU, value: f.orderBook, calc: 'PO value − sessions linked to the PO (open POs only)', src: 'PO Tracker',
      items: () => f.openPos.map(r => ({ name: `${r.po.client} — PO ${r.po.poNumber || r.po.poId}`, sub: `PO value ${inrS(r.booked)} · in calendar ${inrS(r.confirmed)}`, badge: r.st, right: inrS(r.balance) })) },
    { key: 'pr', label: `Open Proposals × ${win}`, color: MV, value: f.proposals, calc: `${fmtInr(f.openValue)} In Process × ${win}`, src: 'BD Tracker',
      items: () => openProposals.map(p => propItem(p)) },
    { key: 'gap', label: 'Last-year gap', color: LM, value: f.gap,
      calc: f.gaps.map(x => `${x.label}: last year ${fmtInr(x.last)} − already dated ${fmtInr(x.booked)}`).join(' · '), src: 'Quarterly revenue',
      items: () => f.gaps.map(x => ({ name: x.label, sub: `Last year ${inrS(x.last)} − already dated this year ${inrS(x.booked)} (never below 0)`, right: inrS(x.gap) })) },
  ], [f, sessions, openProposals, fy, win]);

  const estItems = y => { const r = f.future.find(x => x.fy === y); return r ? [
    { name: 'Previous FY forecast', sub: fyLong(y - 1), right: inrS(r.prev) }, { name: 'Average yearly growth', sub: f.base ? `${fyLong(f.base.fy)} → ${fyLong(fy)}` : 'No earlier year', right: `${g}%` },
    { name: 'Already dated in the calendar', sub: 'Included in the forecast', right: inrS(r.booked) }, { name: 'Forecast', sub: fyLong(y), right: inrS(r.total) }] : []; };

  const stepCfg = useMemo(() => {
    let at = 0;
    const bars = factors.map(x => { const b = [at, at + x.value]; at += x.value; return b; });
    const labels = [...factors.map(x => (x.key === 'pr' ? ['Open Proposals', `× ${win}`] : x.label)), 'Forecast'], vals = [...factors.map(x => x.value), f.total];
    const ds = [{ label: 'Amount', data: [...bars, [0, f.total]], backgroundColor: [...factors.map(x => x.color), NV], borderRadius: 4, maxBarThickness: 70, order: 2,
      datalabels: { display: true, anchor: 'end', align: 'end', color: '#374151', font: { size: 12, weight: '700' }, formatter: (_, c) => fmtInr(vals[c.dataIndex]) } }];
    if (target > 0) ds.push({ type: 'line', label: `FY target ${fmtInr(target)}`, data: labels.map(() => target), borderColor: GD, borderWidth: 2, borderDash: [6, 4], pointRadius: 0, order: 1, datalabels: { display: false } });
    return { type: 'bar', data: { labels, datasets: ds }, options: { ...inrAxis(bOpts(false, false), 'y'), layout: { padding: { top: 24 } },
      plugins: { legend: { display: target > 0, position: 'bottom', labels: { filter: i => i.text !== 'Amount' } },
        tooltip: { callbacks: { label: c => (c.dataset.type === 'line' ? c.dataset.label : fmtInr(vals[c.dataIndex])) } } } } };
  }, [factors, f, target, win]);

  const fyCfg = useMemo(() => {
    const years = [...f.past, { fy, total: f.total }, ...f.future], P = f.past.length;
    const at = (i, v) => years.map((_, j) => (j === i ? v : 0));
    const ds = [
      { label: 'Revenue', backgroundColor: NV, data: years.map((y, j) => (j < P ? y.total : j === P ? f.revenue : y.booked)) },
      ...factors.slice(1).map(x => ({ label: x.label, backgroundColor: x.color, data: at(P, x.value) })),
      { label: 'Estimate', backgroundColor: LIGHT, borderColor: PU, borderWidth: 1, data: years.map((y, j) => (j > P ? y.estimate : 0)) },
    ].map(d => ({ ...d, stack: 's', maxBarThickness: 64 }));
    const topOf = j => ds.reduce((t, d, i) => (d.data[j] > 0 ? i : t), -1);
    return { type: 'bar', data: { labels: years.map(y => fyTiny(y.fy)), datasets: ds }, options: { ...inrAxis(bOpts(true, false), 'y'), layout: { padding: { top: 24 } },
      plugins: { legend: { position: 'bottom' },
        datalabels: { display: c => c.datasetIndex === topOf(c.dataIndex), anchor: 'end', align: 'end', color: '#374151', font: { size: 12, weight: '700' }, formatter: (_, c) => fmtShort(years[c.dataIndex].total) },
        tooltip: { filter: c => c.raw > 0, callbacks: { label: c => `${c.dataset.label}: ${fmtInr(c.raw)}`, footer: i => (i.length ? `Total: ${fmtInr(years[i[0].dataIndex].total)}` : '') } } } } };
  }, [factors, f, fy]);

  const factorList = label => (factors.find(x => label.startsWith(x.key === 'pr' ? 'Open Proposals' : x.label))?.items() || factors.map(x => ({ name: x.label, sub: x.calc, right: inrS(x.value) })));
  const notes = [
    !poBook.length && 'No POs loaded from the PO Tracker, so Order Book is 0.',
    noValue > 0 && `${noValue} open proposal${noValue > 1 ? 's have' : ' has'} no BD value and add${noValue > 1 ? '' : 's'} ₹0.`,
    f.expiredBalance > 0 && `${fmtInr(f.expiredBalance)} balance on expired POs is left out.`,
  ].filter(Boolean);

  return (
    <>
      <div className="s-band"><span className="s-band-tag" style={{ background: MV }}>Sales Forecast</span>
        <span className="s-band-txt">Revenue + Order Book not yet in Revenue + (Open Proposals × {win}) + last-year gap ({f.gapLabel}) · next {f.future.length} years at {g}% average yearly growth</span></div>
      <div className="kg g4">
        <Kpi tone="nv" label={`Forecast · ${fyTiny(fy)}`} value={fmtInr(f.total)} sub={`${pct(f.growthPct)} vs last FY${target > 0 ? ` · ${Math.round((f.total / target) * 100)}% of target` : ''}`}
          list={() => factors.map(x => ({ name: x.label, sub: x.calc, right: inrS(x.value) }))} how={`Revenue + Order Book + Open Proposals × ${win} + last-year gap.`} />
        {f.future.map(y => (
          <Kpi key={y.fy} tone="pu" label={`Estimate · ${fyTiny(y.fy)}`} value={fmtInr(y.total)} sub={`${pct(y.growthPct)} · ${fmtInr(y.booked)} already dated`}
            list={() => estItems(y.fy)} how={`${fyTiny(y.fy - 1)} forecast × (1 + ${g}%), never below sessions already dated.`} />))}
      </div>
      <div className="cg c11">
        <div className="card"><h3>How {fyLong(fy)} adds up</h3><div className="cs">Each factor of the forecast, ending in the total</div>
          <ChartBox config={stepCfg} title="Sales forecast" how="Tap a bar to see the records behind it." listFor={lb => factorList(lb.replace(',', ' '))} /></div>
        <div className="card"><h3>Sales by Financial Year</h3><div className="cs">Past years actual · this FY by factor · next {f.future.length} years estimated</div>
          <ChartBox config={fyCfg} title="Sales by FY" how="Past years = revenue by session start date. Later years = previous FY forecast × (1 + average yearly growth)." listFor={(lb, dsl) => {
            const y = [...f.past.map(p => p.fy), fy, ...f.future.map(p => p.fy)].find(v => fyTiny(v) === lb);
            if (y > fy) return dsl === 'Revenue' ? sessions.filter(e => e.fy === y).map(e => egItem(e)) : estItems(y);
            if (y === fy) return factorList(dsl);
            const rows = sessions.filter(e => e.fy === y).map(e => egItem(e));
            return rows.length ? rows : [{ name: fyLong(y), sub: 'Report figure', right: inrS(f.past.find(p => p.fy === y)?.total) }];
          }} /></div>
      </div>
      <div className="cg c1"><div className="card"><h3>Forecast factors — {fyLong(fy)}</h3><div className="cs">Tap a row to see its records</div>
        <div className="s-scroll"><table className="mt">
          <thead><tr><th>Factor</th><th>Calculation</th><th>Source</th><th className="nr">Amount</th></tr></thead>
          <tbody>
            {factors.map(x => (
              <tr key={x.key} className="sl-click" onClick={() => show(x.label, x.items, x.calc)}>
                <td style={{ fontWeight: 600 }}><span style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: x.color, marginRight: 8 }} />{x.label}</td>
                <td style={{ fontSize: 12.5 }}>{x.calc}</td><td style={{ fontSize: 12.5 }}>{x.src}</td><td className="nr">{fmtInr(x.value)}</td></tr>))}
            <tr className="tot"><td colSpan={3}>Forecast</td><td className="nr">{fmtInr(f.total)}</td></tr>
          </tbody></table></div>
        {notes.length > 0 && <div className="mt-note">{notes.join(' ')}</div>}
        {overlap.value > 0 && <div className="mt-note sl-click" style={{ color: '#9A6700' }} onClick={() => show('Sessions not linked to a PO', () => overlap.rows.map(e => egItem(e)), 'These clients still have a PO balance. Link the session to its PO in the PO Tracker if it belongs there.')}>
          ⚠ Up to {fmtInr(overlap.value)} may be counted twice: {overlap.rows.length} session{overlap.rows.length > 1 ? 's' : ''} of clients with an open PO {overlap.rows.length > 1 ? 'are' : 'is'} not linked to it. Tap to review.</div>}
      </div></div>
    </>
  );
}
