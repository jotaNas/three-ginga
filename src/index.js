import { Quaternion, Vector3 } from 'three';
import { findBones, measureLeg, measureScale } from './rig.js';
import { solveTwoBone } from './ik.js';
import { ANGULAR_LIMITS, LONG, RotationInertia, limitFor, speedFor } from './inertia.js';
import { applyMove, checkMove, findFootHeight, findHeading } from './move.js';
import { BallContact } from './props.js';
import { Hold, makePalm } from './hold.js';
import { Fold } from './fold.js';
import { JOINT_RANGES, limitJoints } from './joints.js';
import { Plant, readSole } from './plant.js';
import { Floor } from './surface.js';
import { Strike } from './strike.js';
import { SelfContact } from './self.js';
import { Feet, SlideMeter } from './feet.js';
import { Weight } from './weight.js';
import { Rest } from './rest.js';
import { ContactState, measureOverlap, resolveContacts } from './contact.js';
import { writeReport } from './report.js';

export { findBones, normaliseBoneName } from './rig.js';
export { solveTwoBone } from './ik.js';
export { ANGULAR_LIMITS, SPEED_LIMITS } from './inertia.js';
export { closestSegments } from './contact.js';
export { Hold } from './hold.js';
export { Fold } from './fold.js';
export { JOINT_RANGES } from './joints.js';
export { Plant } from './plant.js';
export { PARTS } from './surface.js';
export { FOOT_PARTS } from './strike.js';
export { sampleKeys } from './move.js';
export { WEIGHT } from './weight.js';
export { Rest } from './rest.js';
export { VERSION } from './report.js';

const LIMBS = [
  ['leftUpperArm', 'leftLowerArm', 'leftHand'],
  ['rightUpperArm', 'rightLowerArm', 'rightHand'],
  ['leftUpperLeg', 'leftLowerLeg', 'leftFoot'],
  ['rightUpperLeg', 'rightLowerLeg', 'rightFoot'],
];
const DEFAULTS = { contact: true, self: true, inertia: true, strikes: 'auto', swept: true, iterations: 3, slide: 9, margin: 0.01, attack: 38, release: 9, fade: 0.075, ease: 60, ground: null, joints: false, feet: false, weight: 0 };
const LIMB_OF = { leftHand: 0, rightHand: 1, leftFoot: 2, rightFoot: 3 };
const TIPS = Object.keys(LIMB_OF);
const target = new Vector3();
const local = new Vector3();
const parentQ = new Quaternion();
const parentS = new Vector3();

/**
 * Takes a correction to where it should be, `share` of the way on each frame. A small one that turns back goes slower:
 * two bodies that push each other back and forth would tremble. `calm`: what is left of that share when nobody moves, and `slow`, in metres,
 * what is allowed on top of it.
 */
function follow(shown, wanted, last, share, small, calm, slow) {
  target.subVectors(wanted, shown);
  const far = target.length();
  if (share < 1 && far < small && target.dot(last) < 0) share *= 0.35;
  last.copy(target);
  if (far > 0) shown.addScaledVector(target, Math.min(share, share * calm + slow / far));
}

/** One character. Get it from {@link Ginga#add}. */
export class Body {
  constructor(model, options = {}) {
    this.model = model;
    this.enabled = true;
    /** @internal Whether it is shrunk to nothing on this frame, as when it appears or goes away. There is no pose to correct. */
    this.gone = false;
    model.updateWorldMatrix(true, true);
    this.bones = findBones(model, options.bones);
    /** @internal What the size is compared with, to notice that the model was scaled. */
    this.leg = measureLeg(this.bones);
    this.volume = Math.abs(this.bones.hips.matrixWorld.determinant());
    if (!(this.volume > 0 && this.leg > 0)) throw new Error('three-ginga: the scale of the model is 0, so there is nothing to measure. add() it at a size that can be seen, and shrink it afterwards');
    this.scale = options.scale ?? measureScale(this.bones);
    this.heading = findHeading(model, this.bones);
    this.footHeight = findFootHeight(model, this.bones);
    this.goals = [];
    /** @internal The blows asked for on this frame, one per limb. */
    this.blows = [null, null, null, null];
    this.strikers = [null, null, null, null];
    this.playing = null;
    this.posing = null;
    this.self = new SelfContact(this, options);
    this.contact = new ContactState(this.bones, this.scale, options.yields ?? 1, this.self);
    this.soles = { leftFoot: readSole(this, 'leftFoot'), rightFoot: readSole(this, 'rightFoot') };
    /** Set it to false while the feet have another job, such as swimming or riding. Only matters with `options.feet`. */
    this.feet = true;
    /** @internal Made when first needed. */
    this.steps = null;
    this.sway = null;
    this.slide = null;
    this.resting = null;
    /** @internal Limbs that a goal, a blow or a hold is moving on this frame, in the order of LIMBS. */
    this.busy = [false, false, false, false];
    /** @internal Made when first needed. */
    this.palms = null;
    // Every bone we may write to, with the pose the animation gave and the pose we left there.
    this.ledger = [];
    this.bones.hips.traverse((bone) => {
      if (!bone.isBone && !Object.values(this.bones).includes(bone)) return;
      const role = Object.keys(this.bones).find((k) => this.bones[k] === bone);
      let limb = -1;
      for (let o = bone; o && o !== this.bones.hips && limb < 0; o = o.parent) limb = LIMBS.findIndex(([a]) => this.bones[a] === o);
      const limit = limitFor(role ?? bone.name);
      this.ledger.push({ bone, limb, trunk: limb < 0 && limit === ANGULAR_LIMITS.core, raw: bone.quaternion.clone(), left: null, inertia: new RotationInertia(limit, speedFor(role ?? bone.name)) });
    });
    this.hips = { raw: this.bones.hips.position.clone(), left: null };
  }

  /**
   * Asks a hand or a foot to touch a point this frame. Call it on every frame in which it should hold.
   * @param {'leftHand'|'rightHand'|'leftFoot'|'rightFoot'} tip
   * @param {Vector3} point world position
   * @param {number} [weight] 0 to 1; raise and lower it over a few frames for a soft start and end
   */
  reach(tip, point, weight = 1) {
    if (!(tip in LIMB_OF)) throw new Error(`three-ginga: reach() takes ${Object.keys(LIMB_OF).join(', ')}, not "${tip}"`);
    this.goals.push([LIMB_OF[tip], point.x, point.y, point.z, weight]);
    return this;
  }

  /**
   * Says that a limb is striking on this frame: a kick, a tackle, a punch. Call it on every frame of the blow.
   * The limb and the trunk keep the speed of the animation, and everything else stays smooth.
   * With `at`, the foot or hand also arrives there at the right instant, touches the surface without going in, and goes on.
   * @param {'leftHand'|'rightHand'|'leftFoot'|'rightFoot'} tip
   * @param {{at?: import('three').Object3D|Vector3, radius?: number, time?: number, direction?: Vector3, part?: string}} [options]
   *   `at`: the centre of what is hit. `radius`: from there to its surface.
   *   `time`: seconds left until the hit; below zero, seconds since it. Keep calling for about 0.13 s after the hit.
   *   `direction`: where the blow goes, in the world; ahead when left out.
   *   `follow`: go on after the hit, as behind a ball that leaves. True for a foot. A fist stops on what it hits
   *   `part`: for a foot, `'instep'`, `'inside'`, `'outside'`, `'toe'`, `'heel'` or `'sole'`
   */
  strike(tip, options = {}) {
    if (!(tip in LIMB_OF)) throw new Error(`three-ginga: strike() takes ${TIPS.join(', ')}, not "${tip}"`);
    if (options.at && !Number.isFinite(options.time)) throw new Error('three-ginga: strike() with `at` needs `time`, the seconds left until the hit');
    this.blows[LIMB_OF[tip]] = { at: null, radius: 0, time: 0, direction: null, part: 'instep', ...options };
    return this;
  }

  /**
   * Plays a move over whatever the mixer is doing. Bones the move does not mention keep their animation.
   * @param {object} move `{ duration, tracks }`, written by hand or by `skills/three-ginga/scripts/gif_to_move.py`
   * @param {{speed?: number, mirror?: boolean, fadeIn?: number, fadeOut?: number, loop?: boolean, loose?: number}} [options]
   *   `loose`: how many times faster than usual the arms may go while it plays
   */
  play(move, options = {}) {
    this.playing = { move: checkMove(move), time: 0, speed: 1, mirror: false, fadeIn: 0.12, fadeOut: 0.25, loop: false, loose: 3, left: null, ...options };
    return this;
  }

  /** Lets go of the move being played, over its fade-out. */
  stop() {
    if (this.playing) this.playing.left ??= this.playing.fadeOut;
    return this;
  }

  /** Shows one instant of a move, on this frame only. For when the game has its own clock. */
  pose(move, time, { weight = 1, mirror = false, loose = 3 } = {}) {
    this.posing = { move: checkMove(move), time, weight, mirror, loose };
    return this;
  }

  /** @internal Returns how much the inertia should loosen. */
  _applyMove(step) {
    let loose = 1;
    const one = this.posing;
    const pose = () => {
      if (!one) return;
      applyMove(this, one.move, one.time, one.weight, one.mirror);
      loose = Math.max(loose, one.loose);
      this.posing = null;
    };
    const p = this.playing;
    // Crossed arms go over the pose of the frame. Everything else goes under it.
    const over = !!p?.over;
    if (over) pose();
    if (p) {
      const { duration } = p.move;
      const end = p.loop ? Infinity : duration / p.speed;
      const ending = Math.min(p.left ?? Infinity, end - p.time);
      const smooth = (x, over) => (over > 0 ? Math.min(1, Math.max(0, x / over)) : 1);
      const w = Math.min(smooth(p.time, p.fadeIn), smooth(ending, p.fadeOut));
      const at = p.time * p.speed;
      applyMove(this, p.move, p.loop ? at % duration : at, w * w * (3 - 2 * w), p.mirror);
      loose = Math.max(loose, 1 + (p.loose - 1) * w);
      p.time += step;
      if (p.left !== null) p.left -= step;
      if (p.time > end || (p.left !== null && p.left <= 0)) this.playing = null;
    }
    if (!over) pose();
    return loose;
  }

  /**
   * Call it when the character has fallen and is on the ground. The arms and legs that the animation left in the air go down with their own weight.
   * It needs `options.ground`. Call `release()` on what it returns when the character gets up.
   * @param {{fadeOut?: number}} [options]
   * @returns {Rest}
   */
  rest(options) {
    this.resting?.release();
    return (this.resting = new Rest(this, options));
  }

  /**
   * Metres the feet that are on the ground slid over it since the last call, in the pose being shown. Call it once per frame, after `ginga.update()`.
   * @param {number} [ground] height of the ground
   */
  footSlide(ground = 0) {
    this.model.updateWorldMatrix(true, true);
    return (this.slide ??= new SlideMeter(this)).measure(ground);
  }

  /** Call it when the character is moved on purpose (respawn, cut), so that the jump is not smoothed. */
  teleport() {
    this.steps?.reset();
    this.sway?.reset();
    this.slide = null;
    for (const e of this.ledger) e.inertia.reset();
    this.contact.reset();
    this.self.reset();
    this.legs?.reset();
    for (const s of this.strikers) s?.reset();
    for (const p of this.palms ?? []) p.known = false;
    return this;
  }

  /** @internal The two hands, for what has to be done on every frame. */
  get hands() {
    return (this.palms ??= [makePalm(this, 'leftHand'), makePalm(this, 'rightHand')]);
  }

  /** Depth in metres of the worst overlap with another body, in the pose being shown. */
  overlap(other) {
    for (const b of [this, other]) {
      if (!b._look()) return 0;
      b.model.updateWorldMatrix(true, true);
      b._fit();
    }
    return measureOverlap(this.contact, other.contact);
  }

  /**
   * Depth in metres of this character's own arms inside its own body, by the outline measured on the skin.
   * @returns {{hand: number, forearm: number, upperArm: number, arms: number}}
   */
  selfOverlap() {
    this.model.updateWorldMatrix(true, true);
    this._fit();
    return this.self.measure();
  }

  /** Depth in metres of the feet and shins inside a ball added with `ginga.addBall()`. */
  ballOverlap(ball) {
    this.model.updateWorldMatrix(true, true);
    ball.object.updateWorldMatrix(true, false);
    return (this.legs ??= new BallContact(this)).measure(ball);
  }

  /**
   * AnimationMixer does not rewrite a bone whose value did not change, so our own correction from the last frame may still be there.
   * If a bone is exactly as we left it, nobody animated it: put the animation's pose back before starting.
   * @internal
   */
  _restore() {
    for (const e of this.ledger) {
      if (e.left && e.bone.quaternion.equals(e.left)) e.bone.quaternion.copy(e.raw);
      else e.raw.copy(e.bone.quaternion);
    }
    const p = this.bones.hips.position;
    if (this.hips.left && p.equals(this.hips.left)) p.copy(this.hips.raw);
    else this.hips.raw.copy(p);
  }

  /** @internal Reads whether there is somebody to see. */
  _look() {
    this.bones.hips.updateWorldMatrix(true, false);
    this.gone = !(Math.abs(this.bones.hips.matrixWorld.determinant()) > 1e-12 * this.volume);
    return !this.gone;
  }

  /** @internal The model may be scaled at any time, itself or anything above it: what was measured in metres goes with it. */
  _fit() {
    const leg = measureLeg(this.bones);
    const r = leg / this.leg;
    if (Math.abs(r - 1) < 0.005) return;
    this.leg = leg;
    this.scale *= r;
    this.footHeight *= r;
    for (const sole of Object.values(this.soles)) sole.point.multiplyScalar(r);
    this.self.resize(r);
    this.contact.resize(r);
    this.steps?.resize(r);
  }

  /** @internal */
  _commit() {
    for (const e of this.ledger) (e.left ??= new Quaternion()).copy(e.bone.quaternion);
    (this.hips.left ??= new Vector3()).copy(this.bones.hips.position);
  }

  /** @internal */
  _applyGoals() {
    for (const [limb, x, y, z, w] of this.goals) {
      const [a, b, c] = LIMBS[limb];
      solveTwoBone(this.bones[a], this.bones[b], this.bones[c], target.set(x, y, z), w);
    }
    this.goals.length = 0;
  }

  /** @internal Whether a bone is striking, for the inertia: yes, no, or up to it to find out. */
  _strikes({ limb, trunk }, asked) {
    if (trunk ? this.blows.some(Boolean) : this.blows[limb]) return true;
    return asked ? false : undefined;
  }

  /** @internal */
  _applyBlows(ground, again = false) {
    this.blows.forEach((blow, i) => {
      // The hands go twice: what keeps the arm off its own body comes in between, and takes the fist off its mark.
      if (again && i > 1) return;
      if (blow?.at) (this.strikers[i] ??= new Strike(this, TIPS[i], LIMBS[i])).solve(blow, ground);
      else this.strikers[i]?.reset();
    });
    if (again) this.blows.fill(null);
  }

  /** @internal */
  _applyContact(attack, ground, step) {
    const { total, shown, turn, firm, calm, stir, pushed } = this.contact;
    const k = this.scale;
    // Between two things that both push it back, an arm or a body would go from one to the other for ever. What goes on changing while
    // everybody is still has no answer, and dies out. What moves slowly is still followed.
    const least = pushed ? 1 - 0.97 * calm : 1;
    const slow = stir * step;
    // What was wanted already fades by itself, so it is followed at the same pace both ways.
    follow(shown.root, total.root.clampLength(0, 0.2 * k), turn.root, attack, 0.05 * k, least, slow);
    // A hand that was stopped by another stops on that frame: easing it would let it go through first.
    total.limbs.forEach((l, i) => follow(shown.limbs[i], l.clampLength(0, 0.4 * k), turn.limbs[i], firm[i] ? 1 : attack, 0.02 * k, firm[i] ? 1 : least, slow));
    const visible = (0.002 * k) ** 2;
    if (shown.root.lengthSq() > visible) {
      const { hips } = this.bones;
      hips.parent.getWorldQuaternion(parentQ).invert();
      hips.parent.getWorldScale(parentS);
      hips.position.add(local.copy(shown.root).applyQuaternion(parentQ).divide(parentS));
      hips.updateWorldMatrix(false, true);
    }
    shown.limbs.forEach((offset, i) => {
      if (offset.lengthSq() <= visible) return;
      const [a, b, c] = LIMBS[i];
      target.setFromMatrixPosition(this.bones[c].matrixWorld).add(offset);
      if (i > 1 && ground !== null) target.y = Math.max(target.y, ground + 0.075 * k);
      solveTwoBone(this.bones[a], this.bones[b], this.bones[c], target);
    });
  }
}

/**
 * The last layer before rendering. Run it once per frame, after every AnimationMixer.
 *
 * ```js
 * const ginga = new Ginga();
 * const ana = ginga.add(gltf.scene);
 * // each frame
 * mixer.update(dt);
 * ana.reach('rightHand', ball.position, 0.8);
 * ginga.update(dt);
 * renderer.render(scene, camera);
 * ```
 */
export class Ginga {
  /**
   * @param {object} [options]
   * @param {boolean} [options.contact] keep characters out of each other
   * @param {boolean} [options.self] keep each character's arms out of its own body
   * @param {number} [options.slide] how fast a hand goes around the body when the animation takes it through, in radians per second
   * @param {boolean} [options.inertia] keep bones from jumping when the clip changes
   * @param {'auto'|'asked'} [options.strikes] which fast movements keep their speed: `'auto'` finds the punches and kicks of a recorded animation,
   *   `'asked'` only the limbs given to `body.strike()`. Use `'asked'` when the poses are made by code
   * @param {boolean} [options.swept] follow the arms from one frame to the next, so that two hands never change sides between them, whatever the frame rate
   * @param {number} [options.iterations] contact rounds per frame
   * @param {number} [options.margin] metres of air left between two adults; follows the size of the characters
   * @param {number} [options.attack] how fast a correction comes in, per second
   * @param {number} [options.release] how fast it goes away, per second
   * @param {number} [options.fade] seconds an inertia offset takes to shrink to about a third
   * @param {number} [options.ease] how fast the correction of a hand may speed up or stop, in metres per second squared; 0 turns it off
   * @param {boolean|Object<string, number>} [options.joints] stop elbows, knees, hips, shoulders, trunk and ankles where a person stops; or your own degrees, see `JOINT_RANGES`
   * @param {number|null} [options.ground] height the feet are not pushed below, or null
   * @param {boolean} [options.feet] keep a foot that is on the ground where it landed. Needs `ground`
   * @param {number|boolean} [options.weight] 0 to 1: how much the trunk, the arms and the head swing with their own weight
   */
  constructor(options = {}) {
    if (!Quaternion.prototype.invert) throw new Error('three-ginga: this version of three.js is too old. It needs 0.137 or later');
    this.options = { ...DEFAULTS, ...options };
    if (this.options.feet && this.options.ground === null) throw new Error('three-ginga: `feet` needs `ground`, the height of the floor');
    /** @type {Body[]} */
    this.bodies = [];
    /** @type {{object: import('three').Object3D, radius: number}[]} */
    this.balls = [];
    /** @type {Hold[]} */
    this.holds = [];
    /** @type {Plant[]} */
    this.plants = [];
    this.floor = new Floor(() => this.options.ground);
    /** @internal Limbs that would have gone through somebody, and the side each one came from. */
    this.stops = [];
    /** Capsule pairs that were overlapping before the last correction. */
    this.contacts = 0;
    /** @internal Seconds between two updates, on average. */
    this.pace = 0;
  }

  /**
   * @param {import('three').Object3D} model a rigged humanoid, already in the scene. It may be scaled later
   * @param {{bones?: Object<string, import('three').Object3D|string>, scale?: number, yields?: number, hands?: boolean}} [options]
   *   `yields`: how much this character gives way. 1 is an even share, close to 0 makes everybody else go around it
   */
  add(model, options) {
    const body = new Body(model, options);
    this.bodies.push(body);
    return body;
  }

  /**
   * A ball the feet and shins must stay out of. The leg gives way: moving the ball is the job of the game or of a physics engine.
   * @param {import('three').Object3D} object its centre is the centre of the ball
   * @param {number} radius metres, in the world
   */
  addBall(object, radius) {
    const ball = { object, radius };
    this.balls.push(ball);
    return ball;
  }

  removeBall(ball) {
    const i = this.balls.indexOf(ball);
    if (i >= 0) this.balls.splice(i, 1);
  }

  /**
   * Joins a hand of one character to a hand of another: a handshake, a clap, hand in hand, helping somebody up.
   * The palms turn to each other and meet on the skin, both arms bend for it, and the contact stops pushing those two arms apart.
   * Call it once. It lasts until `release()`, and lets go by itself while the arms are too far.
   * @param {Body} a
   * @param {'leftHand'|'rightHand'} tipA
   * @param {Body} b
   * @param {'leftHand'|'rightHand'} tipB
   * @param {{at?: Vector3|(() => Vector3), near?: number, grip?: number, wrist?: number, fadeIn?: number, fadeOut?: number}} [options]
   *   `at`: where to meet, in the world; halfway between the two hands when left out.
   *   `near`: hold only while the animation brings the palms closer than this, in metres
   *   `lace`: fingers between fingers, for a left hand and a right one
   * @returns {Hold}
   */
  hold(a, tipA, b, tipB, options) {
    if (a === b) throw new Error('three-ginga: hold() joins the hands of two characters');
    const hold = new Hold([makePalm(a, tipA), makePalm(b, tipB)], null, options);
    this.holds.push(hold);
    return hold;
  }

  /**
   * A handshake. The hands lock between thumb and index finger, cross on the diagonal, the fingers go around to the back of the other hand,
   * one after the other, and the thumb closes at the end. Then they shake, from the elbow.
   * @param {Body} a
   * @param {Body} b
   * @param {{hand?: 'left'|'right', pumps?: number, grip?: number, at?: Vector3|(() => Vector3), near?: number, wrist?: number, fadeIn?: number, fadeOut?: number}} [options]
   *   `pumps`: how many times it goes up and down. The rest is as in `hold()`
   * @returns {Hold}
   */
  shake(a, b, { hand = 'right', ...options } = {}) {
    return this.hold(a, `${hand}Hand`, b, `${hand}Hand`, { grip: 1, pumps: 2, fadeIn: 0.45, fadeOut: 0.35, ...options, clasp: true });
  }

  /**
   * Rests a palm on something and keeps it there: an object, the ground, or a body. The palm lands on the surface and follows it.
   * @param {Body} body
   * @param {'leftHand'|'rightHand'} tip
   * @param {import('three').Object3D|Vector3|'ground'|string|{body: Body, part: string}} object
   *   something round, with `radius`: an object, a bone or a Vector3, read on every frame.
   *   `'ground'`: the palm lies flat on `options.ground`, while the animation has it within `near`.
   *   A part of the character's own body: `'head'`, `'body'`, `'leftUpperArm'`, `'rightKnee'`… or, with `{ body, part }`, of somebody else's
   * @param {{radius?: number, side?: Vector3, grip?: number, wrist?: number, fadeIn?: number, fadeOut?: number}} [options]
   *   `side`: world direction from the centre to where the hand lands; towards the shoulder when left out
   * @returns {Hold}
   */
  touch(body, tip, object, options) {
    const hold = new Hold([makePalm(body, tip)], object === 'ground' ? { ground: () => options?.height ?? this.options.ground } : object, options);
    this.holds.push(hold);
    return hold;
  }

  /**
   * Crosses the arms, on any body: one over, with the hand on the other arm, and one under, with the hand tucked by the ribs.
   * It moves the arms by itself, with `body.play()`, so nothing has to be animated.
   * @param {Body} body
   * @param {{top?: 'left'|'right', fadeIn?: number, fadeOut?: number, clothes?: import('three').Mesh|import('three').Mesh[], padding?: number}} [options]
   *   `top`: the arm that goes over. People are divided almost by half
   * @returns {Fold}
   */
  crossArms(body, options) {
    return new Fold(this, body, options);
  }

  /**
   * Keeps the sole of a foot on one spot, whatever the hips do: a foot against a wall, on a ball, on a step.
   * @param {Body} body
   * @param {'leftFoot'|'rightFoot'} tip
   * @param {{at?: Vector3, normal?: Vector3, toes?: Vector3, on?: import('three').Object3D, fadeIn?: number, fadeOut?: number}} [options]
   *   `at`: world position of the middle of the sole. `normal`: where the surface looks. `toes`: where the toes point.
   *   What is left out comes from where the foot is now. `on`: an object to move with
   * @returns {Plant}
   */
  plant(body, tip, options) {
    const plant = new Plant(body, tip, options);
    this.plants.push(plant);
    return plant;
  }

  remove(body) {
    this.plants = this.plants.filter((p) => p.body !== body);
    this.holds = this.holds.filter((h) => !h.has(body));
    const i = this.bodies.indexOf(body);
    if (i >= 0) this.bodies.splice(i, 1);
  }

  /**
   * What somebody else needs to see the same problem: versions, options, frame rate, and the height and the scale of each character.
   * For an issue: `console.log(ginga.report())`.
   * @returns {string}
   */
  report() {
    return writeReport(this, DEFAULTS);
  }

  update(dt) {
    const o = this.options;
    const active = [];
    const step = Math.min(Math.max(dt, 0), 1 / 10);
    if (dt > 0) this.pace += (dt - this.pace) * (this.pace ? 0.05 : 1);
    for (const b of this.bodies) {
      if (!b._look() || !b.enabled) {
        if (b.gone) b.teleport();
        b.goals.length = 0;
        b.blows.fill(null);
        continue;
      }
      active.push(b);
      b._restore();
      let loose = 1;
      if (b.playing || b.posing) {
        b.model.updateWorldMatrix(true, true);
        loose = b._applyMove(step);
      }
      if (o.inertia && step > 0) {
        const fade = Math.exp(-step / o.fade);
        // With few frames, a limb that was moving is let through as one: a joint that stays behind takes the hand somewhere else.
        const moving = [false, false, false, false, false];
        if (step > LONG) for (const e of b.ledger) if (e.inertia.moving) moving[e.limb + 1] = true;
        for (const e of b.ledger) e.inertia.apply(e.bone.quaternion, step, fade, loose, b._strikes(e, o.strikes === 'asked') ?? (moving[e.limb + 1] || undefined));
      }
      b.model.updateWorldMatrix(true, true);
      b._fit();
      b.busy = [0, 1, 2, 3].map((l) => !!b.blows[l] || b.goals.some(([limb, , , , w]) => limb === l && w > 0.02));
      if (o.weight) {
        for (const h of this.holds) for (const p of h.palms) if (p.body === b && h.phase > 0) b.busy[p.limb] = true;
        (b.sway ??= new Weight(b)).solve(step, Math.min(1, +o.weight), b.busy.map((x) => x || !!b.resting));
      } else b.sway?.reset();
      if (o.joints) limitJoints(b, o.joints === true ? JOINT_RANGES : { ...JOINT_RANGES, ...o.joints }, o.ground);
      b._applyGoals();
      b._applyBlows(o.ground);
      if (o.ease) for (const p of b.hands) p.mark();
    }
    this.contacts = 0;
    for (const b of this.bodies) b.contact.held.fill(null);
    for (const h of this.holds) {
      if (!h.active) continue;
      const [p, q] = h.palms;
      p.body.contact.held[p.limb] = q.body.contact;
      q.body.contact.held[q.limb] = p.body.contact;
    }
    if (o.contact) {
      this.contacts = resolveContacts(active.map((b) => b.contact), o, step, this.stops);
      const attack = 1 - Math.exp(-step * o.attack);
      for (const b of active) b._applyContact(attack, o.ground, step);
    } else {
      for (const { contact } of active) {
        contact.read(true);
        contact.watch(step);
      }
    }
    if (this.balls.length) {
      for (const ball of this.balls) ball.object.updateWorldMatrix(true, false);
      for (const b of active) (b.legs ??= new BallContact(b)).solve(step, this.balls, o.ground);
    }
    if (o.ground !== null) {
      for (const b of active) {
        if (b.resting && !b.resting.solve(step, o.ground)) b.resting = null;
        if (!o.feet) continue;
        const legs = b.busy.map((x, i) => x || !b.feet || !!b.resting || this.plants.some((p) => p.body === b && p.foot === b.bones[LIMBS[i][2]]));
        (b.steps ??= new Feet(b)).solve(step, o.ground, legs);
      }
    }
    // After the contact, which may have moved the bodies.
    if (this.plants.length) this.plants = this.plants.filter((p) => p.solve(step));
    const solveHolds = (own) => {
      // A hand serves one hold at a time: the ones already on come first.
      // A palm on the other arm goes last, when that arm is already in its place.
      const done = new Set();
      for (const h of this.holds.filter((x) => x.own === own).sort((x, y) => (y.phase > 0) - (x.phase > 0) || x.onArm - y.onArm)) if (!h.solve(step, busy, o.self)) done.add(h);
      if (done.size) this.holds = this.holds.filter((h) => !done.has(h));
    };
    const busy = new Set();
    if (this.holds.length) solveHolds(false);
    // Last, so that nothing after it can put an arm back inside.
    if (o.self) for (const b of active) b.self.solve(step, 10, o.slide, b.contact.calm, b.contact.stir);
    else for (const b of active) b.self.reset();
    // A palm on the body itself. The self-contact would take it off again.
    if (this.holds.some((h) => h.own)) solveHolds(true);
    if (o.ease) for (const b of active) for (const p of b.hands) p.settle(step, o.ease, o.self, busy.has(p.hand), b.contact.firm[p.limb]);
    if (o.ground !== null) {
      for (const b of active) for (const p of b.hands) p.above(this.floor, step);
    }
    for (const b of active) b._applyBlows(o.ground, true);
    for (const h of this.holds) h.measure(step, o.self);
    for (const b of this.bodies) if (!active.includes(b)) b.contact.reset();
    for (const b of active) {
      b._commit();
      if (o.contact) b.contact.keep();
    }
  }
}
