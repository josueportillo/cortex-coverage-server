/* Word (.docx) report for a coverage assessment: the same content as the Markdown report (mdreport.js), laid
   out as a structured document: cover, report details, summary with coloured verdict tiles and tables, a use case
   index with internal links, then one section per use case with its assessment and suggested content.
   Written directly as Office Open XML and zipped here, so there is no third-party code. No model calls.
   Where an XQL validation corrected a draft, the corrected query is the one shown first (CCAMarkdown.xqlView). */
window.CCADocx = (function () {
  const C = { navy: '0B1622', green: '00A676', greenL: 'E3F6EF', amber: 'B7791F', amberL: 'FDF4DC', red: 'C53030', redL: 'FCE8E8', gray: '5B6B7B', grayL: 'EEF2F5', line: 'D5DDE5', ink: '1F2A36', code: 'F4F6F8', blue: '1D5FA8' };
  const VLAB = { full: 'Full coverage', partial: 'Partial coverage', none: 'No coverage', not_assessable: 'Not assessable', error: 'Error', pending: 'Not run' };
  const VCOL = { full: [C.green, C.greenL], partial: [C.amber, C.amberL], none: [C.red, C.redL], not_assessable: [C.gray, C.grayL], error: [C.red, C.redL], pending: [C.gray, C.grayL] };
  const VSTAT = { valid: 'Valid', valid_with_warnings: 'Valid with warnings', invalid: 'Invalid' };
  const SCOL = { valid: C.green, valid_with_warnings: C.amber, invalid: C.red };
  const isTim = s => /tim|xti|threat.?intel/i.test(String((s && s.kind) || ''));
  const KIND = s => isTim(s) ? 'TIM task' : /bioc/i.test(String((s && s.kind) || '')) ? 'BIOC' : 'Correlation rule';
  const PAGE_W = 11906, PAGE_H = 16838, MARGIN = 1080, TW = PAGE_W - 2 * MARGIN; // A4, 0.75" margins, text width in twips
  const date = s => { try { return new Date(s).toLocaleString(undefined, { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return String(s || ''); } };

  /* ---------- XML building blocks ---------- */
  // XML 1.0 forbids most control characters; model text sometimes carries them
  const x = s => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function run(text, o = {}) {
    const pr = [o.style && `<w:rStyle w:val="${o.style}"/>`, o.font && `<w:rFonts w:ascii="${o.font}" w:hAnsi="${o.font}" w:cs="${o.font}"/>`, o.b && '<w:b/>', o.i && '<w:i/>', o.caps && '<w:caps/>', o.color && `<w:color w:val="${o.color}"/>`, o.spacing && `<w:spacing w:val="${o.spacing}"/>`, o.size && `<w:sz w:val="${o.size}"/><w:szCs w:val="${o.size}"/>`, o.shade && `<w:shd w:val="clear" w:color="auto" w:fill="${o.shade}"/>`].filter(Boolean).join('');
    const parts = String(text ?? '').replace(/\t/g, '    ').split('\n');
    return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${parts.map((t, i) => (i ? '<w:br/>' : '') + `<w:t xml:space="preserve">${x(t)}</w:t>`).join('')}</w:r>`;
  }
  // model text: `inline code` becomes a monospace run
  const rich = (text, o = {}) => String(text ?? '').replace(/\s*\n\s*/g, ' ').split(/(`[^`\n]+`)/).map((s, i) => i % 2 ? run(s.slice(1, -1), { ...o, font: 'Consolas', shade: C.code, size: o.size ? o.size - 2 : 18 }) : s ? run(s, o) : '').join('');
  function para(content, o = {}) {
    const pr = [o.style && `<w:pStyle w:val="${o.style}"/>`, o.keepNext && '<w:keepNext/>', o.keepLines && '<w:keepLines/>', o.pageBreak && '<w:pageBreakBefore/>', o.num && `<w:numPr><w:ilvl w:val="${o.lvl || 0}"/><w:numId w:val="${o.num}"/></w:numPr>`,
      o.border && `<w:pBdr><w:left w:val="single" w:sz="24" w:space="8" w:color="${o.border}"/></w:pBdr>`, o.shade && `<w:shd w:val="clear" w:color="auto" w:fill="${o.shade}"/>`,
      (o.before != null || o.after != null) && `<w:spacing${o.before != null ? ` w:before="${o.before}"` : ''}${o.after != null ? ` w:after="${o.after}"` : ''}/>`, o.indent && `<w:ind w:left="${o.indent}" w:right="${o.indentR || 0}"/>`, o.align && `<w:jc w:val="${o.align}"/>`].filter(Boolean).join('');
    return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ''}${content || ''}</w:p>`;
  }
  let BM = 0;
  const bookmark = (name, inner) => { const id = ++BM; return `<w:bookmarkStart w:id="${id}" w:name="${name}"/>${inner}<w:bookmarkEnd w:id="${id}"/>`; };
  const anchorLink = (name, inner) => `<w:hyperlink w:anchor="${name}" w:history="1">${inner}</w:hyperlink>`;
  function cellXml(content, o = {}) {
    const body = Array.isArray(content) ? content.join('') : /^<w:(p|tbl)\b/.test(content || '') ? content : para(rich(content, { size: o.size || 18, b: o.b, color: o.color }), { after: 0 });
    return `<w:tc><w:tcPr><w:tcW w:w="${o.w}" w:type="dxa"/>${o.span ? `<w:gridSpan w:val="${o.span}"/>` : ''}${o.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.fill}"/>` : ''}<w:vAlign w:val="${o.valign || 'top'}"/></w:tcPr>${body || para('', { after: 0 })}</w:tc>`;
  }
  // rows: arrays of cell values (string, or {v, fill, color, b, xml}); head: header labels
  function table(head, rows, widths, o = {}) {
    if (!head && !rows.length) return '';
    const total = widths.reduce((a, b) => a + b, 0), W = widths.map(w => Math.round(w * TW / total));
    const b = `w:val="single" w:sz="4" w:space="0" w:color="${C.line}"`;
    const tr = (cells, hdr) => `<w:tr>${hdr ? '<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>'}${cells.map((c, i) => {
      const v = c && typeof c === 'object' ? c : { v: c };
      return cellXml(v.xml || (v.v ?? ''), { w: W[i], fill: hdr ? (o.headFill || C.navy) : v.fill || (o.firstColFill && i === 0 ? C.grayL : ''), color: hdr ? 'FFFFFF' : v.color, b: hdr || v.b || (o.firstColBold && i === 0), size: o.size });
    }).join('')}</w:tr>`;
    return `<w:tbl><w:tblPr><w:tblW w:w="${TW}" w:type="dxa"/><w:tblBorders><w:top ${b}/><w:left ${b}/><w:bottom ${b}/><w:right ${b}/><w:insideH ${b}/><w:insideV ${b}/></w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${W.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${head ? tr(head, true) : ''}${rows.map(r => tr(r)).join('')}</w:tbl>${para('', { after: 60 })}`;
  }
  const kvTable = rows => table(null, rows.filter(r => String(r[1] ?? '').trim()), [1, 3.2], { firstColFill: true, firstColBold: true });
  const codeBlock = (text, label) => (label ? para(run(label, { b: true, size: 18, color: C.gray }), { keepNext: true, after: 40, before: 80 }) : '') + String(text || '').replace(/\s+$/, '').split('\n').map((l, i, a) => para(run(l || ' ', {}), { style: 'Code', keepLines: true, keepNext: i < a.length - 1 })).join('') + para('', { after: 40 });
  const h = (lvl, text, o = {}) => para(o.inner || run(text), { style: 'Heading' + lvl, keepNext: true, pageBreak: o.pageBreak });
  const label = text => para(run(text, { b: true, color: C.navy, size: 20 }), { keepNext: true, before: 120, after: 40 });
  const badge = (text, col) => run(` ${text} `, { b: true, color: 'FFFFFF', shade: col, size: 18 });

  /* ---------- the document ---------- */
  function body(o, ctx) {
    const { uc, res, kb, meta = {}, file, when, kbInfo } = o;
    const d = window.CCAInfographic ? window.CCAInfographic.data({ uc, res, kb, meta, file, when, kbInfo }) : null;
    const byName = new Map(kb.map(a => [a.name, a]));
    const link = (url, text) => { const id = ctx.link(url); return `<w:hyperlink r:id="${id}" w:history="1">${run(text, { style: 'Hyperlink' })}</w:hyperlink>`; };
    const c = { full: 0, partial: 0, none: 0, not_assessable: 0, error: 0, pending: 0 };
    uc.forEach(u => { const v = (res[u.id] || {}).verdict; c[v in c ? v : 'error']++; });
    const n = uc.length || 1;
    const k = kbInfo || { alerts: kb.length };
    const title = meta.name || 'Cortex XSIAM coverage assessment';
    const out = [];

    // cover
    out.push(para(run('CORTEX XSIAM COVERAGE ASSESSMENT', { b: true, color: C.green, size: 20, spacing: 40 }), { before: 2400, after: 120 }));
    out.push(para(run(title), { style: 'Title' }));
    out.push(para(run([meta.customer, meta.siem && `migrating from ${meta.siem}`].filter(Boolean).join(' · '), { size: 28, color: C.gray }), { after: 600 }));
    out.push(kvTable([['Customer', meta.customer], ['Origin SIEM', meta.siem], ['Source file', file], ['Row filter', meta.rowFilter ? `${meta.rowFilter.column} = ${meta.rowFilter.values.join(', ')} (${meta.rowFilter.kept} of ${meta.rowFilter.total} rows)` : ''], ['Assessed', when ? date(when) : ''], ['Alert catalog', `${Number(k.alerts || kb.length).toLocaleString()} Cortex analytics alerts${k.docs ? ` (checked against the live docs${k.added ? `, ${k.added} new` : ''})` : ' (bundled snapshot, not checked against the live docs)'}`], ['Document generated', date(o.generatedAt || new Date().toISOString())]]));
    if (meta.description) out.push(para(rich(meta.description, { i: true, color: C.gray }), { before: 200 }));

    // summary
    out.push(h(1, 'Summary', { pageBreak: true }));
    const tiles = [['full', 'Full coverage'], ['partial', 'Partial coverage'], ['none', 'No coverage'], ['not_assessable', 'Not assessable']].concat((c.error + c.pending) ? [['error', 'Failed or not run']] : []);
    const tileCell = ([key, lab]) => ({ fill: VCOL[key][1], xml: [para(run(String(key === 'error' ? c.error + c.pending : c[key]), { b: true, size: 44, color: VCOL[key][0] }), { after: 0, align: 'center' }), para(run(lab, { b: true, size: 18, color: C.ink }), { after: 0, align: 'center' }), para(run(`${Math.round(100 * (key === 'error' ? c.error + c.pending : c[key]) / n)}% of ${uc.length}`, { size: 16, color: C.gray }), { after: 0, align: 'center' })] });
    out.push(table(null, [tiles.map(tileCell)], tiles.map(() => 1)));
    if (d) {
      out.push(para(run('Covered out of the box: ', { b: true }) + run(`${d.coveredPct}%`, { b: true, color: C.green }) + run(` of the assessable use cases (fully: ${d.fullPct}%). With the suggested content: `) + run(`${d.projectedPct}%`, { b: true, color: C.green }) + run('.'), { before: 120 }));
      if (d.highlights.length) { out.push(h(2, 'Highlights')); d.highlights.forEach(t => out.push(para(rich(t), { num: ctx.bullets }))); }
      if (d.tactics.length) { out.push(h(2, 'Coverage by MITRE ATT&CK tactic')); out.push(table(['Tactic', 'Full', 'Partial', 'None', 'Covered'], d.tactics.map(t => [{ v: t.name, b: true }, { v: String(t.full), color: C.green }, { v: String(t.partial), color: C.amber }, { v: String(t.none), color: C.red }, `${t.full + t.partial} of ${t.total}`]), [3, 1, 1, 1, 1.4])); }
      if (d.topAlerts.length) { out.push(h(2, 'Cortex alerts used most')); out.push(table(['Alert', 'Use cases', 'Severity'], d.topAlerts.map(a => [a.name, String(a.uses), a.severity]), [4, 1, 1.2])); }
      if (d.dataSources.length) { out.push(h(2, 'Data sources the cited alerts need')); out.push(table(['Data source', 'Use cases', 'Alerts'], d.dataSources.map(s => [{ v: s.name, b: true }, String(s.uses), s.alerts.join(', ')]), [1.6, 0.8, 4])); }
      const plan = uc.map(u => [u, res[u.id] || {}]).filter(([, r]) => r.suggestion && (r.verdict === 'none' || r.verdict === 'partial'));
      if (plan.length) {
        const rank = { Critical: 0, High: 1, Medium: 2, Low: 3 };
        plan.sort((a, b) => (rank[a[1].suggestion.severity] ?? 9) - (rank[b[1].suggestion.severity] ?? 9) || a[0].id - b[0].id);
        const validated = plan.filter(([, r]) => r.xqlCheck).length, withXql = plan.filter(([, r]) => r.suggestion.xql).length;
        out.push(h(2, 'Gap closure plan'));
        out.push(para(rich(`${plan.length} suggested ${plan.length === 1 ? 'item' : 'items'}: ${Object.entries(d.kinds).filter(e => e[1]).map(([kk, v]) => `${v} ${kk}${v === 1 ? '' : 's'}`).join(', ')}. XQL validated for ${validated} of ${withXql} drafts.`)));
        out.push(table(['#', 'Use case', 'Suggestion', 'Kind', 'Severity', 'XQL check'], plan.map(([u, r]) => [{ xml: para(anchorLink(`uc_${u.id}`, run(String(u.id), { style: 'Hyperlink', size: 18 })), { after: 0 }) }, u.name || '', r.suggestion.title || '', KIND(r.suggestion), r.suggestion.severity || '', r.xqlCheck ? { v: VSTAT[r.xqlCheck.status] || r.xqlCheck.status, color: SCOL[r.xqlCheck.status], b: true } : r.suggestion.xql ? { v: 'Not validated', color: C.gray } : '']), [0.45, 2.6, 3, 1.2, 0.9, 1.1], { size: 17 }));
      }
    }

    // index
    out.push(h(1, 'Use case index', { pageBreak: true }));
    out.push(table(['#', 'Use case', 'Verdict', 'Cortex alerts or suggestion'], uc.map(u => { const r = res[u.id] || {}; const v = r.verdict in VLAB ? r.verdict : 'error'; return [{ xml: para(anchorLink(`uc_${u.id}`, run(String(u.id), { style: 'Hyperlink', size: 18 })), { after: 0 }) }, u.name || '(no name)', { v: VLAB[v], color: VCOL[v][0], fill: VCOL[v][1], b: true }, (r.alerts || []).length ? r.alerts.join(', ') : r.suggestion ? `Suggested ${KIND(r.suggestion)}: ${r.suggestion.title || ''}` : '']; }), [0.45, 3, 1.3, 4], { size: 17 }));

    // use cases
    out.push(h(1, 'Use cases in detail', { pageBreak: true }));
    uc.forEach((u, i) => {
      const r = res[u.id] || { verdict: 'pending' }, v = r.verdict in VLAB ? r.verdict : 'error', s = r.suggestion;
      out.push(h(2, '', { inner: bookmark(`uc_${u.id}`, run(`${u.id}. ${u.name || '(no name)'}`)), pageBreak: i > 0 }));
      out.push(para(badge(VLAB[v].toUpperCase(), VCOL[v][0]) + (r.confidence ? run(`   ${r.confidence} confidence`, { color: C.gray, size: 18 }) : ''), { after: 160 }));

      out.push(h(3, 'Customer use case'));
      out.push(kvTable([['Name', u.name], ['Description', u.description], ['Log source', u.log_source], ['Category', u.category], ...(u.extra || [])]));
      if (String(u.query || '').trim()) out.push(codeBlock(u.query, `Original query${meta.siem ? ` (${meta.siem})` : ''}`));
      if (r.intent) { const it = r.intent; out.push(h(3, 'How it was read')); out.push(kvTable([['Behavior', it.behavior], ['Trigger', it.trigger], ['Data sources', [].concat(it.data_sources || []).join(', ')], ['MITRE', [].concat(it.techniques || []).join(', ')]])); }

      out.push(h(3, 'Assessment'));
      if (v === 'error') out.push(para(run('Error: ', { b: true, color: C.red }) + rich(`${r.error || 'Failed'}. Retry this use case in the web report.`)));
      else if (r.reasoning) out.push(para(rich(r.reasoning)));
      if (r.gap && v !== 'error') out.push(para(run('Gap  ', { b: true, color: C.amber }) + rich(r.gap), { border: 'F2A900', shade: C.amberL, indent: 120, indentR: 120, before: 60, after: 120 }));
      if (r.prerequisites) out.push(para(run('Prerequisites: ', { b: true }) + rich(r.prerequisites)));
      if ((r.alerts || []).length) {
        out.push(label('Cortex alerts cited'));
        r.alerts.forEach(nm => {
          const a = byName.get(nm) || {};
          out.push(para(run(nm, { b: true }) + run('   ') + link(o.alertUrl(a.name ? a : { name: nm }), 'Cortex docs') + (a._verified ? run('   verified in the live docs', { color: C.gray, size: 16 }) : '') + (a._source ? run('   added from the live docs', { color: C.gray, size: 16 }) : ''), { num: ctx.bullets, keepNext: true, after: 20 }));
          if (a.Description) out.push(para(rich(a.Description, { size: 18 }), { indent: 720, after: 20 }));
          const mt = [a.Severity && `Severity: ${a.Severity}`, a['ATT&CK Tactic'] && `Tactic: ${a['ATT&CK Tactic']}`, a['ATT&CK Technique'] && `Technique: ${a['ATT&CK Technique']}`].filter(Boolean).join('   ·   ');
          if (mt) out.push(para(run(mt, { size: 16, color: C.gray }), { indent: 720, after: 20 }));
          if (a['Required Data']) out.push(para(run(`Needs: ${a['Required Data']}${a['Detection Modules'] ? ' · ' + a['Detection Modules'] : ''}`, { size: 16, color: C.gray }), { indent: 720, after: 20 }));
          if (a.Variations) out.push(para(run(`Variations: ${a.Variations}`, { size: 16, color: C.gray }), { indent: 720, after: 20 }));
          out.push(para('', { after: 40 }));
        });
      }
      if ((r.candidates || []).length) out.push(para(run('Candidates considered: ', { b: true, size: 16, color: C.gray }) + run(r.candidates.join(' · '), { size: 16, color: C.gray })));
      if (r.docsSearched && v === 'none') out.push(para(run('The live Cortex docs were searched for other alerts before confirming no coverage.', { i: true, size: 18, color: C.gray })));
      if (r.warn) out.push(para(run(`Note: ${r.warn}`, { i: true, size: 18, color: C.gray })));

      if (s) {
        const kind = isTim(s) ? 'XTI / TIM task' : String(s.kind || 'Detection');
        out.push(para(run(`SUGGESTED ${kind.toUpperCase()} FOR XSIAM`, { b: true, size: 16, color: C.green, spacing: 20 }), { before: 240, after: 20, keepNext: true, border: C.green, indent: 120 }));
        out.push(para(run(s.title || '', { b: true, size: 26, color: C.navy }), { keepNext: true, border: C.green, indent: 120, after: 80 }));
        if (s.objective) out.push(para(rich(s.objective)));
        out.push(kvTable([[isTim(s) ? 'Indicator sources' : 'Dataset', s.dataset], ...(isTim(s) && [].concat(s.indicator_types || []).length ? [['Indicator types', [].concat(s.indicator_types).join(', ')]] : []), ['MITRE', s.mitre], ['Severity', s.severity]]));
        if ((s.logic || []).length) { out.push(label(isTim(s) ? 'TIM steps' : 'Logic')); const nid = ctx.numbered(); [].concat(s.logic).forEach(t => out.push(para(rich(String(t).replace(/^\s*\d+[.)]\s*/, '')), { num: nid, after: 40 }))); }
        const xv = window.CCAMarkdown.xqlView(s, r.xqlCheck, o.fmtXql || (q => q));
        if (xv.main) {
          out.push(codeBlock(xv.main, xv.mainLabel));
          if (Array.isArray(s.fields_from_sample) && s.fields_from_sample.length && r.xqlCheck?.applied) out.push(para(run('Fields it outputs: ', { b: true, size: 18 }) + run(s.fields_from_sample.join(', '), { font: 'Consolas', size: 17 })));
          if (xv.note) out.push(para(run(xv.note, { i: true, size: 18, color: C.gray })));
          if (xv.other) out.push(codeBlock(xv.other, xv.otherLabel));
          const ck = r.xqlCheck;
          if (ck) {
            out.push(para(run('XQL syntax validation  ', { b: true, color: C.navy }) + badge((VSTAT[ck.status] || ck.status).toUpperCase(), SCOL[ck.status] || C.gray) + run(`   ${[date(ck.at), ck.sample ? `checked against ${ck.sample.name}` : ''].filter(Boolean).join(' · ')}`, { size: 16, color: C.gray }), { keepNext: true, before: 160, after: 60 }));
            if (ck.summary) out.push(para(rich(ck.summary, { size: 19 })));
            (ck.issues || []).forEach(it => {
              const col = it.severity === 'error' ? C.red : it.severity === 'warning' ? C.amber : C.gray;
              out.push(para(run(String(it.severity || 'info').toUpperCase(), { b: true, color: col, size: 17 }) + (it.where ? run('  ') + run(it.where, { font: 'Consolas', size: 16, shade: C.code }) : '') + run('  ') + rich(it.message, { size: 18 }) + (it.fix ? '<w:r><w:br/></w:r>' + run('Fix: ', { b: true, size: 18 }) + rich(it.fix, { size: 18 }) : '') + (/^https:/.test(it.reference || '') ? run('  ') + link(it.reference, 'Reference') : ''), { border: col, indent: 120, after: 80 }));
            });
            if (!(ck.issues || []).length) out.push(para(run('No issues found.', { i: true, size: 18 })));
            if ((ck.field_map || []).length) { out.push(label('Field mapping from the log sample')); out.push(table(['In the draft', 'In the sample', 'Note'], ck.field_map.map(f => [{ xml: para(run(f.from || '', { font: 'Consolas', size: 16 }), { after: 0 }) }, f.to ? { xml: para(run(f.to, { font: 'Consolas', size: 16 }), { after: 0 }) } : { v: '(not in the sample)', color: C.gray }, f.note || '']), [1.4, 1.4, 3], { size: 17 })); }
            if ((ck.field_checks || []).length) { out.push(label('Field checks')); out.push(table(['Field', 'Status', 'Note'], ck.field_checks.map(f => [{ xml: para(run(f.field || '', { font: 'Consolas', size: 16 }), { after: 0 }) }, { v: f.status || '', color: /not_found|not_in_sample/.test(f.status) ? C.red : /documented|in_sample/.test(f.status) ? C.green : C.gray }, f.note || '']), [1.6, 1.1, 3.3], { size: 17 })); }
          }
        }
        if (s.tuning) { out.push(label('Tuning and assumptions')); out.push(para(rich(s.tuning))); }
      } else {
        out.push(para(run(v === 'full' ? 'Covered by Cortex analytics; no new rule needed.' : v === 'not_assessable' ? 'Not a detection, so no rule is suggested.' : v === 'error' ? 'No suggestion: the assessment of this use case failed.' : 'No suggestion returned.', { i: true, color: C.gray }), { before: 160 }));
      }
    });
    out.push(para(run('Generated by the Cortex Coverage Assessment app from the saved results. Verdicts and drafts are for review by a detection engineer before use.', { i: true, size: 16, color: C.gray }), { before: 400 }));
    return { xml: out.join(''), title };
  }

  /* ---------- package parts ---------- */
  const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Segoe UI" w:hAnsi="Segoe UI" w:cs="Segoe UI" w:eastAsia="Segoe UI"/><w:color w:val="${C.ink}"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="160" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:b/><w:color w:val="${C.navy}"/><w:sz w:val="60"/><w:szCs w:val="60"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="4" w:color="${C.green}"/></w:pBdr><w:spacing w:before="120" w:after="200"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="${C.navy}"/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="${C.navy}"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:caps/><w:color w:val="${C.green}"/><w:spacing w:val="10"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="6" w:color="${C.line}"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="${C.code}"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:left="160"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="17"/><w:szCs w:val="17"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="${C.gray}"/><w:sz w:val="16"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="${C.blue}"/><w:u w:val="single"/></w:rPr></w:style>
</w:styles>`;
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

  async function build(o) {
    BM = 0;
    const links = [], nums = [];
    const ctx = { link: url => { let i = links.indexOf(url); if (i < 0) { links.push(url); i = links.length - 1; } return 'rIdL' + (i + 1); }, bullets: 1, numbered: () => { nums.push(1); return nums.length + 1; } };
    const { xml, title } = body(o, ctx);
    const footer = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr ${NS}>${para(run(`${o.meta?.customer ? o.meta.customer + ' · ' : ''}${title}`, { size: 16, color: C.gray }) + '<w:r><w:tab/></w:r><w:r><w:rPr><w:sz w:val="16"/><w:color w:val="' + C.gray + '"/></w:rPr><w:t xml:space="preserve">Page </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>', { style: 'Footer' }).replace('<w:pStyle w:val="Footer"/>', `<w:pStyle w:val="Footer"/><w:tabs><w:tab w:val="right" w:pos="${TW}"/></w:tabs>`)}</w:ftr>`;
    const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${xml}<w:sectPr><w:footerReference w:type="default" r:id="rIdF"/><w:pgSz w:w="${PAGE_W}" w:h="${PAGE_H}"/><w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="500" w:footer="500" w:gutter="0"/><w:titlePg/></w:sectPr></w:body></w:document>`;
    const lvl = (fmt, text, ind) => `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${ind}" w:hanging="300"/></w:pPr>${fmt === 'bullet' ? `<w:rPr><w:color w:val="${C.green}"/></w:rPr>` : '<w:rPr><w:b/></w:rPr>'}</w:lvl>`;
    const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/>${lvl('bullet', '•', 420)}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="singleLevel"/>${lvl('decimal', '%1.', 420)}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${nums.map((_, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`).join('')}</w:numbering>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdN" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/><Relationship Id="rIdT" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rIdF" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>${links.map((u, i) => `<Relationship Id="rIdL${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${x(u)}" TargetMode="External"/>`).join('')}</Relationships>`;
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const files = [
      ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>'],
      ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>'],
      ['docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(title)}</dc:title><dc:subject>Cortex XSIAM coverage assessment${o.meta?.customer ? ' for ' + x(o.meta.customer) : ''}</dc:subject><dc:creator>Cortex Coverage Assessment</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`],
      ['docProps/app.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Cortex Coverage Assessment</Application></Properties>'],
      ['word/_rels/document.xml.rels', rels],
      ['word/document.xml', doc],
      ['word/styles.xml', STYLES],
      ['word/numbering.xml', numbering],
      ['word/settings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings ${NS}><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`],
      ['word/footer1.xml', footer],
    ];
    return new Blob([await zip(files)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }

  /* ---------- minimal zip writer (deflate when the browser has CompressionStream, else stored) ---------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  async function deflate(b) {
    if (typeof CompressionStream === 'undefined') return null;
    try { return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); } catch { return null; }
  }
  async function zip(files) {
    const enc = new TextEncoder(), parts = [], central = []; let off = 0;
    const d = new Date(), dosT = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosD = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const [name, text] of files) {
      const raw = enc.encode(text), nm = enc.encode(name), crc = crc32(raw), z = await deflate(raw), data = z || raw, method = z ? 8 : 0;
      const lh = new DataView(new ArrayBuffer(30));
      [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, method, 2], [10, dosT, 2], [12, dosD, 2], [14, crc, 4], [18, data.length, 4], [22, raw.length, 4], [26, nm.length, 2], [28, 0, 2]].forEach(([p, v, s]) => s === 4 ? lh.setUint32(p, v, true) : lh.setUint16(p, v, true));
      const ch = new DataView(new ArrayBuffer(46));
      [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, method, 2], [12, dosT, 2], [14, dosD, 2], [16, crc, 4], [20, data.length, 4], [24, raw.length, 4], [28, nm.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]].forEach(([p, v, s]) => s === 4 ? ch.setUint32(p, v, true) : ch.setUint16(p, v, true));
      parts.push(new Uint8Array(lh.buffer), nm, data); central.push(new Uint8Array(ch.buffer), nm);
      off += 30 + nm.length + data.length;
    }
    const csize = central.reduce((a, b) => a + b.length, 0), end = new DataView(new ArrayBuffer(22));
    [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, csize, 4], [16, off, 4], [20, 0, 2]].forEach(([p, v, s]) => s === 4 ? end.setUint32(p, v, true) : end.setUint16(p, v, true));
    const all = [...parts, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(all.reduce((a, b) => a + b.length, 0)); let p = 0;
    for (const a of all) { out.set(a, p); p += a.length; }
    return out;
  }

  return { build };
})();
