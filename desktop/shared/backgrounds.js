// Backgrounds behind the character. Built-ins are either a CSS colour/gradient (2D) or a small procedural 3D scene drawn by the
// viewer. Imported images (2D) and imported .glb scenes (3D) are added by the server as extra entries.
export const BUILTIN_BACKGROUNDS = [
  { id: 'default', label: 'Default', kind: 'css', css: '' },
  { id: 'night', label: 'Night sky', kind: 'css', css: 'linear-gradient(#0b1026, #27407f)' },
  { id: 'sunset', label: 'Sunset', kind: 'css', css: 'linear-gradient(#ff9a5a, #6b3fa0)' },
  { id: 'meadow', label: 'Meadow', kind: 'css', css: 'linear-gradient(#cfe8c4, #4f8f5a)' },
  { id: 'studio', label: 'Studio grey', kind: 'css', css: '#2b2f36' },
  { id: 'white', label: 'White', kind: 'css', css: '#f4f4f4' },
  { id: 'black', label: 'Black', kind: 'css', css: '#000000' },
  { id: 'room', label: 'Room (3D)', kind: 'scene' },
  { id: 'stage', label: 'Stage (3D)', kind: 'scene' },
  { id: 'park', label: 'Park (3D)', kind: 'scene' },
];
export const bgKey = (s) => String(s ?? '').toLowerCase().replace(/\.(png|jpe?g|webp|gif|glb)$/i, '').replace(/[^a-z0-9]/g, '');
/** Finds an entry by id, label or file name, ignoring case and punctuation. */
export const findBackground = (list, name) => { const k = bgKey(name); return k ? list.find((b) => bgKey(b.id) === k || bgKey(b.label) === k) ?? null : null; };
