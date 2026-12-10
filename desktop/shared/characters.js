// The base character list (same models and names as the Android app's CharacterCatalog). Each may have a nude variant that is
// hidden everywhere until it is unlocked (developer mode, or a Lover-range relationship score of 1000-1099 with that character).
export const CHARACTERS = [
  { name: 'Roxanne', file: 'roxanne_wolf_security_breach.glb' },
  { name: 'Fexa', file: 'fexa_blush_alt_nude.glb' },
  { name: 'Loona', file: 'loona.glb' },
  { name: 'Bonfie', file: 'bonfie (1).glb', nude: 'bonfie_nsfw_blender.glb' },
  { name: 'Chiku', file: 'classic_chiku.glb', nude: 'chiku_nude.glb' },
  { name: 'Fredina', file: 'fredina_cally3d.glb', nude: 'fredina_nude_fnia.glb' },
  { name: 'Glamrock Chica', file: 'glamrock_chica.glb' },
  { name: 'Diane Foxington', file: 'km_diane_foxington_bikini_2.glb' },
  { name: 'Marie', file: 'marie_blender.glb', nude: 'marie_nsfw.glb' },
];
export const LEVELS = [['Hate', 0], ['Dislike', 50], ['Acquaintance', 100], ['Teammate', 200], ['Friend', 300], ['Trusted Companion', 400], ['Close Friend', 500], ['Best Friend', 600], ['Confidant', 700], ['Partner', 800], ['Sweetheart', 900], ['Lover', 1000]];
export const nudeUnlocked = (settings, name) => !!settings.dev?.enabled || ((v) => v >= 1000 && v <= 1099)(settings.relationship?.[name] ?? 100);
