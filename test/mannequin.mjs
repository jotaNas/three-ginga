import { Bone, Group, Vector3 } from 'three';

/** A 1.75 m skeleton with Mixamo names, arms hanging down. `names` can rename every bone, to imitate other rigs. */
export function mannequin(names = (n) => `mixamorig${n}`) {
  const root = new Group();
  const make = (name, parent, x, y, z) => {
    const b = new Bone();
    b.name = names(name);
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };
  const hips = make('Hips', root, 0, 0.95, 0);
  const spine = make('Spine', hips, 0, 0.1, 0);
  const chest = make('Spine2', spine, 0, 0.22, 0);
  const neck = make('Neck', chest, 0, 0.2, 0);
  make('Head', neck, 0, 0.1, 0);
  for (const [side, s] of [['Left', 1], ['Right', -1]]) {
    const shoulder = make(`${side}Shoulder`, chest, 0.06 * s, 0.14, 0);
    const arm = make(`${side}Arm`, shoulder, 0.12 * s, 0, 0);
    const fore = make(`${side}ForeArm`, arm, 0, -0.27, 0.01);
    const hand = make(`${side}Hand`, fore, 0, -0.25, 0.02);
    make(`${side}HandMiddle2`, hand, 0, -0.11, 0);
    const up = make(`${side}UpLeg`, hips, 0.09 * s, -0.04, 0);
    const low = make(`${side}Leg`, up, 0, -0.42, 0.01);
    make(`${side}Foot`, low, 0, -0.41, -0.01);
  }
  root.updateMatrixWorld(true);
  return root;
}
export const worldOf = (o) => (o.updateWorldMatrix(true, false), new Vector3().setFromMatrixPosition(o.matrixWorld));
