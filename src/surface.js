import { Vector3 } from 'three';

const UP = new Vector3(0, 1, 0);
const v = new Vector3();
const w = new Vector3();
const a = new Vector3();
const b = new Vector3();
const spot = { height: 0, distance: 0, angle: 0 };
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Radius of the parts that are close to a cylinder, in metres of an adult. */
const LIMBS = { UpperArm: 0.05, LowerArm: 0.038, LowerLeg: 0.052 };
const ENDS = { UpperArm: 'LowerArm', LowerArm: 'Hand', LowerLeg: 'Foot' };
export const PARTS = ['head', 'body', ...['left', 'right'].flatMap((s) => ['UpperArm', 'LowerArm', 'Thigh', 'Knee', 'LowerLeg'].map((p) => s + p))];

/**
 * What a palm can rest on. `find` leaves the closest place of the surface to the palm in `point` and where the surface looks in `normal`,
 * and returns false when there is nothing there to touch. `inside` tells whether a point is under the surface.
 */

/** Something round: a head, a ball, a handle. */
export class Round {
  constructor(object, options) {
    this.object = object;
    this.options = options;
  }

  centre(out) {
    if (this.object.isVector3) return out.copy(this.object);
    this.object.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(this.object.matrixWorld);
  }

  find(palm, point, normal) {
    const { side, radius } = this.options;
    this.centre(point);
    if (side) normal.copy(side);
    else normal.subVectors(palm.shoulder, point);
    if (normal.lengthSq() < 1e-12) normal.copy(UP);
    point.addScaledVector(normal.normalize(), radius);
    return true;
  }

  inside(p, thick) {
    return this.centre(w).distanceTo(p) < this.options.radius + thick;
  }
}

/** The floor. The palm lies flat on it, right under where the animation has it. */
export class Floor {
  /** @param {() => number|null|((x: number, z: number) => number)} height */
  constructor(height) {
    this.height = height;
  }

  at(p) {
    const h = this.height();
    return typeof h === 'function' ? h(p.x, p.z) : (h ?? 0);
  }

  find(palm, point, normal) {
    const h = this.at(palm.point);
    point.set(palm.point.x, h, palm.point.z);
    // Too far to the side for the arm: the hand comes closer to the shoulder instead of staying in the air.
    v.subVectors(point, palm.shoulder).setY(0);
    const drop = palm.shoulder.y - h;
    const wide = Math.sqrt(Math.max(0, (palm.length * 0.995) ** 2 - drop * drop));
    if (v.length() > wide) point.copy(palm.shoulder).add(v.setLength(wide)).setY(h);
    normal.copy(UP);
    // A hand that lies on its back stays as it is.
    return !palm.normal || palm.out.y < 0.35;
  }

  inside(p, thick) {
    return p.y < this.at(p) + thick;
  }
}

/** A part of a body, the character's own or somebody else's, by the outline measured on the skin. */
export class Part {
  constructor(body, part, options) {
    if (!PARTS.includes(part)) throw new Error(`three-ginga: touch() knows these parts of a body: ${PARTS.join(', ')}. Not "${part}"`);
    this.body = body;
    this.part = part;
    this.options = options;
    this.pad = null;
    this.fresh = true;
    const { bones, self } = body;
    const [, side, name] = /^(left|right)?(.+)$/.exec(part);
    const thighs = [bones.leftUpperLeg, bones.rightUpperLeg];
    this.from = this.to = null;
    this.outlines = [];
    if (LIMBS[name]) {
      this.from = bones[part];
      this.to = bones[side + ENDS[name]];
      this.usual = LIMBS[name];
    } else if (name === 'Knee') {
      this.from = this.to = bones[`${side}LowerLeg`];
      this.usual = 0.062;
    } else if (name === 'Thigh') this.outlines = self.outlines.filter((o) => o.bone === bones[`${side}UpperLeg`]);
    else if (name === 'head') this.outlines = self.outlines.filter((o) => o.bone === bones.head);
    else this.outlines = self.outlines.filter((o) => o.bone !== bones.head && !thighs.includes(o.bone));
  }

  /** From the bone to the skin, in the parts that are close to a cylinder. */
  get radius() {
    return this.usual * this.body.scale;
  }

  /** Metres of clothing over the skin: a fixed padding, or how far the cloth is at this very place. */
  clothing(centre, normal, radius) {
    const { clothes, padding } = this.options;
    if (!clothes) return padding;
    if (!this.fresh) return this.pad;
    this.fresh = false;
    const k = this.body.scale;
    let far = radius + padding;
    for (const mesh of Array.isArray(clothes) ? clothes : [clothes]) {
      const { position } = mesh.geometry.attributes;
      mesh.updateWorldMatrix(true, false);
      const skinned = mesh.isSkinnedMesh && mesh.applyBoneTransform;
      const step = Math.max(1, Math.floor(position.count / 2000));
      for (let i = 0; i < position.count; i += step) {
        a.fromBufferAttribute(position, i);
        if (skinned) mesh.applyBoneTransform(i, a);
        a.applyMatrix4(mesh.matrixWorld).sub(centre);
        const out = a.dot(normal);
        if (out > far && out < radius + 0.2 * k && a.lengthSq() - out * out < (0.05 * k) ** 2) far = out;
      }
    }
    // Cloth flutters. The hand goes with it, without shaking.
    this.pad = this.pad === null ? far - radius : this.pad + (far - radius - this.pad) * 0.25;
    return this.pad;
  }

  find(palm, point, normal) {
    if (this.from) {
      a.setFromMatrixPosition(this.from.matrixWorld);
      const { along } = this.options;
      if (this.to !== this.from) {
        b.setFromMatrixPosition(this.to.matrixWorld).sub(a);
        const t = along ?? clamp(v.subVectors(palm.point, a).dot(b) / (b.lengthSq() || 1), 0.15, 0.95);
        a.addScaledVector(b, t);
      }
      const { side } = this.options;
      normal.subVectors(palm.point, a);
      if (side) normal.copy(side);
      else if (/Arm/.test(this.part) && palm.body === this.body) {
        // From the front, as arms are crossed: the closest side of the other arm may be the one against the ribs.
        const { model, heading } = this.body;
        normal.normalize().add(w.set(0, 0, 1).applyQuaternion(heading).transformDirection(model.matrixWorld));
      }
      if (this.to !== this.from) normal.addScaledVector(b, -normal.dot(b) / (b.lengthSq() || 1));
      if (normal.lengthSq() < 1e-12) normal.copy(UP);
      const centre = point.copy(a).clone();
      point.addScaledVector(normal.normalize(), this.radius + this.clothing(centre, normal, this.radius));
      return true;
    }
    // The trunk is made of outlines that go into each other. The skin is the outermost one, so where one ends inside another, the other takes over.
    // With `at`, the place of the skin closest to there. Without it, the closest to the palm.
    const { at } = this.options;
    b.copy(at ? (typeof at === 'function' ? at() : at) : palm.point);
    let best = null;
    for (let round = 0; round < 4; round++) {
      const last = best;
      let least = Infinity;
      for (const o of this.outlines) {
        if (round === 0) o.refresh();
        o.locate(b, spot);
        const h = clamp(spot.height, o.low, o.high);
        const far = (Math.abs(spot.height - h) * 3 + spot.distance - o.at(h, spot.angle)) * o.scale;
        if (far < least) {
          least = far;
          best = o;
        }
      }
      if (!best) return false;
      if (round > 0 && (best === last || least > -0.004 * this.body.scale)) {
        best = last;
        break;
      }
      this.onto(best, b, point, normal);
      b.copy(point);
    }
    this.bridge(best, point, normal);
    return true;
  }

  /** A hand is wider than a waist is narrow: it rests on the edges of a hollow, not at the bottom. */
  bridge(o, point, normal) {
    const k = this.body.scale;
    v.copy(o.axis).transformDirection(o.bone.matrixWorld);
    for (let round = 0; round < 2; round++) {
      let grow = 0;
      for (const h of [-0.035, 0, 0.035]) {
        w.copy(point).addScaledVector(v, h * k);
        for (const other of this.outlines) grow = Math.max(grow, this.body.self.depthIn(other, w, 0));
      }
      if (grow < 1e-4) return;
      point.addScaledVector(normal, grow);
    }
  }

  /** The place of one outline closest to `from`. */
  onto(o, from, point, normal) {
    o.locate(from, spot);
    const { angle } = spot;
    const size = o.high - o.low;
    const h = clamp(spot.height, o.low + size * 0.06, o.high - size * 0.1);
    const radius = o.at(h, angle);
    o.outward(angle, normal);
    // The outline is not a circle: where it grows, the skin leans the other way.
    const lean = clamp((o.at(h, angle + 0.35) - o.at(h, angle - 0.35)) / 0.7 / (radius || 1), -0.8, 0.8);
    const centre = o.axis.clone().multiplyScalar(h).applyMatrix4(o.bone.matrixWorld);
    point.copy(centre).addScaledVector(normal, radius * o.scale + this.clothing(centre, normal, radius * o.scale));
    normal.addScaledVector(o.outward(angle + Math.PI / 2, v), -lean).normalize();
  }

  inside(p, thick) {
    const pad = this.pad ?? this.options.padding;
    if (this.from) {
      a.setFromMatrixPosition(this.from.matrixWorld);
      b.setFromMatrixPosition(this.to.matrixWorld).sub(a);
      const t = clamp(v.subVectors(p, a).dot(b) / (b.lengthSq() || 1), 0, 1);
      return a.addScaledVector(b, t).distanceTo(p) < this.radius + pad + thick;
    }
    return this.outlines.some((o) => {
      o.locate(p, spot);
      return spot.height > o.low && spot.height < o.high && spot.distance * o.scale < o.at(spot.height, spot.angle) * o.scale + pad + thick * 0.7;
    });
  }
}
