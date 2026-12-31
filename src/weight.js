import { Quaternion, Vector3 } from 'three';

/**
 * Springs, by part: swings per second, how much each swing is damped (1 does not swing back), how much it keeps up with the speed of the animation.
 * The trunk leads, the arm comes an instant later, the hand after the arm, and the head stays calm while the body bounces under it.
 */
export const WEIGHT = {
  chest: [6.4, 0.86, 0.8],
  neck: [5, 1, 0.6],
  head: [3.7, 1, 0.42],
  UpperArm: [5.4, 0.8, 0.74],
  LowerArm: [4.7, 0.72, 0.62],
  Hand: [3.5, 0.58, 0.36],
};
/** Longest slice of time a spring is solved with, in seconds. */
const SLICE = 0.006;
/** Fastest a part of the body is followed or moved, in rad/s. */
const FASTEST = [26, 34];

const root = new Quaternion();
const back = new Quaternion();
const parent = new Quaternion();
const turn = new Quaternion();
const wanted = new Quaternion();
const pull = new Vector3();
const drag = new Vector3();
const axis = new Vector3();

/** Rotation vector that takes `b` to `a`, by the short way round. */
function between(a, b, out) {
  turn.copy(b).invert().premultiply(a);
  const s = turn.w < 0 ? -1 : 1;
  const sin = Math.hypot(turn.x, turn.y, turn.z);
  const k = (sin < 1e-6 ? 2 : (2 * Math.atan2(sin, turn.w * s)) / sin) * s;
  return out.set(turn.x * k, turn.y * k, turn.z * k);
}

/** Gives weight to the trunk, the arms and the head. A pose that does not move is not changed. */
export class Weight {
  constructor(body) {
    this.body = body;
    const { bones } = body;
    const part = (role, limb = -1) => {
      const [swings, damping, keeps] = WEIGHT[role.replace(/^(left|right)/, '')];
      const w = 2 * Math.PI * swings;
      return { bone: bones[role], limb, stiffness: w * w, damping: 2 * damping * w, keeps, share: 1, wanted: new Quaternion(), last: new Quaternion(), shown: new Quaternion(), speed: new Vector3(), pace: new Vector3() };
    };
    this.parts = [part('chest'), ...(bones.neck && bones.neck !== bones.head ? [part('neck')] : []), part('head')];
    ['left', 'right'].forEach((side, i) => {
      for (const p of ['UpperArm', 'LowerArm', 'Hand']) this.parts.push(part(side + p, i));
    });
    this.known = false;
  }

  reset() {
    this.known = false;
  }

  /** @internal `calm`: limbs that have to be exact on this frame, such as a hand on a ball. */
  solve(step, amount, calm) {
    if (step <= 0) return;
    const { model } = this.body;
    model.getWorldQuaternion(root);
    back.copy(root).invert();
    const slices = Math.max(1, Math.ceil(step / SLICE));
    const h = step / slices;
    for (const p of this.parts) {
      p.bone.getWorldQuaternion(p.wanted).premultiply(back);
      const share = p.limb >= 0 && calm[p.limb] ? 0 : 1;
      p.share += (share - p.share) * (1 - Math.exp(-step * (share ? 9 : 26)));
      if (!this.known) {
        p.last.copy(p.wanted);
        p.shown.copy(p.wanted);
        p.speed.set(0, 0, 0);
      }
      between(p.wanted, p.last, p.pace).multiplyScalar(1 / step).clampLength(0, FASTEST[0]);
      p.last.copy(p.wanted);
      for (let i = 0; i < slices; i++) {
        between(p.wanted, p.shown, pull);
        drag.copy(p.pace).multiplyScalar(p.keeps).sub(p.speed).multiplyScalar(p.damping * h);
        p.speed.addScaledVector(pull, p.stiffness * h).add(drag).clampLength(0, FASTEST[1]);
        const angle = p.speed.length() * h;
        if (angle > 1e-6) p.shown.premultiply(turn.setFromAxisAngle(axis.copy(p.speed).normalize(), angle)).normalize();
      }
    }
    this.known = true;
    // Back to the bones, from the trunk to the hands.
    for (const p of this.parts) {
      wanted.copy(p.wanted).slerp(p.shown, amount * p.share).premultiply(root);
      p.bone.quaternion.copy(p.bone.parent.getWorldQuaternion(parent).invert()).multiply(wanted).normalize();
      p.bone.updateWorldMatrix(false, true);
    }
  }
}
