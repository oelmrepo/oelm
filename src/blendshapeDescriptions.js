const DESCRIPTIONS = {
  browDown: 'Lowers your {side} eyebrow.',
  browInnerUp: 'Raises the inner ends of your eyebrows.',
  browOuterUp: 'Raises the outer end of your {side} eyebrow.',
  cheekPuff: 'Puffs out your cheeks.',
  cheekSquint: 'Raises your {side} cheek toward your eye.',
  eyeBlink: 'Closes your {side} eyelid.',
  eyeLookDown: 'Turns your {side} eye downward.',
  eyeLookIn: 'Turns your {side} eye toward your nose.',
  eyeLookOut: 'Turns your {side} eye toward your temple.',
  eyeLookUp: 'Turns your {side} eye upward.',
  eyeSquint: 'Tightens the eyelids around your {side} eye.',
  eyeWide: 'Opens your {side} eye wider.',
  jawForward: 'Pushes your lower jaw forward.',
  jawLeft: 'Moves your lower jaw to your left.',
  jawOpen: 'Lowers your jaw to open your mouth.',
  jawRight: 'Moves your lower jaw to your right.',
  mouthClose: 'Brings your lips together to close your mouth.',
  mouthDimple: 'Pulls your {side} mouth corner back into your cheek.',
  mouthFrown: 'Pulls your {side} mouth corner downward.',
  mouthFunnel: 'Rounds your lips into an open O shape.',
  mouthLeft: 'Moves your lips toward your left.',
  mouthLowerDown: 'Pulls the {side} side of your lower lip downward.',
  mouthPress: 'Presses your lips together on the {side} side.',
  mouthPucker: 'Pushes your lips forward into a pucker.',
  mouthRight: 'Moves your lips toward your right.',
  mouthRollLower: 'Rolls your lower lip inward over your teeth.',
  mouthRollUpper: 'Rolls your upper lip inward over your teeth.',
  mouthShrugLower: 'Pushes your lower lip upward.',
  mouthShrugUpper: 'Pushes your upper lip upward.',
  mouthSmile: 'Pulls your {side} mouth corner upward and outward.',
  mouthStretch: 'Stretches your {side} mouth corner sideways.',
  mouthUpperUp: 'Raises the {side} side of your upper lip.',
  noseSneer: 'Lifts your {side} upper lip and wrinkles that side of your nose.',
};

export function describeBlendshape(name) {
  if (DESCRIPTIONS[name]) return DESCRIPTIONS[name];
  const side = name?.endsWith('Left') ? 'left' : name?.endsWith('Right') ? 'right' : null;
  const base = side ? name.slice(0, side === 'left' ? -4 : -5) : name;
  return DESCRIPTIONS[base]?.replace('{side}', side) || 'A facial movement tracked by the model.';
}
