import test from 'node:test'; import assert from 'node:assert/strict';
import { defaultScene, sanitizeScene, newProp, to2d, from2d, backdropCss, LIMITS } from '../shared/scene.js';
test('sanitize clamps, drops junk and bad images', () => {
  const s = sanitizeScene({ bg: { kind: 'image', image: 'http://evil/x.png', c1: 'red' }, props: [{ kind: 'box', x: 99, y: -4, s: 50, color: 'zzz' }, { kind: 'laser' }, null, { kind: 'sphere', id: 'a b!' }] });
  assert.equal(s.bg.kind, 'color'); assert.equal(s.bg.image, null); assert.equal(s.props.length, 2);
  assert.equal(s.props[0].x, LIMITS.x); assert.equal(s.props[0].y, 0); assert.equal(s.props[0].s, LIMITS.sMax); assert.equal(s.props[0].color, '#c0392b'); assert.equal(s.props[1].id, 'ab');
});
test('image data URLs of the right type are kept, others refused', () => {
  assert.ok(sanitizeScene({ bg: { kind: 'image', image: 'data:image/png;base64,AAAA' } }).bg.image);
  assert.equal(sanitizeScene({ bg: { kind: 'image', image: 'data:image/svg+xml;base64,AAAA' } }).bg.image, null);
});
test('prop limit and unique ids', () => {
  const s = sanitizeScene({ props: Array.from({ length: 80 }, () => ({ kind: 'box', id: 'q' })) }); assert.equal(s.props.length, LIMITS.props); assert.equal(new Set(s.props.map((p) => p.id)).size, 40);
});
test('2d mapping round-trips and new props get fresh ids', () => {
  const p = { ...newProp(defaultScene(), 'box'), x: 1.5, y: 1 }; const t = to2d(p); const q = from2d(t.u, t.v, p); assert.ok(Math.abs(q.x - 1.5) < 1e-9 && Math.abs(q.y - 1) < 1e-9);
  const sc = defaultScene(); sc.props.push(newProp(sc, 'box')); assert.notEqual(newProp(sc, 'box').id, sc.props[0].id);
  assert.match(backdropCss(defaultScene()), /linear-gradient/);
});
