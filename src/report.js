import { REVISION, Vector3 } from 'three';

/** The version in package.json. A test keeps the two equal. */
export const VERSION = '0.16.0';

const size = new Vector3();

/** The scale in the world. One number when the three axes agree, which is what the library works with. */
function scaleOf(object) {
  const [x, y, z] = object.getWorldScale(size).toArray().map((v) => Number(v.toPrecision(3)));
  return x === y && y === z ? `${x}` : `${x} x ${y} x ${z}, NOT UNIFORM`;
}

/** What somebody else needs to see the same problem, as text. Made by `Ginga#report`. */
export function writeReport(ginga, defaults) {
  const changed = Object.entries(ginga.options).filter(([k, v]) => v !== defaults[k]);
  const lines = [
    `three-ginga ${VERSION}, three.js r${REVISION}, ${ginga.pace > 0 ? `${Math.round(1 / ginga.pace)} updates per second` : 'update() not called yet'}`,
    `options changed: ${changed.length ? JSON.stringify(Object.fromEntries(changed)) : 'none'}`,
  ];
  ginga.bodies.forEach((b, i) => {
    if (!b._look()) {
      lines.push(`${i + 1}. ${b.model.name || 'no name'}: scale 0`);
      return;
    }
    b.model.updateWorldMatrix(true, true);
    b._fit();
    const facts = [
      `${(1.75 * b.scale).toFixed(2)} m tall by its bones`,
      `scale of the model ${scaleOf(b.model)}`,
      `of the skeleton ${scaleOf(b.bones.hips.parent)}`,
      `${b.ledger.length} bones from "${b.bones.hips.name}"`,
      b.self.measured ? 'thickness from the skin' : 'no skin to measure, thickness of an adult',
    ];
    if (!b.bones.leftFinger && !b.bones.rightFinger) facts.push('no fingers');
    if (!b.enabled) facts.push('turned off');
    lines.push(`${i + 1}. ${b.model.name || 'no name'}: ${facts.join(', ')}`);
  });
  let worst = 0;
  let who = '';
  ginga.bodies.forEach((a, i) => {
    for (let j = i + 1; j < ginga.bodies.length; j++) {
      const depth = a.overlap(ginga.bodies[j]);
      if (depth > worst) [worst, who] = [depth, `, between ${i + 1} and ${j + 1}`];
    }
  });
  if (ginga.bodies.length > 1) lines.push(`deepest overlap now: ${(100 * worst).toFixed(1)} cm${who}`);
  return lines.join('\n');
}
