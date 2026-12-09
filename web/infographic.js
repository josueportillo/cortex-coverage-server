/* Infographic report for a coverage assessment: one data model, rendered as a standalone HTML page
   (also used for the PDF) and as a PowerPoint deck (also used for Google Slides).
   Placeholder design in a Cortex-like style (dark navy, Cortex green, orange accent); a proper template comes later.
   No Claude calls: every number comes from the saved assessment. */
window.CCAInfographic = (function () {
  const C = { navy: '0B1622', navy2: '13263A', green: '00C48C', green2: '00A676', orange: 'FA582D', amber: 'F2A900', red: 'E5484D', gray: '8A99A8', ink: '0F1F2E', mute: '5B6B7B', line: 'DCE3EA', paper: 'F4F7FA' };
  const VCOL = { full: C.green, partial: C.amber, none: C.red, not_assessable: C.gray };
  const VLAB = { full: 'Full coverage', partial: 'Partial coverage', none: 'No coverage', not_assessable: 'Not a detection' };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
  const KIND = k => /tim|xti|threat.?intel|indicator/i.test(k || '') ? 'TIM task' : /bioc/i.test(k || '') ? 'BIOC' : 'Correlation rule';
  const TACTIC_ORDER = ['Reconnaissance', 'Resource Development', 'Initial Access', 'Execution', 'Persistence', 'Privilege Escalation', 'Defense Evasion', 'Credential Access', 'Discovery', 'Lateral Movement', 'Collection', 'Command and Control', 'Exfiltration', 'Impact'];

  function techTacticMap(kb) {
    const votes = new Map();
    kb.forEach(a => {
      const tac = String(a['ATT&CK Tactic'] || '').split(',')[0].replace(/\(.*\)/, '').trim(); if (!tac) return;
      for (const m of String(a['ATT&CK Technique'] || '').matchAll(/T\d{4}/g)) {
        const v = votes.get(m[0]) || new Map(); v.set(tac, (v.get(tac) || 0) + 1); votes.set(m[0], v);
      }
    });
    const out = new Map(); votes.forEach((v, t) => out.set(t, [...v].sort((x, y) => y[1] - x[1])[0][0])); return out;
  }
  function dataSources(req) {
    return String(req || '').replace(/Requires (one of )?the following data sources?:?/i, '').split(/\s+OR\s+|,|;|\n/).map(s => s.replace(/^\s*-\s*/, '').trim()).filter(s => s && s.length < 90);
  }

  function data({ uc, res, kb, meta, file, when, kbInfo }) {
    const byName = new Map(kb.map(a => [a.name, a])), t2t = techTacticMap(kb);
    const c = { full: 0, partial: 0, none: 0, not_assessable: 0, error: 0 };
    const alertUse = new Map(), dsUse = new Map(), tactics = new Map(), kinds = { 'Correlation rule': 0, BIOC: 0, 'TIM task': 0 }, sev = {};
    const gaps = [], items = [], dsAlerts = new Map();
    uc.forEach(u => {
      const r = res[u.id] || {}; const v = r.verdict in c ? r.verdict : 'error'; c[v]++;
      (r.alerts || []).forEach(n => {
        alertUse.set(n, (alertUse.get(n) || 0) + 1);
        dataSources((byName.get(n) || {})['Required Data']).forEach(d => { dsUse.set(d, (dsUse.get(d) || 0) + 1); if (!dsAlerts.has(d)) dsAlerts.set(d, new Set()); dsAlerts.get(d).add(n); });
      });
      const sg = r.suggestion && (v === 'none' || v === 'partial') ? r.suggestion : null;
      const item = { id: u.id, name: u.name || '(no name)', verdict: v, alerts: r.alerts || [], gap: r.gap || '', reasoning: String(r.reasoning || r.error || '').slice(0, 500), source: u.log_source || '', category: u.category || '', kind: sg ? KIND(sg.kind) : '', sugTitle: sg ? sg.title || '' : '', severity: sg ? sg.severity || '' : '', tactic: '' };
      items.push(item);
      if (v === 'error' || v === 'not_assessable') return;
      let tac = '';
      const a0 = byName.get((r.alerts || [])[0]); if (a0) tac = String(a0['ATT&CK Tactic'] || '').split(',')[0].replace(/\(.*\)/, '').trim();
      if (!tac) for (const t of (r.intent?.techniques || [])) { const id = String(t).match(/T\d{4}/)?.[0]; if (id && t2t.has(id)) { tac = t2t.get(id); break; } }
      tac = tac || 'Other / unmapped';
      item.tactic = tac;
      const row = tactics.get(tac) || { full: 0, partial: 0, none: 0 }; row[v]++; tactics.set(tac, row);
      if (r.suggestion && (v === 'none' || v === 'partial')) {
        const k = KIND(r.suggestion.kind); kinds[k]++; const s = r.suggestion.severity || 'Unrated'; sev[s] = (sev[s] || 0) + 1;
        gaps.push({ uc: u.name, verdict: v, kind: k, title: r.suggestion.title || '', severity: s });
      }
    });
    const assessable = c.full + c.partial + c.none;
    const sevRank = { Critical: 0, High: 1, Medium: 2, Low: 3 };
    gaps.sort((a, b) => (sevRank[a.severity] ?? 9) - (sevRank[b.severity] ?? 9));
    const noneFixed = gaps.filter(g => g.verdict === 'none').length;
    const tacticRows = [...tactics].map(([name, v]) => ({ name, ...v, total: v.full + v.partial + v.none }))
      .sort((a, b) => { const ia = TACTIC_ORDER.indexOf(a.name), ib = TACTIC_ORDER.indexOf(b.name); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || b.total - a.total; });
    const d = {
      customer: meta.customer || '', name: meta.name || 'Coverage assessment', siem: meta.siem || '', model: meta.model || '', file: file || '',
      when: when || new Date().toISOString(), kbAlerts: (kbInfo && kbInfo.alerts) || kb.length,
      total: uc.length, counts: c, assessable,
      fullPct: pct(c.full, assessable), coveredPct: pct(c.full + c.partial, assessable), projectedPct: pct(c.full + c.partial + noneFixed, assessable),
      alertsUsed: alertUse.size,
      topAlerts: [...alertUse].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, k]) => ({ name: n, uses: k, severity: (byName.get(n) || {}).Severity || '' })),
      dataSources: [...dsUse].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, k]) => ({ name: n, uses: k, alerts: [...(dsAlerts.get(n) || [])] })),
      items, alertInfo: Object.fromEntries([...alertUse.keys()].slice(0, 80).map(n => { const a = byName.get(n) || {}; return [n, { severity: a.Severity || '', required: a['Required Data'] || '', description: String(a.Description || '').slice(0, 400), tactic: a['ATT&CK Tactic'] || '' }]; })),
      tactics: tacticRows, kinds, severity: sev, gaps: gaps.slice(0, 12), gapCount: gaps.length,
    };
    d.highlights = [
      c.full && `${c.full} of ${pl(assessable, 'detection use case', 'detection use cases')} (${d.fullPct}%) ${c.full === 1 ? 'is' : 'are'} fully covered by built-in Cortex XSIAM analytics: no rule to write, tune or maintain.`,
      (c.full + c.partial) && `${pl(d.alertsUsed, 'out-of-the-box analytics alert covers', 'out-of-the-box analytics alerts cover')} ${pl(c.full + c.partial, 'use case', 'use cases')}, with behavioral baselines instead of static thresholds.`,
      c.partial && `${pl(c.partial, 'use case is', 'use cases are')} partially covered; the stated gaps are closed with targeted content.`,
      kinds['TIM task'] && `${pl(kinds['TIM task'], 'IOC or threat-intel use case moves', 'IOC and threat-intel use cases move')} to Threat Intel Management (XTI / TIM): feeds and automatic indicator matching replace list-based rules.`,
      (kinds['Correlation rule'] + kinds.BIOC) && `${pl(kinds['Correlation rule'] + kinds.BIOC, 'gap comes', 'gaps come')} with a drafted correlation rule or BIOC, ready for an engineer to validate.`,
      assessable && `Projected coverage with the suggested content: ${d.projectedPct}% (today out of the box: ${d.coveredPct}%).`,
      c.not_assessable && `${pl(c.not_assessable, 'item is a report, dashboard or health check', 'items are reports, dashboards or health checks')} rather than detections and need${c.not_assessable === 1 ? 's' : ''} no detection migration.`,
    ].filter(Boolean);
    return d;
  }

  /* ---------- HTML (standalone; also printed to PDF) ---------- */
  function donut(d, size) {
    const r = 70, cx = 90, cy = 90, sw = 26, L = 2 * Math.PI * r; let off = 0;
    const segs = ['full', 'partial', 'none', 'not_assessable'].map(k => {
      const v = d.counts[k], n = d.total || 1; if (!v) return '';
      const len = L * v / n, s = `<circle r="${r}" cx="${cx}" cy="${cy}" fill="none" stroke="#${VCOL[k]}" stroke-width="${sw}" stroke-dasharray="${len} ${L - len}" stroke-dashoffset="${-off}" transform="rotate(-90 ${cx} ${cy})"><title>${VLAB[k]}: ${v}</title></circle>`;
      off += len; return s;
    }).join('');
    return `<svg viewBox="0 0 180 180" width="${size}" height="${size}" role="img" aria-label="Coverage split"><circle r="${r}" cx="${cx}" cy="${cy}" fill="none" stroke="#E6ECF1" stroke-width="${sw}"/>${segs}<text x="90" y="88" text-anchor="middle" font-size="34" font-weight="700" fill="#${C.ink}">${d.coveredPct}%</text><text x="90" y="110" text-anchor="middle" font-size="11" fill="#${C.mute}">covered out of the box</text></svg>`;
  }
  function html(d) {
    const c = d.counts, date = new Date(d.when).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
    const kpi = (n, l, col, sub) => `<div class="kpi"><b style="color:#${col}">${n}</b><span>${l}</span>${sub ? `<small>${sub}</small>` : ''}</div>`;
    const maxT = Math.max(1, ...d.tactics.map(t => t.total));
    const tacRows = d.tactics.map(t => `<div class="trow"><span class="tn">${esc(t.name)}</span><div class="tbar" style="width:${Math.max(6, 100 * t.total / maxT)}%">${['full', 'partial', 'none'].map(k => t[k] ? `<i style="flex:${t[k]};background:#${VCOL[k]}" title="${VLAB[k]}: ${t[k]}"></i>` : '').join('')}</div><span class="tc">${t.full + t.partial}/${t.total}</span></div>`).join('');
    const kindTot = Object.values(d.kinds).reduce((a, b) => a + b, 0) || 1;
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.customer)} · Cortex XSIAM coverage</title>
<style>
@page{size:A4;margin:10mm}
*{box-sizing:border-box}html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;background:#${C.paper};color:#${C.ink};font:14px/1.5 "Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
.wrap{max-width:1040px;margin:0 auto;padding:24px}
.hero{background:linear-gradient(125deg,#${C.navy} 0%,#${C.navy2} 65%,#0E3B3A 100%);color:#fff;border-radius:18px;padding:34px 36px;position:relative;overflow:hidden}
.hero:after{content:"";position:absolute;right:-60px;top:-60px;width:260px;height:260px;border-radius:50%;border:38px solid rgba(0,196,140,.16)}
.eyebrow{font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:#${C.green};font-weight:700}
.hero h1{font-size:34px;line-height:1.12;margin:8px 0 6px;max-width:80%}
.hero p{margin:0;color:#B8C7D6}
.tags{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}.tags span{border:1px solid rgba(255,255,255,.22);border-radius:999px;padding:3px 12px;font-size:12.5px;color:#DDE7F0}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:18px 0}
.kpi{background:#fff;border-radius:14px;padding:16px 18px;border:1px solid #${C.line};border-top:4px solid #${C.green}}
.kpi b{display:block;font-size:34px;line-height:1.05}.kpi span{display:block;font-weight:600}.kpi small{color:#${C.mute}}
.card{background:#fff;border-radius:16px;border:1px solid #${C.line};padding:22px 24px;margin:0 0 16px;break-inside:avoid}
.card h2{font-size:18px;margin:0 0 12px;display:flex;align-items:center;gap:10px}.card h2:before{content:"";width:6px;height:20px;border-radius:3px;background:#${C.orange}}
.two{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.split{display:flex;gap:26px;align-items:center}
.legend{list-style:none;padding:0;margin:0}.legend li{display:flex;align-items:center;gap:10px;padding:5px 0;border-bottom:1px solid #EEF2F5}.legend i{width:12px;height:12px;border-radius:3px}.legend b{margin-left:auto}
.val{list-style:none;padding:0;margin:0}.val li{position:relative;padding:8px 0 8px 30px;border-bottom:1px solid #EEF2F5}.val li:before{content:"✓";position:absolute;left:0;top:7px;width:20px;height:20px;border-radius:50%;background:#${C.green};color:#fff;font-size:12px;display:grid;place-items:center;font-weight:700}
.proj{margin:14px 0 2px}.proj .lb{display:flex;justify-content:space-between;font-size:13px;color:#${C.mute}}
.pbar{height:16px;border-radius:999px;background:#EEF2F5;position:relative;overflow:hidden;margin:4px 0 10px}.pbar i{position:absolute;left:0;top:0;bottom:0;border-radius:999px}
.trow{display:grid;grid-template-columns:170px 1fr 52px;gap:10px;align-items:center;margin:6px 0;font-size:13px}
.tbar{display:flex;height:14px;border-radius:999px;overflow:hidden}.tbar i{display:block}
.tc{color:#${C.mute};text-align:right}.tn{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
table{width:100%;border-collapse:collapse;font-size:13px}th{text-align:left;color:#${C.mute};font-weight:600;border-bottom:2px solid #${C.line};padding:6px 8px}td{border-bottom:1px solid #EEF2F5;padding:6px 8px;vertical-align:top}
.pill{display:inline-block;border-radius:999px;padding:1px 9px;font-size:11.5px;font-weight:600;white-space:nowrap}
.k-c{background:#E3F7EF;color:#00805C}.k-b{background:#E8EEFB;color:#2D55B8}.k-t{background:#FFE9E1;color:#C2410C}
.kinds{display:flex;height:22px;border-radius:999px;overflow:hidden;margin:4px 0 10px}.kinds i{display:grid;place-items:center;color:#fff;font-size:11px;font-weight:700;font-style:normal}
.foot{color:#${C.mute};font-size:11.5px;margin-top:10px}
@media screen and (max-width:760px){.grid{grid-template-columns:1fr 1fr}.two{grid-template-columns:1fr}.split{flex-direction:column}.hero h1{max-width:100%}}
@media print{body{background:#fff;font-size:12px}.hero{padding:26px 28px}.hero h1{font-size:28px}.kpi b{font-size:28px}.card{padding:16px 18px}.trow{grid-template-columns:150px 1fr 44px}.wrap{padding:0;max-width:none}.card,.kpi{box-shadow:none}}
</style></head><body><div class="wrap">
<section class="hero"><div class="eyebrow">Cortex XSIAM · Detection coverage assessment</div><h1>${esc(d.customer || 'Customer')}: ${esc(d.name)}</h1><p>${esc(d.total)} SIEM use cases assessed against ${esc(Number(d.kbAlerts).toLocaleString())} Cortex XSIAM analytics alerts.</p>
<div class="tags">${[d.siem && 'From ' + d.siem, date, d.file].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join('')}</div></section>
<div class="grid">${kpi(d.coveredPct + '%', 'Covered out of the box', C.green, `${c.full} full · ${c.partial} partial`)}${kpi(c.full, 'Rules retired', C.green2, 'replaced by built-in analytics')}${kpi(d.alertsUsed, 'Cortex analytics alerts', C.navy2, 'mapped to the use cases')}${kpi(d.projectedPct + '%', 'Projected coverage', C.orange, 'with the suggested content')}</div>
<div class="two">
<section class="card"><h2>Coverage at a glance</h2><div class="split">${donut(d, 190)}<ul class="legend" style="flex:1">${['full', 'partial', 'none', 'not_assessable'].map(k => `<li><i style="background:#${VCOL[k]}"></i>${VLAB[k]}<b>${c[k]}</b></li>`).join('')}${c.error ? `<li><i style="background:#999"></i>Not assessed<b>${c.error}</b></li>` : ''}</ul></div></section>
<section class="card"><h2>Why Cortex XSIAM</h2><ul class="val">${d.highlights.map(h => `<li>${esc(h)}</li>`).join('')}</ul></section>
</div>
<section class="card"><h2>From today to target coverage</h2>
<div class="proj"><div class="lb"><span>Out of the box today</span><b>${d.coveredPct}%</b></div><div class="pbar"><i style="width:${d.fullPct}%;background:#${C.green}"></i><i style="left:${d.fullPct}%;width:${d.coveredPct - d.fullPct}%;background:#${C.amber}"></i></div>
<div class="lb"><span>With suggested correlation rules, BIOCs and TIM tasks</span><b>${d.projectedPct}%</b></div><div class="pbar"><i style="width:${d.projectedPct}%;background:linear-gradient(90deg,#${C.green},#${C.orange})"></i></div></div></section>
${d.tactics.length ? `<section class="card"><h2>Coverage by MITRE ATT&amp;CK tactic</h2>${tacRows}<p class="foot">Bars: green full, amber partial, red none. Counts: covered / assessed use cases.</p></section>` : ''}
<div class="two">
<section class="card"><h2>Top Cortex analytics alerts in use</h2>${d.topAlerts.length ? `<table><thead><tr><th>Alert</th><th>Use cases</th></tr></thead><tbody>${d.topAlerts.map(a => `<tr><td>${esc(a.name)}</td><td>${a.uses}</td></tr>`).join('')}</tbody></table>` : '<p class="foot">No alerts cited.</p>'}</section>
<section class="card"><h2>Data sources to onboard</h2>${d.dataSources.length ? `<table><thead><tr><th>Data source</th><th>Alerts need it</th></tr></thead><tbody>${d.dataSources.map(a => `<tr><td>${esc(a.name)}</td><td>${a.uses}</td></tr>`).join('')}</tbody></table>` : '<p class="foot">None listed.</p>'}</section>
</div>
${d.gapCount ? `<section class="card"><h2>Gap closure plan</h2>
<div class="kinds">${Object.entries(d.kinds).filter(([, v]) => v).map(([k, v]) => `<i style="flex:${v};background:#${k === 'TIM task' ? C.orange : k === 'BIOC' ? '2D55B8' : C.green2}">${v} ${esc(k)}${v > 1 && k !== 'BIOC' ? 's' : ''}</i>`).join('')}</div>
<table><thead><tr><th>Use case</th><th>Suggested content</th><th>Type</th><th>Severity</th></tr></thead><tbody>${d.gaps.map(g => `<tr><td>${esc(g.uc)}</td><td>${esc(g.title)}</td><td><span class="pill ${g.kind === 'TIM task' ? 'k-t' : g.kind === 'BIOC' ? 'k-b' : 'k-c'}">${esc(g.kind)}</span></td><td>${esc(g.severity)}</td></tr>`).join('')}</tbody></table>${d.gapCount > d.gaps.length ? `<p class="foot">Showing ${d.gaps.length} of ${d.gapCount}, highest severity first. The full list is in the assessment export.</p>` : ''}</section>` : ''}
<p class="foot">Method: each use case was judged by intent (behavior, data source, scope, trigger) against the Cortex XSIAM analytics alert catalog${d.model ? `, with ${esc(d.model)}` : ''}. Suggested XQL is a draft to validate in XSIAM before use. Generated ${esc(new Date().toLocaleString())}.</p>
</div></body></html>`;
  }

  /* ---------- PowerPoint (PptxGenJS); also uploaded to Google Slides ---------- */
  async function pptx(d) {
    if (typeof PptxGenJS === 'undefined') throw new Error('The PowerPoint library did not load. Reload the page.');
    const p = new PptxGenJS(); p.layout = 'LAYOUT_WIDE'; p.title = `${d.customer} Cortex XSIAM coverage`;
    const W = 13.33, font = 'Segoe UI', c = d.counts;
    p.defineSlideMaster({ title: 'BODY', background: { color: 'FFFFFF' }, objects: [
      { rect: { x: 0, y: 0, w: W, h: 0.12, fill: { color: C.green } } },
      { rect: { x: 0, y: 7.38, w: W, h: 0.12, fill: { color: C.navy } } },
      { text: { text: `${d.customer} · Cortex XSIAM coverage assessment`, options: { x: 0.5, y: 6.95, w: 9, h: 0.35, fontSize: 10, color: C.mute, fontFace: font } } },
    ], slideNumber: { x: 12.4, y: 6.95, fontSize: 10, color: C.mute } });
    const title = (s, t) => { s.addShape(p.ShapeType.rect, { x: 0.5, y: 0.45, w: 0.1, h: 0.5, fill: { color: C.orange } }); s.addText(t, { x: 0.72, y: 0.38, w: 11.5, h: 0.65, fontSize: 26, bold: true, color: C.ink, fontFace: font }); };
    // 1. title
    let s = p.addSlide(); s.background = { color: C.navy };
    s.addShape(p.ShapeType.ellipse, { x: 9.6, y: -1.6, w: 5.2, h: 5.2, line: { color: C.green, width: 28, transparency: 80 }, fill: { type: 'none' } });
    s.addText('CORTEX XSIAM · DETECTION COVERAGE ASSESSMENT', { x: 0.7, y: 1.6, w: 11, h: 0.4, fontSize: 14, bold: true, color: C.green, charSpacing: 3, fontFace: font });
    s.addText(`${d.customer || 'Customer'}: ${d.name}`, { x: 0.7, y: 2.1, w: 11.5, h: 1.6, fontSize: 40, bold: true, color: 'FFFFFF', fontFace: font, valign: 'top' });
    s.addText(`${d.total} SIEM use cases${d.siem ? ' from ' + d.siem : ''} assessed against ${Number(d.kbAlerts).toLocaleString()} Cortex XSIAM analytics alerts`, { x: 0.7, y: 3.9, w: 11, h: 0.5, fontSize: 18, color: 'B8C7D6', fontFace: font });
    s.addText(new Date(d.when).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }), { x: 0.7, y: 4.6, w: 6, h: 0.4, fontSize: 14, color: 'DDE7F0', fontFace: font });
    // 2. at a glance
    s = p.addSlide({ masterName: 'BODY' }); title(s, 'Coverage at a glance');
    const kp = [[d.coveredPct + '%', 'Covered out of the box', C.green], [String(c.full), 'Rules retired', C.green2], [String(d.alertsUsed), 'Cortex analytics alerts used', C.navy2], [d.projectedPct + '%', 'Projected coverage', C.orange]];
    kp.forEach(([n, l, col], i) => { const x = 0.6 + i * 3.08; s.addShape(p.ShapeType.roundRect, { x, y: 1.35, w: 2.85, h: 1.45, fill: { color: 'F4F7FA' }, line: { color: C.line }, rectRadius: 0.12 }); s.addShape(p.ShapeType.rect, { x, y: 1.35, w: 2.85, h: 0.08, fill: { color: col } }); s.addText(n, { x: x + 0.2, y: 1.5, w: 2.5, h: 0.75, fontSize: 36, bold: true, color: col, fontFace: font }); s.addText(l, { x: x + 0.2, y: 2.22, w: 2.5, h: 0.45, fontSize: 13, color: C.ink, fontFace: font }); });
    const keys = ['full', 'partial', 'none', 'not_assessable'].filter(k => c[k]);
    if (keys.length) s.addChart(p.ChartType.doughnut, [{ name: 'Use cases', labels: keys.map(k => VLAB[k]), values: keys.map(k => c[k]) }], { x: 0.6, y: 3.05, w: 5.6, h: 3.7, holeSize: 58, chartColors: keys.map(k => VCOL[k]), showLegend: true, legendPos: 'r', legendFontSize: 12, showPercent: true, dataLabelColor: 'FFFFFF', dataLabelFontSize: 11 });
    s.addText(d.highlights.slice(0, 4).map(h => ({ text: h, options: { bullet: { code: '25A0' }, paraSpaceAfter: 8 } })), { x: 6.5, y: 3.1, w: 6.3, h: 3.6, fontSize: 13, color: C.ink, fontFace: font, valign: 'top' });
    // 3. value
    s = p.addSlide({ masterName: 'BODY' }); title(s, 'Why Cortex XSIAM');
    s.addText(d.highlights.map(h => ({ text: h, options: { bullet: { code: '2714' }, paraSpaceAfter: 10 } })), { x: 0.7, y: 1.3, w: 7.2, h: 5.3, fontSize: 15, color: C.ink, fontFace: font, valign: 'top' });
    s.addChart(p.ChartType.bar, [{ name: 'Coverage %', labels: ['Out of the box today', 'With suggested content'], values: [d.coveredPct, d.projectedPct] }], { x: 8.2, y: 1.3, w: 4.6, h: 5.2, barDir: 'col', chartColors: [C.green, C.orange], valAxisMaxVal: 100, valAxisMinVal: 0, showValue: true, dataLabelFormatCode: '0"%"', catAxisLabelFontSize: 11, valAxisLabelFontSize: 10, valGridLine: { color: 'EEF2F5' }, varyColors: true });
    // 4. tactics
    if (d.tactics.length) {
      s = p.addSlide({ masterName: 'BODY' }); title(s, 'Coverage by MITRE ATT&CK tactic');
      const t = d.tactics.slice(0, 14);
      s.addChart(p.ChartType.bar, ['full', 'partial', 'none'].map(k => ({ name: VLAB[k], labels: t.map(x => x.name), values: t.map(x => x[k]) })), { x: 0.6, y: 1.25, w: 12.1, h: 5.5, barDir: 'bar', barGrouping: 'stacked', chartColors: [C.green, C.amber, C.red], showLegend: true, legendPos: 'b', catAxisLabelFontSize: 11, valAxisLabelFontSize: 10, catAxisOrientation: 'maxMin', valGridLine: { color: 'EEF2F5' } });
    }
    // 5. alerts + data sources
    s = p.addSlide({ masterName: 'BODY' }); title(s, 'Cortex analytics in use and data to onboard');
    const th = t => ({ text: t, options: { bold: true, color: 'FFFFFF', fill: { color: C.navy } } });
    if (d.topAlerts.length) s.addTable([[th('Top Cortex analytics alerts'), th('Use cases')], ...d.topAlerts.map(a => [a.name, String(a.uses)])], { x: 0.6, y: 1.3, w: 6.3, colW: [5.2, 1.1], fontSize: 11, fontFace: font, color: C.ink, border: { type: 'solid', color: C.line, pt: 0.5 }, autoPage: false });
    if (d.dataSources.length) s.addTable([[th('Data sources to onboard'), th('Alerts')], ...d.dataSources.map(a => [a.name, String(a.uses)])], { x: 7.2, y: 1.3, w: 5.5, colW: [4.5, 1.0], fontSize: 11, fontFace: font, color: C.ink, border: { type: 'solid', color: C.line, pt: 0.5 }, autoPage: false });
    // 6. gaps
    if (d.gapCount) {
      s = p.addSlide({ masterName: 'BODY' }); title(s, 'Gap closure plan');
      const ks = Object.entries(d.kinds).filter(([, v]) => v);
      s.addChart(p.ChartType.doughnut, [{ name: 'Content', labels: ks.map(([k]) => k), values: ks.map(([, v]) => v) }], { x: 0.5, y: 1.3, w: 4.2, h: 4.6, holeSize: 55, chartColors: ks.map(([k]) => k === 'TIM task' ? C.orange : k === 'BIOC' ? '2D55B8' : C.green2), showLegend: true, legendPos: 'b', showValue: true, dataLabelColor: 'FFFFFF' });
      s.addTable([[th('Use case'), th('Suggested content'), th('Type'), th('Severity')], ...d.gaps.slice(0, 10).map(g => [g.uc, g.title, g.kind, g.severity])], { x: 4.9, y: 1.3, w: 7.9, colW: [2.4, 3.3, 1.2, 1.0], fontSize: 10, fontFace: font, color: C.ink, border: { type: 'solid', color: C.line, pt: 0.5 }, autoPage: false });
    }
    // 7. method
    s = p.addSlide({ masterName: 'BODY' }); title(s, 'How this was assessed');
    s.addText([
      { text: 'Each customer use case was read for its intent: behavior, data source, scope and trigger logic.', options: { bullet: true, paraSpaceAfter: 8 } },
      { text: `It was compared with the Cortex XSIAM analytics alert catalog (${Number(d.kbAlerts).toLocaleString()} alerts), checked against the live Cortex documentation.`, options: { bullet: true, paraSpaceAfter: 8 } },
      { text: 'Full: Cortex detects the same behavior across the whole scope. Partial: same intent with a stated gap. None: no analytics alert detects it.', options: { bullet: true, paraSpaceAfter: 8 } },
      { text: 'Gaps come with a suggested correlation rule, BIOC or Threat Intel Management task. Suggested XQL is a draft to validate in XSIAM.', options: { bullet: true, paraSpaceAfter: 8 } },
      d.model ? { text: `Model used: ${d.model}.`, options: { bullet: true } } : null,
    ].filter(Boolean), { x: 0.7, y: 1.3, w: 11.8, h: 5, fontSize: 16, color: C.ink, fontFace: font, valign: 'top' });
    return p.write({ outputType: 'blob' });
  }

  return { data, html, pptx };
})();
