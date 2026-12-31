import type { Mesh, Object3D, Vector3 } from 'three';

export type Tip = 'leftHand' | 'rightHand' | 'leftFoot' | 'rightFoot';
export type Side = 'left' | 'right';
export type BoneRole = 'hips' | 'chest' | 'neck' | 'head' | `${Side}${'UpperArm' | 'LowerArm' | 'Hand' | 'Finger' | 'UpperLeg' | 'LowerLeg' | 'Foot'}`;

export interface JointRanges {
  elbow: number;
  knee: number;
  hipForward: number;
  hipBack: number;
  hipOut: number;
  hipIn: number;
  shoulderBack: number;
  shoulderAcross: number;
  trunkTwist: number;
  ankleUp: number;
  anklePoint: number;
}
/** Degrees each joint goes, in healthy people. */
export const JOINT_RANGES: JointRanges;
export interface GingaOptions {
  /** Stop each joint where a person stops. `true`, or your own degrees. Default false. */
  joints?: boolean | Partial<JointRanges>;
  /** Keep characters out of each other. Default true. */
  contact?: boolean;
  /** Keep each character's arms out of its own body. Default true. */
  self?: boolean;
  /** How fast a hand goes around the body when the animation takes it through, in radians per second. Default 9. */
  slide?: number;
  /** Keep bones from jumping when the clip changes. Default true. */
  inertia?: boolean;
  /**
   * Which fast movements keep their speed. `'auto'` finds the punches and kicks of a recorded animation.
   * `'asked'`: only the limbs given to `body.strike()`. Use it when the poses are made by code. Default 'auto'.
   */
  strikes?: 'auto' | 'asked';
  /**
   * Follow the arms from the last frame shown to this one, so that two hands never change sides between them, whatever the frame rate.
   * Default true.
   */
  swept?: boolean;
  /** Contact rounds per frame. Default 3. */
  iterations?: number;
  /** Metres of air left between two adults. Follows the size of the characters. Default 0.01. */
  margin?: number;
  /** How fast a correction comes in, per second. Default 38. */
  attack?: number;
  /** How fast it goes away, per second. Default 9. */
  release?: number;
  /** Seconds an inertia offset takes to shrink to about a third. Default 0.075. */
  fade?: number;
  /** How fast the correction of a hand may speed up or stop, in metres per second squared. 0 turns it off. Default 60. */
  ease?: number;
  /** Height of a flat ground. Feet are not pushed below it and hands never go under it. Default null: no ground. */
  ground?: number | null;
  /** Keep a foot that is on the ground where it landed, and fit the stride to the speed. Needs `ground`. Default false. */
  feet?: boolean;
  /** 0 to 1: how much the trunk, the arms and the head swing with their own weight. Default 0. */
  weight?: number | boolean;
}

export interface BodyOptions {
  /** Bones the names cannot tell: a bone, or its exact name. */
  bones?: Partial<Record<BoneRole, Object3D | string>>;
  /** Size relative to a 1.75 m adult. Measured from the skeleton when left out. The model may be scaled later: it is measured again. */
  scale?: number;
  /** How much this character gives way. 1 is an even share, close to 0 makes everybody else go around it. */
  yields?: number;
  /** Also keep the two hands of this character apart. Default false: they may join. */
  hands?: boolean;
}

/** [out, up, forward]. Out is away from the middle, on the side of the limb; for `chest` and `head`, the character's left. */
export type Direction = [number, number, number];
export type AimTrack = 'chest' | 'head' | `${Side}${'UpperArm' | 'LowerArm' | 'Hand' | 'UpperLeg' | 'LowerLeg'}`;
export interface Move {
  /** Seconds. */
  duration: number;
  tracks: { [K in AimTrack]?: [time: number, direction: Direction][] } & {
    /** Degrees the whole body turns, positive to its left. */
    turn?: [time: number, degrees: number][];
    /** Degrees the shoulders turn over the hips, positive to the left. */
    twist?: [time: number, degrees: number][];
    /** Metres the lowest foot is off the floor, for a 1.75 m adult. With it, the hips go up and down by themselves. */
    air?: [time: number, metres: number][];
    /** Metres the hips go up, for a 1.75 m adult. Leave it out when there is `air`. */
    lift?: [time: number, metres: number][];
  };
}
export interface PlayOptions {
  speed?: number;
  mirror?: boolean;
  fadeIn?: number;
  fadeOut?: number;
  loop?: boolean;
  /** How many times faster than usual the arms may go while it plays. Default 3. */
  loose?: number;
}

export interface Ball {
  object: Object3D;
  /** Metres, in the world. */
  radius: number;
}

export class Body {
  readonly model: Object3D;
  readonly bones: Record<BoneRole, Object3D>;
  /** Size relative to a 1.75 m adult, now. */
  readonly scale: number;
  enabled: boolean;
  /** Asks a hand or a foot to touch a world point this frame. */
  reach(tip: Tip, point: Vector3, weight?: number): this;
  /** Says that a limb is striking on this frame. With `at`, it also touches there at the right instant. */
  strike(tip: Tip, options?: StrikeOptions): this;
  /** Plays a move over whatever the mixer is doing. */
  play(move: Move, options?: PlayOptions): this;
  /** Lets go of the move being played, over its fade-out. */
  stop(): this;
  /** Shows one instant of a move, on this frame only. */
  pose(move: Move, time: number, options?: { weight?: number; mirror?: boolean; loose?: number }): this;
  /** Call it when the character is moved on purpose, so that the jump is not smoothed. */
  teleport(): this;
  /** Depth in metres of the worst overlap with another body. */
  overlap(other: Body): number;
  /** Depth in metres of this character's arms inside its own body. */
  selfOverlap(): { hand: number; forearm: number; upperArm: number; arms: number };
  /** Depth in metres of the feet and shins inside a ball. */
  ballOverlap(ball: Ball): number;
  /** False while the feet have another job, such as swimming or riding. Only matters with `options.feet`. Default true. */
  feet: boolean;
  /** Metres the feet on the ground slid since the last call. Once per frame, after `ginga.update()`. */
  footSlide(ground?: number): number;
  /** Call it when the character has fallen: the arms and legs left in the air go down with their own weight. Needs `options.ground`. */
  rest(options?: { fadeOut?: number }): Rest;
}

/** Somebody who is on the ground after a fall. */
export class Rest {
  /** 0 to 1: how much of it is being shown. */
  readonly weight: number;
  /** Gets up: the pose of the animation comes back, over `fadeOut`, 0.25 s by default. */
  release(): void;
}
/** By part: swings per second, damping (1 does not swing back) and how much it keeps up with the speed of the animation. Change it before `add()`. */
export const WEIGHT: Record<'chest' | 'neck' | 'head' | 'UpperArm' | 'LowerArm' | 'Hand', [swings: number, damping: number, keeps: number]>;

export type FootPart = 'instep' | 'inside' | 'outside' | 'toe' | 'heel' | 'sole';
export const FOOT_PARTS: Record<FootPart, [number, number, number]>;
export interface StrikeOptions {
  /** The centre of what is hit. Needs `time`. */
  at?: Object3D | Vector3;
  /** Metres from there to its surface. Default 0. */
  radius?: number;
  /** Seconds left until the hit; below zero, seconds since it. */
  time?: number;
  /** Where the blow goes, in the world. Default: ahead. */
  direction?: Vector3;
  /** Which bit of the foot meets it. Default 'instep'. */
  part?: FootPart;
  /** Go on after the hit. Default: true for a foot, false for a hand. */
  follow?: boolean;
}

export interface TouchOptions {
  /** Fingers, from 0 (open) to 1 (closed). Each finger stops where it meets the other hand or the object. Default 0. */
  grip?: number;
  /** Most radians between the forearm and the hand. Default 0.8, about 45 degrees. A hand flat on the ground ignores it. */
  bend?: number;
  /** Radians the wrist may turn to show the palm. Default 1.2. */
  wrist?: number;
  /** Seconds to arrive. Default 0.2. */
  fadeIn?: number;
  /** Seconds to let go. Default 0.25. */
  fadeOut?: number;
  /** Metres from the centre of the object to its surface. Only for `touch()`. Default 0. */
  radius?: number;
  /** World direction from the centre of the object to where the palm lands. Only for `touch()`. Default: towards the shoulder. */
  side?: Vector3 | null;
  /** Hold only while the palm is closer than this, in metres. Default 0.15 for `'ground'`, always for the rest. */
  near?: number | null;
  /** Height of the ground, for `'ground'`: a number, or a function of x and z. Default: `options.ground`. */
  height?: number | ((x: number, z: number) => number);
  /** Metres of clothing over the skin. Only for a part of a body. Default 0. */
  padding?: number;
  /** The meshes worn over that part. The palm lands on the cloth as it is on this frame. */
  clothes?: Mesh | Mesh[] | null;
  /** Where along the limb, from 0 to 1. Default: the closest place to the palm. */
  along?: number | null;
}
export type BodyPart = 'head' | 'body' | `${Side}${'UpperArm' | 'LowerArm' | 'Thigh' | 'Knee' | 'LowerLeg'}`;
export const PARTS: BodyPart[];
export interface PlantOptions {
  /** World position of the middle of the sole. Default: where it is now. */
  at?: Vector3 | null;
  /** Where the surface looks. Default: away from the sole as it is now. */
  normal?: Vector3 | null;
  /** Where the toes point. Default: as they are now. */
  toes?: Vector3 | null;
  /** An object to move with. */
  on?: Object3D | null;
  /** Seconds to arrive. Default 0.15. */
  fadeIn?: number;
  /** Seconds to let go. Default 0.2. */
  fadeOut?: number;
}
/** A foot that stays where it was put. */
export class Plant {
  readonly weight: number;
  /** Metres between the sole and its place. */
  readonly distance: number;
  readonly reachable: boolean;
  release(): void;
}
export interface HoldOptions extends Pick<TouchOptions, 'grip' | 'wrist' | 'bend' | 'fadeIn' | 'fadeOut' | 'near'> {
  /** Where to meet, in the world. Default: halfway between the two hands. */
  at?: Vector3 | (() => Vector3) | null;
  /** Lock the hands between thumb and index finger, as in a handshake. Two right hands or two left hands. See `Ginga.shake`. */
  clasp?: boolean;
  /** Fingers between fingers. One hand is a left one and the other a right one. */
  lace?: boolean;
  /** How many times the hands go up and down once they hold. Default 0. */
  pumps?: number;
}
export interface FoldOptions {
  /** The arm that goes over. Default 'right'. */
  top?: Side;
  fadeIn?: number;
  fadeOut?: number;
  clothes?: TouchOptions['clothes'];
  padding?: number;
}
/** Crossed arms. */
export class Fold {
  readonly body: Body;
  /** The hand that is tucked by the ribs. */
  readonly under: Hold;
  /** The hand on the other arm. */
  readonly over: Hold;
  readonly touching: boolean;
  release(): void;
}
/** A palm on another palm, or on an object. */
export class Hold {
  readonly options: Required<HoldOptions & TouchOptions>;
  /** 0 to 1: how much of it is being shown. */
  readonly weight: number;
  /** Metres still between the two. */
  readonly distance: number;
  readonly touching: boolean;
  /** Whether the arms are long enough from where they are. */
  readonly reachable: boolean;
  /** Lets go, over `fadeOut`. */
  release(): void;
}

export class Ginga {
  constructor(options?: GingaOptions);
  options: Required<GingaOptions>;
  readonly bodies: Body[];
  /** Capsule pairs that were overlapping before the last correction. */
  readonly contacts: number;
  readonly balls: Ball[];
  /** A ball the feet and shins stay out of. The leg gives way, the ball is not moved. */
  addBall(object: Object3D, radius: number): Ball;
  removeBall(ball: Ball): void;
  readonly holds: Hold[];
  /** Joins the hands of two characters, palm to palm. Call it once; it lasts until `release()`. */
  hold(a: Body, tipA: 'leftHand' | 'rightHand', b: Body, tipB: 'leftHand' | 'rightHand', options?: HoldOptions): Hold;
  /** A handshake: the hands lock between thumb and index, the fingers go around, the thumb closes last, and they shake. */
  shake(a: Body, b: Body, options?: HoldOptions & { hand?: Side }): Hold;
  /** Crosses the arms: one over, one tucked under. It moves the arms by itself. */
  crossArms(body: Body, options?: FoldOptions): Fold;
  /** Rests a palm on something round, on the ground, or on a part of a body. */
  touch(body: Body, tip: 'leftHand' | 'rightHand', object: Object3D | Vector3 | 'ground' | BodyPart | { body: Body; part: BodyPart }, options?: TouchOptions): Hold;
  readonly plants: Plant[];
  /** Keeps the sole of a foot on one spot, whatever the hips do. */
  plant(body: Body, tip: 'leftFoot' | 'rightFoot', options?: PlantOptions): Plant;
  add(model: Object3D, options?: BodyOptions): Body;
  remove(body: Body): void;
  /** Once per frame, after every AnimationMixer and before rendering. */
  update(dt: number): void;
  /** Versions, options, frame rate, and the height and the scale of each character, as text. For an issue: `console.log(ginga.report())`. */
  report(): string;
}
/** The version of this library. */
export const VERSION: string;

export function solveTwoBone(upper: Object3D, lower: Object3D, tip: Object3D, target: Vector3, weight?: number): void;
export function findBones(root: Object3D, overrides?: BodyOptions['bones']): Record<BoneRole, Object3D>;
export function normaliseBoneName(name: string): string;
export function closestSegments(p1: Vector3, q1: Vector3, p2: Vector3, q2: Vector3): { s: number; t: number; distance: number };
export function sampleKeys(keys: [number, ...any[]][], t: number, read?: (key: any[]) => number): number;
export const ANGULAR_LIMITS: Record<'core' | 'neck' | 'head' | 'leg' | 'foot' | 'shoulder' | 'arm' | 'other', number>;
