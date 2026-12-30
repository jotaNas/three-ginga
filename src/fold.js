import { Vector3 } from 'three';

const still = (d) => [[0, d]];

/**
 * The arms on their way: the hands find their places on the body afterwards. Written for the right arm over the left one.
 * The elbows come as far forward as the chest does, so that the forearms have room to cross.
 */
function folded(body) {
  const { bones, scale, self } = body;
  body.model.updateWorldMatrix(true, true);
  for (const o of self.outlines) o.refresh();
  const l = new Vector3().setFromMatrixPosition(bones.leftUpperArm.matrixWorld);
  const r = new Vector3().setFromMatrixPosition(bones.rightUpperArm.matrixWorld);
  const long = l.distanceTo(new Vector3().setFromMatrixPosition(bones.leftLowerArm.matrixWorld));
  const front = ahead(body, new Vector3());
  const p = new Vector3();
  let chest = 0;
  for (const t of [0.35, 0.5, 0.65]) {
    for (let far = 0; far < 0.35 * scale; far += 0.01 * scale) {
      p.lerpVectors(l, r, t).addScaledVector(front, far);
      p.y -= 0.19 * scale;
      if (self.outlines.some((o) => self.depthIn(o, p, 0) > 0)) chest = Math.max(chest, far);
    }
  }
  /** Direction of an upper arm that leaves the elbow `far` metres in front of the shoulder. */
  const slope = (far, least) => {
    const s = Math.min(0.85, far / long);
    return Math.max(least, s / Math.sqrt(1 - s * s));
  };
  return {
    duration: 1,
    tracks: {
      rightUpperArm: still([0.16, -1, slope(chest + 0.06 * scale, 0.45)]),
      rightLowerArm: still([-1, 0.1, 0.3]),
      leftUpperArm: still([0.12, -1, slope(chest + 0.02 * scale, 0.38)]),
      leftLowerArm: still([-1, -0.02, 0.32]),
    },
  };
}

/** Where the character looks, in the world. */
const ahead = (body, out) => out.set(0, 0, 1).applyQuaternion(body.heading).transformDirection(body.model.matrixWorld);

/**
 * Crossed arms. One arm goes over: its hand rests on the other arm, just above the elbow.
 * The other goes under: its hand is tucked between the ribs and the arm that is over, and little of it shows.
 * Get it from {@link Ginga#crossArms}.
 */
export class Fold {
  /** @internal */
  constructor(ginga, body, { top = 'right', fadeIn = 0.45, fadeOut = 0.4, clothes = null, padding = 0 } = {}) {
    if (top !== 'left' && top !== 'right') throw new Error('three-ginga: crossArms() takes top: \'left\' or \'right\'');
    this.body = body;
    this.fadeOut = fadeOut;
    const under = top === 'left' ? 'right' : 'left';
    this.move = folded(body);
    body.play(this.move, { loop: true, over: true, mirror: top === 'left', fadeIn, fadeOut });
    const { bones, scale } = body;
    const at = new Vector3();
    const way = new Vector3();
    const later = { fadeIn, fadeOut, clothes, padding, low: 0.12 };
    /** The hand that is tucked, and the one that shows. */
    this.under = ginga.touch(body, `${under}Hand`, 'body', {
      ...later,
      grip: 0.35,
      // On the ribs, a hand below the armpit of the arm that is over.
      at: () => {
        const chest = bones[`${top}UpperArm`];
        at.setFromMatrixPosition(chest.matrixWorld);
        way.setFromMatrixPosition(bones.hips.matrixWorld).sub(at).setLength(0.2 * scale);
        return at.add(way).addScaledVector(ahead(body, way), 0.13 * scale);
      },
    });
    this.over = ginga.touch(body, `${top}Hand`, `${under}UpperArm`, { ...later, along: 0.78, grip: 0.8 });
  }

  /** Whether both hands are in their places. */
  get touching() {
    return this.under.touching && this.over.touching;
  }

  /** Lets the arms go back to the animation, over `fadeOut`. */
  release() {
    this.under.release();
    this.over.release();
    if (this.body.playing?.move === this.move) this.body.stop();
  }
}
