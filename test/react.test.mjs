import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { Ginga } from '../src/index.js';
import { mannequin } from './mannequin.mjs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const kit = await Promise.all([import('react'), import('@react-three/fiber'), import('@react-three/test-renderer'), import('../src/react.js')]).catch(() => null);

test('the hook runs after every mixer, whoever arrives late', { skip: !kit && 'React is not installed' }, async () => {
  const [{ createElement: h, StrictMode, useMemo, useRef, useState }, { useFrame }, renderer, { useGinga }] = kit;
  const { create, act } = renderer.create ? renderer : renderer.default;
  const ginga = new Ginga({ ground: 0 });
  const update = ginga.update.bind(ginga);
  let updates = 0;
  ginga.update = (dt) => {
    updates++;
    update(dt);
  };
  // What a mixer does: it writes the pose on every frame. The arm goes through the belly.
  const across = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -1.45);
  const bent = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -1.9);
  function Person({ x }) {
    const group = useRef();
    const model = useMemo(() => mannequin(), []);
    useFrame(() => {
      model.getObjectByName('mixamorigLeftArm').quaternion.copy(across);
      model.getObjectByName('mixamorigLeftForeArm').quaternion.copy(bent);
    });
    useGinga(ginga, group);
    return h('group', { ref: group, 'position-x': x }, h('primitive', { object: model }));
  }
  let arrive;
  function Scene() {
    const [n, set] = useState(1);
    arrive = set;
    return h('group', null, ...[...Array(n).keys()].map((i) => h(Person, { key: i, x: i * 3 })));
  }
  const root = await create(h(StrictMode, null, h(Scene)));
  for (const people of [1, 2, 3, 1]) {
    await act(async () => arrive(people));
    updates = 0;
    await root.advanceFrames(40, 1 / 60);
    assert.equal(ginga.bodies.length, people);
    assert.equal(updates, 40);
    for (const b of ginga.bodies) assert.ok(b.selfOverlap().forearm < 0.02);
  }
});
