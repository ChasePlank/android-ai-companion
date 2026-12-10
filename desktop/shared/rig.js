// Roxanne rig data. Offsets are degrees of rotation applied on top of each joint's authored local
// transform, in X then Y then Z order of the joint's own axes (same convention as the Android app's
// Matrix.rotateM sequence in RigRestDefaults / ModelNodeActivity).
//
// `rest` and the jaw / eyelid ranges are copied from the Android calibration constants
// (RigRestDefaults.kt, FacialCalibration.kt). Everything else in `limits` is a conservative SEED
// range, not on-device calibrated; replace with captured limits when available. The agent can never
// move a joint outside `limits`, and can only touch joints listed there.

export const ROXANNE_RIG = {
  file: 'roxanne_wolf_security_breach.glb',

  rest: {
    L_Shoulder_jnt_028: [-72, 0, 0],
    R_Shoulder_jnt_042: [-72, 0, 0],
    TailB_jnt_063: [-90, 0, 0],
    Head_jnt_06: [0, 10, 0],
    L_Eye_jnt_09: [-10, 0, 0],
    R_Eye_jnt_013: [-10, 0, 0],
    Jaw_jnt_07: [0, -8, 0],
  },

  // Absolute offset limits per joint, [min, max] per X, Y, Z axis.
  limits: {
    Neck_jnt_05: [[-30, 30], [-30, 30], [-30, 30]],
    Head_jnt_06: [[-30, 30], [-30, 40], [-30, 30]],
    Spine_jnt_03: [[-15, 15], [-15, 15], [-15, 15]],
    Spine1_jnt_04: [[-15, 15], [-15, 15], [-15, 15]],
    Jaw_jnt_07: [[0, 0], [-8, 20], [0, 0]],
    L_Eye_jnt_09: [[-35, 35], [-35, 35], [0, 0]],
    R_Eye_jnt_013: [[-35, 35], [-35, 35], [0, 0]],
    L_UpperEyelid_jnt_010: [[0, 50], [0, 0], [0, 0]],
    R_UpperEyelid_jnt_014: [[0, 50], [0, 0], [0, 0]],
    L_LowerEyelid_jnt_011: [[-50, 0], [0, 0], [0, 0]],
    R_LowerEyelid_jnt_015: [[-50, 0], [0, 0], [0, 0]],
    L_Ear_jnt_016: [[-35, 35], [-35, 35], [-35, 35]],
    R_Ear_jnt_018: [[-35, 35], [-35, 35], [-35, 35]],
    L_Shoulder_jnt_028: [[-90, 90], [-90, 90], [-90, 90]],
    R_Shoulder_jnt_042: [[-90, 90], [-90, 90], [-90, 90]],
    L_Elbow_jnt_029: [[-90, 90], [-90, 90], [-90, 90]],
    R_Elbow_jnt_043: [[-90, 90], [-90, 90], [-90, 90]],
    L_Wrist_jnt_030: [[-60, 60], [-90, 90], [-60, 60]],
    R_Wrist_jnt_044: [[-60, 60], [-90, 90], [-60, 60]],
    TailB_jnt_063: [[-110, -70], [-30, 30], [-30, 30]],
    TailC_jnt_064: [[-40, 40], [-40, 40], [-40, 40]],
    TailD_jnt_065: [[-40, 40], [-40, 40], [-40, 40]],
    TailE_jnt_066: [[-40, 40], [-40, 40], [-40, 40]],
  },

  // Names a model may use in [MOVE: ...]. Keys are lowercase with no spaces or punctuation.
  aliases: {
    neck: 'Neck_jnt_05', head: 'Head_jnt_06', spine: 'Spine_jnt_03', chest: 'Spine1_jnt_04', jaw: 'Jaw_jnt_07',
    lefteye: 'L_Eye_jnt_09', righteye: 'R_Eye_jnt_013',
    leftear: 'L_Ear_jnt_016', rightear: 'R_Ear_jnt_018',
    leftshoulder: 'L_Shoulder_jnt_028', rightshoulder: 'R_Shoulder_jnt_042',
    leftelbow: 'L_Elbow_jnt_029', rightelbow: 'R_Elbow_jnt_043',
    leftwrist: 'L_Wrist_jnt_030', rightwrist: 'R_Wrist_jnt_044',
    tail: 'TailC_jnt_064', tailbase: 'TailB_jnt_063', tailmid: 'TailD_jnt_065', tailtip: 'TailE_jnt_066',
  },

  // Facial rigs (FacialCalibration.kt)
  face: {
    jaw: 'Jaw_jnt_07', jawAxis: 1, jawClosed: -8, jawOpen: 20,
    upperLids: ['L_UpperEyelid_jnt_010', 'R_UpperEyelid_jnt_014'], upperClosed: 50,
    lowerLids: ['L_LowerEyelid_jnt_011', 'R_LowerEyelid_jnt_015'], lowerHalf: -10, lowerClosed: -50,
    eyes: ['L_Eye_jnt_09', 'R_Eye_jnt_013'],
  },

  // Named gestures. Frames list ABSOLUTE offsets per joint (like the Android pose format); joints a
  // gesture touches but a frame omits return to rest for that frame. `move` and `hold` are seconds.
  // Axis conventions verified by rendering the model (viewer-perspective, "screen right" = Roxanne's left):
  //   Neck / Head / Spine / Spine1: local Y = pitch (+ = down), Z = turn (+ = toward screen right),
  //   X = roll (+ = toward screen left, so `tilt` is negated).
  //   Shoulders / elbows: +X raises the arm outward; +Z swings it backward.
  //   Tail joints: +Y swings sideways toward screen left; +X swings the tail back.
  // `semantic` maps friendly names a model can use in [MOVE: ...] to [axisIndex, sign].
  semantic: {
    Neck_jnt_05: { nod: [1, 1], turn: [2, 1], tilt: [0, -1] },
    Head_jnt_06: { nod: [1, 1], turn: [2, 1], tilt: [0, -1] },
    Spine_jnt_03: { nod: [1, 1], turn: [2, 1], tilt: [0, -1] },
    Spine1_jnt_04: { nod: [1, 1], turn: [2, 1], tilt: [0, -1] },
  },

  gestures: {
    nod: { frames: [
      { move: 0.22, nodes: { Head_jnt_06: [0, 26, 0], Neck_jnt_05: [0, 6, 0] } },
      { move: 0.22, nodes: { Head_jnt_06: [0, 6, 0] } },
      { move: 0.22, nodes: { Head_jnt_06: [0, 26, 0], Neck_jnt_05: [0, 6, 0] } },
      { move: 0.25, hold: 0.1, nodes: { Head_jnt_06: [0, 10, 0] } },
    ] },
    shake: { frames: [
      { move: 0.2, nodes: { Head_jnt_06: [0, 10, 18] } },
      { move: 0.3, nodes: { Head_jnt_06: [0, 10, -18] } },
      { move: 0.3, nodes: { Head_jnt_06: [0, 10, 14] } },
      { move: 0.25, nodes: { Head_jnt_06: [0, 10, 0] } },
    ] },
    tilt: { frames: [{ move: 0.4, hold: 1.2, nodes: { Head_jnt_06: [-16, 10, 0], Neck_jnt_05: [-6, 0, 0] } }] },
    think: { frames: [{ move: 0.5, hold: 1.6, nodes: { Head_jnt_06: [-10, 0, 8], L_Eye_jnt_09: [-24, -12, 0], R_Eye_jnt_013: [-24, -12, 0] } }] },
    wave: { frames: [
      { move: 0.5, nodes: { R_Shoulder_jnt_042: [-28, 0, 0], R_Elbow_jnt_043: [60, 0, 0], R_Wrist_jnt_044: [0, 90, 0], Head_jnt_06: [-6, 10, 0] } },
      { move: 0.22, nodes: { R_Shoulder_jnt_042: [-28, 0, 0], R_Elbow_jnt_043: [90, 0, 0], R_Wrist_jnt_044: [0, 90, 0], Head_jnt_06: [-6, 10, 0] } },
      { move: 0.22, nodes: { R_Shoulder_jnt_042: [-28, 0, 0], R_Elbow_jnt_043: [55, 0, 0], R_Wrist_jnt_044: [0, 90, 0], Head_jnt_06: [-6, 10, 0] } },
      { move: 0.22, nodes: { R_Shoulder_jnt_042: [-28, 0, 0], R_Elbow_jnt_043: [90, 0, 0], R_Wrist_jnt_044: [0, 90, 0], Head_jnt_06: [-6, 10, 0] } },
      { move: 0.22, nodes: { R_Shoulder_jnt_042: [-28, 0, 0], R_Elbow_jnt_043: [55, 0, 0], R_Wrist_jnt_044: [0, 90, 0], Head_jnt_06: [-6, 10, 0] } },
    ] },
    flick_ears: { frames: [
      { move: 0.12, nodes: { L_Ear_jnt_016: [0, 20, 0], R_Ear_jnt_018: [0, 20, 0] } },
      { move: 0.12, nodes: { L_Ear_jnt_016: [0, 0, 0], R_Ear_jnt_018: [0, 0, 0] } },
      { move: 0.12, nodes: { L_Ear_jnt_016: [0, 20, 0], R_Ear_jnt_018: [0, 20, 0] } },
    ] },
    wag_tail: { frames: [
      { move: 0.2, nodes: { TailB_jnt_063: [-90, 25, 0], TailC_jnt_064: [0, 25, 0], TailD_jnt_065: [0, 20, 0] } },
      { move: 0.3, nodes: { TailB_jnt_063: [-90, -25, 0], TailC_jnt_064: [0, -25, 0], TailD_jnt_065: [0, -20, 0] } },
      { move: 0.3, nodes: { TailB_jnt_063: [-90, 25, 0], TailC_jnt_064: [0, 25, 0], TailD_jnt_065: [0, 20, 0] } },
      { move: 0.3, nodes: { TailB_jnt_063: [-90, -25, 0], TailC_jnt_064: [0, -25, 0], TailD_jnt_065: [0, -20, 0] } },
    ] },
  },
};
