import type { Material, Object3D, SkinnedMesh, Vector3 } from 'three';
import type { BodyOptions } from './index.js';

export type WornAt = `${'left' | 'right'}${'Elbow' | 'Wrist' | 'Knee' | 'Ankle'}`;
/** Every place where `wrap()` can put something. */
export const WORN_AT: WornAt[];

/** Lengths are in metres for somebody 1.75 m tall, and follow the size of the character. */
export interface WrapOptions {
  /** How far it goes up the limb from the joint. Default 0.08. */
  above?: number;
  /** How far it goes down the limb from the joint. Negative to stop before it, as a wristband does. Default 0.08. */
  below?: number;
  /** Default 0.005. */
  thickness?: number;
  /** Extra padding on the side that hits the floor: the front of the knee, the back of the elbow. Default 0. */
  pad?: number;
  /** A copy of it is used, and shared by everything made with it. Default: dark and matt. */
  material?: Material;
  /** Points around. Default 40. */
  sides?: number;
  /** Distance between two rows of points. Default 0.007. */
  step?: number;
  /** As in `ginga.add()`, for a rig whose bones are not recognised. */
  bones?: BodyOptions['bones'];
}
/**
 * Makes something that is worn on a joint: a knee pad, an elbow pad, a wristband, a sock.
 * It is cut from the skin of the character, moves with the same bones and stays round when the joint bends. Nothing to call per frame.
 * To take it off: `worn.removeFromParent()` and `worn.geometry.dispose()`. For `WebGLRenderer`.
 */
export function wrap(model: Object3D, where: WornAt, options?: WrapOptions): SkinnedMesh;

export type DrapeLimb = `${'left' | 'right'}${'Thigh' | 'Shin'}`;
/** Lengths are in metres for somebody 1.75 m tall, and follow the size of the character. */
export interface DrapeOptions {
  /** What is under the garment. Default: both thighs. Add the shins for something that goes below the knee. */
  limbs?: DrapeLimb[];
  /** Radius of the limbs. Default: measured from the skin, all around. */
  radius?: number | { thigh?: number; shin?: number } | null;
  /** Air between the skin and the cloth. A garment that was cut closer keeps its own distance. Default 0.008. */
  clearance?: number;
  /** Where it is all loose: how far from the waist to the hem, from 0 to 1. Default 0.4. */
  loose?: number;
  /** How much of the movement of the thighs the loose part takes, from 0 to 1. With 0 it keeps its own weights. Default 0.6. */
  follow?: number;
  /** In the middle, how far to each side both legs move it. Default 0.12. */
  blend?: number;
  /** How far the hem stays behind when the character moves off. 0 to turn it off. Default 1. */
  lag?: number;
  /** As in `ginga.add()`, for a rig whose bones are not recognised. */
  bones?: BodyOptions['bones'];
}
/** The loose part of a garment. Made by `drape()`. */
export class Drape {
  constructor(model: Object3D, garment: SkinnedMesh, options?: DrapeOptions);
  readonly garment: SkinnedMesh;
  lag: number;
  /** Once per frame, after the mixers and after `ginga.update()`. */
  update(dt: number): this;
  /** Where a vertex is on this frame, in the space of the garment. `pushed: false` for where the skinning alone leaves it. */
  vertex(index: number, target?: Vector3, pushed?: boolean): Vector3;
  /** How much of the loose part is inside a leg on this frame, from 0 to 1. `pushed: false` for what the skinning alone would show. */
  pierced(pushed?: boolean): number;
  /** Gives the garment back as it was. */
  dispose(): void;
}
/** Keeps the legs inside a skirt, a shirt, a coat or loose shorts. For `WebGLRenderer`. */
export function drape(model: Object3D, garment: SkinnedMesh, options?: DrapeOptions): Drape;
