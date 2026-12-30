// Self-contact measured on a real skinned character: node bench/self.mjs path/to/character.glb
import { readFileSync } from 'node:fs';
import { AnimationMixer, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Ginga } from '../src/index.js';

globalThis.self ??= globalThis;
const file = readFileSync(process.argv[2]);
const gltf = await new Promise((ok, no) => new GLTFLoader().parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '', ok, no));
const model = gltf.scene;
const dt = 1 / 60;
for (const on of [false, true]) {
  for (const clip of gltf.animations) {
    const ginga = new Ginga({ self: on, inertia: false });
    const mixer = new AnimationMixer(model);
    const body = ginga.add(model);
    mixer.clipAction(clip).play();
    const count = { frames: 0, hand: 0, forearm: 0, upperArm: 0 };
    const worst = { hand: 0, forearm: 0, upperArm: 0 };
    const tip = [new Vector3(), new Vector3(), new Vector3()];
    let jerk = 0;
    let time = 0;
    for (let i = 0; i < 240; i++) {
      mixer.update(dt);
      const t = performance.now();
      ginga.update(dt);
      time += performance.now() - t;
      const depth = body.selfOverlap();
      count.frames++;
      for (const k in worst) {
        if (depth[k] > 0.02) count[k]++;
        worst[k] = Math.max(worst[k], depth[k]);
      }
      tip.unshift(tip.pop());
      body.bones.leftHand.getWorldPosition(tip[0]);
      if (i > 2) jerk = Math.max(jerk, tip[0].clone().add(tip[2]).addScaledVector(tip[1], -2).length());
    }
    const row = Object.keys(worst).map((k) => `${k} ${((100 * count[k]) / count.frames).toFixed(0)}% max ${(worst[k] * 100).toFixed(1)}cm`).join(' | ');
    console.log(on ? 'on ' : 'off', clip.name.padEnd(12), row, `| jolt ${(jerk * 100).toFixed(2)}cm | ${(time / 240).toFixed(3)}ms`);
    ginga.remove(body);
    mixer.stopAllAction();
  }
}
