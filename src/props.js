import { Matrix4, Vector3 } from 'three';
import { solveTwoBone } from './ik.js';
import { skinByBone } from './self.js';

const SAMPLES = 72;
const p = new Vector3();
const c = new Vector3();
const push = new Vector3();
const target = new Vector3();
const middle = new Vector3();

/** Picks points of the skin far from each other, so that a few of them stand for the whole foot. */
function spread(points, count) {
  const total = points.length / 3;
  if (total <= count) return points;
  const chosen = [0];
  const near = new Float32Array(total).fill(Infinity);
  while (chosen.length < count) {
    const last = chosen.at(-1) * 3;
    let best = 0;
    for (let i = 0; i < total; i++) {
      const d = (points[i * 3] - points[last]) ** 2 + (points[i * 3 + 1] - points[last + 1]) ** 2 + (points[i * 3 + 2] - points[last + 2]) ** 2;
      if (d < near[i]) near[i] = d;
      if (near[i] > near[best]) best = i;
    }
    chosen.push(best);
  }
  return chosen.flatMap((i) => points.slice(i * 3, i * 3 + 3));
}

/** A few points of the skin of a foot or hand, toes and fingers included, in the space of its bone. */
export function skinPoints(body, end, foot, skin = skinByBone(body.model)) {
  const own = [];
  end.traverse((b) => {
    const points = skin.get(b);
    if (!points) return;
    const m = new Matrix4();
    for (let o = b; o !== end; o = o.parent) m.premultiply(new Matrix4().compose(o.position, o.quaternion, o.scale));
    for (let i = 0; i < points.length; i += 3) own.push(...p.fromArray(points, i).applyMatrix4(m).toArray());
  });
  if (own.length < 30) {
    // No skin to measure: a sole of an adult, in world axes, brought to the space of the foot. A hand is a line of the length of the forearm's end.
    const at = new Vector3().setFromMatrixPosition(end.matrixWorld);
    const inverse = end.matrixWorld.clone().invert();
    if (foot) for (const x of [-0.035, 0.035]) for (const y of [-0.07, 0]) for (const z of [-0.05, 0.02, 0.09, 0.16]) own.push(...p.set(x, y, z).applyQuaternion(body.heading).multiplyScalar(body.scale).add(at).applyMatrix4(inverse).toArray());
    else for (const t of [0, 0.15, 0.3]) own.push(...end.position.clone().multiplyScalar(t).toArray());
  }
  return spread(own, SAMPLES);
}

/** Keeps the feet and shins of one character out of balls. The leg gives way, the ball does not move. */
export class BallContact {
  constructor(body) {
    const { bones, model } = body;
    const skin = skinByBone(model);
    this.body = body;
    this.hips = bones.hips;
    this.legs = ['left', 'right'].map((side) => {
      const foot = bones[`${side}Foot`];
      const shin = bones[`${side}LowerLeg`];
      return { upper: bones[`${side}UpperLeg`], lower: shin, foot, parts: [[foot, skinPoints(body, foot, true, skin)], [shin, spread(skin.get(shin) ?? [], SAMPLES >> 1)]], carry: new Vector3() };
    });
  }

  reset() {
    for (const leg of this.legs) leg.carry.set(0, 0, 0);
  }

  /** Deepest skin point of a leg inside the ball. Leaves the way out in `push`. */
  deepest(leg, centre, radius) {
    let worst = 0;
    middle.set(0, 0, 0);
    for (const [bone, points] of leg.parts) {
      const m = bone.matrixWorld;
      for (let i = 0; i < points.length; i += 3) {
        p.fromArray(points, i).applyMatrix4(m).sub(centre);
        const depth = radius - p.length();
        if (depth <= 0) continue;
        middle.add(p);
        if (depth > worst) {
          worst = depth;
          push.copy(p);
        }
      }
    }
    // Deep inside, the nearest side can be the wrong one: go to the side where most of the foot is.
    if (worst > radius * 0.45 && middle.lengthSq() > 1e-10) push.copy(middle);
    push.normalize();
    return worst;
  }

  measure(ball) {
    c.setFromMatrixPosition(ball.object.matrixWorld);
    return Math.max(...this.legs.map((leg) => this.deepest(leg, c, ball.radius)));
  }

  solve(dt, balls, ground = null) {
    const keep = Math.exp(-dt * 14);
    for (const leg of this.legs) {
      leg.carry.multiplyScalar(keep);
      if (leg.carry.lengthSq() < 1e-8) leg.carry.set(0, 0, 0);
      const start = target.setFromMatrixPosition(leg.foot.matrixWorld).clone();
      let near = false;
      for (const ball of balls) if (c.setFromMatrixPosition(ball.object.matrixWorld).distanceTo(start) < ball.radius + 0.6 * this.body.scale) near = true;
      if (!near && leg.carry.lengthSq() === 0) continue;
      if (leg.carry.lengthSq() > 0) solveTwoBone(leg.upper, leg.lower, leg.foot, target.copy(start).add(leg.carry));
      for (let round = 0; near && round < 8; round++) {
        let any = false;
        for (const ball of balls) {
          c.setFromMatrixPosition(ball.object.matrixWorld);
          const depth = this.deepest(leg, c, ball.radius);
          if (depth < 0.0015 * this.body.scale) continue;
          any = true;
          target.setFromMatrixPosition(leg.foot.matrixWorld).addScaledVector(push, depth * 1.05);
          if (ground !== null) {
            // The floor closes the way down: what is lost there goes to the sides.
            const low = p.setFromMatrixPosition(leg.foot.matrixWorld).y;
            if (push.y < 0 && low + push.y * depth < ground + 0.06 * this.body.scale) target.y = low;
          }
          solveTwoBone(leg.upper, leg.lower, leg.foot, target);
        }
        if (!any) break;
      }
      leg.carry.setFromMatrixPosition(leg.foot.matrixWorld).sub(start);
    }
  }
}
