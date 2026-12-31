// How much the feet slide on a real character: node bench/feet.mjs path/to/character.glb
import { readFileSync } from 'node:fs';
import { AnimationMixer, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Ginga } from '../src/index.js';

globalThis.self ??= globalThis;
const file = readFileSync(process.argv[2]);
const gltf = await new Promise((ok, no) => new GLTFLoader().parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '', ok, no));
const model = gltf.scene;
const dt = 1 / 60;
const clips = gltf.animations.filter((c) => /walk|run|idle/i.test(c.name));

/** Plays a clip while the model goes ahead at `speed`, and turns at `turn` rad/s. */
function play(clip, speed, turn, options, seconds = 6) {
  model.position.set(0, 0, 0);
  model.quaternion.identity();
  const ginga = new Ginga({ ground: 0, self: false, contact: false, ...options });
  const mixer = new AnimationMixer(model);
  mixer.clipAction(clip).play();
  mixer.update(0);
  const body = ginga.add(model);
  const ahead = new Vector3();
  const knee = [new Vector3(), new Vector3(), new Vector3()];
  let slid = 0;
  let bad = 0;
  let worst = 0;
  let jolt = 0;
  let time = 0;
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i++) {
    mixer.update(dt);
    model.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn * dt));
    ahead.set(0, 0, 1).applyQuaternion(body.heading).applyQuaternion(model.quaternion);
    model.position.addScaledVector(ahead, speed * dt);
    const t = performance.now();
    ginga.update(dt);
    time += performance.now() - t;
    const s = body.footSlide(0);
    knee.unshift(knee.pop());
    model.worldToLocal(body.bones.leftLowerLeg.getWorldPosition(knee[0]));
    if (i > 60) {
      slid += s;
      if (s / dt > 0.15) bad++;
      worst = Math.max(worst, s / dt);
      jolt = Math.max(jolt, knee[0].clone().add(knee[2]).addScaledVector(knee[1], -2).length());
    }
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(model);
  const n = frames - 61;
  return { slid: (slid / (n * dt)) * 100, bad: (100 * bad) / n, worst: worst * 100, jolt: jolt * 100, ms: time / frames, pace: body.steps?.pace };
}

const row = (r) => `${r.slid.toFixed(0).padStart(4)} cm/s, ${r.bad.toFixed(0).padStart(3)}% of the frames over 15 cm/s, worst ${r.worst.toFixed(0).padStart(4)} | knee jolt ${r.jolt.toFixed(2)} cm | ${r.ms.toFixed(3)} ms${r.pace ? ` | pace ${r.pace.toFixed(2)}` : ''}`;
for (const clip of clips) {
  const still = /idle/i.test(clip.name);
  // The speed the clip was made for: the one at which its feet slide the least.
  let best = 0;
  if (!still) {
    let least = Infinity;
    for (let v = 0.6; v < 7; v += 0.1) {
      const { slid } = play(clip, v, 0, {}, 2);
      if (slid < least) [least, best] = [slid, v];
    }
  }
  for (const [name, speed, turn] of still ? [['standing', 0, 0], ['turning', 0, 1.2]] : [['its own speed', best, 0], ['15% slower', best * 0.85, 0], ['20% faster', best * 1.2, 0], ['in a curve', best, 1]]) {
    console.log(`${clip.name}, ${name} (${speed.toFixed(1)} m/s)`);
    console.log('  off', row(play(clip, speed, turn, {})));
    console.log('  on ', row(play(clip, speed, turn, { feet: true })));
  }
}
