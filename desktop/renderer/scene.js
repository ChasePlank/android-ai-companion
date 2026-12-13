// Scene editor panel: backdrop + props for the current character. A small 2D layout (same idea as the phone) and drag-in-3D on the stage.
import { KINDS, defaultScene, sanitizeScene, newProp, backdropCss, to2d, from2d } from '../shared/scene.js';

export function initScene({ viewer, $, api, getName }) {
  let scene = defaultScene(), sel = null, name = '', timer = null;
  const stage = $('stage'), flat = $('sc2d');
  const save = () => { clearTimeout(timer); timer = setTimeout(() => api(`/api/scene?name=${encodeURIComponent(name)}`, { scene }).catch(() => {}), 400); };
  const paintBg = () => { stage.setAttribute('style', backdropCss(scene)); flat.setAttribute('style', backdropCss(scene)); };
  const css = (p) => ({ box: 'border-radius:3px', sphere: 'border-radius:50%', cylinder: 'border-radius:30% / 12%', cone: 'clip-path:polygon(50% 0,0 100%,100% 100%)', panel: 'border-radius:2px;aspect-ratio:4/3' }[p.kind]);
  function paint2d() {
    flat.replaceChildren(); const fl = document.createElement('div'); fl.className = 'sc-floor'; fl.hidden = !scene.floor.on; fl.style.background = scene.floor.color; flat.append(fl);
    const me = document.createElement('div'); me.className = 'sc-me'; me.textContent = 'character'; flat.append(me);
    for (const p of scene.props) {
      const t = to2d(p), e = document.createElement('div'); e.className = 'sc-prop' + (p.id === sel ? ' on' : ''); e.dataset.id = p.id;
      e.style.cssText = `left:${t.u * 100}%;top:${t.v * 100}%;width:${t.size * 100 * 1.5}%;aspect-ratio:1;background:${p.color};transform:translate(-50%,-100%) rotate(${p.r}deg);${css(p)}`; flat.append(e);
    }
  }
  function list() {
    const l = $('scList'); l.replaceChildren();
    for (const p of scene.props) { const o = new Option(`${p.kind} ${p.id}`, p.id); l.append(o); } l.value = sel ?? '';
    const p = scene.props.find((q) => q.id === sel); $('scProp').hidden = !p; if (p) { $('scColor').value = p.color; $('scSize').value = p.s; $('scRot').value = p.r; $('scX').value = p.x; $('scY').value = p.y; $('scZ').value = p.z; }
  }
  const redraw3d = () => { viewer.setScene(scene); viewer.select(sel); };
  function all() { paintBg(); paint2d(); list(); redraw3d(); $('scBgKind').value = scene.bg.kind; $('scC1').value = scene.bg.c1; $('scC2').value = scene.bg.c2; $('scFloor').checked = scene.floor.on; $('scFloorC').value = scene.floor.color; }
  async function load() { name = getName(); if (!name) return; try { scene = sanitizeScene((await api(`/api/scene?name=${encodeURIComponent(name)}`)).scene); } catch { scene = defaultScene(); } sel = null; all(); }
  const pick = (id) => { sel = id; paint2d(); list(); viewer.select(id); };
  const edit = (fn) => { const p = scene.props.find((q) => q.id === sel); if (p) { fn(p); paint2d(); viewer.refreshProp(p); save(); } };

  // 2D: drag props around the flat layout
  let drag = null;
  flat.addEventListener('pointerdown', (e) => { const el = e.target.closest('.sc-prop'); if (!el) { pick(null); return; } pick(el.dataset.id); drag = scene.props.find((p) => p.id === el.dataset.id); flat.setPointerCapture(e.pointerId); });
  flat.addEventListener('pointermove', (e) => { if (!drag) return; const r = flat.getBoundingClientRect(); const q = from2d(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)), drag); drag.x = q.x; drag.y = q.y; paint2d(); viewer.refreshProp(drag); $('scX').value = drag.x; $('scY').value = drag.y; });
  flat.addEventListener('pointerup', () => { if (drag) { drag = null; save(); } });

  $('sceneBtn').onclick = () => { const on = $('scenePanel').hidden; $('scenePanel').hidden = !on; viewer.setEditing(on, (p, final) => { if (!p) return; if (final) save(); paint2d(); $('scX').value = p.x; $('scY').value = p.y; $('scZ').value = p.z; }, pick); if (on) load(); };
  $('scClose').onclick = () => { $('scenePanel').hidden = true; viewer.setEditing(false); viewer.select(null); };
  $('scAdd').onclick = () => { const p = newProp(scene, $('scKind').value, $('scNewColor').value); scene = sanitizeScene({ ...scene, props: [...scene.props, p] }); sel = scene.props.at(-1)?.id ?? null; all(); save(); };
  $('scDel').onclick = () => { scene.props = scene.props.filter((p) => p.id !== sel); sel = null; all(); save(); };
  $('scList').onchange = (e) => pick(e.target.value || null);
  $('scColor').oninput = (e) => edit((p) => { p.color = e.target.value; });
  $('scSize').oninput = (e) => edit((p) => { p.s = Number(e.target.value); });
  $('scRot').oninput = (e) => edit((p) => { p.r = Number(e.target.value); });
  for (const [id, k] of [['scX', 'x'], ['scY', 'y'], ['scZ', 'z']]) $(id).oninput = (e) => edit((p) => { p[k] = Number(e.target.value); });
  const bg = () => { scene.bg.kind = $('scBgKind').value; scene.bg.c1 = $('scC1').value; scene.bg.c2 = $('scC2').value; scene = sanitizeScene(scene); paintBg(); save(); };
  for (const id of ['scBgKind', 'scC1', 'scC2']) $(id).oninput = bg;
  $('scFloor').onchange = $('scFloorC').oninput = () => { scene.floor.on = $('scFloor').checked; scene.floor.color = $('scFloorC').value; paint2d(); redraw3d(); save(); };
  $('scImg').onchange = (e) => {
    const f = e.target.files[0]; if (!f) return; const r = new FileReader();
    r.onload = () => { const im = new Image(); im.onload = () => { // shrink to at most 1280 wide as JPEG so it stays small
      const k = Math.min(1, 1280 / im.width), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      scene.bg.image = c.toDataURL('image/jpeg', 0.82); scene.bg.kind = 'image'; scene = sanitizeScene(scene); all(); save(); }; im.src = r.result; };
    r.readAsDataURL(f); e.target.value = '';
  };
  $('scExport').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(scene)], { type: 'application/json' })); a.download = `scene-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  $('scImport').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { scene = sanitizeScene(JSON.parse(await f.text())); all(); save(); } catch { /* not a scene file */ } e.target.value = ''; };
  for (const k of KINDS) $('scKind').append(new Option(k, k));
  return { load };
}
