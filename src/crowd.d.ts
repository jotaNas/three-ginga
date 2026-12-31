import type { AnimationClip, ColorRepresentation, Group, Object3D, Vector3 } from 'three';

/** The poses of a character, ready for any number of crowds. */
export interface BakedCrowd {
  /** By name: how many poses each clip has and how long it lasts, in seconds. */
  readonly clips: Record<string, { start: number; frames: number; duration: number }>;
  readonly joints: number;
}
export interface BakeOptions {
  /** Poses written per second. They are blended when shown. Default 20. */
  fps?: number;
  /** Take out the distance a clip travels: the crowd moves people by itself. Default true. */
  inPlace?: boolean;
}
/** Plays every clip once and writes the poses down. Do it once, at load. The model is left as it was. */
export function bakeCrowd(model: Object3D, clips: AnimationClip[], options?: BakeOptions): BakedCrowd;

export interface CrowdOptions {
  /** Default false. */
  castShadow?: boolean;
  /** Default true. */
  receiveShadow?: boolean;
  /** Names of the materials that take the colour of each person. Default: all of them. */
  tint?: string[] | null;
}
export interface Person {
  position?: Vector3;
  /** Radians around the vertical. */
  turn?: number;
  scale?: number;
  color?: ColorRepresentation;
  clip?: string;
  /** Where in the clip, in seconds. Give each person another one, or they move as one. */
  time?: number;
  speed?: number;
}
/** Hundreds or thousands of people, each in its own clip and at its own time, with one draw per mesh of the character. For `WebGLRenderer`. */
export class Crowd extends Group {
  constructor(baked: BakedCrowd, count: number, options?: CrowdOptions);
  readonly count: number;
  /** The names of the clips. */
  readonly names: string[];
  /** Places somebody, dresses them and says what they are doing. What is left out stays as it was. */
  set(index: number, person: Person): this;
  /** Goes from what somebody is doing to another clip, over `fade` seconds. Default 0.35. */
  play(index: number, clip: string, fade?: number, time?: number): this;
  /** Turns the head of somebody: radians to its left and up. */
  look(index: number, yaw: number, pitch?: number): this;
  /** Turns the head of somebody towards a place, in the space of the crowd. `most`: radians to each side, 1.2 by default. */
  watch(index: number, point: Vector3, most?: number, height?: number): this;
  /** Once per frame. */
  update(dt: number): this;
  dispose(): void;
}
