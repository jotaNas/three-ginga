import { useLayoutEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';

/**
 * Puts a character of React Three Fiber in a `Ginga`, and runs it at the right moment.
 *
 * A `useFrame` of your own for `ginga.update()` is easy to get wrong: a character that is still loading subscribes its mixer later,
 * so the update would run before it and be overwritten. Here the last character to arrive runs the update, after its own mixer.
 * Call it after `useAnimations`, in the same component, and do not call `ginga.update()` yourself.
 *
 * ```jsx
 * export const ginga = new Ginga({ ground: 0 }); // one for the whole scene, outside the components
 *
 * const { actions } = useAnimations(animations, group);
 * const body = useGinga(ginga, group);
 * ```
 * @param {import('./index.js').Ginga} ginga
 * @param {import('react').RefObject<import('three').Object3D>} group what holds the skeleton and the skinned meshes
 * @param {object} [options] the same as in `ginga.add()`, read once
 * @returns {import('react').RefObject<import('./index.js').Body>}
 */
export function useGinga(ginga, group, options) {
  const body = useRef(null);
  useLayoutEffect(() => {
    const mine = ginga.add(group.current, options);
    mine.hooked = true;
    body.current = mine;
    return () => {
      ginga.remove(mine);
      body.current = null;
    };
  }, [ginga, group]);
  useFrame((_, dt) => {
    if (body.current && ginga.bodies.findLast((b) => b.hooked) === body.current) ginga.update(dt);
  });
  return body;
}
