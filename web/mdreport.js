/* Markdown report for a coverage assessment: the whole web report as one document, use case by use case.
   Summary numbers come from CCAInfographic.data (same model as the infographic and the presentation), so the
   three outputs always agree. No model calls. Where an XQL validation has corrected a draft, the corrected
   query is the one shown first; the original draft follows it. */
window.CCAMarkdown = (function () {
  const VLAB = { full: 'Full coverage', partial: 'Partial coverage', none: 'No coverage', not_assessable: 'Not assessable', error: 'Error', pending: 'Not run' };
  const VSTAT = { valid: 'Valid', valid_with_warnings: 'Valid with warnings', invalid: 'Invalid' };
  const isTim = s => /tim|xti|threat.?intel/i.test(String((s && s.kind) || ''));

  // Model text often carries `inline code` (field names, functions). Code spans are kept as they are; the rest
  // has the characters that would change its meaning escaped. A lone backtick is escaped too.
  const esc1 = s => s.replace(/([\\`*_[\]<>])/g, '\\$1');
  const line = s => String(s).split(/(`[^`\n]+`)/).map((x, i) => i % 2 ? x : esc1(x)).join('');
  // inline text: one line
  const t = s => line(String(s ?? '').replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim());
  // paragraph text: keeps line breaks
  const p = s => String(s ?? '').trim().split(/\r?\n/).map(line).join('  \n');
  const raw = s => ({ raw: String(s) }); // already-formatted markdown (links)
  // in a table cell every | is escaped, also inside code spans (GFM reads \\| there as |)
  const cell = s => (s && typeof s === 'object' && 'raw' in s) ? s.raw : (t(s).replace(/\|/g, '\\|') || ' ');
  const code = s => { s = String(s ?? '').replace(/\r?\n+/g, ' '); const n = Math.max(0, ...(s.match(/`+/g) || []).map(x => x.length)) + 1; const f = '`'.repeat(n); return f + (/^`|`$/.test(s) ? ' ' + s + ' ' : s) + f; };
  function fence(body, lang) {
    body = String(body ?? '').replace(/\s+$/, '');
    const n = Math.max(3, ...(body.match(/`{3,}/g) || []).map(x => x.length + 1));
    const f = '`'.repeat(n); return `${f}${lang || ''}\n${body}\n${f}`;
  }
  const table = (head, rows) => rows.length ? [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map(r => `| ${r.map(cell).join(' | ')} |`)].join('\n') : '';
  const date = s => { try { return new Date(s).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return String(s || ''); } };
  const anchor = id => `uc-${id}`;

  /* which query the document presents for a suggestion, given its last validation */
  function xqlView(s, c, fmt) {
    const draft = String(s.xql || '').trim(), F = x => fmt(String(x || '').trim());
    const out = { main: draft ? F(draft) : '', mainLabel: isTim(s) ? 'Draft XQL hunting query' : 'Draft XQL', note: '', other: '', otherLabel: '' };
    if (!c) { if (draft) out.note = 'Not validated yet: run "Validate XQL syntax" in the web report to check it against the Cortex XQL references.'; return out; }
    const corr = String(c.corrected_xql || '').trim();
    const changed = corr && corr !== String(c.xql || '').trim();
    if (c.applied && draft === corr) { // log-sample re-run: the draft itself was updated
      out.mainLabel = 'Corrected XQL (validated, field names from a raw log sample)';
      if (s.xql_original) { out.other = F(s.xql_original); out.otherLabel = 'Original draft before the correction'; }
    } else if (changed && c.sample && !c.applied) { // the user undid the log-sample update
      out.note = 'The field-name update from the log sample was undone in the web report, so the original draft is shown. The correction is kept below for reference.';
      out.other = F(corr); out.otherLabel = 'Correction proposed by the validation (undone)';
    } else if (changed) {
      out.main = F(corr); out.mainLabel = 'Corrected XQL (from the latest validation)';
      out.other = F(c.xql); out.otherLabel = 'Original draft';
    } else {
      out.mainLabel = (isTim(s) ? 'XQL hunting query' : 'XQL') + ' (validated, no correction needed)';
    }
    return out;
  }

  function validationMd(c, opt) {
    const L = [];
    const who = [date(c.at), c.sample ? `checked against the log sample ${c.sample.name} (${Number(c.sample.chars || 0).toLocaleString()} characters)` : ''].filter(Boolean).join(' · ');
    L.push(`**XQL syntax validation: ${VSTAT[c.status] || c.status}**  \n${t(who)}`, '');
    if (c.summary) L.push(p(c.summary), '');
    const iss = (c.issues || []);
    if (iss.length) {
      L.push('Issues found:', '');
      iss.forEach(i => {
        L.push(`- **${t(String(i.severity || 'info').toUpperCase())}**${i.where ? ` in ${code(i.where)}` : ''}: ${t(i.message)}${i.fix ? `  \n  Fix: ${t(i.fix)}` : ''}${/^https:/.test(i.reference || '') ? `  \n  Reference: <${i.reference}>` : ''}`);
      });
      L.push('');
    } else L.push('No issues found.', '');
    if ((c.field_map || []).length) L.push('Field mapping from the log sample:', '', table(['In the draft', 'In the sample', 'Note'], c.field_map.map(f => [f.from, f.to || '(not in the sample)', f.note || ''])), '');
    if ((c.field_checks || []).length) L.push('Field checks:', '', table(['Field', 'Status', 'Note'], c.field_checks.map(f => [f.field, f.status, f.note || ''])), '');
    if ((c.refs || []).length) L.push(`Documentation pages used: ${c.refs.map(u => `<${u}>`).join(', ')}`, '');
    return L;
  }

  function useCaseMd(u, r, opt) {
    const s = r.suggestion, L = [];
    const v = r.verdict in VLAB ? r.verdict : 'error';
    L.push(`<a id="${anchor(u.id)}"></a>`, `### ${u.id}. ${t(u.name || '(no name)')}`, '');
    L.push(`**Verdict:** ${VLAB[v]}${r.confidence ? ` (${t(r.confidence)} confidence)` : ''}`, '');

    L.push('#### Customer use case', '');
    const kv = [['Name', u.name], ['Description', u.description], ['Log source', u.log_source], ['Category', u.category], ...(u.extra || [])].filter(x => String(x[1] ?? '').trim());
    if (kv.length) L.push(table(['Field', 'Value'], kv), '');
    if (String(u.query || '').trim()) L.push(`Original query${opt.siem ? ` (${t(opt.siem)})` : ''}:`, '', fence(u.query), '');

    if (r.intent) {
      const it = r.intent, rows = [['Behavior', it.behavior], ['Trigger', it.trigger], ['Data sources', [].concat(it.data_sources || []).join(', ')], ['MITRE', [].concat(it.techniques || []).join(', ')]].filter(x => String(x[1] || '').trim());
      if (rows.length) L.push('#### How it was read', '', table(['Aspect', 'Reading'], rows), '');
    }

    L.push('#### Assessment', '');
    if (v === 'error') L.push(`**Error:** ${t(r.error || 'Failed')}. Retry this use case in the web report.`, '');
    else if (r.reasoning) L.push(p(r.reasoning), '');
    if (r.gap && v !== 'error') L.push(`> **Gap:** ${t(r.gap)}`, '');
    if (r.prerequisites) L.push(`**Prerequisites:** ${t(r.prerequisites)}`, '');

    if ((r.alerts || []).length) {
      L.push('#### Cortex alerts cited', '');
      r.alerts.forEach(n => {
        const a = opt.alert(n) || {};
        L.push(`- **${t(n)}** ([Cortex docs](${opt.alertUrl(a.name ? a : { name: n })}))${a._verified ? ', verified in the live docs' : ''}${a._source ? ', added from the live docs' : ''}`);
        if (a.Description) L.push(`  ${t(a.Description)}`);
        const meta = [a.Severity && `Severity: ${t(a.Severity)}`, a['ATT&CK Tactic'] && `Tactic: ${t(a['ATT&CK Tactic'])}`, a['ATT&CK Technique'] && `Technique: ${t(a['ATT&CK Technique'])}`].filter(Boolean);
        if (meta.length) L.push(`  ${meta.join(' · ')}`);
        if (a['Required Data']) L.push(`  Needs: ${t(a['Required Data'])}${a['Detection Modules'] ? ` · ${t(a['Detection Modules'])}` : ''}`);
        if (a.Variations) L.push(`  Variations: ${t(a.Variations)}`);
      });
      L.push('');
    }
    if ((r.candidates || []).length) L.push(`**Candidates considered:** ${r.candidates.map(t).join(' · ')}`, '');
    if (r.docsSearched && v === 'none') L.push('_The live Cortex docs were searched for other alerts before confirming no coverage._', '');
    if (r.warn) L.push(`_Note: ${t(r.warn)}_`, '');

    if (s) {
      const kind = isTim(s) ? 'XTI / TIM task' : String(s.kind || 'Detection');
      L.push(`#### Suggested ${t(kind)} for XSIAM: ${t(s.title || '')}`, '');
      if (s.objective) L.push(p(s.objective), '');
      const rows = [[isTim(s) ? 'Indicator sources' : 'Dataset', s.dataset], ...(isTim(s) && [].concat(s.indicator_types || []).length ? [['Indicator types', [].concat(s.indicator_types).join(', ')]] : []), ['MITRE', s.mitre], ['Severity', s.severity]].filter(x => String(x[1] || '').trim());
      if (rows.length) L.push(table(['Field', 'Value'], rows), '');
      if ((s.logic || []).length) { L.push(`**${isTim(s) ? 'TIM steps' : 'Logic'}:**`, ''); [].concat(s.logic).forEach((x, i) => L.push(`${i + 1}. ${t(String(x).replace(/^\s*\d+[.)]\s*/, ''))}`)); L.push(''); }
      const xv = xqlView(s, r.xqlCheck, opt.fmtXql);
      if (xv.main) {
        L.push(`**${xv.mainLabel}:**`, '', fence(xv.main, 'sql'), '');
        if (Array.isArray(s.fields_from_sample) && s.fields_from_sample.length && r.xqlCheck?.applied) L.push(`Fields it outputs: ${s.fields_from_sample.map(code).join(', ')}`, '');
        if (xv.note) L.push(`_${xv.note}_`, '');
        if (xv.other) L.push(`<details><summary>${xv.otherLabel}</summary>`, '', fence(xv.other, 'sql'), '', '</details>', '');
        if (r.xqlCheck) L.push(...validationMd(r.xqlCheck, opt));
      }
      if (s.tuning) L.push(`**Tuning and assumptions:** ${t(s.tuning)}`, '');
    } else {
      L.push(`_${v === 'full' ? 'Covered by Cortex analytics; no new rule needed.' : v === 'not_assessable' ? 'Not a detection, so no rule is suggested.' : v === 'error' ? 'No suggestion: the assessment of this use case failed.' : 'No suggestion returned.'}_`, '');
    }
    L.push('[Back to the use case index](#use-case-index)', '', '---', '');
    return L;
  }

  function build(o) {
    const { uc, res, kb, meta = {}, file, when, kbInfo } = o;
    const d = window.CCAInfographic ? window.CCAInfographic.data({ uc, res, kb, meta, file, when, kbInfo }) : null;
    const byName = new Map(kb.map(a => [a.name, a]));
    const opt = { ...o, siem: meta.siem, alert: n => byName.get(n), fmtXql: o.fmtXql || (x => x) };
    const c = { full: 0, partial: 0, none: 0, not_assessable: 0, error: 0, pending: 0 };
    uc.forEach(u => { const v = (res[u.id] || {}).verdict; c[v in c ? v : 'error']++; });
    const n = uc.length || 1, pc = k => Math.round(100 * c[k] / n);
    const validated = uc.filter(u => (res[u.id] || {}).xqlCheck).length, withXql = uc.filter(u => (res[u.id] || {}).suggestion?.xql).length;
    const k = kbInfo || { alerts: kb.length };
    const L = [];

    L.push(`# ${t(meta.name || ((meta.customer ? meta.customer + ': ' : '') + 'Cortex XSIAM coverage assessment'))}`, '');
    const head = [['Customer', meta.customer], ['Origin SIEM', meta.siem], ['Source file', file], ['Row filter', meta.rowFilter ? `${meta.rowFilter.column} = ${meta.rowFilter.values.join(', ')} (${meta.rowFilter.kept} of ${meta.rowFilter.total} rows)` : ''], ['Assessed', when ? date(when) : ''], ['Alert catalog', `${Number(k.alerts || kb.length).toLocaleString()} Cortex analytics alerts${k.docs ? ` (checked against the live docs${k.added ? `, ${k.added} new` : ''})` : ' (bundled snapshot, not checked against the live docs)'}`], ['Document generated', date(o.generatedAt || new Date().toISOString())]].filter(x => String(x[1] || '').trim());
    L.push(table(['Report', 'Details'], head), '');
    if (meta.description) L.push(p(meta.description), '');

    L.push('## Summary', '');
    L.push(table(['Verdict', 'Use cases', 'Share'], [['Full coverage', c.full, pc('full') + '%'], ['Partial coverage', c.partial, pc('partial') + '%'], ['No coverage', c.none, pc('none') + '%'], ['Not assessable', c.not_assessable, pc('not_assessable') + '%'], ...((c.error + c.pending) ? [['Failed or not run', c.error + c.pending, Math.round(100 * (c.error + c.pending) / n) + '%']] : []), ['Total', uc.length, '100%']]), '');
    if (d) {
      if (d.highlights.length) L.push('### Highlights', '', ...d.highlights.map(h => `- ${t(h)}`), '');
      L.push(`Covered out of the box: **${d.coveredPct}%** of the assessable use cases (fully: ${d.fullPct}%). With the suggested content: **${d.projectedPct}%**.`, '');
      if (d.tactics.length) L.push('### Coverage by MITRE ATT&CK tactic', '', table(['Tactic', 'Full', 'Partial', 'None', 'Covered'], d.tactics.map(x => [x.name, x.full, x.partial, x.none, `${x.full + x.partial} of ${x.total}`])), '');
      if (d.topAlerts.length) L.push('### Cortex alerts used most', '', table(['Alert', 'Use cases', 'Severity'], d.topAlerts.map(a => [a.name, a.uses, a.severity])), '');
      if (d.dataSources.length) L.push('### Data sources the cited alerts need', '', table(['Data source', 'Use cases', 'Alerts'], d.dataSources.map(x => [x.name, x.uses, x.alerts.join(', ')])), '');
      const plan = uc.map(u => [u, res[u.id] || {}]).filter(([, r]) => r.suggestion && (r.verdict === 'none' || r.verdict === 'partial'));
      if (plan.length) {
        const rank = { Critical: 0, High: 1, Medium: 2, Low: 3 };
        plan.sort((a, b) => (rank[a[1].suggestion.severity] ?? 9) - (rank[b[1].suggestion.severity] ?? 9) || a[0].id - b[0].id);
        L.push('### Gap closure plan', '', `${plan.length} suggested ${plan.length === 1 ? 'item' : 'items'}: ${Object.entries(d.kinds).filter(x => x[1]).map(([kk, v]) => `${v} ${kk}${v === 1 ? '' : 's'}`).join(', ')}. XQL validated for ${validated} of ${withXql} drafts.`, '');
        L.push(table(['#', 'Use case', 'Verdict', 'Suggestion', 'Kind', 'Severity', 'XQL check'], plan.map(([u, r]) => [raw(`[${u.id}](#${anchor(u.id)})`), u.name, VLAB[r.verdict], r.suggestion.title || '', isTim(r.suggestion) ? 'TIM task' : /bioc/i.test(r.suggestion.kind || '') ? 'BIOC' : 'Correlation rule', r.suggestion.severity || '', r.xqlCheck ? VSTAT[r.xqlCheck.status] || r.xqlCheck.status : (r.suggestion.xql ? 'Not validated' : '')])), '');
      }
    }

    L.push('<a id="use-case-index"></a>', '## Use case index', '');
    L.push(table(['#', 'Use case', 'Verdict', 'Cortex alerts or suggestion'], uc.map(u => { const r = res[u.id] || {}; return [raw(`[${u.id}](#${anchor(u.id)})`), u.name || '(no name)', VLAB[r.verdict] || 'Error', (r.alerts || []).length ? r.alerts.join(', ') : r.suggestion ? `Suggested: ${r.suggestion.kind || 'rule'}, ${r.suggestion.title || ''}` : '']; })), '');

    L.push('## Use cases in detail', '');
    uc.forEach(u => L.push(...useCaseMd(u, res[u.id] || { verdict: 'pending' }, opt)));
    L.push('_Generated by the Cortex Coverage Assessment app from the saved results. Verdicts and drafts are for review by a detection engineer before use._', '');
    return L.join('\n').replace(/\n{3,}/g, '\n\n');
  }

  return { build, xqlView };
})();
