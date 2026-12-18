{
/* Cortex Coverage Assessment, first version.
   Pipeline per use case:
   1. Intent extraction (Claude, batched): behavior, data sources, scope, trigger type, MITRE, English search terms.
   2. Retrieval (local, deterministic): BM25 over the KB + MITRE technique boost -> top candidates.
   3. Adjudication (Claude, batched): verdict by the coverage criteria, cited alerts must be among the candidates,
      gap for partial, XSIAM correlation rule / BIOC / XTI-TIM task suggestion for none (and for partial gaps).
   No silent fallback: a failed rule is marked "error" and can be retried. */

const CFG = {
  intentBatch: 8,
  adjBatch: 4,
  candidates: 15,
  concurrency: 3,
  // Cortex documentation MCP connector. Fill in once the connector is known.
  docsServer: 'Cortex Documentation Portal MCP Server',
  docsBase: 'https://cortex-docs.paloaltonetworks.com/analytics-alerts/',
  docsMaxNew: 60,            // most new alerts to pull in one check
  docsCheckEveryH: 12,       // re-check the live docs before an assessment after this many hours
};

const CRITERIA = `COVERAGE CRITERIA (apply strictly)
Compare each customer use case with Cortex XSIAM analytics alerts on four dimensions: behavior (intent), data source, scope (platforms, clouds, IdPs, apps) and trigger logic (every event, threshold, anomaly, allowlist). MITRE technique is supporting evidence only. Shared names or keywords never prove coverage.
- full: one alert, or several together, detect the same behavior across every scope the use case lists, from the same or an equivalent data source. A fixed-threshold rule is fully covered by a Cortex baseline/anomaly alert for the same behavior. If the Cortex alert fires on a superset of what the rule catches (e.g. brute-force attempts vs. a rule for successful brute force), it is full.
- partial: same intent but Cortex covers only part: some platforms/sources/techniques missing, or the rule must fire on EVERY occurrence or against a customer allowlist/blocklist while Cortex only alerts on the rare/anomalous subset. State the gap precisely.
- none: no analytics alert detects that behavior. Includes rules whose data source Cortex analytics does not ingest (database audit, WAF/web server logs, network appliance config, app-specific logs), rules that only forward another product's verdict (AV/EDR/IPS/WAF/CASB alerts), and threat-intel IP/domain list matching (handled in XSIAM by Threat Intel Management, not analytics).
- not_assessable: not a detection (report, dashboard, log-health check, retention requirement) or too vague to judge.
Required data sources and detection modules are prerequisites to list, not reasons to change the verdict.`;

const useCap=(n,ms)=>Promise.race([typeof claude!=='undefined'&&claude.use?claude.use(n).catch(()=>null):Promise.resolve(null),new Promise(r=>setTimeout(()=>r(null),ms||8000))]);
const $ = s => document.querySelector(s);
/* model choice: only in local mode, where the local server runs the Claude Code CLI with the chosen model */
const IS_LOCAL=()=>typeof claude!=='undefined'&&!!claude.local;
const LOCAL_MODEL=()=>IS_LOCAL()?($('#model').value||'sonnet'):'';
const MODEL_LABELS={sonnet:'Sonnet',opus:'Opus','deepseek-v4-flash':'DeepSeek V4 Flash','deepseek-v4-pro':'DeepSeek V4 Pro'};
const modelLabel=m=>MODEL_LABELS[m]||m;
const isDeepSeek=m=>/^deepseek-/.test(m||'');
const isLocalModel=m=>/^local:/.test(m||'');
MODEL_LABELS['deepseek-flash']='DeepSeek Flash';MODEL_LABELS['deepseek-v4-flash']='DeepSeek Flash';
/* effort: Claude Code's --effort levels; for DeepSeek, thinking on/off and its reasoning effort. Empty = the model's default. */
const EFFORTS={claude:[['','Model default'],['low','Low'],['medium','Medium'],['high','High'],['xhigh','Extra high'],['max','Max']],
  deepseek:[['','Model default (thinking, high)'],['off','Thinking off'],['low','Low'],['high','High'],['max','Max']]};
EFFORTS.local=[['','Model default (set on its server)']];
const effortList=m=>EFFORTS[isLocalModel(m)?'local':isDeepSeek(m)?'deepseek':'claude'];
const effortLabel=e=>(EFFORTS.claude.concat(EFFORTS.deepseek).find(x=>x[0]===e)||[e,e])[1]+(e&&e!=='off'?' effort':'');
const effortOptions=(m,sel)=>{const l=effortList(m);const v=l.some(x=>x[0]===sel)?sel:'';return l.map(([k,t])=>`<option value="${k}" ${k===v?'selected':''}>${esc(t)}</option>`).join('');};
const LOCAL_EFFORT=()=>IS_LOCAL()?$('#effort').value:'';
const runLabel=(m,e)=>modelLabel(m)+(e?' · '+effortLabel(e):'');
// errors that stop a whole run instead of failing one batch (retrying cannot fix them)
const FATAL_CODES=new Set(['local_model_missing','local_key_invalid','local_unreachable','not_granted','deepseek_key_missing','deepseek_key_invalid','deepseek_no_balance']);
const modelOptions=sel=>[...$('#model').querySelectorAll('optgroup')].map(g=>`<optgroup label="${esc(g.label)}">${[...g.querySelectorAll('option')].map(o=>`<option value="${esc(o.value)}" ${o.value===sel?'selected':''}>${esc(modelLabel(o.value))}</option>`).join('')}</optgroup>`).join('');

/* ---------------- one-time setup kept by the local server (DeepSeek key, Google client ID) ---------------- */
let CONF=null, DS_EDIT=false;
async function loadConf(){if(!IS_LOCAL())return null;try{const r=await fetch('/api/config');CONF=r.ok?await r.json():null;}catch{CONF=null;}return CONF;}
async function saveConf(patch){
  const r=await fetch('/api/config',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(patch)});
  let j=null;try{j=await r.json();}catch{}
  if(!j||j.error)throw new Error(j?.error?.message||'HTTP '+r.status);
  CONF=j;return j;
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store = {get(k){try{return JSON.parse(localStorage.getItem(k))}catch{return null}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{}}};

/* ---------------- theme ---------------- */
function applyTheme(t){document.documentElement.dataset.theme=t;$('#themeIcon').textContent=t==='dark'?'☀':'☾';$('#themeLbl').textContent=t==='dark'?'Light':'Dark';store.set('cca-theme',t);}
applyTheme(store.get('cca-theme') || (matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'));
$('#themeBtn').addEventListener('click',()=>applyTheme(document.documentElement.dataset.theme==='dark'?'light':'dark'));

/* ---------------- steps ---------------- */
function go(n){$('#s0').classList.toggle('hidden',n!==0);$('#rail').classList.toggle('hidden',n===0);for(let i=1;i<=4;i++){$('#s'+i).classList.toggle('hidden',i!==n);const st=document.querySelector(`.step[data-s="${i}"]`);st.classList.toggle('on',i===n);st.classList.toggle('done',i<n);}window.scrollTo({top:0});}

/* ---------------- knowledge base + live docs ---------------- */
let KB=[], IDX=null, BASE_N=0, DOCS={checked:null,listed:0,partial:0,added:[],missing:new Set(),unavailable:''};
const kbStatus=(cls,txt)=>{$('#kbDot').className='dot '+cls;$('#kbText').textContent=txt;};
const slugOf=a=>a._slug||String(a.name).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
async function loadKB(){
  try{
    const r=await fetch('kb.json'); if(!r.ok) throw new Error('HTTP '+r.status);
    KB=await r.json(); BASE_N=KB.length;
    const ov=store.get('cca-kb-overlay');
    if(ov&&Array.isArray(ov.alerts)){const have=new Set(KB.map(slugOf));ov.alerts.forEach(a=>{if(!have.has(slugOf(a)))KB.push(a);});DOCS.checked=ov.checked||null;}
    IDX=buildIndex(KB); renderKbStatus();
  }catch(e){kbStatus('bad','Knowledge base failed to load');$('#fileErr').innerHTML=`<div class="errbox">The alert catalog could not be loaded (${esc(e.message)}). Reload the page.</div>`;}
}
function renderKbStatus(){
  const n=KB.length.toLocaleString(), extra=KB.length-BASE_N;
  if(DOCS.unavailable) return kbStatus('warn',`${n} alerts · ${DOCS.unavailable}`);
  if(!DOCS.checked) return kbStatus('warn',`${n} alerts · not yet checked against live docs`);
  const when=new Date(DOCS.checked).toLocaleString();
  kbStatus('ok',`${n} alerts${extra>0?` (${extra} added from live docs)`:''} · checked ${when}`);
}
let MCP=null;
async function docs(){ if(MCP) return MCP; MCP=await useCap('mcp',10000); return MCP; }
function mcpMsg(e){
  const c=e?.code;
  if(c==='server_not_connected'||c==='server_not_found') return `docs connector not connected (add "${CFG.docsServer}" in claude.ai Settings → Connectors)`;
  if(c==='needs_reauth') return 'docs connector needs to be reconnected in claude.ai Settings → Connectors';
  if(c==='not_in_manifest'||c==='approval_required'||c==='not_granted') return 'access to the docs connector was not allowed for this page';
  if(c==='blocked_by_policy') return 'the docs connector is unavailable here';
  if(c==='selection_required') return 'choose which docs connector to use when claude.ai asks';
  return 'docs check failed ('+(c||e?.message||'error')+')';
}
const pageText=res=>{const p=res?.payload;if(typeof p==='string')return p;const t=(res?.content||[]).filter(b=>b.type==='text').map(b=>b.text).join('\n');return t||JSON.stringify(p||'');};
async function getPage(url){
  const m=await docs(); if(!m) throw {code:'capability_disabled'};
  try{ return pageText(await m.callTool(CFG.docsServer,'getPage',{url},{cache:{staleTime:6*3600e3,gcTime:24*3600e3}})); }
  catch(e){ if(e?.code==='tool_error'&&/not found/i.test(e.message||JSON.stringify(e.result||''))) return null; throw e; }
}
async function searchDocs(query){
  const m=await docs(); if(!m) throw {code:'capability_disabled'};
  return pageText(await m.callTool(CFG.docsServer,'searchDocumentation',{query},{cache:{staleTime:6*3600e3,gcTime:24*3600e3}}));
}
function alertLinks(md){const out=new Map();for(const m of String(md).matchAll(/\[([^\]]+)\]\((https:\/\/cortex-docs\.paloaltonetworks\.com\/analytics-alerts\/alerts-by-name\/([a-z0-9-]+))\)/g)){out.set(m[3],m[1].replace(/\\_/g,'_'));}return out;}
function alertSlugsInText(t){return [...new Set([...String(t).matchAll(/analytics-alerts\/alerts-by-name\/([a-z0-9-]+)/g)].map(m=>m[1]))];}
function parseAlertPage(md,slug){
  const name=(md.match(/^#\s+(.+)$/m)||[])[1]?.trim(); if(!name) return null;
  const main=md.split(/###\s+Variations/)[0];
  const rec={name,_slug:slug,_source:'live docs'};
  for(const m of main.matchAll(/^\|\s*([^|]+?)\s*\|\s*([^|]*?)\s*\|\s*$/gm)){const k=m[1].replace(/\\&/g,'&').trim();if(/^(Field|-+)$/.test(k))continue;rec[k]=m[2].replace(/\\&/g,'&').replace(/<br\s*\/?>/gi,' ').replace(/<[^>]+>/g,'').replace(/\s+/g,' ').trim();}
  const sec=h=>{const m=main.match(new RegExp('###\\s+'+h+'\\s*\\n([\\s\\S]*?)(?=\\n###|$)'));return m?m[1].replace(/^\s*\*\s*/gm,'').trim():'';};
  rec.Description=sec('Description');rec["Attacker's Goals"]=sec("Attacker's Goals");rec['Investigative actions']=sec('Investigative actions');
  const vars=[...md.matchAll(/<summary>([^<]+)<\/summary>/g)].map(m=>m[1].trim());if(vars.length)rec.Variations=vars.join('; ');
  return rec;
}
async function poolN(items,n,fn){let i=0;await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{while(i<items.length){const k=i++;await fn(items[k],k);}}));}
function saveOverlay(){store.set('cca-kb-overlay',{checked:DOCS.checked,alerts:KB.slice(BASE_N)});}
async function addAlertsFromDocs(slugs,progress){
  const have=new Set(KB.map(slugOf));const todo=slugs.filter(s=>!have.has(s)).slice(0,CFG.docsMaxNew);const added=[];
  await poolN(todo,4,async s=>{try{const md=await getPage(CFG.docsBase+'alerts-by-name/'+s);const rec=md&&parseAlertPage(md,s);if(rec&&!KB.some(a=>a.name===rec.name)){KB.push(rec);added.push(rec.name);}}catch{}progress&&progress();});
  if(added.length){IDX=buildIndex(KB);saveOverlay();}
  return added;
}
async function checkKB(opts={}){
  const btn=$('#kbCheck'); btn.disabled=true; btn.textContent='Checking…'; kbStatus('warn','Checking the live Cortex docs…');
  try{
    const m=await docs();
    if(!m){DOCS.unavailable='docs connector unavailable in this view, using bundled snapshot';renderKbStatus();return false;}
    const idx=await getPage(CFG.docsBase+'alerts-by-data-source');
    if(!idx) throw {code:'tool_error',message:'alerts-by-data-source page not found'};
    const dsPages=[...String(idx).matchAll(/\((https:\/\/cortex-docs\.paloaltonetworks\.com\/analytics-alerts\/alerts-by-data-source\/[a-z0-9-]+)\)/g)].map(x=>x[1]);
    const pages=[CFG.docsBase+'alerts-by-name',...new Set(dsPages)];
    const live=new Map();let partial=0,done=0;
    await poolN(pages,4,async u=>{try{const md=await getPage(u);if(md){if(/too long to return whole/i.test(md))partial++;alertLinks(md).forEach((n,s)=>live.set(s,n));}}catch(e){if(['server_not_connected','needs_reauth','not_in_manifest','approval_required','not_granted','blocked_by_policy','selection_required'].includes(e?.code))throw e;}
      done++;opts.onProgress&&opts.onProgress(`Reading alert lists from the docs (${done}/${pages.length})`);});
    const have=new Set(KB.map(slugOf));const newSlugs=[...live.keys()].filter(s=>!have.has(s));
    opts.onProgress&&opts.onProgress(`Found ${newSlugs.length} alerts not in the catalog; reading their pages…`);
    const added=await addAlertsFromDocs(newSlugs);
    DOCS={...DOCS,checked:new Date().toISOString(),listed:live.size,partial,added:[...DOCS.added,...added],unavailable:''};saveOverlay();renderKbStatus();
    if(added.length)$('#kbText').title='Added from live docs: '+added.join(', ');
    return true;
  }catch(e){DOCS.unavailable=mcpMsg(e);renderKbStatus();return false;}
  finally{btn.disabled=false;btn.textContent='Check for updates';}
}
$('#kbCheck').addEventListener('click',checkKB);

/* ---------------- retrieval (BM25) ---------------- */
const STOP=new Set('a an the of to in on for by with from or and is are was be as at this that it its via using use used user users may can could which into than then not no any all de la el los las en un una y o por para con del se que su al'.split(' '));
const tok=s=>String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').match(/[a-z0-9]+/g)?.filter(w=>w.length>1&&!STOP.has(w))||[];
function kbText(a){return [a.name,a.name,a.Description,a["Attacker's Goals"],a['ATT&CK Technique'],a['ATT&CK Tactic'],a['Required Data'],a['Detection Modules']].join(' ');}
function buildIndex(kb){
  const docs=kb.map(a=>{const t=tok(kbText(a));const tf=new Map();t.forEach(w=>tf.set(w,(tf.get(w)||0)+1));return {tf,len:t.length};});
  const df=new Map();docs.forEach(d=>d.tf.forEach((_,w)=>df.set(w,(df.get(w)||0)+1)));
  const avg=docs.reduce((s,d)=>s+d.len,0)/docs.length;
  return {docs,df,avg,N:docs.length};
}
function retrieve(intent,uc,k){
  const q=tok([intent.behavior,(intent.search_terms||[]).join(' '),(intent.data_sources||[]).join(' '),uc.name].join(' '));
  const qs=new Map();q.forEach(w=>qs.set(w,(qs.get(w)||0)+1));
  const techs=(intent.techniques||[]).map(t=>String(t).toUpperCase().match(/T\d{4}(\.\d{3})?/)?.[0]).filter(Boolean);
  const {docs,df,avg,N}=IDX;const k1=1.2,b=0.75;
  const scored=docs.map((d,i)=>{let s=0;qs.forEach((qf,w)=>{const f=d.tf.get(w);if(!f)return;const idf=Math.log(1+(N-df.get(w)+.5)/(df.get(w)+.5));s+=idf*(f*(k1+1))/(f+k1*(1-b+b*d.len/avg))*Math.min(qf,2);});
    const tech=KB[i]['ATT&CK Technique']||'';techs.forEach(t=>{if(tech.includes(t+')'))s+=3;else if(tech.includes(t.split('.')[0]))s+=1.2;});return [s,i];});
  scored.sort((x,y)=>y[0]-x[0]);
  return scored.slice(0,k).filter(x=>x[0]>0).map(x=>x[1]);
}

/* ---------------- file parsing ---------------- */
let WB=null, SHEET=null, HEADER=[], ROWS=[], MAP={}, EXTRA=new Set(), FILE='';
const ROLES=[
  {k:'name',label:'Use case name',req:true,re:/(^|\b)(name|nombre|subject|t[ií]tulo|title|use ?case|caso de uso|regla|rule|cdu|uc)\b/i},
  {k:'description',label:'Description',re:/desc|l[oó]gica|logic|detalle|objetivo|purpose|summary|resumen|subject \/ description/i},
  {k:'query',label:'Query / rule logic',re:/query|aql|kql|spl|xql|search|consulta|condici|condition|correlat|filtro|filter|test/i},
  {k:'log_source',label:'Log source',re:/log ?source|fuente|data ?source|origen|source type|sourcetype|producto|product|dispositivo|device/i},
  {k:'category',label:'Category',re:/categor|tactic|t[aá]ctica|tipo|type|clasific/i},
];
function readFile(f){
  FILE=f.name;$('#fileErr').innerHTML='';
  const r=new FileReader();
  r.onload=e=>{
    try{
      if(typeof XLSX==='undefined') throw new Error('The spreadsheet reader did not load. Check your connection and reload.');
      WB=XLSX.read(new Uint8Array(e.target.result),{type:'array'});
      const sheets=WB.SheetNames.filter(n=>sheetRows(n).length>1);
      if(!sheets.length) throw new Error('No sheet with data was found in this file.');
      const best=sheets.map(n=>[n,sheetRows(n).length]).sort((a,b)=>b[1]-a[1])[0][0];
      $('#sheetRow').innerHTML=sheets.length>1?`<label class="field" style="min-width:240px"><label for="sheetSel">Sheet</label><select id="sheetSel">${sheets.map(n=>`<option ${n===best?'selected':''}>${esc(n)}</option>`).join('')}</select></label>`:'';
      if(sheets.length>1) $('#sheetSel').addEventListener('change',ev=>loadSheet(ev.target.value));
      loadSheet(best);$('#contNote').textContent=`Loaded ${FILE} (${ROWS.length} rows).`;$('#contRow').classList.remove('hidden');if(readDetails(true))go(2);
    }catch(err){$('#fileErr').innerHTML=`<div class="errbox">${esc(err.message)}</div>`;}
  };
  r.readAsArrayBuffer(f);
}
function sheetRows(n){return XLSX.utils.sheet_to_json(WB.Sheets[n],{header:1,defval:'',raw:false,blankrows:false});}
function loadSheet(n){
  SHEET=n;let rows=sheetRows(n);
  // header = first of the first 10 rows with >=2 short text cells
  let h=0;for(let i=0;i<Math.min(10,rows.length);i++){const t=rows[i].filter(c=>String(c).trim()&&String(c).length<80);if(t.length>=2){h=i;break;}}
  const width=Math.max(...rows.slice(h,h+200).map(r=>r.length));
  const used=[...Array(width).keys()].filter(c=>rows.slice(h).some(r=>String(r[c]??'').trim()));
  HEADER=used.map(c=>String(rows[h][c]||'').trim()||('Column '+XLSX.utils.encode_col(c)));
  ROWS=rows.slice(h+1).map(r=>used.map(c=>String(r[c]??'').trim())).filter(r=>r.some(Boolean));
  autoMap();resetRowFilter();renderMap();
  $('#fileName').textContent=FILE;
  $('#fileMeta').textContent=`${ROWS.length} rows · ${HEADER.length} columns${WB.SheetNames.length>1?' · sheet "'+n+'"':''}`;
}
function autoMap(){
  MAP={};const taken=new Set();
  ROLES.forEach(r=>{let best=-1,score=0;HEADER.forEach((h,i)=>{if(taken.has(i))return;let s=r.re.test(h)?2:0;if(s&&r.k==='name'&&/desc/i.test(h)&&!/subject/i.test(h))s=0;if(s>score){score=s;best=i;}});if(best>=0){MAP[r.k]=best;taken.add(best);}});
  if(MAP.name===undefined){ // fallback: first column with mostly short unique text
    const i=HEADER.findIndex((_,c)=>!taken.has(c)&&ROWS.filter(r=>r[c]&&r[c].length<120).length>ROWS.length*.6);if(i>=0)MAP.name=i;}
  if(MAP.description===undefined){ // longest average text column
    let best=-1,len=0;HEADER.forEach((_,c)=>{if(Object.values(MAP).includes(c))return;const l=ROWS.reduce((s,r)=>s+(r[c]||'').length,0)/ROWS.length;if(l>len&&l>40){len=l;best=c;}});if(best>=0)MAP.description=best;}
  EXTRA=new Set();
}
function renderMap(){
  $('#mapBox').innerHTML=ROLES.map(r=>`<div class="field"><label for="m_${r.k}">${r.label}${r.req?'':' <small>(optional)</small>'}${MAP[r.k]!==undefined?'<span class="tag">auto</span>':''}</label><select id="m_${r.k}" data-k="${r.k}"><option value="">— none —</option>${HEADER.map((h,i)=>`<option value="${i}" ${MAP[r.k]===i?'selected':''}>${esc(h)}</option>`).join('')}</select></div>`).join('');
  document.querySelectorAll('#mapBox select').forEach(s=>s.addEventListener('change',()=>{const v=s.value;if(v==='')delete MAP[s.dataset.k];else{MAP[s.dataset.k]=+v;EXTRA.delete(+v);}s.previousElementSibling.querySelector('.tag')?.remove();renderExtra();renderPrev();}));
  renderExtra();renderRowFilter();renderPrev();
}
function renderExtra(){
  const mapped=new Set(Object.values(MAP));
  const cols=HEADER.map((h,i)=>[h,i]).filter(([,i])=>!mapped.has(i));
  $('#extraBox').innerHTML=cols.length?cols.map(([h,i])=>`<label class="chip ${EXTRA.has(i)?'on':''}"><input type="checkbox" data-i="${i}" ${EXTRA.has(i)?'checked':''}>${esc(h)}</label>`).join(''):'<span class="note">All columns are already mapped.</span>';
  document.querySelectorAll('#extraBox input').forEach(c=>c.addEventListener('change',()=>{const i=+c.dataset.i;c.checked?EXTRA.add(i):EXTRA.delete(i);c.parentElement.classList.toggle('on',c.checked);renderPrev();}));
}
function renderPrev(){
  const cols=[...ROLES.filter(r=>MAP[r.k]!==undefined).map(r=>[r.label,MAP[r.k]]),...[...EXTRA].map(i=>[HEADER[i],i])];
  const FR=fRows();$('#prevNote').textContent=`(first 5 of ${FR.length} rows${ROWF.col!==null?` after the filter, out of ${ROWS.length}`:''}, columns the analysis will read)`;
  $('#prevTbl').innerHTML=`<thead><tr>${cols.map(c=>`<th>${esc(c[0])}</th>`).join('')}</tr></thead><tbody>${FR.slice(0,5).map(r=>`<tr>${cols.map(c=>`<td title="${esc(r[c[1]])}">${esc(r[c[1]])}</td>`).join('')}</tr>`).join('')}</tbody>`;
}
/* ---------------- optional row filter (e.g. only rules whose Status is Active) ---------------- */
const ROWF={col:null,vals:new Set(),q:''};
const BLANK='(blank)';
const cellVal=(r,c)=>r[c]===''?BLANK:r[c];
const rowPass=r=>ROWF.col===null||ROWF.vals.has(cellVal(r,ROWF.col));
const fRows=()=>ROWF.col===null?ROWS:ROWS.filter(rowPass);
function colValues(c){const m=new Map();ROWS.forEach(r=>{const v=cellVal(r,c);m.set(v,(m.get(v)||0)+1);});return [...m].sort((a,b)=>b[1]-a[1]||String(a[0]).localeCompare(String(b[0])));}
function resetRowFilter(){ROWF.col=null;ROWF.vals=new Set();ROWF.q='';}
function renderRowFilter(){
  const sel=`<div class="field" style="max-width:340px"><label for="rfCol">Filter by column <small>(optional)</small></label><select id="rfCol"><option value="">No filter: assess every row</option>${HEADER.map((h,i)=>`<option value="${i}" ${ROWF.col===i?'selected':''}>${esc(h)}</option>`).join('')}</select></div>`;
  let body='';
  if(ROWF.col!==null){
    const vals=colValues(ROWF.col),many=vals.length>200,q=ROWF.q.toLowerCase();
    const shown=vals.filter(([v])=>!q||String(v).toLowerCase().includes(q)).slice(0,300);
    body=`<div class="row" style="margin:10px 0 8px"><span class="note">${vals.length} distinct values. Tick the ones to assess.</span><span class="spacer"></span>${vals.length>12?`<input type="search" id="rfQ" placeholder="Find a value" value="${esc(ROWF.q)}" style="width:220px;min-height:34px" aria-label="Find a value">`:''}<button class="btn sm" type="button" id="rfAll">Select all${q?' shown':''}</button><button class="btn sm" type="button" id="rfNone">Clear</button></div>
<div class="chips" id="rfVals">${shown.map(([v,n])=>`<label class="chip ${ROWF.vals.has(v)?'on':''}"><input type="checkbox" data-v="${esc(v)}" ${ROWF.vals.has(v)?'checked':''}>${v===BLANK?'<i>(blank)</i>':esc(String(v).slice(0,80))} <small class="note">${n}</small></label>`).join('')||'<span class="note">No value matches.</span>'}</div>${many&&shown.length<vals.filter(([v])=>!q||String(v).toLowerCase().includes(q)).length?'<p class="note">Showing the first 300; use Find to narrow.</p>':''}`;
  }
  const n=fRows().length;
  $('#rfBox').innerHTML=sel+body+`<p class="note" id="rfCount" style="margin:8px 0 0">${ROWF.col===null?`All ${ROWS.length} rows will be assessed.`:`<b>${n}</b> of ${ROWS.length} rows will be assessed${n?'':' (pick at least one value)'}.`}</p>`;
  $('#rfCol').addEventListener('change',e=>{ROWF.col=e.target.value===''?null:+e.target.value;ROWF.vals=new Set();ROWF.q='';
    if(ROWF.col!==null){const v=colValues(ROWF.col);const act=v.find(([x])=>/^(active|enabled?|activo|habilitad[oa]|on|yes|s[ií]|true|production|prod)$/i.test(String(x).trim()));if(act)ROWF.vals.add(act[0]);}
    renderRowFilter();renderPrev();$('#mapErr').innerHTML='';});
  $('#rfQ')?.addEventListener('input',e=>{ROWF.q=e.target.value;const pos=e.target.selectionStart;renderRowFilter();const i=$('#rfQ');i.focus();i.setSelectionRange(pos,pos);});
  $('#rfAll')?.addEventListener('click',()=>{$('#mapErr').innerHTML='';const q=ROWF.q.toLowerCase();colValues(ROWF.col).forEach(([v])=>{if(!q||String(v).toLowerCase().includes(q))ROWF.vals.add(v);});renderRowFilter();renderPrev();});
  $('#rfNone')?.addEventListener('click',()=>{ROWF.vals=new Set();renderRowFilter();renderPrev();});
  $('#rfVals')?.addEventListener('change',e=>{const v=e.target.dataset.v;if(v===undefined)return;$('#mapErr').innerHTML='';e.target.checked?ROWF.vals.add(v):ROWF.vals.delete(v);e.target.parentElement.classList.toggle('on',e.target.checked);
    const n=fRows().length;$('#rfCount').innerHTML=`<b>${n}</b> of ${ROWS.length} rows will be assessed${n?'':' (pick at least one value)'}.`;renderPrev();});
}
const rowFilterMeta=()=>ROWF.col===null?null:{column:HEADER[ROWF.col],values:[...ROWF.vals],kept:fRows().length,total:ROWS.length};

const drop=$('#drop');
['dragenter','dragover'].forEach(e=>drop.addEventListener(e,ev=>{ev.preventDefault();drop.classList.add('over');}));
['dragleave','drop'].forEach(e=>drop.addEventListener(e,ev=>{ev.preventDefault();drop.classList.remove('over');}));
drop.addEventListener('drop',ev=>{const f=ev.dataTransfer.files[0];if(f)readFile(f);});
$('#file').addEventListener('change',ev=>{const f=ev.target.files[0];if(f)readFile(f);ev.target.value='';});
$('#restart1').addEventListener('click',()=>go(1));
$('#contBtn').addEventListener('click',()=>{if(readDetails())go(2);});

/* ---------------- assessment ---------------- */
let UC=[], RUN=null, CUSTOMER='', META={customer:'',siem:'',name:'',description:''}, REPORT_ID=null;
const siemLine=()=>META.siem?`These use cases were exported from ${META.siem}. Read their query syntax and field names as that product's (for example AQL for QRadar, SPL for Splunk, KQL for Sentinel).\n`:'';
function buildUseCases(){
  return ROWS.map((r,i)=>[r,i]).filter(([r])=>rowPass(r)).map(([r,i])=>({id:i+1,name:r[MAP.name]||'',description:MAP.description!==undefined?r[MAP.description]:'',query:MAP.query!==undefined?r[MAP.query]:'',
    log_source:MAP.log_source!==undefined?r[MAP.log_source]:'',category:MAP.category!==undefined?r[MAP.category]:'',
    extra:[...EXTRA].map(c=>[HEADER[c],r[c]]).filter(x=>x[1])})).filter(u=>u.name||u.description);
}
function ucText(u){
  return [`Name: ${u.name}`,u.description&&`Description: ${u.description}`,u.query&&`Query/logic: ${u.query.slice(0,1500)}`,u.log_source&&`Log source: ${u.log_source}`,u.category&&`Category: ${u.category}`,...u.extra.map(([h,v])=>`${h}: ${String(v).slice(0,400)}`)].filter(Boolean).join('\n');
}
function alertText(a,i){
  return `[${i}] ${a.name}\n  Detects: ${a.Description}\n  Attacker goal: ${a["Attacker's Goals"]||''}\n  Required data: ${a['Required Data']}\n  Modules: ${a['Detection Modules']||'-'}\n  ATT&CK: ${a['ATT&CK Technique']||''}`;
}
const runModel=()=>(RUN&&RUN.useModel)||META.model;
const runEffort=()=>RUN&&RUN.useModel?RUN.useEffort||'':META.effort||'';
async function ask(sample,prompt,signal,tier,model,effort){
  let lastErr;const m=model||runModel(),ef=model?effort||'':runEffort();
  for(let attempt=0;attempt<2;attempt++){
    try{
      const out=await sample.json(prompt,{signal,modelTier:tier||'default',...(m?{model:m}:{}),...(ef?{effort:ef}:{})});
      return out;
    }catch(e){
      lastErr=e;
      if(signal?.aborted) throw e;
      if(FATAL_CODES.has(e?.code)) throw e;
      if(e?.code==='rate_limited') await new Promise(r=>setTimeout(r,15000));
    }
  }
  throw lastErr;
}
function intentPrompt(batch){
  return `${siemLine()}You are a senior detection engineer. For each SIEM use case below (any language, any SIEM), describe what it actually detects so it can be matched against Palo Alto Cortex XSIAM analytics alerts.
Return ONLY a JSON array, one object per use case, in the same order:
{"id": number, "is_detection": boolean, "behavior": "one English sentence: the attacker or risky action detected", "data_sources": ["generic English telemetry, e.g. Windows Security events, Linux auth logs, firewall traffic, VPN logs, Entra ID sign-ins, Office 365 audit, AWS CloudTrail, database audit, third-party security product alerts"], "scope": ["platforms/clouds/apps covered"], "trigger": "every_event|threshold|anomaly|allowlist|blocklist|third_party_verdict|threat_intel_match|report|unclear", "techniques": ["MITRE IDs like T1110.003"], "search_terms": ["10-15 English keywords and short phrases likely to appear in matching Cortex alert names or descriptions, include synonyms"]}

USE CASES:
${batch.map(u=>`--- id ${u.id}\n${ucText(u)}`).join('\n')}`;
}
function adjPrompt(items){
  return `${siemLine()}You are a senior Cortex XSIAM detection engineer assessing whether a customer's existing SIEM use cases are covered by Cortex XSIAM analytics alerts (built-in behavioral detections).
${CRITERIA}

For each use case you get its fields, an intent summary, and CANDIDATE Cortex analytics alerts retrieved from the official catalog. Judge only against these candidates. Cite alerts by their exact names from the candidate list; never invent alert names. If no candidate truly detects the behavior, the verdict is none even if names look similar.

For verdict "none" (and for "partial", to close the gap) propose ONE solution to build in XSIAM, choosing the kind that fits best:
- "Correlation rule": XQL over ingested datasets, for log sources like firewalls, Windows events, databases, SaaS, thresholds, allowlists.
- "BIOC": endpoint behavior on XDR agent telemetry (process, file, registry, network events).
- "TIM task": XSIAM Threat Intel Management (XTI / TIM). Use it when the core of the use case is indicators of compromise or threat intelligence: matching IPs, domains, URLs, hashes or email senders against a list or feed, known-bad reputation, IOC sweeps, TI enrichment, or blocklists/EDLs fed from intel. In XSIAM this is not a correlation rule: feeds and integrations bring indicators in, indicator matching runs automatically against ingested logs and endpoint data, and jobs or playbooks enrich, expire or push indicators to enforcement points. Prefer "TIM task" over a correlation rule whenever the rule is essentially "match events against a list of indicators"; if the use case also has a behavioral part, choose the kind that closes the larger gap and mention the other in tuning.
Be concrete:
- Correlation rule / BIOC: dataset (e.g. xdr_data, microsoft_windows_raw, fortinet_fortigate_raw, linux_raw, msft_o365_general_raw, or "<vendor>_<product>_raw"), the conditions, grouping and threshold/time window, fields to output, MITRE mapping, suggested severity, and tuning/false-positive notes. xql: a draft XQL query following XSIAM syntax (dataset = ... | filter ... | comp count() as ... by ... | filter ...), one stage per line (a newline before each |). For a BIOC give the equivalent XQL over xdr_data with event_type/action filters. Mark assumptions about field names in tuning.
- TIM task: dataset = the indicator sources (feed or integration names such as Unit 42 Intelligence, a TAXII or CSV/JSON feed, MISP, the customer's own list), indicator_types (e.g. IP, Domain, URL, File SHA256, Email), logic = the TIM steps (feed or integration setup and fetch interval, indicator types, reputation and expiration policy, enabling matching on the data sources the use case reads, the job or playbook that enriches and responds, e.g. alert, block via EDL, add to an exclusion list), severity, tuning (false positives, indicator aging, allowlisted indicators). xql: optional draft XQL hunting query to look for the indicators in the relevant logs, or empty.
For not_assessable, suggestion is null. For full, suggestion is null.

Return ONLY a JSON array, one object per use case, in the same order:
{"id": number, "verdict": "full|partial|none|not_assessable", "confidence": "high|medium|low", "alerts": ["exact candidate names relied on"], "gap": "for partial: precisely what is not covered; else empty", "reasoning": "2-3 sentences comparing behavior, data source, scope and trigger", "prerequisites": "data sources / detection modules the customer must enable for the cited alerts, or empty", "suggestion": null | {"kind": "Correlation rule|BIOC|TIM task", "title": "...", "objective": "1-2 plain sentences for a customer audience: what it detects and how that closes the gap", "dataset": "...", "indicator_types": ["only for TIM task"], "logic": ["step 1", "step 2", "..."], "xql": "...", "mitre": "...", "severity": "Low|Medium|High|Critical", "tuning": "..."}}

${items.map(({u,intent,cands})=>`=== USE CASE id ${u.id}
${ucText(u)}
Intent summary: ${JSON.stringify(intent)}
CANDIDATES:
${cands.map((ci,j)=>alertText(KB[ci],j+1)).join('\n')}`).join('\n\n')}`;
}
async function pool(items,n,fn){let i=0;const workers=Array.from({length:Math.min(n,items.length)},async()=>{while(i<items.length&&!RUN.abort.signal.aborted){const k=i++;await fn(items[k],k);}});await Promise.all(workers);}
const chunk=(a,n)=>Array.from({length:Math.ceil(a.length/n)},(_,i)=>a.slice(i*n,i*n+n));

function stage(label,total){RUN.st={label,total:Math.max(1,total),done:0};$('#aStage').textContent=label;$('#aBar').style.width='0';$('#aDetail').textContent='';}
function tick(msg){const st=RUN.st;st.done++;$('#aBar').style.width=Math.round(100*st.done/st.total)+'%';if(msg)$('#aDetail').textContent=msg;}
async function adjudicate(sample,items,sig){
  await pool(chunk(items,CFG.adjBatch),CFG.concurrency,async b=>{
    try{
      const out=await ask(sample,adjPrompt(b),sig);
      const arr=Array.isArray(out)?out:(out?.use_cases||out?.results||[]);
      b.forEach(({u,cands})=>{const r=arr.find(x=>+x.id===u.id);setResult(u,r,cands);});
    }catch(e){
      if(FATAL_CODES.has(e?.code)){RUN.fatal=e.code==='not_granted'?'Claude access was not granted for this page.':e.message;RUN.abort.abort();}
      b.forEach(({u})=>Object.assign(RUN.res[u.id],{verdict:'error',error:e?.message||e?.code||'Model call failed'}));
    }
    b.forEach(({u})=>tick(`Assessed ${u.name}`));
    save();
  });
}
async function runAssessment(list){
  const sample=await useCap('sample',15000);
  if(!sample){$('#aErr').innerHTML='<div class="errbox">This page could not reach Claude. Open it in Claude and allow it to ask Claude when prompted, then try again.</div>';return false;}
  const sig=RUN.abort.signal;
  const docsOn=!!(await docs());
  // stage 0: make sure the catalog matches the live docs
  if(docsOn&&(!DOCS.checked||Date.now()-new Date(DOCS.checked)>CFG.docsCheckEveryH*3600e3)){
    stage('Checking the live Cortex documentation for new analytics alerts…',1);
    await checkKB({onProgress:m=>{$('#aDetail').textContent=m;}});tick();
  }
  RUN.kb={alerts:KB.length,checked:DOCS.checked,added:KB.length-BASE_N,docs:docsOn&&!DOCS.unavailable};
  if(sig.aborted) return true;
  // stage 1: intent
  stage('Reading each use case for its intent, data source and scope…',list.length);
  await pool(chunk(list,CFG.intentBatch),CFG.concurrency,async b=>{
    try{
      const out=await ask(sample,intentPrompt(b),sig);
      const arr=Array.isArray(out)?out:(out?.use_cases||out?.results||[]);
      b.forEach(u=>{const it=arr.find(x=>+x.id===u.id);RUN.res[u.id].intent=it||{behavior:u.name,search_terms:[]};if(!it)RUN.res[u.id].warn='intent missing';});
    }catch(e){
      if(FATAL_CODES.has(e?.code)){RUN.fatal=e.code==='not_granted'?'Claude access was not granted for this page.':e.message;RUN.abort.abort();}
      b.forEach(u=>{RUN.res[u.id].intent={behavior:[u.name,u.description].join('. '),search_terms:[]};RUN.res[u.id].warn='intent step failed; searched on raw text';});
    }
    b.forEach(u=>tick(`Read ${u.name}`));
  });
  if(sig.aborted) return true;
  // stage 2: retrieval + adjudication
  stage('Comparing each use case with the Cortex alerts that could cover it…',list.length);
  await adjudicate(sample,list.map(u=>({u,intent:RUN.res[u.id].intent,cands:retrieve(RUN.res[u.id].intent,u,CFG.candidates)})),sig);
  if(sig.aborted||!docsOn||DOCS.unavailable) return true;
  // stage 3: before accepting "none", search the docs for alerts the catalog lacks
  const nones=list.filter(u=>RUN.res[u.id].verdict==='none');
  if(nones.length){
    stage('Searching the live docs for alerts that could cover the "none" verdicts…',nones.length);
    const recheck=[];
    await poolN(nones,4,async u=>{
      const it=RUN.res[u.id].intent||{};const q=[...(it.search_terms||[]).slice(0,6)].join(' ')||it.behavior||u.name;
      try{const t=await searchDocs(q);const slugs=alertSlugsInText(t);await addAlertsFromDocs(slugs);
        const extra=slugs.map(sl=>KB.findIndex(a=>slugOf(a)===sl&&a._source)).filter(i=>i>=0);
        RUN.res[u.id].docsSearched=true;if(extra.length)recheck.push({u,extra});}catch{}
      tick(`Searched docs for ${u.name}`);
    });
    if(recheck.length&&!sig.aborted){
      stage(`Re-assessing ${recheck.length} use cases with newly found alerts…`,recheck.length);
      await adjudicate(sample,recheck.map(({u,extra})=>({u,intent:RUN.res[u.id].intent,cands:[...new Set([...extra,...retrieve(RUN.res[u.id].intent,u,CFG.candidates)])].slice(0,CFG.candidates+extra.length)})),sig);
    }
    RUN.kb.alerts=KB.length;RUN.kb.added=KB.length-BASE_N;renderKbStatus();
  }
  // stage 4: verify every cited alert still exists in the live docs
  const cited=[...new Set(list.flatMap(u=>RUN.res[u.id].alerts||[]))];
  if(cited.length&&!sig.aborted){
    stage('Verifying cited alerts against the live docs…',cited.length);
    await poolN(cited,4,async name=>{
      const a=KB.find(x=>x.name===name);
      try{const md=await getPage(CFG.docsBase+'alerts-by-name/'+slugOf(a||{name}));
        if(md===null)DOCS.missing.add(name);
        else{const live=parseAlertPage(md,slugOf(a||{name}));if(a&&live){['Description',"Attacker's Goals",'Required Data','Detection Modules','Severity','Variations'].forEach(k=>{if(live[k])a[k]=live[k];});a._verified=new Date().toISOString();}}
      }catch{}
      tick(`Checked ${name}`);
    });
    list.forEach(u=>{const R=RUN.res[u.id];const gone=(R.alerts||[]).filter(n=>DOCS.missing.has(n));if(!gone.length)return;
      R.alerts=R.alerts.filter(n=>!DOCS.missing.has(n));R.warn=`Not found in live docs: ${gone.join(', ')}`;
      if(['full','partial'].includes(R.verdict)&&!R.alerts.length){R.verdict='error';R.error='Every cited alert has been removed from the live docs; retry this use case.';}});
    save();
  }
  return true;
}
function setResult(u,r,cands){
  const R=RUN.res[u.id];
  if(!r||!['full','partial','none','not_assessable'].includes(r.verdict)){Object.assign(R,{verdict:'error',error:'No valid verdict returned'});return;}
  const allowed=new Map(cands.map(ci=>[KB[ci].name.toLowerCase(),KB[ci].name]));
  const alerts=(r.alerts||[]).map(n=>allowed.get(String(n).toLowerCase().trim())).filter(Boolean);
  const dropped=(r.alerts||[]).length-alerts.length;
  let verdict=r.verdict;
  if((verdict==='full'||verdict==='partial')&&!alerts.length){verdict='error';R.error='Claimed coverage without citing a valid Cortex alert';}
  Object.assign(R,{verdict,confidence:r.confidence||'',alerts,gap:r.gap||'',reasoning:r.reasoning||'',prerequisites:r.prerequisites||'',suggestion:r.suggestion&&typeof r.suggestion==='object'?r.suggestion:null,candidates:cands.map(ci=>KB[ci].name),droppedAlerts:dropped,model:runModel()||'',effort:runEffort()});
  delete R.xqlCheck;
}
async function save(){
  $('#saveMsg').innerHTML='<p class="note"><span class="spin"></span> Saving report…</p>';
  const r=await Reports.save({id:REPORT_ID,meta:META,file:FILE,when:RUN.when,kb:RUN.kb,uc:UC,res:RUN.res});
  syncMarkdown(); // keeps the .md copy of the report in step (validation results, corrected XQL)
  $('#saveMsg').innerHTML=r.where==='db'?`<p class="note">${typeof claude!=='undefined'&&claude.local?'Saved on this computer (local mode).':'Saved to the shared report list.'}</p>`:r.where==='local'?`<div class="warnbox">Saved in this browser only. ${esc(r.why||'')}</div>`:`<div class="errbox">This report could not be saved (${esc(r.why||'unknown error')}). Export it before leaving the page.</div>`;
}

$('#startBtn').addEventListener('click',async()=>{
  if(MAP.name===undefined&&MAP.description===undefined){$('#mapErr').innerHTML='<div class="errbox">Pick at least the column with the use case name or description.</div>';return;}
  if(!KB.length){$('#mapErr').innerHTML='<div class="errbox">The alert catalog is not loaded yet.</div>';return;}
  if(ROWF.col!==null&&!fRows().length){$('#mapErr').innerHTML=`<div class="errbox">The filter on "${esc(HEADER[ROWF.col])}" keeps no rows. Tick at least one value, or choose No filter.</div>`;return;}
  $('#mapErr').innerHTML='';
  if(!readDetails()){go(1);return;}
  CUSTOMER=META.customer;REPORT_ID=Reports.newId();META.rowFilter=rowFilterMeta();UC=buildUseCases();
  RUN={abort:new AbortController(),res:Object.fromEntries(UC.map(u=>[u.id,{verdict:'pending'}])),when:new Date().toISOString()};
  $('#aCount').textContent=UC.length;$('#aErr').innerHTML='';$('#aBar').style.width='0';go(3);
  await runAssessment(UC);
  if(RUN.fatal){$('#aErr').innerHTML=`<div class="errbox">${esc(RUN.fatal)}</div>`;showFatalActions();return;}
  showResults();save();
});
$('#cancelBtn').addEventListener('click',()=>{RUN?.abort.abort();showResults();save();});
function showFatalActions(){$('#aErr').insertAdjacentHTML('beforeend','<button class="btn sm" type="button" id="fatalRes">See results so far</button>');$('#fatalRes').addEventListener('click',()=>{showResults();save();});}

/* ---------------- results ---------------- */
let FILTER='all', OPEN=new Set();
const LAB={full:'Full',partial:'Partial',none:'None',not_assessable:'Not assessable',error:'Error',pending:'Not run'};
function showResults(){
  go(4);
  $('#rTitle').textContent=META.name||((META.customer?META.customer+': ':'')+'coverage report');
  $('#rSumm').innerHTML=[META.customer&&`<b>${esc(META.customer)}</b>`,META.siem&&`<span class="siemTag">${esc(META.siem)}</span>`,...usedModels().map(([m,e])=>`<span class="siemTag">${esc(runLabel(m,e))}</span>`)].filter(Boolean).join('');
  $('#rDesc').textContent=META.description||'';$('#rDesc').classList.toggle('hidden',!META.description);
  const k=RUN.kb||{alerts:KB.length};const rf=META.rowFilter;$('#rMeta').textContent=`${UC.length} use cases from ${FILE}${rf?` (filtered: ${rf.column} = ${rf.values.join(', ')}; ${rf.kept} of ${rf.total} rows)`:''} · ${k.alerts.toLocaleString()} Cortex analytics alerts${k.docs?` (checked against live docs${k.added?`, ${k.added} new`:''})`:' (bundled snapshot, not checked against live docs)'} · ${new Date(RUN.when).toLocaleString()}`;
  renderStats();renderRes();
}
function usedModels(){const s=new Map();UC.forEach(u=>{const r=RUN.res[u.id];if(r?.model)s.set(r.model+'|'+(r.effort||''),[r.model,r.effort||'']);});if(!s.size&&META.model)s.set('m',[META.model,META.effort||'']);return [...s.values()];}
function counts(){const c={full:0,partial:0,none:0,not_assessable:0,error:0,pending:0};UC.forEach(u=>c[RUN.res[u.id].verdict]++);return c;}
function renderStats(){
  const c=counts(),n=UC.length||1;
  const s=[['full','Full coverage','full'],['partial','Partial coverage','partial'],['none','No coverage','none'],['not_assessable','Not assessable','na']];
  $('#stats').innerHTML=s.map(([k,l,cl])=>`<div class="stat ${cl}"><b>${c[k]}</b><span>${l} · ${Math.round(100*c[k]/n)}%</span></div>`).join('')+((c.error+c.pending)?`<div class="stat"><b style="color:var(--err)">${c.error+c.pending}</b><span>Failed or not run</span></div>`:'');
  const col={full:'var(--full)',partial:'var(--partial)',none:'var(--none)',not_assessable:'var(--na)',error:'var(--err)',pending:'var(--line)'};
  $('#bar').innerHTML=Object.keys(col).map(k=>c[k]?`<i style="width:${100*c[k]/n}%;background:${col[k]}" title="${LAB[k]}: ${c[k]}"></i>`:'').join('');
  $('#errFilter').classList.toggle('hidden',!(c.error+c.pending));$('#retryBox').classList.toggle('hidden',!(c.error+c.pending));
  // the retry may use another model (for example DeepSeek when the Claude limit is low); always chosen by hand
  $('#retryModel').classList.toggle('hidden',!IS_LOCAL());$('#retryEffort').classList.toggle('hidden',!IS_LOCAL());
  if(IS_LOCAL()){const rm=$('#retryModel').value||META.model||'sonnet';$('#retryModel').innerHTML=modelOptions(rm);$('#retryEffort').innerHTML=effortOptions(rm,$('#retryEffort').value||META.effort||'');}
}
function renderRes(){
  const q=$('#q').value.trim().toLowerCase();
  const list=UC.filter(u=>{const r=RUN.res[u.id];const v=r.verdict==='pending'?'error':r.verdict;return (FILTER==='all'||v===FILTER)&&(!q||(JSON.stringify(u)+JSON.stringify(r)).toLowerCase().includes(q));});
  $('#rCount').textContent=`${list.length} of ${UC.length} use cases`;
  $('#resBody').innerHTML=list.map(u=>{const r=RUN.res[u.id];const kbBy=n=>KB.find(a=>a.name===n);
    return `<tr class="main" data-id="${u.id}" tabindex="0" aria-expanded="${OPEN.has(u.id)}">
<td data-l="#">${u.id}</td>
<td data-l="Use case"><span class="nm">${esc(u.name||'(no name)')}</span><span class="sub">${esc([u.log_source,u.category].filter(Boolean).join(' · '))}</span></td>
<td data-l="Verdict"><span class="v ${r.verdict}">${LAB[r.verdict]}</span>${r.confidence?`<span class="sub">${esc(r.confidence)} confidence</span>`:''}</td>
<td data-l="Cortex alerts">${(r.alerts||[]).length?r.alerts.map(n=>`<div class="al"><b>${esc(n)}</b><span>${esc((kbBy(n)||{})['Required Data']||'')}</span></div>`).join(''):`<span class="sub">${r.verdict==='none'&&r.suggestion?'Suggested: '+esc(r.suggestion.kind||'rule'):'—'}</span>`}</td>
<td data-l="Reasoning">${esc(r.verdict==='error'?(r.error||'Failed'):(r.reasoning||''))}${r.gap&&r.verdict!=='error'?`<div class="warnbox" style="margin:6px 0 0;padding:6px 10px"><b>Gap:</b> ${esc(r.gap)}</div>`:''}</td></tr>
${OPEN.has(u.id)?detailRow(u,r):''}`;}).join('')||'<tr><td colspan="5" class="note">No use cases match.</td></tr>';
}
/* one stage per line: models often return the whole query on one line. Breaks before each | that is
   outside quotes, regex literals and comments; stages inside a join/union subquery are indented. */
function fmtXql(x){
  x=String(x||'').trim();if(!x)return x;
  let out='',q='',depth=0;
  for(let i=0;i<x.length;i++){
    const c=x[i];
    if(q){out+=c;if(c==='\\'){out+=x[++i]||'';}else if(c===q)q='';continue;}
    if(c==='"'||c==="'"||c==='`'){q=c;out+=c;continue;}
    if(c==='/'&&x[i+1]==='/'){const e=x.indexOf('\n',i);const end=e<0?x.length:e;out+=x.slice(i,end);i=end-1;continue;}
    if(c==='('){depth++;out+=c;continue;}
    if(c===')'){depth=Math.max(0,depth-1);out+=c;continue;}
    if(c==='|'&&x[i+1]!=='|'&&x[i-1]!=='|'){out=out.replace(/\s+$/,'')+'\n'+'    '.repeat(depth)+'| ';while(/\s/.test(x[i+1]||''))i++;continue;}
    out+=c;
  }
  return out;
}
const isTim=s=>/tim|xti|threat.?intel/i.test(String(s?.kind||''));
const VSTAT={valid:'Valid',valid_with_warnings:'Valid with warnings',invalid:'Invalid'};
function xqlCheckLine(id,r){
  const c=r.xqlCheck;
  return `<div class="vline"><button class="btn sm" type="button" data-validate="${id}">${c?'Validate again':'Validate XQL syntax'}</button>${c?`<span class="vbadge ${esc(c.status)}">${esc(VSTAT[c.status]||c.status)}</span><button class="btn sm" type="button" data-vshow="${id}">Show result</button><span class="note">${esc(runLabel(c.model||'',c.effort))}${c.applied?' · fields updated from a log sample':''} · ${esc(new Date(c.at).toLocaleString())}</span>`:'<span class="note">Checks the draft against the XQL references in the Cortex docs. Uses the model you pick.</span>'}</div>`;
}
function detailRow(u,r){
  const s=r.suggestion;
  return `<tr class="detail"><td colspan="5"><div class="dgrid">
<div><h4>Customer use case</h4><dl class="kv">${[['Name',u.name],['Description',u.description],['Query',u.query],['Log source',u.log_source],['Category',u.category],...u.extra].filter(x=>x[1]).map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
${r.intent?`<h4 style="margin-top:14px">How it was read</h4><dl class="kv"><dt>Behavior</dt><dd>${esc(r.intent.behavior)}</dd><dt>Trigger</dt><dd>${esc(r.intent.trigger||'')}</dd><dt>Data</dt><dd>${esc((r.intent.data_sources||[]).join(', '))}</dd><dt>MITRE</dt><dd>${esc((r.intent.techniques||[]).join(', '))}</dd></dl>`:''}
${r.prerequisites?`<h4 style="margin-top:14px">Prerequisites</h4><p style="margin:0">${esc(r.prerequisites)}</p>`:''}
${(r.alerts||[]).length?`<h4 style="margin-top:14px">Cortex alerts cited</h4>${r.alerts.map(n=>{const a=KB.find(x=>x.name===n)||{};return `<div class="al"><b>${esc(n)}</b>${esc(a.Description||'')}${a.Variations?`<span>Variations: ${esc(a.Variations)}</span>`:''}<span><a href="${CFG.docsBase}alerts-by-name/${esc(slugOf(a.name?a:{name:n}))}" target="_blank" rel="noopener">Open in Cortex docs</a>${a._verified?' · verified in live docs':''}${a._source?' · added from live docs':''}</span><span>Needs: ${esc(a['Required Data']||'')}${a['Detection Modules']?' · '+esc(a['Detection Modules']):''}</span></div>`;}).join('')}`:''}
${r.candidates?`<h4 style="margin-top:14px">Candidates considered</h4><p class="note" style="margin:0">${esc(r.candidates.join(' · '))}</p>`:''}
${r.docsSearched&&r.verdict==='none'?'<p class="note">The live docs were searched for other alerts before confirming no coverage.</p>':''}${r.warn?`<p class="note">Note: ${esc(r.warn)}</p>`:''}
</div>
<div>${s?`<div class="sugg ${isTim(s)?'tim':''}"><div class="kind">SUGGESTED ${isTim(s)?'XTI / TIM TASK':esc(String(s.kind||'detection').toUpperCase())} FOR XSIAM</div><h3 style="margin:4px 0 6px">${esc(s.title||'')}</h3><p style="margin:0 0 8px">${esc(s.objective||'')}</p>
<dl class="kv"><dt>${isTim(s)?'Indicator sources':'Dataset'}</dt><dd>${esc(s.dataset||'')}</dd>${isTim(s)&&(s.indicator_types||[]).length?`<dt>Indicator types</dt><dd>${esc([].concat(s.indicator_types).join(', '))}</dd>`:''}<dt>MITRE</dt><dd>${esc(s.mitre||'')}</dd><dt>Severity</dt><dd>${esc(s.severity||'')}</dd></dl>
${(s.logic||[]).length?`<h4 style="margin-top:10px">${isTim(s)?'TIM steps':'Logic'}</h4><ol>${s.logic.map(x=>`<li>${esc(x)}</li>`).join('')}</ol>`:''}
${s.xql?`<h4 style="margin-top:10px">${isTim(s)?'Draft XQL hunting query':'Draft XQL'} <button class="btn sm copy" type="button" data-copy="${u.id}">Copy</button></h4><pre>${esc(fmtXql(s.xql))}</pre>${xqlCheckLine(u.id,r)}`:''}
${s.tuning?`<h4 style="margin-top:10px">Tuning and assumptions</h4><p style="margin:0">${esc(s.tuning)}</p>`:''}</div>`:`<p class="note">${r.verdict==='full'?'Covered by Cortex analytics; no new rule needed.':r.verdict==='not_assessable'?'Not a detection, so no rule is suggested.':'No suggestion returned.'}</p>`}</div>
</div></td></tr>`;
}
$('#resBody').addEventListener('click',e=>{
  const cp=e.target.closest('[data-copy]');
  if(cp){const r=RUN.res[+cp.dataset.copy];navigator.clipboard.writeText(fmtXql(r.suggestion?.xql||'')).then(()=>{cp.textContent='Copied';setTimeout(()=>cp.textContent='Copy',1500);}).catch(()=>{cp.textContent='Copy failed';});return;}
  const vb=e.target.closest('[data-validate]');if(vb){validatePrompt(+vb.dataset.validate);return;}
  const vs=e.target.closest('[data-vshow]');if(vs){showValidation(+vs.dataset.vshow);return;}
  const tr=e.target.closest('tr.main');if(!tr)return;const id=+tr.dataset.id;OPEN.has(id)?OPEN.delete(id):OPEN.add(id);renderRes();
});
$('#resBody').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('tr.main')){e.preventDefault();e.target.click();}});
document.querySelectorAll('.filters button[data-f]').forEach(b=>b.addEventListener('click',()=>{FILTER=b.dataset.f;document.querySelectorAll('.filters button[data-f]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));renderRes();}));
$('#q').addEventListener('input',renderRes);
$('#retryBtn').addEventListener('click',async()=>{
  const failed=UC.filter(u=>['error','pending'].includes(RUN.res[u.id].verdict));if(!failed.length)return;
  const rm=IS_LOCAL()?$('#retryModel').value:'';
  if(isDeepSeek(rm)){await loadConf();if(!CONF?.deepseek){$('#dlMsg').innerHTML='<div class="warnbox">DeepSeek is not set up yet. Add the API key on the New assessment page (Model → DeepSeek), then retry.</div>';return;}}
  const re=IS_LOCAL()?$('#retryEffort').value:'';
  RUN.abort=new AbortController();RUN.useModel=rm&&(rm!==META.model||re!==(META.effort||''))?rm:'';RUN.useEffort=re;RUN.fatal='';failed.forEach(u=>RUN.res[u.id]={verdict:'pending'});
  $('#aCount').textContent=failed.length;$('#aErr').innerHTML='';$('#aBar').style.width='0';go(3);
  await runAssessment(failed);RUN.useModel='';if(RUN.fatal){$('#aErr').innerHTML=`<div class="errbox">${esc(RUN.fatal)}</div>`;showFatalActions();return;}showResults();save();
});
$('#newBtn').addEventListener('click',()=>newAssessment());
$('#allBtn').addEventListener('click',()=>showHome());

/* ---------------- export ---------------- */
function csvCell(v){v=String(v??'');return /[",\n;]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;}
function rowsForExport(){return UC.map(u=>{const r=RUN.res[u.id],s=r.suggestion||{};return {customer:META.customer,origin_siem:META.siem,id:u.id,use_case:u.name,description:u.description,log_source:u.log_source,category:u.category,verdict:r.verdict,confidence:r.confidence||'',cortex_alerts:(r.alerts||[]).join(' | '),gap:r.gap||'',reasoning:r.reasoning||r.error||'',prerequisites:r.prerequisites||'',suggested_kind:s.kind||'',suggested_title:s.title||'',suggested_dataset:s.dataset||'',suggested_indicator_types:[].concat(s.indicator_types||[]).join(' | '),suggested_logic:(s.logic||[]).join(' / '),suggested_xql:s.xql||'',suggested_mitre:s.mitre||'',suggested_severity:s.severity||'',suggested_tuning:s.tuning||'',xql_validation:r.xqlCheck?r.xqlCheck.status:''};});}
async function saveFile(name,data){
  const dl=await useCap('downloads',5000);
  if(!dl){$('#dlMsg').innerHTML='<div class="warnbox">Downloads are not available in this view.</div>';return;}
  try{await dl.save({filename:name,data});$('#dlMsg').innerHTML='';}catch(e){$('#dlMsg').innerHTML=`<div class="warnbox">The download was not saved (${esc(e.message||e.code||'declined')}).</div>`;}
}
const base=()=>([META.customer||'assessment',META.name].filter(Boolean).join('_').replace(/[^\w-]+/g,'_')+'_cortex_coverage');
$('#expCsv').addEventListener('click',()=>{const rows=rowsForExport();const keys=Object.keys(rows[0]||{});saveFile(base()+'.csv','﻿'+[keys.join(','),...rows.map(r=>keys.map(k=>csvCell(r[k])).join(','))].join('\n'));});
$('#expJson').addEventListener('click',()=>saveFile(base()+'.json',JSON.stringify({customer:META.customer,origin_siem:META.siem,report_name:META.name,row_filter:META.rowFilter||null,description:META.description,file:FILE,assessed:RUN.when,kb_alerts:(RUN.kb&&RUN.kb.alerts)||KB.length,results:rowsForExport()},null,1)));

/* ---------------- report details ---------------- */
const SIEMS=['Splunk Enterprise Security','Splunk Cloud','Microsoft Sentinel','IBM QRadar','Google Security Operations (Chronicle)','Elastic Security','OpenText ArcSight','Exabeam','LogRhythm','Securonix','Sumo Logic Cloud SIEM','Rapid7 InsightIDR','Fortinet FortiSIEM','Trellix ESM (McAfee)','RSA NetWitness','CrowdStrike Falcon Next-Gen SIEM (LogScale)','SentinelOne Singularity AI SIEM','Microsoft Defender XDR (advanced hunting)','Datadog Cloud SIEM','Devo','Graylog Security','Wazuh','Logpoint','Gurucul','Hunters','Panther','Anomali','Cisco Splunk-based SIEM (other)','Palo Alto Cortex XDR / XSIAM (migration)','Other'];
const SIEM_HINTS=[[/qradar|\baql\b/i,'IBM QRadar'],[/splunk|\bspl\b/i,'Splunk Enterprise Security'],[/sentinel|\bkql\b|azure/i,'Microsoft Sentinel'],[/chronicle|secops|\byara-?l\b/i,'Google Security Operations (Chronicle)'],[/elastic|kibana|\beql\b/i,'Elastic Security'],[/arcsight/i,'OpenText ArcSight'],[/exabeam/i,'Exabeam'],[/logrhythm/i,'LogRhythm'],[/securonix/i,'Securonix'],[/sumo/i,'Sumo Logic Cloud SIEM'],[/insightidr|rapid7/i,'Rapid7 InsightIDR'],[/fortisiem/i,'Fortinet FortiSIEM'],[/netwitness/i,'RSA NetWitness'],[/logscale|humio/i,'CrowdStrike Falcon Next-Gen SIEM (LogScale)'],[/wazuh/i,'Wazuh'],[/graylog/i,'Graylog Security'],[/devo/i,'Devo'],[/logpoint/i,'Logpoint']];
$('#siem').insertAdjacentHTML('beforeend',SIEMS.map(x=>`<option>${esc(x)}</option>`).join(''));
$('#siem').addEventListener('change',()=>{$('#siemOtherBox').classList.toggle('hidden',$('#siem').value!=='Other');$('#siem').classList.remove('bad');});
['#cust','#siemOther'].forEach(id=>$(id).addEventListener('input',()=>$(id).classList.remove('bad')));
function setSiem(v){if(!v)return;if(SIEMS.includes(v)){$('#siem').value=v;}else{$('#siem').value='Other';$('#siemOther').value=v;}$('#siemOtherBox').classList.toggle('hidden',$('#siem').value!=='Other');}
function guessSiem(){
  if($('#siem').value) return;
  const text=[FILE,SHEET,...HEADER].join(' ');
  const hit=SIEM_HINTS.find(([re])=>re.test(text));
  if(hit){setSiem(hit[1]);$('#detErr').innerHTML=`<div class="okbox">Origin SIEM set to ${esc(hit[1])} from the file. Change it if that is wrong.</div>`;}
}
$('#cust').addEventListener('change',()=>{ // reuse the SIEM of this customer's latest report
  const c=$('#cust').value.trim().toLowerCase();if(!c||$('#siem').value)return;
  const r=HOME.list.find(x=>String(x.customer||'').toLowerCase()===c);if(r)setSiem(r.siem);
});
function readDetails(quiet){
  if(FILE) guessSiem();
  const customer=$('#cust').value.trim(),sv=$('#siem').value,siem2=sv==='Other'?$('#siemOther').value.trim():sv;
  const miss=[];
  if(!customer){miss.push('customer name');$('#cust').classList.add('bad');}
  if(!siem2){miss.push('origin SIEM');(sv==='Other'?$('#siemOther'):$('#siem')).classList.add('bad');}
  if(miss.length){if(!quiet||FILE)$('#detErr').innerHTML=`<div class="errbox">Add the ${miss.join(' and ')} to continue.</div>`;return false;}
  if(isLocalModel(LOCAL_MODEL())&&CONF&&!(CONF.localModels||[]).some(m=>m.id===LOCAL_MODEL())){if(!quiet||FILE)$('#detErr').innerHTML='<div class="errbox">This local model is no longer set up. Pick another model, or add it again with the cog in the top banner.</div>';return false;}
  if(isDeepSeek(LOCAL_MODEL())&&CONF&&!CONF.deepseek){if(!quiet||FILE)$('#detErr').innerHTML='<div class="errbox">Set up the DeepSeek API key under Model first, or pick a Claude model.</div>';return false;}
  if(!$('#detErr .okbox')) $('#detErr').innerHTML='';
  META={customer,siem:siem2,name:$('#rname').value.trim(),description:$('#rdesc').value.trim(),model:LOCAL_MODEL(),effort:LOCAL_EFFORT()};
  if(META.model){store.set('cca-model',META.model);store.set('cca-effort',META.effort);}
  $('#detSumm').innerHTML=`<b>${esc(META.customer)}</b><span class="siemTag">${esc(META.siem)}</span>${META.model?`<span class="siemTag">${esc(runLabel(META.model,META.effort))}</span>`:''}${META.name?`<span>${esc(META.name)}</span>`:''}`;
  return true;
}
function newAssessment(){
  if(IS_LOCAL()){$('#modelBox').classList.remove('hidden');const m=store.get('cca-model');if(m&&[...$('#model').options].some(o=>o.value===m))$('#model').value=m;$('#effortBox').classList.remove('hidden');$('#effort').innerHTML=effortOptions($('#model').value,store.get('cca-effort')||'');effortNote();DS_EDIT=false;loadConf().then(()=>{applyLocalModels();const m=store.get('cca-model');if(m&&$('#model').value!==m&&[...$('#model').options].some(o=>o.value===m)){$('#model').value=m;$('#effort').innerHTML=effortOptions(m,store.get('cca-effort')||'');effortNote();}renderDsSetup();});renderDsSetup();}
  ['#cust','#rname','#rdesc','#siemOther'].forEach(id=>{$(id).value='';$(id).classList.remove('bad');});
  $('#siem').value='';$('#siem').classList.remove('bad');$('#siemOtherBox').classList.add('hidden');
  $('#detErr').innerHTML='';$('#fileErr').innerHTML='';$('#contRow').classList.add('hidden');$('#saveMsg').innerHTML='';
  FILE='';WB=null;REPORT_ID=null;fillCustomers();go(1);$('#cust').focus();
}

/* ---------------- report storage ----------------
   Shared store (db capability): reports/<id> holds the index entry, reports/<id>/chunks/<n> hold the use cases
   and results, split so each document stays well under the 256 KiB limit. The index is written last, so a
   half-written report never shows in the list. Falls back to this browser's storage when db is unavailable. */
const Reports={
  db:null, ready:null, canWrite:null,
  newId(){return 'r'+Date.now().toString(36)+Math.random().toString(36).slice(2,7);},
  init(){
    if(!this.ready) this.ready=(async()=>{
      this.db=await useCap('db',10000);
      const u=await useCap('user',5000);
      if(u){try{this.canWrite=await u.can('data.write');}catch{}}
      return this.db;
    })();
    return this.ready;
  },
  localIndex(){return store.get('cca-reports')||[];},
  async list(){
    await this.init();
    const local=this.localIndex().map(r=>({...r,_local:true}));
    if(!this.db) return {items:local,shared:false};
    const snap=await Promise.race([this.db.collection('reports').orderBy('when','desc').limit(1000).get(),new Promise((_,j)=>setTimeout(()=>j({code:'timeout',message:'The report store did not answer in 10 seconds.'}),10000))]);
    const shared=snap.docs.map(d=>({...d.data(),id:d.id}));
    const ids=new Set(shared.map(r=>r.id));
    return {items:[...shared,...local.filter(r=>!ids.has(r.id))].sort((a,b)=>String(b.when).localeCompare(String(a.when))),shared:true};
  },
  pack(uc,res){
    const enc=new TextEncoder(),chunks=[];let cur=[],size=0;
    uc.forEach(u=>{const item={u,r:res[u.id]};const n=enc.encode(JSON.stringify(item)).length;
      if(cur.length&&size+n>180000){chunks.push(cur);cur=[];size=0;}
      if(n>240000){item.r={...item.r,candidates:[]};item.u={...item.u,query:String(item.u.query||'').slice(0,20000)};}
      cur.push(item);size+=n;});
    if(cur.length) chunks.push(cur);
    return chunks;
  },
  entry(rep,nChunks){
    const c={full:0,partial:0,none:0,not_assessable:0,error:0};
    rep.uc.forEach(u=>{const v=rep.res[u.id]?.verdict;c[v in c?v:'error']++;});
    return {customer:rep.meta.customer,customerKey:rep.meta.customer.toLowerCase(),siem:rep.meta.siem,name:rep.meta.name||'',description:rep.meta.description||'',model:rep.meta.model||'',effort:rep.meta.effort||'',rowFilter:rep.meta.rowFilter||null,
      file:rep.file,when:rep.when,updated:new Date().toISOString(),total:rep.uc.length,counts:c,kb:rep.kb||null,chunks:nChunks,v:1};
  },
  async save(rep){
    await this.init();
    const chunks=this.pack(rep.uc,rep.res),entry=this.entry(rep,chunks.length);
    if(this.db&&this.canWrite!==false){
      try{
        const prev=await this.db.doc('reports/'+rep.id).get();
        for(let i=0;i<chunks.length;i++) await this.db.doc(`reports/${rep.id}/chunks/${i}`).set({items:chunks[i]});
        const old=prev.exists?(prev.data().chunks||0):0;
        for(let i=chunks.length;i<old;i++) await this.db.doc(`reports/${rep.id}/chunks/${i}`).delete();
        await this.db.doc('reports/'+rep.id).set(entry);
        this.dropLocal(rep.id);
        return {where:'db'};
      }catch(e){
        const why=e?.code==='quota_exceeded'?'The shared report store is full; delete old reports to make room.':e?.code==='invalid_argument'?'You do not have permission to save shared reports here.':'The shared report store is unavailable right now.';
        return this.saveLocal(rep,entry,why);
      }
    }
    return this.saveLocal(rep,entry,this.db?'You do not have permission to save shared reports here.':'Shared report storage is not available in this view.');
  },
  saveLocal(rep,entry,why){
    try{
      localStorage.setItem('cca-report-'+rep.id,JSON.stringify({uc:rep.uc,res:rep.res}));
      const idx=this.localIndex().filter(r=>r.id!==rep.id);idx.unshift({...entry,id:rep.id});
      localStorage.setItem('cca-reports',JSON.stringify(idx));
      return {where:'local',why};
    }catch(e){return {where:'none',why:'browser storage is full'};}
  },
  dropLocal(id){localStorage.removeItem('cca-report-'+id);store.set('cca-reports',this.localIndex().filter(r=>r.id!==id));},
  async load(entry){
    if(entry._local){const d=store.get('cca-report-'+entry.id);if(!d)throw new Error('The saved data for this report is missing from this browser.');return d;}
    const items=[];
    for(let i=0;i<(entry.chunks||0);i++){const d=await this.db.doc(`reports/${entry.id}/chunks/${i}`).get();if(!d.exists)throw new Error('Part of this report is missing.');items.push(...(d.data().items||[]));}
    return {uc:items.map(x=>x.u),res:Object.fromEntries(items.map(x=>[x.u.id,x.r]))};
  },
  async remove(entry){
    if(entry._local){this.dropLocal(entry.id);return;}
    await this.db.doc('reports/'+entry.id).delete();
    for(let i=0;i<(entry.chunks||0);i++) await this.db.doc(`reports/${entry.id}/chunks/${i}`).delete();
  },
};
// one-time move of the v1 "last assessment" into the report list
(function migrate(){
  const last=store.get('cca-last');if(!last||!last.uc?.length||!last.res)return;
  const id='legacy'+(Date.parse(last.when||'')||0);
  Reports.saveLocal({id,uc:last.uc,res:last.res},Reports.entry({meta:{customer:last.customer||'Unnamed customer',siem:'',name:'',description:''},file:last.file||'',when:last.when||new Date().toISOString(),kb:last.kb,uc:last.uc,res:last.res},0),'');
  localStorage.removeItem('cca-last');
})();

/* ---------------- home ---------------- */
const HOME={list:[],shared:false,armed:null};
function fillCustomers(){
  const seen=new Map();HOME.list.forEach(r=>{const k=String(r.customer||'').toLowerCase();if(k&&!seen.has(k))seen.set(k,r.customer);});
  $('#custList').innerHTML=[...seen.values()].sort((a,b)=>a.localeCompare(b)).map(c=>`<option value="${esc(c)}"></option>`).join('');
}
async function showHome(){
  go(0);HOME.armed=null;
  try{
    const {items,shared}=await Reports.list();HOME.list=items;HOME.shared=shared;
    $('#hNote').innerHTML=shared?'':`<div class="warnbox">Shared report storage is not available in this view, so only reports saved in this browser are listed.</div>`;
  }catch(e){
    HOME.list=Reports.localIndex().map(r=>({...r,_local:true}));
    $('#hNote').innerHTML=`<div class="warnbox">Saved reports could not be loaded (${esc(e?.message||e?.code||'unknown error')}). Showing reports saved in this browser.</div>`;
  }
  const siems=[...new Set(HOME.list.map(r=>r.siem).filter(Boolean))].sort();
  const cur=$('#hSiem').value;
  $('#hSiem').innerHTML='<option value="">All SIEMs</option>'+siems.map(x=>`<option ${x===cur?'selected':''}>${esc(x)}</option>`).join('');
  fillCustomers();renderHome();
}
function renderHome(){
  const q=$('#hq').value.trim().toLowerCase(),sf=$('#hSiem').value;
  const list=HOME.list.filter(r=>(!sf||r.siem===sf)&&(!q||[r.customer,r.name,r.description,r.file,r.siem].join(' ').toLowerCase().includes(q)));
  $('#hCount').textContent=HOME.list.length?`${list.length} of ${HOME.list.length} reports`:'';
  if(!HOME.list.length){$('#hBody').innerHTML=`<tr><td colspan="6"><div class="empty"><strong>No reports yet</strong>Start a new assessment and its report will be listed here.</div></td></tr>`;return;}
  if(!list.length){$('#hBody').innerHTML=`<tr><td colspan="6" class="note">No reports match.</td></tr>`;return;}
  const col={full:'var(--full)',partial:'var(--partial)',none:'var(--none)',not_assessable:'var(--na)',error:'var(--err)'};
  $('#hBody').innerHTML=list.map(r=>{const c=r.counts||{},n=r.total||1;
    return `<tr class="rr" data-id="${esc(r.id)}" tabindex="0">
<td data-l="Customer"><span class="nm">${esc(r.customer||'Unnamed customer')}</span>${r._local?'<span class="loc">this browser</span>':''}</td>
<td data-l="Report"><span class="nm">${esc(r.name||'Coverage report')}</span><span class="sub">${esc(r.description||r.file||'')}</span></td>
<td data-l="Origin SIEM">${r.siem?`<span class="siemTag">${esc(r.siem)}</span>`:'<span class="sub">Not recorded</span>'}</td>
<td data-l="Coverage"><span class="cnt"><b style="color:var(--full)">${c.full||0}</b> full · <b style="color:var(--partial)">${c.partial||0}</b> partial · <b style="color:var(--none)">${c.none||0}</b> none · ${r.total||0} total</span><div class="mini">${Object.keys(col).map(k=>c[k]?`<i style="width:${100*c[k]/n}%;background:${col[k]}"></i>`:'').join('')}</div></td>
<td data-l="Assessed"><span class="cnt">${esc(r.when?new Date(r.when).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}):'')}</span></td>
<td data-l=""><div class="row" style="flex-wrap:nowrap"><button class="btn sm" data-open="${esc(r.id)}" type="button">Open</button>${(r._local||Reports.canWrite!==false)?`<button class="btn sm danger ${HOME.armed===r.id?'arm':''}" data-del="${esc(r.id)}" type="button">${HOME.armed===r.id?'Confirm delete':'Delete'}</button>`:''}</div></td></tr>`;}).join('');
}
$('#hq').addEventListener('input',renderHome);$('#hSiem').addEventListener('change',renderHome);
$('#hNew').addEventListener('click',()=>newAssessment());
$('#homeLink').addEventListener('click',()=>{if(RUN&&!$('#s3').classList.contains('hidden'))return;showHome();});
$('#hBody').addEventListener('click',async e=>{
  const del=e.target.closest('[data-del]');
  if(del){e.stopPropagation();const id=del.dataset.del;
    if(HOME.armed!==id){HOME.armed=id;renderHome();return;}
    const r=HOME.list.find(x=>x.id===id);del.disabled=true;del.textContent='Deleting…';
    try{await Reports.remove(r);HOME.list=HOME.list.filter(x=>x.id!==id);HOME.armed=null;fillCustomers();renderHome();}
    catch(err){HOME.armed=null;renderHome();$('#hNote').innerHTML=`<div class="errbox">The report was not deleted (${esc(err?.message||err?.code||'error')}).</div>`;}
    return;}
  const row=e.target.closest('tr.rr');if(row) openReport(row.dataset.id,row);
});
$('#hBody').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('tr.rr')){e.preventDefault();openReport(e.target.dataset.id,e.target);}});
async function openReport(id,row){
  const r=HOME.list.find(x=>x.id===id);if(!r)return;
  const btn=row?.querySelector('[data-open]');if(btn){btn.disabled=true;btn.innerHTML='<span class="spin"></span>';}
  try{
    const d=await Reports.load(r);
    UC=d.uc;REPORT_ID=r.id;FILE=r.file||'';META={customer:r.customer||'',siem:r.siem||'',name:r.name||'',description:r.description||'',model:r.model||'',effort:r.effort||'',rowFilter:r.rowFilter||null};CUSTOMER=META.customer;
    RUN={abort:new AbortController(),res:d.res,when:r.when,kb:r.kb};FILTER='all';OPEN=new Set();$('#q').value='';
    document.querySelectorAll('.filters button[data-f]').forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.f==='all')));
    $('#saveMsg').innerHTML=r._local?'<div class="warnbox">This report is saved in this browser only.</div>':'';
    showResults();
  }catch(e){
    if(btn){btn.disabled=false;btn.textContent='Open';}
    $('#hNote').innerHTML=`<div class="errbox">The report could not be opened (${esc(e?.message||e?.code||'error')}).</div>`;
  }
}

/* ---------------- DeepSeek one-time setup (New assessment page) ---------------- */
function renderDsSetup(){
  const box=$('#dsSetup');if(!box)return;
  if(!isDeepSeek($('#model').value)){box.classList.add('hidden');return;}
  box.classList.remove('hidden');
  if(!CONF){box.innerHTML='<span class="spin"></span> Checking the DeepSeek setup…';return;}
  if(CONF.deepseek&&!DS_EDIT){
    box.innerHTML=`DeepSeek is set up${CONF.deepseekFromEnv?' (key from the DEEPSEEK_API_KEY variable)':''}. Calls are billed to your DeepSeek account, not your Claude plan. ${CONF.canEdit&&!CONF.deepseekFromEnv?'<button class="btn sm" type="button" id="dsChange">Change key</button> <button class="btn sm danger" type="button" id="dsRemove">Remove key</button>':''}`;
    return;
  }
  if(!CONF.canEdit){box.innerHTML=`DeepSeek is not set up yet. Add the API key on the computer that runs the server (open http://localhost:${CONF.port||8765} there).`;return;}
  box.innerHTML=`<b>One-time setup.</b> Paste your DeepSeek API key (platform.deepseek.com → API keys). It is checked with DeepSeek, then saved on this computer only, outside the project folder.
<input type="password" id="dsKey" autocomplete="off" spellcheck="false" placeholder="sk-…" aria-label="DeepSeek API key"><div class="row"><button class="btn sm primary" id="dsSave" type="button">Save key</button>${CONF.deepseek?'<button class="btn sm" id="dsCancel" type="button">Cancel</button>':''}<span class="note" id="dsMsg"></span></div>`;
}
function effortNote(){const m=$('#model').value;$('#effortNote').textContent=isLocalModel(m)?'Local models run with the settings of their own server.':isDeepSeek(m)?'Thinking is on by default at high effort. Medium and extra high map to high.':'Higher effort is slower and uses more of your plan. Defaults per Anthropic: Opus medium, Sonnet high.';}
$('#model').addEventListener('change',()=>{DS_EDIT=false;renderDsSetup();$('#detErr').innerHTML='';$('#effort').innerHTML=effortOptions($('#model').value,$('#effort').value);effortNote();});
$('#retryModel').addEventListener('change',()=>{$('#retryEffort').innerHTML=effortOptions($('#retryModel').value,$('#retryEffort').value);});
$('#dsSetup').addEventListener('click',async e=>{
  const id=e.target.id;
  if(id==='dsChange'){DS_EDIT=true;renderDsSetup();$('#dsKey')?.focus();return;}
  if(id==='dsCancel'){DS_EDIT=false;renderDsSetup();return;}
  if(id==='dsRemove'||id==='dsSave'){
    const key=id==='dsSave'?$('#dsKey').value.trim():'';
    if(id==='dsSave'&&!key){$('#dsMsg').textContent='Paste the key first.';return;}
    e.target.disabled=true;if($('#dsMsg'))$('#dsMsg').innerHTML='<span class="spin"></span> Checking the key with DeepSeek…';
    try{await saveConf({deepseekKey:key});DS_EDIT=false;renderDsSetup();}
    catch(err){e.target.disabled=false;if($('#dsMsg'))$('#dsMsg').textContent=err.message;else $('#dsSetup').insertAdjacentHTML('beforeend',`<div class="errbox">${esc(err.message)}</div>`);}
  }
});

/* ---------------- local models (any OpenAI-compatible API): settings window behind the cog in the top banner ----------------
   The server (local/server.mjs, or the server edition) keeps the list; the page adds them to the Model list as
   "local:<name>" ids, next to the other models. Shown at first start too, where the server says firstStart. */
let LM_FORM=null, LM_FIRST=false;
const LM_EXAMPLES=[['Ollama','http://localhost:11434/v1'],['LM Studio','http://localhost:1234/v1'],['vLLM','http://localhost:8000/v1'],['llama.cpp server','http://localhost:8080/v1']];
const lmHost=u=>{try{return new URL(u).host;}catch{return u;}};
function applyLocalModels(){
  $('#settingsBtn')?.classList.toggle('hidden',!IS_LOCAL());
  const list=CONF?.localModels||[];list.forEach(m=>{MODEL_LABELS[m.id]=m.name;});
  const sel=$('#model');if(!sel)return;
  const cur=sel.value;
  sel.querySelectorAll('optgroup[data-local]').forEach(g=>g.remove());
  if(list.length){
    sel.querySelectorAll('option[value=""][disabled]').forEach(o=>o.remove()); // server edition: "No model is set up yet"
    const g=document.createElement('optgroup');g.label='Local models (OpenAI-compatible API)';g.dataset.local='1';
    g.innerHTML=list.map(m=>`<option value="${esc(m.id)}">${esc(m.name)}: ${esc(m.model)} on ${esc(lmHost(m.baseUrl))}</option>`).join('');
    sel.appendChild(g);
  }
  if([...sel.options].some(o=>o.value===cur))sel.value=cur;
  if($('#effort')&&!$('#modelBox').classList.contains('hidden')){$('#effort').innerHTML=effortOptions(sel.value,$('#effort').value);effortNote();renderDsSetup();}
}
async function openSettings(first){
  LM_FORM=null;LM_FIRST=!!first;
  openModal(first?'Welcome: first-time setup':'Settings','<span class="spin"></span> Loading the settings…',true);
  await loadConf();renderSettings();
  if(first&&CONF?.canEdit)saveConf({setupDone:true}).catch(()=>{}); // ask only once
}
function renderSettings(msg){
  const box=$('#mBody');if(!box||$('#modal').classList.contains('hidden'))return;
  if(!CONF){box.innerHTML='<div class="errbox">The settings could not be read from the server.</div>';return;}
  const list=CONF.localModels||[],edit=CONF.canEdit;
  const who=window.CCA_SERVER_EDITION?'an admin':`someone on the computer that runs the server (open http://localhost:${CONF.port||8765} there)`;
  const rows=list.length?`<table class="lmTable"><thead><tr><th>Name</th><th>Model</th><th>Server</th><th></th></tr></thead><tbody>${list.map((m,i)=>`<tr><td><b>${esc(m.name)}</b></td><td><code>${esc(m.model)}</code></td><td>${esc(m.baseUrl)}<br><small class="note">${m.concurrency||2} call${(m.concurrency||2)>1?'s':''} at once${m.jsonMode?'':' · JSON mode off'}${m.hasKey?' · API key saved':''}</small></td><td class="lmAct">${edit?`<button class="btn sm" type="button" data-lmedit="${i}">Edit</button><button class="btn sm danger" type="button" data-lmdel="${i}">Remove</button>`:''}</td></tr>`).join('')}</tbody></table>`:'<p class="note" style="margin:6px 0 10px">No local models yet.</p>';
  box.innerHTML=`${LM_FIRST?`<p style="margin:0 0 10px">Before the first assessment you can hook up models you run yourself. This is optional: ${window.CCA_SERVER_EDITION?'the providers set up for this server':'Claude through your Claude plan, and DeepSeek with your own key,'} stay available, and you can add or remove local models any time with the cog in the top banner.</p>`:''}
<h3 style="margin:4px 0 4px">Local models (OpenAI-compatible API)</h3>
<p class="note" style="margin:0 0 10px">Any server that speaks the OpenAI API works, for example ${LM_EXAMPLES.map(([n,u])=>`${n} (<code>${u}</code>)`).join(', ')}. Each model you add shows up in the Model list next to the other models, and prompts for it go only to that server.${window.CCA_SERVER_EDITION?' The address is reached from the server, so inside Docker use <code>http://host.docker.internal:11434/v1</code> for a model on the Docker host.':''}</p>
${rows}${msg?`<div class="${msg[0]}">${esc(msg[1])}</div>`:''}
${edit?(LM_FORM?lmFormHtml():'<button class="btn sm primary" type="button" id="lmAdd">+ Add a local model</button>'):`<p class="note">Only ${who} can add or remove local models.</p>`}
${LM_FIRST?`<div class="row" style="margin-top:18px"><span class="spacer"></span><button class="btn ${list.length?'primary':''}" type="button" id="lmDone">${list.length?'Done':'Skip for now'}</button></div>`:''}`;
  if(LM_FORM)$('#lmName')?.focus();
}
function lmFormHtml(){
  const f=LM_FORM;
  return `<div class="setup lmForm"><b>${f.i<0?'Add a local model':'Edit '+esc(f.name)}</b>
<div class="lmGrid">
<div class="field"><label for="lmUrl">Server address</label><input id="lmUrl" value="${esc(f.baseUrl)}" placeholder="http://localhost:11434/v1" spellcheck="false" autocomplete="off"></div>
<div class="field"><label for="lmModel">Model <small>(the name its server knows it by)</small></label><input id="lmModel" list="lmList" value="${esc(f.model)}" placeholder="llama3.3:70b" spellcheck="false" autocomplete="off"><datalist id="lmList">${(f.found||[]).map(x=>`<option value="${esc(x)}">`).join('')}</datalist></div>
<div class="field"><label for="lmName">Name in the Model list</label><input id="lmName" value="${esc(f.name)}" placeholder="Llama 3.3 70B (local)" autocomplete="off"></div>
<div class="field"><label for="lmKey">API key <small>(optional; most local servers need none)</small></label><input id="lmKey" type="password" value="" placeholder="${f.hasKey?'A key is saved: type to replace it':'none'}" autocomplete="off" spellcheck="false">${f.hasKey?'<label class="chk"><input type="checkbox" id="lmKeyDel"> Remove the saved key</label>':''}</div>
<div class="field"><label for="lmConc">Calls at once</label><input id="lmConc" type="number" min="1" max="16" value="${f.concurrency||2}"><small class="note">Keep it low on one GPU; raise it if the server runs requests in parallel.</small></div>
<div class="field"><label class="chk"><input type="checkbox" id="lmJson" ${f.jsonMode!==false?'checked':''}> Ask for a JSON reply (JSON mode)</label><small class="note">Turned off by itself for a call if the server does not support it.</small></div>
</div>
<div class="row" style="margin-top:8px"><button class="btn sm" type="button" id="lmFind">Check the server and list its models</button><button class="btn sm primary" type="button" id="lmSave">Save</button><button class="btn sm" type="button" id="lmCancel">Cancel</button><span class="note" id="lmMsg"></span></div>
${f.found?`<p class="note" style="margin:6px 0 0">${f.found.length?`The server offers ${f.found.length} model${f.found.length>1?'s':''}: ${f.found.slice(0,12).map(x=>`<button class="linkbtn" type="button" data-lmpick="${esc(x)}">${esc(x)}</button>`).join(', ')}${f.found.length>12?' and more in the Model field\'s list':''}.`:'The server answered but lists no models. Type the model name it expects.'}</p>`:''}
${f.err?`<div class="errbox">${esc(f.err)}${f.canForce?' <button class="btn sm" type="button" id="lmForce">Save anyway</button>':''}</div>`:''}</div>`;
}
function lmRead(){const f=LM_FORM;Object.assign(f,{baseUrl:$('#lmUrl').value.trim(),model:$('#lmModel').value.trim(),name:$('#lmName').value.trim(),key:$('#lmKey').value.trim(),keyDel:!!$('#lmKeyDel')?.checked,concurrency:+$('#lmConc').value||2,jsonMode:$('#lmJson').checked});return f;}
async function lmCheck(){
  const f=lmRead();
  const r=await fetch('/api/local-models/check',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({baseUrl:f.baseUrl,apiKey:f.key,id:f.id})});
  let j=null;try{j=await r.json();}catch{}
  if(!j||j.error)throw new Error(j?.error?.message||'HTTP '+r.status);
  f.baseUrl=j.baseUrl;f.found=j.models||[];
  if(!f.model&&f.found.length===1)f.model=f.found[0];
  return f;
}
async function lmSave(force){
  const f=lmRead();f.err='';f.canForce=false;
  if(!f.baseUrl||!f.model){f.err='Add the server address and the model name.';renderSettings();return;}
  if(!force){
    $('#lmMsg').innerHTML='<span class="spin"></span> Checking the server…';$('#lmSave').disabled=true;
    try{await lmCheck();}catch(e){f.err=e.message+' You can save it anyway if the server is just not running right now.';f.canForce=true;renderSettings();return;}
    if(f.found.length&&!f.found.includes(f.model)){f.err=`The server does not list a model called "${f.model}". Pick one from the list above, or save anyway if the server loads models by name on demand.`;f.canForce=true;renderSettings();return;}
  }
  const keep=(CONF.localModels||[]).map(m=>({id:m.id,name:m.name,baseUrl:m.baseUrl,model:m.model,jsonMode:m.jsonMode,concurrency:m.concurrency}));
  const entry={...(f.i>=0?{id:f.id}:{}),name:f.name||f.model,baseUrl:f.baseUrl,model:f.model,jsonMode:f.jsonMode,concurrency:f.concurrency,...(f.key?{apiKey:f.key}:f.keyDel?{apiKey:''}:{})};
  if(f.i>=0)keep[f.i]=entry;else keep.push(entry);
  try{await saveConf({localModels:keep});await loadConf();}catch(e){f.err=e.message;renderSettings();return;}
  LM_FORM=null;applyLocalModels();renderSettings(['okbox',`Saved. "${entry.name}" is in the Model list now.`]);
}
$('#mBody').addEventListener('click',async e=>{
  const t=e.target.closest('button');if(!t)return;
  const id=t.id,list=CONF?.localModels||[];
  if(id==='lmAdd'){LM_FORM={i:-1,baseUrl:'',model:'',name:'',concurrency:2,jsonMode:true};renderSettings();$('#lmUrl')?.focus();return;}
  if(t.dataset.lmedit!==undefined){const i=+t.dataset.lmedit;LM_FORM={i,...list[i]};renderSettings();return;}
  if(id==='lmCancel'){LM_FORM=null;renderSettings();return;}
  if(id==='lmDone'){closeModal();return;}
  if(t.dataset.lmpick!==undefined){lmRead();LM_FORM.model=t.dataset.lmpick;if(!LM_FORM.name)LM_FORM.name=t.dataset.lmpick;renderSettings();return;}
  if(id==='lmFind'){
    lmRead();$('#lmMsg').innerHTML='<span class="spin"></span> Asking the server which models it has…';t.disabled=true;
    try{await lmCheck();LM_FORM.err='';}catch(err){LM_FORM.err=err.message;LM_FORM.found=null;LM_FORM.canForce=false;}
    renderSettings();return;
  }
  if(id==='lmSave'){await lmSave(false);return;}
  if(id==='lmForce'){await lmSave(true);return;}
  if(t.dataset.lmdel!==undefined){
    const m=list[+t.dataset.lmdel];if(!m||!confirm(`Remove "${m.name}" from the Model list? Reports made with it keep their results.`))return;
    t.disabled=true;
    try{await saveConf({localModels:list.filter(x=>x.id!==m.id).map(x=>({id:x.id,name:x.name,baseUrl:x.baseUrl,model:x.model,jsonMode:x.jsonMode,concurrency:x.concurrency}))});await loadConf();}
    catch(err){renderSettings(['errbox',err.message]);return;}
    applyLocalModels();renderSettings(['okbox',`Removed "${m.name}".`]);
  }
});
$('#settingsBtn').addEventListener('click',()=>openSettings(false));

/* ---------------- floating window ---------------- */
let MODAL_ABORT=null;
function openModal(title,html,wide){$('#mTitle').textContent=title;$('#mBody').innerHTML=html;$('#mBox').classList.toggle('wide',!!wide);$('#modal').classList.remove('hidden');$('#mClose').focus();}
function closeModal(){MODAL_ABORT?.abort();MODAL_ABORT=null;$('#modal').classList.add('hidden');$('#mBody').innerHTML='';}
$('#mClose').addEventListener('click',closeModal);
$('#modal').addEventListener('click',e=>{if(e.target.id==='modal')closeModal();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#modal').classList.contains('hidden'))closeModal();});

/* ---------------- XQL validation (only when the user clicks) ----------------
   Knowledge base, read live from the Cortex docs through the docs MCP: the XQL Command Reference Guide
   (one page per stage and function used), the XQL Schema Reference (xdr_data fields) and the XSIAM Data
   Model Schema (xdm.* fields). The chosen model then checks the query against those excerpts only. */
const DOCS_ROOT='https://cortex-docs.paloaltonetworks.com/';
const XQL_REF=DOCS_ROOT+'xql-command-reference-guide/readme/';
const XQL_STAGES=new Set('alter arrayexpand bin call comp config dataset datamodel dedup default fields filter getrole iploc join limit preset replacenull search sort tag target top transaction union view windowcomp timeframe'.split(' '));
const XQL_WORDS=new Set('in not and or by as contains asc desc true false null'.split(' '));
function xqlParts(x){
  const clean=String(x).replace(/"(?:\\.|[^"\\])*"/g,'""').replace(/'(?:\\.|[^'\\])*'/g,"''").replace(/\/\/[^\n]*/g,'').replace(/\/\*[\s\S]*?\*\//g,'');
  const stages=new Set(),funcs=new Set(),xdm=new Set(),fields=new Set(),datasets=new Set(),aliases=new Set();
  clean.split('|').forEach(seg=>{const w=(seg.trim().match(/^[a-z_]+/i)||[])[0];if(w)stages.add(w.toLowerCase());});
  for(const m of clean.matchAll(/\b(?:dataset|preset)\s*(?:=|in\s*\()\s*([\w.,\s-]+?)(?:\)|\||$|\s)/gi))m[1].split(',').map(t=>t.trim()).filter(Boolean).forEach(t=>datasets.add(t));
  for(const m of clean.matchAll(/\bas\s+([a-z_][\w]*)/gi))aliases.add(m[1].toLowerCase());
  for(const m of clean.matchAll(/\b([a-z_][a-z0-9_]*)\s*\(/gi)){const f=m[1].toLowerCase();if(!XQL_WORDS.has(f)&&!XQL_STAGES.has(f))funcs.add(f);}
  for(const m of clean.matchAll(/\bxdm\.[a-z0-9_.]+[a-z0-9_]/gi))xdm.add(m[0].toLowerCase());
  for(const m of clean.matchAll(/\b(_?[a-z][a-z0-9]*_[a-z0-9_]+|_time|_product|_vendor)\b/gi)){const f=m[1].toLowerCase();if(!funcs.has(f)&&!aliases.has(f)&&![...datasets].some(d=>d.toLowerCase()===f)&&!/^xdm/.test(f))fields.add(f);}
  return {stages:[...stages],funcs:[...funcs],xdm:[...xdm],fields:[...fields].slice(0,12),datasets:[...datasets]};
}
function trimRef(t,max){t=String(t||'');const i=t.search(/\n##\s+Examples?\b/i);let main=i>0?t.slice(0,i)+t.slice(i,i+1500):t;return main.length>max?main.slice(0,max)+'\n…(trimmed)':main;}
// the guide's own indexes: every stage and function name, with its page(s) (count has one page per stage it works in)
let XQL_INDEX=null;
async function xqlIndex(){
  if(XQL_INDEX)return XQL_INDEX;
  const parse=md=>{const m=new Map();for(const x of String(md||'').matchAll(/\[`([a-z_0-9]+)`[^\]]*\]\((https:[^)]+)\)/gi)){const k=x[1].toLowerCase();if(!m.has(k))m.set(k,[]);m.get(k).push(x[2]);}return m;};
  const [f,st]=await Promise.all([getPage(XQL_REF+'functions/functions-list').catch(()=>null),getPage(XQL_REF+'stages/stages-list').catch(()=>null)]);
  const idx={funcs:parse(f),stages:parse(st)};
  if(idx.funcs.size>50&&idx.stages.size>10)XQL_INDEX=idx;
  return idx;
}
async function xqlKnowledge(xql,step,signal){
  const P=xqlParts(xql),refs=[];const add=(url,text)=>refs.push({url,text});
  const stop=()=>{if(signal.aborted)throw Object.assign(new Error('cancelled'),{code:'aborted'});};
  const idx=await xqlIndex();stop();
  const urlsFor=(map,kind,name)=>map.size?(map.get(name)||[]):[XQL_REF+kind+'/'+name];
  // 1. stages
  step('stages','run',`XQL Command Reference: ${P.stages.length} stages (${P.stages.join(', ')||'none'})`);
  const missing=[];
  await poolN(P.stages.slice(0,12),4,async st=>{const us=urlsFor(idx.stages,'stages',st);if(!us.length){missing.push('stage '+st);return;}
    for(const u of us.slice(0,2)){try{const md=await getPage(u);md?add(u,trimRef(md,6000)):missing.push('stage '+st);}catch{missing.push('stage '+st+' (lookup failed)');}}});
  stop();step('stages','done');
  // 2. functions
  step('funcs','run',`XQL Command Reference: ${P.funcs.length} functions (${P.funcs.join(', ')||'none'})`);
  await poolN(P.funcs.slice(0,16),4,async f=>{const us=urlsFor(idx.funcs,'functions',f);if(!us.length){missing.push('function '+f);return;}
    for(const u of us.slice(0,2)){try{const md=await getPage(u);md?add(u,trimRef(md,3500)):missing.push('function '+f);}catch{missing.push('function '+f+' (lookup failed)');}}});
  if(idx.funcs.size)add(XQL_REF+'functions/functions-list','All XQL function names: '+[...idx.funcs.keys()].join(', ')+(idx.stages.size?' | All XQL stage names: '+[...idx.stages.keys()].join(', '):''));
  stop();step('funcs','done');
  // 3. dataset and field names (XQL Schema Reference)
  step('schema','run',`XQL Schema Reference: dataset ${P.datasets.join(', ')||'(none named)'} and ${P.fields.length} fields`);
  const qs=[...P.datasets.map(d=>`${d} dataset fields`),...P.fields.slice(0,6).map(f=>`${P.datasets[0]||'xdr_data'} ${f} field`)];
  await poolN(qs,3,async q=>{try{const t=await searchDocs(q);if(t)add('search: '+q,String(t).slice(0,2200));}catch{}});
  stop();step('schema','done');
  // 4. XDM fields (XSIAM Data Model Schema): a field is described on its parent group's page
  step('xdm','run',`XSIAM Data Model Schema: ${P.xdm.length} XDM fields`);
  const pages=new Map();P.xdm.slice(0,14).forEach(f=>{const segs=f.split('.');const path=segs.slice(1,-1).map(x=>x.replace(/_/g,'-')).join('/');const u=DOCS_ROOT+'xsiam-data-model-schema/fields'+(path?'/'+path:'');if(!pages.has(u))pages.set(u,[]);pages.get(u).push(f);});
  await poolN([...pages],3,async([u,fs])=>{try{const md=await getPage(u);if(!md){add(u,`Page not found. Fields looked up: ${fs.join(', ')}`);return;}
    const names=[...md.matchAll(/####\s+`([^`]+)`/g)].map(m=>m[1]);
    const secs=fs.map(f=>{const m=md.match(new RegExp('####\\s+`'+f.replace(/\./g,'\\.')+'`[\\s\\S]*?(?=\\n####|\\n## |$)'));return m?m[0].trim():`${f}: NOT listed on this page.`;});
    const groups=[...md.matchAll(/\[`(xdm\.[^`]+)`\]/g)].map(m=>m[1]);
    add(u,secs.join('\n\n')+`\n\nFields on this page: ${names.join(', ')}${groups.length?`\nField groups: ${groups.join(', ')}`:''}`);}catch{}});
  stop();step('xdm','done');
  return {refs,missing,parts:P};
}
function validationPrompt(s,xql,kb,logSample){
  let budget=90000;const ex=[];for(const r of kb.refs){if(budget<=0)break;const t=r.text.slice(0,budget);budget-=t.length;ex.push(`### ${r.url}\n${t}`);}
  return `You are a Cortex XSIAM XQL expert validating a draft XQL query for syntax and schema correctness before an engineer pastes it into XSIAM.
Use the REFERENCE EXCERPTS below (live pages from the official XQL Command Reference Guide, XQL Schema Reference and XSIAM Data Model Schema) as the source of truth. Check:
- the pipeline: it starts with dataset/preset/datamodel (optionally preceded by config), stages are separated by |, and every stage name exists;
- each stage's syntax and parameters (filter, alter, comp ... by, fields, sort, dedup, bin, join, windowcomp, etc.);
- each function: that it exists, its arguments and types, and that it is used in a stage that allows it (aggregations only in comp/windowcomp);
- operators, quoting, regex syntax (~= and regextract), time and duration literals, ENUM/XDM_CONST values;
- after comp only the grouped fields and aggregated aliases exist; aliases are defined before use;
- field names: xdr_data fields against the XQL Schema Reference, xdm.* fields against the Data Model Schema.
Rules: do not invent problems. If a stage, function or field is not covered by the excerpts, mark it "unverified" instead of wrong. Fields of raw third-party datasets (*_raw) usually cannot be verified from these references: mark them unverified and say what to check in XSIAM (for example run "dataset = <name> | limit 10"). Logic or tuning opinions are info-level, not errors.
${kb.missing.length?`Not found in the Command Reference: ${kb.missing.join(', ')}. A stage or function with no reference page is likely invalid or misspelled.\n`:''}
Context of the draft: ${s.kind||'Correlation rule'} "${s.title||''}" on ${s.dataset||'an unspecified dataset'}. Purpose: ${s.objective||''}

QUERY:
${xql}

${logSample?`RAW LOG SAMPLE from the customer's data source for this query (file "${logSample.name}"). It is the source of truth for the field names of the raw dataset:
- Work out how XSIAM exposes these events as columns: JSON keys become columns with the same names (nested objects stay as JSON and are read with json_extract_scalar(field, "$.path") or the field -> path syntax); CSV headers become columns; for CEF/LEEF/syslog the parsed key names are the columns (CEF extension keys like src, dst, suser; headers like cefDeviceVendor), and anything not parsed stays in _raw_log.
- Map EVERY field the query uses (filter, alter, comp, fields, sort) to the matching field in the sample, also when the names differ only in case or the value sits in a nested object. Values in filters must match the sample's actual values and formats (case, codes, enums).
- Put the mapping in "field_map". A query field with no counterpart in the sample gets "to": "" and a note on what to use instead.
- corrected_xql MUST use the sample's field names and value formats while keeping the detection logic, and fix any syntax errors as well.
- field_checks status for raw fields: "in_sample" or "not_in_sample".
SAMPLE (may be truncated):
${logSample.text}

`:''}Return ONLY JSON:
{"status":"valid|valid_with_warnings|invalid","summary":"one or two sentences","issues":[{"severity":"error|warning|info","where":"stage or snippet","message":"what is wrong","fix":"how to fix it","reference":"URL of the excerpt that supports it, or empty"}],"field_checks":[{"field":"name","status":"documented|not_found|unverified${logSample?'|in_sample|not_in_sample':''}","note":"short note"}],${logSample?'"field_map":[{"from":"field in the draft","to":"field in the sample, or empty","note":"short"}],"fields_after":["the fields the corrected query outputs"],':''}"corrected_xql":"the full corrected query, one stage per line, when any error or warning can be fixed${logSample?' or any field name or value format changes':''}, else empty"}

REFERENCE EXCERPTS:
${ex.join('\n\n')}`;
}
function validatePrompt(id){
  const r=RUN.res[id],s=r?.suggestion;if(!s?.xql)return;
  openModal('Validate XQL syntax',`<p class="lead" style="margin:0 0 10px">${esc(s.title||'Draft XQL')}</p><pre>${esc(fmtXql(s.xql))}</pre>
<p class="note">This reads the XQL Command Reference Guide, XQL Schema Reference and XSIAM Data Model Schema from the Cortex docs, then asks the model to check the query against them. It uses model tokens, so it only runs when you start it here.</p>
${pickerHtml(r)}<div class="row"><span class="spacer"></span><button class="btn primary" id="vStart" type="button">Start validation</button></div><div id="vErr"></div>`);
  bindPicker();
  $('#vStart').addEventListener('click',()=>runValidation(id,pickedModel()));
}
// model + effort picker used inside the validation window
function pickerHtml(r){
  if(!IS_LOCAL())return '';
  const m=r.xqlCheck?.model||r.model||META.model||'sonnet',e=r.xqlCheck?.model?r.xqlCheck.effort||'':r.effort??META.effort??'';
  return `<div class="row"><label class="field" style="min-width:240px"><label for="vModel">Model</label><select id="vModel">${modelOptions(m)}</select></label><label class="field" style="min-width:170px"><label for="vEffort">Effort</label><select id="vEffort">${effortOptions(m,e)}</select></label></div>`;
}
function bindPicker(){$('#vModel')?.addEventListener('change',()=>{$('#vEffort').innerHTML=effortOptions($('#vModel').value,$('#vEffort').value);});}
const pickedModel=()=>IS_LOCAL()?{model:$('#vModel').value,effort:$('#vEffort').value}:{model:'',effort:''};

/* raw log sample: lets the re-run check field names against what the data source really sends */
const SAMPLE_MAX=40000;
function sampleHtml(id){
  const c=RUN.res[id].xqlCheck;
  return `<div class="sample"><h4 style="margin:0 0 4px">Check the fields against a raw log sample</h4>
<p class="note" style="margin:0 0 8px">Add a few raw events from the data source (JSON, JSON lines, CSV, CEF/LEEF or syslog lines; the first ${(SAMPLE_MAX/1000)|0} KB are used). The re-run maps every field in the query to the field names in the sample and updates the draft XQL. The sample is sent to the model you pick${IS_LOCAL()?' (to DeepSeek if you pick a DeepSeek model)':''}, so remove anything sensitive first.</p>
<div class="row"><input type="file" id="sFile" accept=".json,.jsonl,.ndjson,.log,.txt,.csv,.cef,.leef,.xml" aria-label="Raw log sample file"><span class="note" id="sInfo">${c?.sample?`Last sample: ${esc(c.sample.name)} (${esc(c.sample.chars.toLocaleString())} characters)`:''}</span></div>
<textarea id="sText" placeholder="…or paste raw log lines here" aria-label="Raw log sample text"></textarea>
${pickerHtml(RUN.res[id])}<div class="row"><span class="spacer"></span><button class="btn primary" id="sRun" type="button">Re-run validation with this sample</button></div><div id="sErr"></div></div>`;
}
function bindSample(id){
  let name='pasted text';
  $('#sFile')?.addEventListener('change',async e=>{const f=e.target.files[0];if(!f)return;name=f.name;const t=await f.slice(0,SAMPLE_MAX*2).text();$('#sText').value=t.slice(0,SAMPLE_MAX);$('#sInfo').textContent=`${f.name}: ${f.size>SAMPLE_MAX?'first '+(SAMPLE_MAX/1000|0)+' KB of ':''}${f.size.toLocaleString()} bytes loaded`;});
  $('#sText')?.addEventListener('input',()=>{if(!$('#sFile').files.length)name='pasted text';});
  bindPicker();
  $('#sRun')?.addEventListener('click',()=>{const text=$('#sText').value.trim().slice(0,SAMPLE_MAX);if(!text){$('#sErr').innerHTML='<div class="errbox">Choose a file or paste some raw log lines first.</div>';return;}runValidation(id,pickedModel(),{name,text});});
}
async function runValidation(id,pick,logSample){
  const {model,effort}=pick||{};
  const r=RUN.res[id],s=r.suggestion,xql=s.xql;
  const errBox=logSample?'#sErr':'#vErr';
  if(isDeepSeek(model)){await loadConf();if(!CONF?.deepseek){$(errBox).innerHTML='<div class="errbox">DeepSeek is not set up yet. Add the API key on the New assessment page (Model → DeepSeek), or pick a Claude model.</div>';return;}}
  const who=model?modelLabel(model)+(effort?` (${effortLabel(effort)})`:''):'the model';
  const ST=[['docs','Connecting to the Cortex docs'],['stages','XQL Command Reference: stages'],['funcs','XQL Command Reference: functions'],['schema','XQL Schema Reference: dataset and fields'],['xdm','XSIAM Data Model Schema: XDM fields'],...(logSample?[['sample',`Raw log sample: ${logSample.name} (${logSample.text.length.toLocaleString()} characters)`]]:[]),['llm',`Checking the query with ${who}`]];
  const state=Object.fromEntries(ST.map(([k,l])=>[k,{s:'todo',l}]));
  const draw=()=>{$('#vSteps').innerHTML=ST.map(([k])=>`<li class="${state[k].s}">${state[k].s==='run'?'<span class="spin"></span>':''}${esc(state[k].l)}</li>`).join('');};
  const step=(k,st,label)=>{state[k].s=st;if(label)state[k].l=label;draw();};
  MODAL_ABORT=new AbortController();const sig=MODAL_ABORT.signal;
  $('#mTitle').textContent='Validate XQL syntax';
  $('#mBody').innerHTML=`<p class="lead" style="margin:0 0 6px">${esc(s.title||'Draft XQL')}</p><ul class="vsteps" id="vSteps"></ul><div id="vOut"></div><p class="note" id="vClose">Closing this window stops the validation.</p>`;draw();
  try{
    step('docs','run');const m=await docs();if(!m)throw new Error('The Cortex docs are not reachable from this page, so there is no reference to validate against.');step('docs','done');
    const kb=await xqlKnowledge(xql,step,sig);
    if(logSample)step('sample','done');
    step('llm','run',`Checking the query with ${who} against ${kb.refs.length} reference excerpts${logSample?' and the log sample':''}`);
    const sample=await useCap('sample',15000);if(!sample)throw new Error('This page could not reach the model.');
    const out=await ask(sample,validationPrompt(s,xql,kb,logSample),sig,'default',model||undefined,effort);
    if(!out||!['valid','valid_with_warnings','invalid'].includes(out.status))throw new Error('The model did not return a usable validation result.');
    step('llm','done');
    const c={at:new Date().toISOString(),model:model||runModel()||'',effort:model?effort||'':runEffort()||'',status:out.status,summary:out.summary||'',issues:Array.isArray(out.issues)?out.issues:[],field_checks:Array.isArray(out.field_checks)?out.field_checks:[],field_map:Array.isArray(out.field_map)?out.field_map:[],corrected_xql:out.corrected_xql||'',refs:kb.refs.map(x=>x.url).filter(u=>/^https:/.test(u)),missing:kb.missing,xql,
      sample:logSample?{name:logSample.name,chars:logSample.text.length}:null};
    // with a raw log sample the draft itself takes the corrected field names; the original is kept for undo
    if(logSample&&c.corrected_xql.trim()&&c.corrected_xql.trim()!==xql.trim()){
      if(!s.xql_original)s.xql_original=xql;
      s.xql=c.corrected_xql;c.applied=true;
      if(Array.isArray(out.fields_after)&&out.fields_after.length)s.fields_from_sample=out.fields_after;
    }
    r.xqlCheck=c;const saved=save();renderRes();MODAL_ABORT=null;
    $('#vClose').remove();
    $('#vOut').innerHTML=validationHtml(c,s)+'<p class="note" id="vMd"></p>'+sampleHtml(id);bindValidationButtons(id);bindSample(id);
    saved.then(()=>MD.sync).then(st=>{const el=$('#vMd');if(!el)return;el.innerHTML=st?.path?`Markdown report updated with the ${c.corrected_xql&&c.corrected_xql.trim()!==xql.trim()?'corrected':'validated'} XQL: <code>${esc(st.path)}</code>`:'The Markdown report (Markdown report button) now shows this result.';});
  }catch(e){
    if(sig.aborted)return;
    const k=Object.keys(state).find(k=>state[k].s==='run');if(k)step(k,'fail');
    $('#vOut').innerHTML=`<div class="errbox">${esc(e?.message||e?.code||'Validation failed')}</div>`;
  }
}
function validationHtml(c,s){
  c={issues:[],field_checks:[],field_map:[],refs:[],...c};
  const iss=c.issues.map(i=>`<div class="issue ${esc(i.severity)}"><b>${esc(String(i.severity||'').toUpperCase())}</b>${i.where?` · <code>${esc(i.where)}</code>`:''}<div>${esc(i.message)}</div>${i.fix?`<div><small>Fix:</small> ${esc(i.fix)}</div>`:''}${/^https:/.test(i.reference||'')?`<small><a href="${esc(i.reference)}" target="_blank" rel="noopener">Reference</a></small>`:''}</div>`).join('');
  const fm=c.field_map.length?`<h4 style="margin:14px 0 4px">Field mapping from the log sample</h4><table class="fmap"><thead><tr><th>In the draft</th><th>In the sample</th><th>Note</th></tr></thead><tbody>${c.field_map.map(f=>`<tr><td><code>${esc(f.from)}</code></td><td>${f.to?`<code>${esc(f.to)}</code>`:'<span class="note">not in the sample</span>'}</td><td>${esc(f.note||'')}</td></tr>`).join('')}</tbody></table>`:'';
  const fc=c.field_checks.length?`<h4 style="margin:14px 0 4px">Fields</h4><table><thead><tr><th>Field</th><th>Status</th><th>Note</th></tr></thead><tbody>${c.field_checks.map(f=>`<tr><td><code>${esc(f.field)}</code></td><td>${esc(f.status)}</td><td>${esc(f.note||'')}</td></tr>`).join('')}</tbody></table>`:'';
  const changed=c.corrected_xql&&c.corrected_xql.trim()!==c.xql.trim();
  const applied=c.applied&&s&&s.xql===c.corrected_xql;
  return `<div class="row" style="margin:6px 0"><span class="vbadge ${esc(c.status)}">${esc(VSTAT[c.status]||c.status)}</span><span class="note">${esc(modelLabel(c.model))}${c.effort?' · '+esc(effortLabel(c.effort)):''} · ${esc(new Date(c.at).toLocaleString())}${c.sample?' · checked against '+esc(c.sample.name):''}</span></div>
<p>${esc(c.summary)}</p>${iss||'<p class="note">No issues found.</p>'}${fm}${fc}
${changed?`<h4 style="margin:14px 0 4px">Corrected XQL <button class="btn sm" type="button" id="vCopy">Copy</button>${applied?' <button class="btn sm" type="button" id="vUndo">Undo update</button>':s&&!c.applied?'':''}</h4>${applied?'<div class="okbox">The draft XQL in the report was updated with these field names. The original is kept; "Undo update" restores it.</div>':''}<pre>${esc(fmtXql(c.corrected_xql))}</pre>`:''}
${c.refs.length?`<details style="margin-top:10px"><summary class="note">${c.refs.length} documentation pages used</summary><ul class="note">${c.refs.map(u=>`<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(u.replace(DOCS_ROOT,''))}</a></li>`).join('')}</ul></details>`:''}`;
}
function bindValidationButtons(id){
  const r=RUN.res[id],c=r.xqlCheck,s=r.suggestion;
  $('#vCopy')?.addEventListener('click',e=>navigator.clipboard.writeText(fmtXql(c.corrected_xql)).then(()=>{e.target.textContent='Copied';}).catch(()=>{e.target.textContent='Copy failed';}));
  $('#vUndo')?.addEventListener('click',e=>{if(s.xql_original){s.xql=s.xql_original;delete s.xql_original;delete s.fields_from_sample;}c.applied=false;save();renderRes();e.target.closest('h4').nextElementSibling?.remove();e.target.replaceWith(Object.assign(document.createElement('span'),{className:'note',textContent:' Original draft restored.'}));});
}
function showValidation(id){const r=RUN.res[id],c=r?.xqlCheck;if(!c)return;openModal('XQL validation result',`<p class="lead" style="margin:0 0 6px">${esc(r.suggestion?.title||'')}</p>`+validationHtml(c,r.suggestion)+sampleHtml(id)+`<div class="row" style="margin-top:12px"><span class="spacer"></span><button class="btn sm" type="button" id="vAgain">Validate again without a sample</button></div>`);bindValidationButtons(id);bindSample(id);$('#vAgain').addEventListener('click',()=>validatePrompt(id));}

/* ---------------- Markdown report ----------------
   The whole report as one .md document (webapp/mdreport.js). In local mode a copy is written on this computer
   every time the report is saved, which includes every XQL validation and its undo, so the file always shows
   the latest corrected XQL. Elsewhere the download is built from the current results when it is clicked. */
const MD={sync:Promise.resolve(null),last:null};
function mdText(){return CCAMarkdown.build({uc:UC,res:RUN.res,kb:KB,meta:{...META,model:usedModels().map(([m,e])=>runLabel(m,e)).join(', ')},file:FILE,when:RUN.when,kbInfo:RUN.kb,fmtXql,runLabel,alertUrl:a=>CFG.docsBase+'alerts-by-name/'+slugOf(a),generatedAt:new Date().toISOString()});}
function syncMarkdown(){
  if(!IS_LOCAL()||!REPORT_ID||!RUN||!UC.length)return MD.sync;
  const id=REPORT_ID;
  MD.sync=MD.sync.catch(()=>null).then(async()=>{
    try{const r=await fetch('/api/markdown',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id,name:base(),md:mdText()})});
      const j=await r.json();if(j.error)throw new Error(j.error.message);MD.last={id,path:j.path,at:new Date().toISOString()};return MD.last;}
    catch(e){MD.last={id,error:e.message||String(e)};return MD.last;}
  });
  return MD.sync;
}
function openMarkdown(){
  const md=mdText();
  openModal('Markdown report',`<p class="note" style="margin:0 0 8px">The full report as a Markdown document, use case by use case: verdicts, reasoning, gaps, cited alerts and every suggested correlation rule, BIOC or TIM task with its XQL. Where an XQL validation corrected a draft, the corrected query is shown. Built from this report's saved results, no model calls.</p>
<div class="row" style="margin-bottom:10px"><button class="btn sm primary" id="mdDl" type="button">Download .md</button><button class="btn sm" id="mdCopy" type="button">Copy</button><span class="note" id="mdMsg">${IS_LOCAL()?'<span class="spin"></span> Updating the copy on this computer…':''}</span></div>
<pre class="mdview" id="mdView"></pre>`,true);
  $('#mdView').textContent=md;
  $('#mdDl').addEventListener('click',()=>saveFile(base()+'_report.md',new Blob([md],{type:'text/markdown'})));
  $('#mdCopy').addEventListener('click',e=>navigator.clipboard.writeText(md).then(()=>{e.target.textContent='Copied';}).catch(()=>{e.target.textContent='Copy failed';}));
  if(IS_LOCAL())syncMarkdown().then(st=>{const m=$('#mdMsg');if(!m)return;m.innerHTML=st?.path?`Kept up to date on this computer: <code>${esc(st.path)}</code>`:`The copy on this computer was not updated (${esc(st?.error||'unknown error')}).`;});
}
$('#mdBtn').addEventListener('click',openMarkdown);
/* Word report: the same content as a structured .docx (webapp/docxreport.js), built from the current results
   when clicked, so it also shows the latest corrected XQL */
$('#docxBtn').addEventListener('click',async e=>{
  const b=e.target;b.disabled=true;$('#dlMsg').innerHTML='<p class="note"><span class="spin"></span> Building the Word report…</p>';
  try{const blob=await CCADocx.build({uc:UC,res:RUN.res,kb:KB,meta:{...META,model:usedModels().map(([m,e])=>runLabel(m,e)).join(', ')},file:FILE,when:RUN.when,kbInfo:RUN.kb,fmtXql,runLabel,alertUrl:a=>CFG.docsBase+'alerts-by-name/'+slugOf(a),generatedAt:new Date().toISOString()});
    $('#dlMsg').innerHTML='';await saveFile(base()+'_report.docx',blob);}
  catch(err){$('#dlMsg').innerHTML=`<div class="errbox">The Word report could not be built (${esc(err?.message||err)}).</div>`;}
  finally{b.disabled=false;}
});

/* ---------------- infographic report ---------------- */
function infoData(){return CCAInfographic.data({uc:UC,res:RUN.res,kb:KB,meta:{...META,model:usedModels().map(([m,e])=>runLabel(m,e)).join(', ')},file:FILE,when:RUN.when,kbInfo:RUN.kb});}
const GOOGLE_HELP=`<ol class="note" style="margin:6px 0;padding-left:18px"><li>In Google Cloud Console, create a project (or pick one) and enable the <b>Google Drive API</b>.</li><li>Set up the OAuth consent screen (External, testing) and add your Google account as a test user.</li><li>Create an <b>OAuth client ID</b> of type <b>Web application</b> with the authorized JavaScript origin <code>http://localhost:${location.port||80}</code>.</li><li>Paste the client ID (ends in .apps.googleusercontent.com) here. No client secret is needed.</li></ol>`;
function openInfographic(){
  const d=infoData();
  openModal('Infographic report',`<p class="note" style="margin:0 0 8px">Placeholder design in a Cortex style; the final template comes later. Built from this report's saved results, no model calls.</p>
<div class="row" style="margin-bottom:10px"><button class="btn sm" id="igHtml" type="button">Download HTML</button><button class="btn sm" id="igPdf" type="button">Download PDF</button><button class="btn sm" id="igPptx" type="button">Download PowerPoint</button><button class="btn sm primary" id="igGs" type="button">Open in Google Slides</button><span class="note" id="igMsg"></span></div><div id="igSetup"></div>
<iframe class="preview" id="igFrame" title="Infographic preview"></iframe>`,true);
  const page=CCAInfographic.html(d);$('#igFrame').srcdoc=page;
  const msg=(h)=>{$('#igMsg').innerHTML=h;};
  $('#igHtml').addEventListener('click',()=>saveFile(base()+'_infographic.html',new Blob([page],{type:'text/html'})));
  $('#igPdf').addEventListener('click',async e=>{
    if(!IS_LOCAL()){const w=$('#igFrame').contentWindow;w.focus();w.print();msg('Choose "Save as PDF" in the print window.');return;}
    e.target.disabled=true;msg('<span class="spin"></span> Making the PDF…');
    try{const r=await fetch('/api/pdf',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({html:page})});
      if(!r.ok){let j=null;try{j=await r.json();}catch{}throw new Error(j?.error?.message||'HTTP '+r.status);}
      await saveFile(base()+'_infographic.pdf',await r.blob());msg('');}
    catch(err){msg(`PDF failed: ${esc(err.message)}. You can also use the print window: `);const b=document.createElement('button');b.className='btn sm';b.textContent='Print';b.onclick=()=>{const w=$('#igFrame').contentWindow;w.focus();w.print();};$('#igMsg').appendChild(b);}
    finally{e.target.disabled=false;}
  });
  $('#igPptx').addEventListener('click',async e=>{e.target.disabled=true;msg('<span class="spin"></span> Building the deck…');try{await saveFile(base()+'_infographic.pptx',await CCAInfographic.pptx(d));msg('');}catch(err){msg(esc(err.message));}finally{e.target.disabled=false;}});
  $('#igGs').addEventListener('click',()=>googleSlides(d,msg));
  if(IS_LOCAL())loadConf().then(c=>{if(c?.googleClientId)loadGis().catch(()=>{});});
}
$('#infoBtn').addEventListener('click',openInfographic);

/* ---------------- expanded report: the infographic with every gap in the gap closure plan, English or Spanish ----------------
   Spanish writes the fixed labels from infographic.js and asks the model (once) for Spanish titles of the suggested
   content; they are saved on each suggestion as i18n.es {title, src} and used while the original title is unchanged. */
const XLANG={en:'English',es:'Español (Spanish)'};
function translatePrompt(list){
  return `You translate a Cortex XSIAM detection coverage report for a Spanish-speaking customer. Write each title of suggested detection content below in clear, professional Spanish (neutral international Spanish, as used in Latin America and Spain), keeping it about as short as the original.
Keep these as they are: product, feature and vendor names (Cortex XSIAM, XDR, XQL, BIOC, TIM, XTI, Threat Intel Management, Windows, Entra ID, AWS, Office 365 and so on), dataset and field names, MITRE ATT&CK IDs, protocol names and acronyms (IOC, IP, DNS, VPN, MFA, EDR).
Return ONLY a JSON array, one object per title, in the same order: {"id": number, "es": "the Spanish title"}

TITLES:
${list.map(g=>JSON.stringify({id:g.id,kind:g.kind,title:g.title})).join('\n')}`;
}
async function translateGaps(d,lang,sig,progress){
  const todo=(d.allGaps||[]).filter(g=>g.title&&!g.i18n?.[lang]);
  if(!todo.length)return 0;
  const sample=await useCap('sample',15000);if(!sample)throw new Error('This page could not reach the model.');
  let n=0;
  for(let i=0;i<todo.length;i+=40){
    const b=todo.slice(i,i+40);progress(i,todo.length);
    const out=await ask(sample,translatePrompt(b),sig);
    if(!Array.isArray(out))throw new Error('The model did not return the Spanish titles.');
    out.forEach(o=>{const g=b.find(x=>x.id===Number(o?.id)),sg=g&&RUN.res[g.id]?.suggestion,t=String(o?.[lang]||'').trim();
      if(sg&&t){sg.i18n={...(sg.i18n||{}),[lang]:{title:t,src:sg.title||''}};n++;}});
  }
  await save();
  return n;
}
function openExpanded(){
  let lang='en',d=infoData(),page='',busy=false;
  openModal('Expanded report',`<p class="note" style="margin:0 0 8px">The infographic report with every use case in the gap closure plan (${d.gapCount} with suggested content), not only the top 12. Built from this report's saved results. Spanish writes the report's labels in Spanish and asks the model once for Spanish titles of the suggested content; they are saved with this report.</p>
<div class="row" style="margin-bottom:6px"><label class="field" style="min-width:200px"><label for="xLang">Language</label><select id="xLang">${Object.entries(XLANG).map(([k,v])=>`<option value="${k}">${esc(v)}</option>`).join('')}</select></label></div>
<div class="row" style="margin-bottom:10px"><button class="btn sm" id="xHtml" type="button">Download HTML</button><button class="btn sm" id="xPdf" type="button">Download PDF</button><button class="btn sm" id="xPptx" type="button">Download PowerPoint</button><button class="btn sm primary" id="xGs" type="button">Open in Google Slides</button><span class="note" id="xMsg"></span></div><div id="igSetup"></div>
<iframe class="preview" id="xFrame" title="Expanded report preview"></iframe>`,true);
  const msg=h=>{$('#xMsg').innerHTML=h;};
  const opt=()=>({expanded:true,lang});
  const name=ext=>base()+'_expanded_report'+(lang==='en'?'':'_'+lang)+ext;
  const setBusy=b=>{busy=b;['#xHtml','#xPdf','#xPptx','#xGs','#xLang'].forEach(s=>{const el=$(s);if(el)el.disabled=b;});};
  const render=()=>{page=CCAInfographic.html(d,opt());$('#xFrame').srcdoc=page;};
  async function spanish(){
    const missing=(d.allGaps||[]).filter(g=>g.title&&!g.i18n?.[lang]).length;
    if(!missing)return;
    MODAL_ABORT=new AbortController();const sig=MODAL_ABORT.signal;
    const who=modelLabel(runModel()||'')||'the model';
    setBusy(true);
    try{
      await translateGaps(d,lang,sig,(i,n)=>msg(`<span class="spin"></span> Writing ${n} suggested-content titles in Spanish with ${esc(who)}${n>40?` (${i}/${n})`:''}…`));
      if(sig.aborted)return;
      d=infoData();render();msg('Spanish titles written and saved with this report.');
    }catch(err){
      if(sig.aborted)return;
      msg(`The Spanish titles could not be written (${esc(err?.message||err?.code||err)}); the suggested-content titles stay in English. `);
      const b=document.createElement('button');b.className='btn sm';b.type='button';b.textContent='Try again';b.onclick=()=>spanish();$('#xMsg').appendChild(b);
    }finally{MODAL_ABORT=null;setBusy(false);}
  }
  render();
  $('#xLang').addEventListener('change',e=>{lang=e.target.value;msg('');render();if(lang!=='en')spanish();});
  $('#xHtml').addEventListener('click',()=>saveFile(name('.html'),new Blob([page],{type:'text/html'})));
  $('#xPdf').addEventListener('click',async e=>{
    if(!IS_LOCAL()){const w=$('#xFrame').contentWindow;w.focus();w.print();msg('Choose "Save as PDF" in the print window.');return;}
    e.target.disabled=true;msg('<span class="spin"></span> Making the PDF…');
    try{const r=await fetch('/api/pdf',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({html:page})});
      if(!r.ok){let j=null;try{j=await r.json();}catch{}throw new Error(j?.error?.message||'HTTP '+r.status);}
      await saveFile(name('.pdf'),await r.blob());msg('');}
    catch(err){msg(`PDF failed: ${esc(err.message)}. You can also use the print window: `);const b=document.createElement('button');b.className='btn sm';b.textContent='Print';b.onclick=()=>{const w=$('#xFrame').contentWindow;w.focus();w.print();};$('#xMsg').appendChild(b);}
    finally{e.target.disabled=busy;}
  });
  $('#xPptx').addEventListener('click',async e=>{e.target.disabled=true;msg('<span class="spin"></span> Building the deck…');try{await saveFile(name('.pptx'),await CCAInfographic.pptx(d,opt()));msg('');}catch(err){msg(esc(err.message));}finally{e.target.disabled=busy;}});
  $('#xGs').addEventListener('click',()=>googleSlides(d,msg,{pptx:dd=>CCAInfographic.pptx(dd,opt()),title:`${d.customer||(lang==='es'?'Cliente':'Customer')} - ${d.name} - ${lang==='es'?'cobertura de Cortex XSIAM (ampliado)':'Cortex XSIAM coverage (expanded)'}`}));
  if(IS_LOCAL())loadConf().then(c=>{if(c?.googleClientId)loadGis().catch(()=>{});});
}
$('#infoXBtn').addEventListener('click',openExpanded);
let GIS=null;
function loadGis(){if(!GIS)GIS=new Promise((res,rej)=>{const sc=document.createElement('script');sc.src='https://accounts.google.com/gsi/client';sc.onload=()=>res(window.google);sc.onerror=()=>{GIS=null;rej(new Error('Google sign-in could not load. Check the internet connection.'));};document.head.appendChild(sc);});return GIS;}
function googleSetup(msg,then){
  if(!CONF?.canEdit){$('#igSetup').innerHTML=`<div class="warnbox">Google Slides is not set up yet. Set it up on the computer that runs the server (http://localhost:${CONF?.port||8765}).</div>`;return;}
  $('#igSetup').innerHTML=`<div class="setup"><b>One-time setup for Google Slides.</b> The deck is uploaded to your Google Drive and opened as Google Slides. Google asks you to sign in and allow access the first time.${GOOGLE_HELP}<input type="text" id="gsId" autocomplete="off" spellcheck="false" placeholder="1234567890-abc.apps.googleusercontent.com" aria-label="Google OAuth client ID"><div class="row"><button class="btn sm primary" id="gsSave" type="button">Save client ID</button><span class="note" id="gsMsg"></span></div></div>`;
  $('#gsSave').addEventListener('click',async()=>{try{await saveConf({googleClientId:$('#gsId').value.trim()});$('#igSetup').innerHTML='';await loadGis();msg('Saved. Click "Open in Google Slides" again.');}catch(err){$('#gsMsg').textContent=err.message;}});
}
async function googleSlides(d,msg){
  if(!IS_LOCAL()){msg('Google Slides export works in local mode (the app served by start.cmd / start-lan.cmd).');return;}
  if(!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)){msg(`Google only allows sign-in from http://localhost. Open the app at http://localhost:${location.port} on the server computer for this export.`);return;}
  if(!CONF)await loadConf();
  if(!CONF?.googleClientId){googleSetup(msg);return;}
  let g;try{g=await loadGis();}catch(err){msg(esc(err.message));return;}
  // the sign-in pop-up must open right after the click, so the deck is built after the token arrives
  const client=g.accounts.oauth2.initTokenClient({client_id:CONF.googleClientId,scope:'https://www.googleapis.com/auth/drive.file',
    callback:async t=>{
      if(t.error){msg('Google did not grant access ('+esc(t.error_description||t.error)+').');return;}
      try{
        msg('<span class="spin"></span> Building the deck and uploading it to Google Drive…');
        const blob=await CCAInfographic.pptx(d),bd='cca'+Date.now();
        const meta={name:`${d.customer||'Customer'} - ${d.name} - Cortex XSIAM coverage`,mimeType:'application/vnd.google-apps.presentation'};
        const body=new Blob([`--${bd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${bd}\r\nContent-Type: application/vnd.openxmlformats-officedocument.presentationml.presentation\r\n\r\n`,blob,`\r\n--${bd}--`]);
        const r=await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink',{method:'POST',headers:{authorization:'Bearer '+t.access_token,'content-type':'multipart/related; boundary='+bd},body});
        const j=await r.json().catch(()=>null);
        if(!r.ok||!j?.id)throw new Error(j?.error?.message||'HTTP '+r.status);
        const link=j.webViewLink||`https://docs.google.com/presentation/d/${j.id}/edit`;
        msg(`Created in your Google Drive: <a href="${esc(link)}" target="_blank" rel="noopener">open in Google Slides</a>`);
        window.open(link,'_blank','noopener');
      }catch(err){msg('Google Slides upload failed: '+esc(err.message));}
    },
    error_callback:e=>msg(e?.type==='popup_closed'?'Google sign-in was closed.':'Google sign-in failed ('+esc(e?.message||e?.type||'error')+'). If it says the origin is not allowed, add http://localhost:'+location.port+' to the client ID\'s authorized JavaScript origins.')});
  client.requestAccessToken();
}

/* ---------------- interactive presentation (16:9 slideshow, three.js, drill-downs) ---------------- */
function deckHtml(d){
  const O=location.origin,json=JSON.stringify(d).replace(/</g,'\u003c');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.customer||'Customer')} · Cortex XSIAM coverage</title>
<link rel="stylesheet" href="${O}/deck/deck.css"><script type="importmap">{"imports":{"three":"${O}/vendor/three/three.module.js"}}</script></head>
<body><div id="app"></div><script id="deck-data" type="application/json">${json}</script><script type="module" src="${O}/deck/deck.js"></script></body></html>`;
}
/* a standalone copy: deck code, styles and three.js inlined (three as data: URLs in the import map) so it opens offline */
async function deckStandalone(d){
  const get=async p=>{const r=await fetch(p,{cache:'no-cache'});if(!r.ok)throw new Error(p+' '+r.status);return r.text();};
  const [css,js,mod,core]=await Promise.all(['deck/deck.css','deck/deck.js','vendor/three/three.module.js','vendor/three/three.core.js'].map(get));
  const b64=s=>{const u=new TextEncoder().encode(s);let o='';for(let i=0;i<u.length;i+=0x8000)o+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000));return 'data:text/javascript;base64,'+btoa(o);};
  const map={imports:{three:b64(mod.split("'./three.core.js'").join("'three-core'").split('"./three.core.js"').join('"three-core"')),'three-core':b64(core)}};
  const json=JSON.stringify(d).replace(/</g,'\u003c'),safe=s=>s.replace(/<\/script/gi,'<\/script');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.customer||'Customer')} · Cortex XSIAM coverage</title>
<style>${css}</style><script type="importmap">${JSON.stringify(map)}</script></head>
<body><div id="app"></div><script id="deck-data" type="application/json">${json}</script><script type="module">${safe(js)}</script></body></html>`;
}
let DECK_URL=null;
function openPresentation(){
  const d=infoData(),page=deckHtml(d);
  openModal('Interactive presentation',`<p class="note" style="margin:0 0 8px">A slideshow for a live demo: click charts, cards and rows to drill down. Arrow keys move between slides, F toggles fullscreen. Built from this report's saved results, no model calls.</p>
<div class="row" style="margin-bottom:10px"><button class="btn sm primary" id="dkPresent" type="button">Presentation mode</button><button class="btn sm" id="dkTab" type="button">Open in a new tab</button><button class="btn sm" id="dkHtml" type="button">Download as HTML</button><span class="note" id="dkMsg"></span></div>
<iframe class="preview deck" id="dkFrame" title="Interactive presentation" allow="fullscreen" allowfullscreen></iframe>`,true);
  const f=$('#dkFrame');f.srcdoc=page;
  $('#dkPresent').addEventListener('click',()=>{const p=f.requestFullscreen?.();if(p&&p.then)p.then(()=>f.focus()).catch(()=>{$('#dkMsg').textContent='Fullscreen was blocked by the browser; use Open in a new tab, then F.';});});
  $('#dkHtml').addEventListener('click',async()=>{const b=$('#dkHtml');b.disabled=true;$('#dkMsg').textContent='Building a standalone copy…';try{saveFile(base()+'_presentation.html',new Blob([await deckStandalone(d)],{type:'text/html'}));$('#dkMsg').textContent='Saved. The file opens offline in Edge or Chrome.';}catch(e){$('#dkMsg').textContent='Could not build the file: '+e.message;}finally{b.disabled=false;}});
  $('#dkTab').addEventListener('click',()=>{if(DECK_URL)URL.revokeObjectURL(DECK_URL);DECK_URL=URL.createObjectURL(new Blob([page],{type:'text/html'}));const w=window.open(DECK_URL,'_blank');if(!w)$('#dkMsg').innerHTML=`Pop-up blocked. <a href="${DECK_URL}" target="_blank" rel="noopener">Open the presentation</a>`;});
}
$('#deckBtn').addEventListener('click',openPresentation);

/* ---------------- start ---------------- */
loadKB().then(()=>{
  docs().then(m=>{if(!m){DOCS.unavailable='docs connector unavailable in this view, using bundled snapshot';renderKbStatus();}});
});
showHome();
// local mode and the server edition: local models in the Model list, and the first-start window once
if(IS_LOCAL())loadConf().then(c=>{applyLocalModels();if(c?.firstStart&&c.canEdit)openSettings(true);});
}
