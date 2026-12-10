// The base character list (same models and names as the Android app's CharacterCatalog). Each may have a nude variant that is
// hidden everywhere until it is unlocked (developer mode, or a Lover-range relationship score of 1000-1099 with that character).
export const CHARACTERS = [
  { name: 'Roxanne', file: 'roxanne_wolf_security_breach.glb' },
  { name: 'Fexa', file: 'fexa_blush_alt_nude.glb', devOnly: true }, // her only model is the nude one, so she stays hidden until developer mode is on
  { name: 'Loona', file: 'loona.glb' },
  { name: 'Bonfie', file: 'bonfie (1).glb', nude: 'bonfie_nsfw_blender.glb' },
  { name: 'Chiku', file: 'classic_chiku.glb', nude: 'chiku_nude.glb' },
  { name: 'Fredina', file: 'fredina_cally3d.glb', nude: 'fredina_nude_fnia.glb' },
  { name: 'Glamrock Chica', file: 'glamrock_chica.glb' },
  { name: 'Diane Foxington', file: 'km_diane_foxington_bikini_2.glb' },
  { name: 'Marie', file: 'marie_blender.glb', nude: 'marie_nsfw.glb' },
];
import { LEVELS, START, isLover } from './relationship.js';
export { LEVELS };
/** Score used for gating: a developer test override (only while developer mode is on) wins over the real score. */
export const effectiveScore = (settings, name) => {
  const o = settings.devOverride;
  if (settings.dev?.enabled && o?.on && Number.isFinite(o.scores?.[name])) return o.scores[name];
  return settings.relationship?.[name]?.score ?? START;
};
/** The hidden variant exists only while the character is in the Lover range (1000-1099). Developer mode alone does not unlock it. */
export const nudeUnlocked = (settings, name) => isLover(effectiveScore(settings, name));
