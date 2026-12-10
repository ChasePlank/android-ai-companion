// Minimal GLB reader: validates the container and lists node names so imported models can be checked against a rig.
export function readGlb(buf) {
  if (buf.length < 20 || buf.toString('latin1', 0, 4) !== 'glTF') throw new Error('Not a .glb file');
  if (buf.readUInt32LE(4) !== 2) throw new Error('Only glTF 2.0 binary files are supported');
  if (buf.readUInt32LE(8) !== buf.length) throw new Error('GLB length mismatch (truncated upload?)');
  const jsonLen = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a || 20 + jsonLen > buf.length) throw new Error('GLB has no JSON chunk');
  let json; try { json = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen)); } catch { throw new Error('GLB JSON is invalid'); }
  const nodes = (json.nodes ?? []).map((n) => n?.name).filter((n) => typeof n === 'string' && n);
  return { nodes, meshes: (json.meshes ?? []).length, skins: (json.skins ?? []).length, animations: (json.animations ?? []).length };
}

/** Share of the rig's joints present in the model (0..1). */
export function rigMatch(nodes, rig) {
  const want = [...Object.keys(rig.rest), ...Object.keys(rig.limits)]; const have = new Set(nodes);
  return want.length ? want.filter((n) => have.has(n)).length / want.length : 0;
}
