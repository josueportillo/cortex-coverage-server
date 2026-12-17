/* Interactive presentation of a coverage assessment (16:9 slideshow with three.js charts and drill-downs).
   Loaded by the page the app builds (see openPresentation in app.js); the data is in <script id="deck-data">.
   Keys: ← → / space / PageUp PageDown to move, F for fullscreen, Esc to close a drill-down. */
import * as THREE from 'three';

const D = JSON.parse(document.getElementById('deck-data').textContent);
const HEX = { navy: 0x0B1622, green: 0x00C48C, green2: 0x00A676, orange: 0xFA582D, amber: 0xF2A900, red: 0xE5484D, gray: 0x8A99A8, blue: 0x3D6FE0 };
const CSS = { full: '#00C48C', partial: '#F2A900', none: '#E5484D', not_assessable: '#8A99A8', error: '#6B7A89' };
const VLAB = { full: 'Full coverage', partial: 'Partial coverage', none: 'No coverage', not_assessable: 'Not a detection', error: 'Not assessed' };
const KCOL = { 'Correlation rule': '#00A676', BIOC: '#3D6FE0', 'TIM task': '#FA582D' };
const SEV = { Critical: '#E5484D', High: '#FA582D', Medium: '#F2A900', Low: '#00C48C' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pl = (n, a, b) => `${n} ${n === 1 ? a : b}`;
const $ = s => document.querySelector(s);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const c = D.counts;

/* ---------------- slides ---------------- */
const kpi = (n, suf, label, sub, col, action) => `<div class="card kpi ${action ? 'click' : ''}" style="--c:${col}" ${action ? `data-act="${action}"` : ''}><b style="color:${col}" data-count="${n}" data-suf="${suf}">0${suf}</b><span>${esc(label)}</span><small>${esc(sub)}</small></div>`;
const date = new Date(D.when).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
const maxAlert = Math.max(1, ...D.topAlerts.map(a => a.uses));
const maxDs = Math.max(1, ...D.dataSources.map(a => a.uses));
const sevCounts = Object.entries(D.severity || {}).sort((a, b) => ['Critical', 'High', 'Medium', 'Low'].indexOf(a[0]) - ['Critical', 'High', 'Medium', 'Low'].indexOf(b[0]));
const sevTot = sevCounts.reduce((s, x) => s + x[1], 0) || 1;
const SLIDES = [
  { id: 'title', html: `
    <div style="position:absolute;right:40px;top:40px;width:900px;height:760px" id="core"></div>
    <div style="position:relative;max-width:1150px">
      <div class="eyebrow">Cortex XSIAM · Detection coverage assessment</div>
      <h1>${esc(D.customer || 'Customer')}<br><span style="color:var(--green)">${esc(D.name)}</span></h1>
      <p class="sub">${esc(D.total)} SIEM use cases assessed against ${esc(Number(D.kbAlerts).toLocaleString())} Cortex XSIAM analytics alerts.</p>
      <div class="tags">${[D.siem && 'From ' + D.siem, date].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join('')}</div>
    </div>
    <div class="grid" style="grid-template-columns:repeat(4,1fr);position:absolute;left:110px;right:110px;bottom:130px">
      ${kpi(D.coveredPct, '%', 'Covered out of the box', `${c.full} full · ${c.partial} partial`, CSS.full, 'covered')}
      ${kpi(c.full, '', 'Rules retired', 'replaced by built-in analytics', '#2FD18C', 'v:full')}
      ${kpi(D.alertsUsed, '', 'Cortex analytics alerts', 'mapped to the use cases', '#7FB8FF', 'alerts')}
      ${kpi(D.projectedPct, '%', 'Projected coverage', 'with the suggested content', '#FA582D', 'gaps')}
    </div>` },
  { id: 'glance', html: `
    <h2>Coverage at a glance</h2><p class="sub">How the customer's detection use cases map to Cortex XSIAM today.</p>
    <div class="grid" style="grid-template-columns:960px 1fr;height:760px">
      <div style="position:relative"><div class="chart3d" id="donut"></div>
        <div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);text-align:center;pointer-events:none"><b style="font-size:110px;line-height:1" data-count="${D.coveredPct}" data-suf="%">0%</b><div style="font-size:24px;color:var(--mute)">covered out of the box</div></div>
        <div class="tip" id="donutTip"></div></div>
      <div style="align-self:center"><ul class="legend">${['full', 'partial', 'none', 'not_assessable', 'error'].filter(k => c[k]).map(k => `<li class="click" data-act="v:${k}"><i style="background:${CSS[k]};box-shadow:0 0 16px ${CSS[k]}"></i>${VLAB[k]}<b data-count="${c[k]}" data-suf="">0</b></li>`).join('')}</ul>
      <p class="hint">Click a segment or a row to see the use cases</p></div>
    </div>` },
  { id: 'target', html: `
    <h2>From today to target coverage</h2><p class="sub">Out-of-the-box analytics first, then targeted content for the gaps.</p>
    <div class="card" style="padding:44px 50px">
      <div class="blab"><span>Out of the box today</span><b data-count="${D.coveredPct}" data-suf="%">0%</b></div>
      <div class="big"><i class="glow" style="background:var(--green)" data-w="${D.fullPct}"></i><i style="background:var(--amber)" data-l="${D.fullPct}" data-w="${D.coveredPct - D.fullPct}"></i></div>
      <div class="blab"><span>With suggested correlation rules, BIOCs and TIM tasks</span><b data-count="${D.projectedPct}" data-suf="%">0%</b></div>
      <div class="big" style="margin-bottom:10px"><i class="glow" style="background:linear-gradient(90deg,var(--green),var(--orange))" data-w="${D.projectedPct}"></i></div>
    </div>
    <div class="grid" style="grid-template-columns:repeat(3,1fr);margin-top:30px">
      ${kpi(c.full, '', 'Fully covered', 'built-in analytics, no rule to maintain', CSS.full, 'v:full')}
      ${kpi(c.partial, '', 'Partially covered', 'same intent, a stated gap', CSS.partial, 'v:partial')}
      ${kpi(D.gapCount, '', 'Gaps with suggested content', 'drafted and ready to validate', '#FA582D', 'gaps')}
    </div>` },
  { id: 'mitre', html: `
    <h2>Coverage by MITRE ATT&amp;CK tactic</h2><p class="sub">Each column is a tactic: green full, amber partial, red none. Drag to rotate, click a column to drill down.</p>
    <div style="position:relative;height:740px"><div class="chart3d" id="cols"></div><div class="labels" id="colLabels"></div><div class="tip" id="colTip"></div></div>` },
  { id: 'alerts', html: `
    <h2>Cortex analytics alerts in use</h2><p class="sub">The built-in detections that replace the customer's rules. Click one for details.</p>
    <div class="card bars" style="padding:24px 30px">${D.topAlerts.map(a => `<div class="row click" data-act="a:${esc(a.name)}"><span class="nm" title="${esc(a.name)}">${esc(a.name)}</span><div class="tr"><i data-w="${100 * a.uses / maxAlert}"></i></div><span class="n" data-count="${a.uses}" data-suf="">0</span></div>`).join('') || '<p class="sub">No alerts were cited.</p>'}</div>` },
  { id: 'data', html: `
    <h2>Data sources to onboard</h2><p class="sub">What the cited Cortex alerts need to see. Click a source for the alerts and use cases that depend on it.</p>
    <div class="card bars" style="padding:24px 30px">${D.dataSources.map((a, i) => `<div class="row click" data-act="d:${i}"><span class="nm">${esc(a.name)}</span><div class="tr"><i style="background:linear-gradient(90deg,#2D55B8,#7FB8FF);box-shadow:0 0 24px rgba(127,184,255,.4)" data-w="${100 * a.uses / maxDs}"></i></div><span class="n" data-count="${a.uses}" data-suf="">0</span></div>`).join('') || '<p class="sub">None listed.</p>'}</div>` },
  { id: 'gaps', html: `
    <h2>Gap closure plan</h2><p class="sub">${pl(D.gapCount, 'gap comes', 'gaps come')} with suggested content. Click a type to see each one.</p>
    <div class="grid" style="grid-template-columns:repeat(3,1fr)">${Object.entries(D.kinds).map(([k, v]) => `<div class="card kind click" data-act="k:${k}" style="border-color:${KCOL[k]}55;background:linear-gradient(160deg,${KCOL[k]}2e,rgba(19,38,58,.6))"><b style="color:${KCOL[k]}" data-count="${v}" data-suf="">0</b><div><span>${k === 'TIM task' ? 'XTI / TIM tasks' : k === 'BIOC' ? 'BIOCs' : 'Correlation rules'}</span><small>${k === 'TIM task' ? 'Indicator and threat-intel use cases, handled by Threat Intel Management' : k === 'BIOC' ? 'Endpoint behavior on XDR agent telemetry' : 'XQL over ingested third-party logs'}</small></div></div>`).join('')}</div>
    ${sevCounts.length ? `<div class="card" style="margin-top:30px"><div style="font-size:24px;color:var(--mute)">Suggested severity</div><div class="sevbar">${sevCounts.map(([s, n]) => `<i style="flex:${n};background:${SEV[s] || '#8A99A8'}">${esc(s)} · ${n}</i>`).join('')}</div></div>` : ''}` },
  { id: 'why', html: `
    <h2>Why Cortex XSIAM</h2><p class="sub">What this assessment shows for ${esc(D.customer || 'the customer')}.</p>
    <ul class="hl">${D.highlights.map((h, i) => `<li style="transition-delay:${0.25 + i * 0.18}s">${esc(h)}</li>`).join('')}</ul>
    <div class="foot">Suggested XQL is a draft to validate in XSIAM before use.</div>` },
];

$('#app').innerHTML = `<canvas id="bg"></canvas><div id="viewport"><div id="stage">${SLIDES.map(s => `<section class="slide" data-id="${s.id}">${s.html}</section>`).join('')}
<aside id="drawer" aria-hidden="true"><button class="x" type="button" aria-label="Close">✕</button><header><div class="eyebrow" id="dEyebrow"></div><h3 id="dTitle"></h3><p id="dSub"></p></header><div class="list" id="dList"></div></aside>
<nav id="nav"><button type="button" id="prev" aria-label="Previous slide">‹</button><div id="dots">${SLIDES.map((_, i) => `<i data-i="${i}" title="Slide ${i + 1}"></i>`).join('')}</div><span id="count"></span><button type="button" id="next" aria-label="Next slide">›</button><button type="button" id="fs" title="Presentation mode (F)">⛶ Present</button></nav></div></div>`;

/* ---------------- scaling to 16:9 ---------------- */
const stage = $('#stage');
function fit() { const s = Math.min(innerWidth / 1920, innerHeight / 1080); stage.style.transform = `translate(-50%,-50%) scale(${s})`; }
addEventListener('resize', fit); fit();

/* ---------------- three.js helpers ---------------- */
const pick = new THREE.Raycaster();
function scene3d(el, { fov = 36, pos = [0, 0, 10], look = [0, 0, 0] } = {}) {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  r.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  el.appendChild(r.domElement);
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(fov, 1, 0.1, 300);
  cam.position.set(...pos); cam.lookAt(...look);
  scene.add(new THREE.AmbientLight(0xffffff, 0.5));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(5, 8, 10); scene.add(key);
  const rim = new THREE.PointLight(HEX.green, 60, 50); rim.position.set(-8, -4, 6); scene.add(rim);
  const warm = new THREE.PointLight(HEX.orange, 30, 40); warm.position.set(9, 5, -4); scene.add(warm);
  const size = () => { const w = el.clientWidth || 1, h = el.clientHeight || 1; r.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
  size(); addEventListener('resize', size);
  const ndc = e => { const b = r.domElement.getBoundingClientRect(); return new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1); };
  const local = e => { const b = r.domElement.getBoundingClientRect(); return [(e.clientX - b.left) / b.width * el.clientWidth, (e.clientY - b.top) / b.height * el.clientHeight]; };
  const toScreen = v => { const p = v.clone().project(cam); return [(p.x + 1) / 2 * el.clientWidth, (1 - p.y) / 2 * el.clientHeight]; };
  return { r, scene, cam, ndc, local, toScreen, el };
}
const ease = t => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
const COMPONENTS = []; // {slide, tick(t), enter()}

/* background: drifting particle field and a slow wireframe shape, with pointer parallax */
const bg = (() => {
  const r = new THREE.WebGLRenderer({ canvas: $('#bg'), antialias: true, alpha: false });
  r.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5)); r.setClearColor(HEX.navy);
  const scene = new THREE.Scene(); scene.fog = new THREE.FogExp2(HEX.navy, 0.018);
  const cam = new THREE.PerspectiveCamera(55, 1, 0.1, 400); cam.position.z = 40;
  const N = 1600, pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
  const g1 = new THREE.Color(HEX.green), g2 = new THREE.Color(0x7FB8FF), o = new THREE.Color(HEX.orange);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 160; pos[i * 3 + 1] = (Math.random() - 0.5) * 90; pos[i * 3 + 2] = (Math.random() - 0.5) * 120;
    const k = Math.random(), cc = k < 0.75 ? g1 : k < 0.95 ? g2 : o; col.set([cc.r, cc.g, cc.b], i * 3);
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.35, vertexColors: true, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }));
  scene.add(pts);
  const shape = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(26, 1)), new THREE.LineBasicMaterial({ color: HEX.green, transparent: true, opacity: 0.07 }));
  shape.position.set(30, -4, -30); scene.add(shape);
  let mx = 0, my = 0; addEventListener('pointermove', e => { mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; });
  const size = () => { r.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); };
  size(); addEventListener('resize', size);
  return { tick(t, slide) {
    pts.rotation.y = t * 0.012; pts.rotation.x = Math.sin(t * 0.05) * 0.05;
    shape.rotation.y = t * 0.03; shape.rotation.x = t * 0.017;
    const tx = slide * 6; cam.position.x += (mx * 8 + tx - cam.position.x) * 0.03; cam.position.y += (-my * 5 - cam.position.y) * 0.03; cam.lookAt(tx, 0, 0);
    r.render(scene, cam);
  } };
})();

/* title: a rotating "core" of nested wireframes with an orbiting ring of points */
(function core() {
  const S = scene3d($('#core'), { fov: 40, pos: [0, 0, 11] });
  const g = new THREE.Group(); S.scene.add(g);
  const outer = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(3.2, 1)), new THREE.LineBasicMaterial({ color: HEX.green, transparent: true, opacity: 0.55 }));
  const inner = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.OctahedronGeometry(1.9, 0)), new THREE.LineBasicMaterial({ color: HEX.orange, transparent: true, opacity: 0.8 }));
  const glow = new THREE.Mesh(new THREE.SphereGeometry(1.25, 48, 48), new THREE.MeshStandardMaterial({ color: HEX.green, emissive: HEX.green, emissiveIntensity: 0.7, roughness: 0.3, metalness: 0.2, transparent: true, opacity: 0.85 }));
  g.add(outer, inner, glow);
  const ring = new THREE.Group(); g.add(ring);
  const share = D.total ? (c.full + c.partial) / D.total : 0;
  for (let i = 0; i < 90; i++) {
    const a = i / 90 * Math.PI * 2, on = i / 90 < share;
    const m = new THREE.Mesh(new THREE.SphereGeometry(on ? 0.09 : 0.06, 10, 10), new THREE.MeshBasicMaterial({ color: on ? HEX.green : 0x3A5068 }));
    m.position.set(Math.cos(a) * 4.4, Math.sin(a) * 4.4, 0); ring.add(m);
  }
  ring.rotation.x = 1.15;
  let mx = 0, my = 0; S.r.domElement.addEventListener('pointermove', e => { const p = S.ndc(e); mx = p.x; my = p.y; });
  COMPONENTS.push({ slide: 0, tick(t) {
    outer.rotation.y = t * 0.25; outer.rotation.x = t * 0.11; inner.rotation.y = -t * 0.4; inner.rotation.z = t * 0.2;
    glow.scale.setScalar(1 + Math.sin(t * 2) * 0.04); ring.rotation.z = t * 0.15;
    g.rotation.y += (mx * 0.6 - g.rotation.y) * 0.05; g.rotation.x += (-my * 0.4 - g.rotation.x) * 0.05;
    S.r.render(S.scene, S.cam);
  } });
})();

/* coverage donut: one torus arc per verdict, hover lifts a segment, click drills down */
(function donutChart() {
  const segs = ['full', 'partial', 'none', 'not_assessable', 'error'].filter(k => c[k]).map(k => ({ k, v: c[k] }));
  const tot = segs.reduce((s, x) => s + x.v, 0); if (!tot) return;
  const S = scene3d($('#donut'), { fov: 34, pos: [0, -7.6, 11.6] });
  const g = new THREE.Group(); S.scene.add(g);
  const gap = segs.length > 1 ? 0.035 : 0; let a0 = Math.PI / 2;
  const meshes = segs.map(s => {
    const arc = Math.max(0.02, (s.v / tot) * Math.PI * 2 - gap);
    const m = new THREE.Mesh(new THREE.TorusGeometry(3, 0.72, 40, Math.max(12, Math.round(arc * 48)), arc),
      new THREE.MeshStandardMaterial({ color: new THREE.Color(CSS[s.k]), emissive: new THREE.Color(CSS[s.k]), emissiveIntensity: 0.12, roughness: 0.32, metalness: 0.35 }));
    m.rotation.z = a0 - arc - gap / 2; const mid = a0 - arc / 2 - gap / 2; a0 -= arc + gap;
    m.userData = { ...s, dir: new THREE.Vector3(Math.cos(mid), Math.sin(mid), 0), lift: 0 };
    g.add(m); return m;
  });
  const base = new THREE.Mesh(new THREE.RingGeometry(2.1, 3.9, 96), new THREE.MeshBasicMaterial({ color: 0x1B3350, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
  base.position.z = -0.8; g.add(base);
  let hover = null, t0 = null, drag = null, spin = 0;
  const tip = $('#donutTip');
  S.r.domElement.addEventListener('pointermove', e => {
    if (drag) { spin += (e.clientX - drag) * 0.01; drag = e.clientX; }
    pick.setFromCamera(S.ndc(e), S.cam); const h = pick.intersectObjects(meshes)[0]?.object || null; hover = h;
    S.r.domElement.style.cursor = h ? 'pointer' : 'grab';
    if (h) { const [x, y] = S.local(e); tip.style.left = x + 24 + 'px'; tip.style.top = y - 20 + 'px'; tip.innerHTML = `<b style="color:${CSS[h.userData.k]}">${VLAB[h.userData.k]}</b> · ${h.userData.v} use cases (${Math.round(100 * h.userData.v / tot)}%)`; tip.style.opacity = 1; } else tip.style.opacity = 0;
  });
  S.r.domElement.addEventListener('pointerleave', () => { hover = null; tip.style.opacity = 0; drag = null; });
  S.r.domElement.addEventListener('pointerdown', e => { drag = e.clientX; drag0 = e.clientX; });
  let drag0 = 0;
  S.r.domElement.addEventListener('pointerup', e => { const moved = Math.abs(e.clientX - drag0) > 6; drag = null; if (!moved && hover) act('v:' + hover.userData.k); });
  COMPONENTS.push({ slide: 1, enter() { t0 = null; }, tick(t) {
    if (t0 === null) t0 = t; const k = reduced ? 1 : ease((t - t0) / 1.4);
    g.scale.setScalar(0.6 + 0.4 * k); g.rotation.z = (1 - k) * -2.2 + t * 0.06 + spin;
    meshes.forEach(m => { const u = m.userData; u.lift += ((m === hover ? 0.42 : 0) - u.lift) * 0.15; m.position.copy(u.dir).multiplyScalar(u.lift); m.position.z = u.lift * 0.6; m.material.emissiveIntensity = 0.12 + u.lift; });
    S.r.render(S.scene, S.cam);
  } });
})();

/* MITRE tactics: stacked 3D columns with labels, hover tooltip, drag to rotate, click to drill down */
(function columns() {
  const T = D.tactics.slice(0, 14); if (!T.length) return;
  const S = scene3d($('#cols'), { fov: 34, pos: [0, 7.5, 22], look: [0, 2.2, 0] });
  const g = new THREE.Group(); S.scene.add(g);
  const maxT = Math.max(...T.map(t => t.total)), H = 6.5, step = Math.min(1.55, 20 / T.length), w = step * 0.62;
  const grid = new THREE.GridHelper(step * T.length + 3, T.length + 3, 0x2B4A68, 0x1B3350); grid.material.transparent = true; grid.material.opacity = 0.6; g.add(grid);
  const cols = T.map((t, i) => {
    const col = new THREE.Group(); col.position.x = (i - (T.length - 1) / 2) * step; g.add(col);
    let y = 0; const boxes = [];
    ['full', 'partial', 'none'].forEach(k => { if (!t[k]) return; const h = (t[k] / maxT) * H;
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), new THREE.MeshStandardMaterial({ color: new THREE.Color(CSS[k]), emissive: new THREE.Color(CSS[k]), emissiveIntensity: 0.1, roughness: 0.35, metalness: 0.25 }));
      b.position.y = y + h / 2; y += h; b.userData = { t }; col.add(b); boxes.push(b); });
    col.userData = { t, top: y, boxes }; return col;
  });
  const lab = $('#colLabels');
  lab.innerHTML = cols.map((_, i) => `<div class="lb" id="cl${i}">${esc(T[i].name)}</div><div class="val" id="cv${i}">${T[i].full + T[i].partial}/${T[i].total}</div>`).join('');
  const boxes = cols.flatMap(c => c.userData.boxes); let hover = null, t0 = null, rotY = 0, drag = null, drag0 = 0;
  const tip = $('#colTip');
  S.r.domElement.addEventListener('pointermove', e => {
    if (drag !== null) { rotY += (e.clientX - drag) * 0.006; drag = e.clientX; }
    pick.setFromCamera(S.ndc(e), S.cam); const h = pick.intersectObjects(boxes)[0]?.object; hover = h ? h.parent : null;
    S.r.domElement.style.cursor = hover ? 'pointer' : 'grab';
    if (hover) { const t = hover.userData.t, [x, y] = S.local(e); tip.style.left = Math.min(x + 24, S.el.clientWidth - 360) + 'px'; tip.style.top = y - 30 + 'px';
      tip.innerHTML = `<b>${esc(t.name)}</b><br><span style="color:${CSS.full}">${t.full} full</span> · <span style="color:${CSS.partial}">${t.partial} partial</span> · <span style="color:${CSS.none}">${t.none} none</span>`; tip.style.opacity = 1; }
    else tip.style.opacity = 0;
  });
  S.r.domElement.addEventListener('pointerleave', () => { hover = null; tip.style.opacity = 0; drag = null; });
  S.r.domElement.addEventListener('pointerdown', e => { drag = drag0 = e.clientX; });
  S.r.domElement.addEventListener('pointerup', e => { const moved = Math.abs(e.clientX - drag0) > 6; drag = null; if (!moved && hover) act('t:' + hover.userData.t.name); });
  const v = new THREE.Vector3(); let labelGap = 200;
  COMPONENTS.push({ slide: 3, enter() { t0 = null; }, tick(t) {
    if (t0 === null) t0 = t;
    g.rotation.y = Math.sin(t * 0.25) * 0.12 + rotY;
    if (cols.length > 1) { cols[0].updateMatrixWorld(); cols[1].updateMatrixWorld(); const a = S.toScreen(v.set(0, 0, 0).applyMatrix4(cols[0].matrixWorld)), b = S.toScreen(v.set(0, 0, 0).applyMatrix4(cols[1].matrixWorld)); labelGap = Math.max(60, Math.abs(b[0] - a[0])); }
    cols.forEach((col, i) => {
      const k = reduced ? 1 : ease((t - t0 - i * 0.07) / 0.9); col.scale.y = Math.max(0.001, k);
      const lift = col === hover ? 1 : 0; col.userData.boxes.forEach(b => { b.material.emissiveIntensity += ((lift ? 0.55 : 0.1) - b.material.emissiveIntensity) * 0.2; });
      col.updateMatrixWorld(); v.set(0, 0, w / 2 + 0.2).applyMatrix4(col.matrixWorld); const [bx, by] = S.toScreen(v);
      const l = document.getElementById('cl' + i); l.style.left = bx + 'px'; l.style.top = by + 14 + (labelGap < 150 && i % 2 ? 58 : 0) + 'px'; l.style.width = (labelGap < 150 ? Math.min(2 * labelGap - 12, 220) : Math.min(labelGap - 12, 220)) + 'px';
      v.set(0, col.userData.top * k + 0.3, 0).applyMatrix4(col.matrixWorld); const [tx, ty] = S.toScreen(v);
      const vv = document.getElementById('cv' + i); vv.style.left = tx + 'px'; vv.style.top = ty + 'px'; vv.style.opacity = k;
    });
    S.r.render(S.scene, S.cam);
  } });
})();

/* ---------------- drill-down drawer ---------------- */
const drawer = $('#drawer');
function openDrawer(eyebrow, title, sub, list) {
  $('#dEyebrow').textContent = eyebrow; $('#dTitle').textContent = title; $('#dSub').textContent = sub;
  $('#dList').innerHTML = list.length ? list.join('') : '<p class="sub" style="font-size:22px">Nothing to show.</p>';
  drawer.classList.add('on'); drawer.setAttribute('aria-hidden', 'false'); $('#dList').scrollTop = 0;
}
const closeDrawer = () => { drawer.classList.remove('on'); drawer.setAttribute('aria-hidden', 'true'); };
drawer.querySelector('.x').addEventListener('click', closeDrawer);
$('#dList').addEventListener('click', e => { const it = e.target.closest('.it'); if (it) it.classList.toggle('open'); });
const ucItem = u => `<div class="it"><div class="t"><span class="pill" style="background:${CSS[u.verdict]}">${esc(VLAB[u.verdict] || u.verdict)}</span>${esc(u.name)}</div>
<div class="m">${esc([u.source, u.category, u.tactic].filter(Boolean).join(' · '))}</div>
<div class="more">${u.reasoning ? `<p>${esc(u.reasoning)}</p>` : ''}${u.gap ? `<p><b>Gap:</b> ${esc(u.gap)}</p>` : ''}${u.alerts.length ? `<p><b>Cortex alerts:</b> ${esc(u.alerts.join(', '))}</p>` : ''}${u.sugTitle ? `<p><b>Suggested ${esc(u.kind)}:</b> ${esc(u.sugTitle)}${u.severity ? ` (${esc(u.severity)})` : ''}</p>` : ''}</div></div>`;
const gapItem = u => `<div class="it"><div class="t"><span class="pill" style="background:${SEV[u.severity] || '#8A99A8'}">${esc(u.severity || 'Unrated')}</span>${esc(u.sugTitle || u.name)}</div><div class="m">For: ${esc(u.name)} · ${esc(VLAB[u.verdict])}</div><div class="more">${u.sugDesc ? `<p><b>How it closes the gap:</b> ${esc(u.sugDesc)}</p>` : ''}${u.gap ? `<p><b>Gap:</b> ${esc(u.gap)}</p>` : ''}${u.reasoning ? `<p><b>Why the candidates didn't match:</b> ${esc(u.reasoning)}</p>` : ''}</div></div>`;
function act(a) {
  const [k, ...rest] = a.split(':'); const v = rest.join(':');
  if (k === 'v') { const l = D.items.filter(u => u.verdict === v); return openDrawer('Coverage', VLAB[v], `${pl(l.length, 'use case', 'use cases')}. Click one for the reasoning.`, l.map(ucItem)); }
  if (a === 'covered') { const l = D.items.filter(u => u.verdict === 'full' || u.verdict === 'partial'); return openDrawer('Coverage', 'Covered out of the box', `${l.length} use cases covered fully or partially by built-in analytics.`, l.map(ucItem)); }
  if (a === 'gaps') { const l = D.items.filter(u => u.sugTitle); return openDrawer('Gap closure plan', 'Suggested content', `${pl(l.length, 'gap', 'gaps')} with a drafted correlation rule, BIOC or TIM task.`, l.map(gapItem)); }
  if (a === 'alerts') { return openDrawer('Cortex analytics', 'Alerts in use', `${D.alertsUsed} built-in alerts cited by the assessment.`, Object.entries(D.alertInfo).map(([n, i]) => `<div class="it"><div class="t">${esc(n)}</div><div class="m">${esc([i.severity && 'Severity ' + i.severity, i.required].filter(Boolean).join(' · '))}</div><div class="more"><p>${esc(i.description)}</p></div></div>`)); }
  if (k === 't') { const l = D.items.filter(u => u.tactic === v); return openDrawer('MITRE ATT&CK tactic', v, `${pl(l.length, 'use case', 'use cases')} mapped to this tactic.`, l.map(ucItem)); }
  if (k === 'a') { const i = D.alertInfo[v] || {}; const l = D.items.filter(u => u.alerts.includes(v));
    return openDrawer('Cortex analytics alert', v, [i.severity && 'Severity ' + i.severity, i.tactic].filter(Boolean).join(' · '), [`<div class="card" style="font-size:20px;line-height:1.5;margin:12px 0">${esc(i.description || '')}${i.required ? `<p style="color:var(--mute);margin:12px 0 0">Needs: ${esc(i.required)}</p>` : ''}</div><div class="eyebrow" style="margin:22px 0 4px;font-size:16px">Use cases it covers</div>`, ...l.map(ucItem)]); }
  if (k === 'd') { const ds = D.dataSources[+v]; if (!ds) return; const al = new Set(ds.alerts); const l = D.items.filter(u => u.alerts.some(n => al.has(n)));
    return openDrawer('Data source', ds.name, `Needed by ${pl(ds.alerts.length, 'cited alert', 'cited alerts')} covering ${pl(l.length, 'use case', 'use cases')}.`, [`<div class="eyebrow" style="margin:16px 0 4px;font-size:16px">Alerts</div>`, ...ds.alerts.map(n => `<div class="it"><div class="t">${esc(n)}</div><div class="more"><p>${esc(D.alertInfo[n]?.description || '')}</p></div></div>`), `<div class="eyebrow" style="margin:22px 0 4px;font-size:16px">Use cases</div>`, ...l.map(ucItem)]); }
  if (k === 'k') { const l = D.items.filter(u => u.kind === v); return openDrawer('Gap closure plan', v === 'TIM task' ? 'XTI / TIM tasks' : v === 'BIOC' ? 'BIOCs' : 'Correlation rules', `${pl(l.length, 'suggestion', 'suggestions')}, highest severity first.`, l.sort((a, b) => ['Critical', 'High', 'Medium', 'Low'].indexOf(a.severity) - ['Critical', 'High', 'Medium', 'Low'].indexOf(b.severity)).map(gapItem)); }
}
stage.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el && !drawer.contains(el)) act(el.dataset.act); });

/* ---------------- navigation, counters, bars ---------------- */
const slides = [...document.querySelectorAll('.slide')]; let cur = -1;
function count(el) {
  const to = +el.dataset.count, suf = el.dataset.suf || '', t0 = performance.now(), dur = reduced ? 0 : 1300;
  const step = now => { const k = dur ? ease((now - t0) / dur) : 1; el.textContent = Math.round(to * k).toLocaleString() + suf; if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function go(i) {
  i = Math.max(0, Math.min(slides.length - 1, i)); if (i === cur) return;
  closeDrawer();
  slides.forEach((s, j) => { s.classList.toggle('on', j === i); s.classList.toggle('past', j < i); });
  const s = slides[i];
  s.querySelectorAll('[data-count]').forEach(count);
  s.querySelectorAll('[data-w]').forEach(b => { b.style.transition = 'none'; b.style.width = '0'; b.style.left = '0'; void b.offsetWidth; b.style.transition = ''; requestAnimationFrame(() => { b.style.width = b.dataset.w + '%'; if (b.dataset.l) b.style.left = b.dataset.l + '%'; }); });
  COMPONENTS.forEach(c => { if (c.slide === i && c.enter) c.enter(); });
  document.querySelectorAll('#dots i').forEach((d, j) => d.classList.toggle('on', j === i));
  $('#count').textContent = `${i + 1} / ${slides.length}`;
  cur = i; try { history.replaceState(null, '', '#' + (i + 1)); } catch {}
}
$('#prev').onclick = () => go(cur - 1); $('#next').onclick = () => go(cur + 1);
$('#dots').onclick = e => { if (e.target.dataset.i) go(+e.target.dataset.i); };
const fullscreen = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => {});
$('#fs').onclick = fullscreen;
document.addEventListener('fullscreenchange', () => { $('#fs').textContent = document.fullscreenElement ? '✕ Exit' : '⛶ Present'; });
addEventListener('keydown', e => {
  if (['ArrowRight', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); go(cur + 1); }
  else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); go(cur - 1); }
  else if (e.key === 'Home') go(0); else if (e.key === 'End') go(slides.length - 1);
  else if (e.key === 'f' || e.key === 'F') fullscreen();
  else if (e.key === 'Escape') closeDrawer();
});
// the page that opened this deck can ask for presentation mode
addEventListener('message', e => { if (e.data === 'cca-present') fullscreen(); });
let idle; addEventListener('pointermove', () => { $('#nav').classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => { if (document.fullscreenElement) $('#nav').classList.add('idle'); }, 2500); });

go(Math.max(0, (parseInt(location.hash.slice(1), 10) || 1) - 1));
function loop(now) {
  const t = now / 1000;
  bg.tick(t, cur);
  COMPONENTS.forEach(c => { if (c.slide === cur) c.tick(t); });
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
