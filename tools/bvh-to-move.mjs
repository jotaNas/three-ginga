// Turns BVH motion capture into moves for three-ginga: node tools/bvh-to-move.mjs out.json a.bvh [b.bvh ...] [--from 0] [--to 10] [--fps 30] [--unit 0.0564]
// Files recorded together keep their places relative to each other. Bone names are the ones of the CMU database converted by Bruce Hahne.
import { readFileSync, writeFileSync } from 'node:fs';
import { AnimationMixer, Vector3 } from 'three';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';

const files = [];
const opt = { from: 0, to: Infinity, fps: 30, unit: 0.0564 };
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i].startsWith('--')) opt[process.argv[i].slice(2)] = Number(process.argv[++i]);
  else files.push(process.argv[i]);
}
const out = files.shift();
const LIMBS = {
  leftUpperArm: ['LeftArm', 'LeftForeArm'], leftLowerArm: ['LeftForeArm', 'LeftHand'], leftUpperLeg: ['LeftUpLeg', 'LeftLeg'], leftLowerLeg: ['LeftLeg', 'LeftFoot'],
  rightUpperArm: ['RightArm', 'RightForeArm'], rightLowerArm: ['RightForeArm', 'RightHand'], rightUpperLeg: ['RightUpLeg', 'RightLeg'], rightLowerLeg: ['RightLeg', 'RightFoot'],
};
const up = new Vector3(0, 1, 0);
const round = (x, n) => Number(x.toFixed(n));
const people = files.map((file) => {
  const { skeleton, clip } = new BVHLoader().parse(readFileSync(file, 'utf8'));
  const root = skeleton.bones[0];
  const bone = Object.fromEntries(skeleton.bones.map((b) => [b.name, b]));
  const mixer = new AnimationMixer(root);
  mixer.clipAction(clip).play();
  const at = (n) => new Vector3().setFromMatrixPosition(bone[n].matrixWorld);
  const to = Math.min(opt.to, clip.duration - 0.01);
  const tracks = { turn: [], twist: [], air: [[0, 0]], chest: [], ...Object.fromEntries(Object.keys(LIMBS).map((k) => [k, []])) };
  const place = [];
  let before = null;
  for (let i = 0; opt.from + i / opt.fps <= to; i++) {
    const t = round(i / opt.fps, 3);
    mixer.setTime(opt.from + i / opt.fps);
    root.updateMatrixWorld(true);
    const flat = (a, b) => at(a).sub(at(b)).setY(0).normalize();
    const left = flat('LeftUpLeg', 'RightUpLeg');
    const ahead = left.clone().cross(up);
    const degrees = (v) => (Math.atan2(-v.z, v.x) * 180) / Math.PI;
    let turn = degrees(left);
    if (before !== null) turn = before + ((((turn - before + 180) % 360) + 360) % 360) - 180;
    before = turn;
    tracks.turn.push([t, round(turn, 1)]);
    tracks.twist.push([t, round(((((degrees(flat('LeftArm', 'RightArm')) - turn + 180) % 360) + 360) % 360) - 180, 1)]);
    const aim = (name, v, side) => tracks[name].push([t, [v.dot(left) * side, v.y, v.dot(ahead)].map((x) => round(x, 3))]);
    const middle = (a, b) => at(a).add(at(b)).multiplyScalar(0.5);
    aim('chest', middle('LeftArm', 'RightArm').sub(middle('LeftUpLeg', 'RightUpLeg')).normalize(), 1);
    for (const [name, [a, b]] of Object.entries(LIMBS)) aim(name, at(b).sub(at(a)).normalize(), name.startsWith('left') ? 1 : -1);
    const hips = middle('LeftUpLeg', 'RightUpLeg').multiplyScalar(opt.unit);
    place.push([round(hips.x, 3), round(hips.z, 3)]);
  }
  return { place, move: { duration: round((place.length - 1) / opt.fps, 3), tracks } };
});
// The middle of the group goes to the middle of the floor.
const all = people.flatMap((p) => p.place);
const centre = [0, 1].map((k) => (Math.min(...all.map((p) => p[k])) + Math.max(...all.map((p) => p[k]))) / 2);
for (const p of people) p.place = p.place.map((v) => v.map((x, k) => round(x - centre[k], 3)));
writeFileSync(out, JSON.stringify({ fps: opt.fps, people }));
console.log(`${out}: ${people.length} people, ${people[0].move.duration} s`);
