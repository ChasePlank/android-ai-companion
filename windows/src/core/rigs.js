// Joint names, rest offsets and limits for rigs whose animation channels have been calibrated.
// Values come from FacialCalibration.kt, RigRestDefaults.kt and IdleFacialAnimator.kt in the
// Android app. A rig is only listed here once its own joints have been mapped: mappings are
// never copied from one character to another.

export const ROXY_RIG = {
  id: 'roxy',
  nodes: {
    jaw: 'Jaw_jnt_07',
    upperL: 'L_UpperEyelid_jnt_010', upperR: 'R_UpperEyelid_jnt_014',
    lowerL: 'L_LowerEyelid_jnt_011', lowerR: 'R_LowerEyelid_jnt_015',
    eyeL: 'L_Eye_jnt_09', eyeR: 'R_Eye_jnt_013',
    head: 'Head_jnt_06',
  },
  // Degrees (X, Y, Z) applied once on top of the authored local rotation.
  rest: {
    L_Shoulder_jnt_028: [-72, 0, 0], R_Shoulder_jnt_042: [-72, 0, 0], TailB_jnt_063: [-90, 0, 0],
    Head_jnt_06: [0, 10, 0], L_Eye_jnt_09: [-10, 0, 0], R_Eye_jnt_013: [-10, 0, 0], Jaw_jnt_07: [0, -8, 0],
  },
  jaw: { closed: -8, open: 20 },
  lid: { upperClosed: 50, lowerHalf: -10, lowerClosed: -50 },
  limits: { head: 30, gazeRight: [-30, 20], gazeUp: [-20, 20] },
  // Actions the character may trigger from its own replies with [ACT: name].
  actions: ['blink', 'wink_left', 'wink_right', 'nod', 'shake', 'look_left', 'look_right', 'look_up', 'look_down', 'look_center', 'squint', 'sleepy'],
};

export const RIGS = { roxy: ROXY_RIG };
