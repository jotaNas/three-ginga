import type { RefObject } from 'react';
import type { Object3D } from 'three';
import type { Body, BodyOptions, Ginga } from './index.js';

/** Puts a character of React Three Fiber in a `Ginga` and updates it after every mixer. Call it after `useAnimations`, in the same component. */
export function useGinga(ginga: Ginga, group: RefObject<Object3D | null>, options?: BodyOptions): RefObject<Body | null>;
