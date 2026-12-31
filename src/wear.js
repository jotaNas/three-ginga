import { BufferAttribute, BufferGeometry, Matrix3, Matrix4, MeshDepthMaterial, MeshStandardMaterial, RGBADepthPacking, SkinnedMesh, Vector3, Vector4 } from 'three';
import { findBones, measureScale, nth } from './rig.js';

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const smooth = (x) => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
const v = new Vector3();
const w = new Vector3();
const n = new Vector3();
const m = new Matrix4();
const m2 = new Matrix4();
const m3 = new Matrix3();

/** Joint -> the bone above it, its own bone, the bone below it, and the side that hits the floor. */
const JOINTS = { Elbow: ['UpperArm', 'LowerArm', 'Hand', -1], Wrist: ['LowerArm', 'Hand', null, 1], Knee: ['UpperLeg', 'LowerLeg', 'Foot', 1], Ankle: ['LowerLeg', 'Foot', null, 1] };
export const WORN_AT = ['left', 'right'].flatMap((s) => Object.keys(JOINTS).map((j) => s + j));

/** Degrees at which each one is tried on, towards the side it bends to. */
const BENDS = { Elbow: [45, 90, 125], Wrist: [-50, 50], Knee: [45, 90, 125], Ankle: [-35, 35] };
/** How many times the cloth is pulled tight. Each one takes it a little farther over a hollow. */
const STRETCH = 40;

/** Every mesh of the character that is skin and not something this module made. */
const skins = (model, without = null) => {
  const found = [];
  model.traverse((o) => o.isSkinnedMesh && !o.userData.worn && o !== without && o.geometry.attributes.skinIndex && found.push(o));
  return found;
};

/**
 * Skinning brings a point that two bones share closer to the joint: the knee gets thin when it bends.
 * What is worn there keeps its distance, so it stays round and the joint does not come through.
 * Not behind the joint: there it folds together with the skin.
 */
const ROUND = /* glsl */ `
#ifdef USE_SKINNING
{
  mat4 gingaPose = bindMatrixInverse * getBoneMatrix(gingaJoint.w) * bindMatrix;
  vec3 gingaAt = (gingaPose * vec4(gingaJoint.xyz, 1.0)).xyz;
  float gingaFar = length((gingaPose * vec4(position - gingaJoint.xyz, 0.0)).xyz);
  float gingaGrow = max(gingaFar / max(length(transformed - gingaAt), gingaFar * 0.2 + 1e-6), 1.0);
  transformed = gingaAt + (transformed - gingaAt) * mix(1.0, gingaGrow, smoothstep(-0.5, 0.0, cos(uv.x * 6.283185)));
}
#endif`;
const rounded = new WeakMap();
/** One copy of each material, for everything that is worn with it. */
function ownCopy(material) {
  if (rounded.has(material)) return rounded.get(material);
  const copy = material.clone();
  copy.onBeforeCompile = function (shader, renderer) {
    material.onBeforeCompile?.call(this, shader, renderer);
    shader.vertexShader = `attribute vec4 gingaJoint;\n${shader.vertexShader.replace('#include <skinning_vertex>', `#include <skinning_vertex>\n${ROUND}`)}`;
  };
  const key = material.customProgramCacheKey?.() ?? '';
  copy.customProgramCacheKey = () => `${key}ginga-wrap`;
  rounded.set(material, copy).set(copy, copy);
  return copy;
}
/** The same on the processor, for rays and boxes. */
function bentAround(i, target) {
  const { bindMatrix, bindMatrixInverse, skeleton, geometry } = this;
  const { position, uv, gingaJoint } = geometry.attributes;
  const bend = SkinnedMesh.prototype.applyBoneTransform ?? SkinnedMesh.prototype.boneTransform;
  bend.call(this, i, target);
  const k = gingaJoint.getW(i);
  const pose = new Matrix4().multiplyMatrices(skeleton.bones[k].matrixWorld, skeleton.boneInverses[k]).premultiply(bindMatrixInverse).multiply(bindMatrix);
  const at = new Vector3().fromBufferAttribute(gingaJoint, i);
  const far = new Vector3().fromBufferAttribute(position, i).applyMatrix4(pose).distanceTo(at.applyMatrix4(pose));
  const grow = Math.max(far / Math.max(target.sub(at).length(), far * 0.2 + 1e-6), 1);
  return target.multiplyScalar(1 + (grow - 1) * smooth((Math.cos(uv.getX(i) * 2 * Math.PI) + 0.5) / 0.5)).add(at);
}

/** Where bones were, in the space of one of them, when the mesh was bound to the skeleton. */
function restIn(mesh, bone) {
  const { bones, boneInverses } = mesh.skeleton;
  const at = bones.indexOf(bone);
  if (at < 0) return null;
  const into = boneInverses[at];
  return {
    skin: into.clone().multiply(mesh.bindMatrix),
    of: (other) => {
      const k = bones.indexOf(other);
      return k < 0 ? null : new Vector3().setFromMatrixPosition(m.copy(boneInverses[k]).invert().premultiply(into));
    },
  };
}

/**
 * Makes something that is worn on a joint: a knee pad, an elbow pad, a wristband, a sock.
 * It is cut from the skin of the character: at each angle and each height it finds the skin, goes out by the thickness and takes the bones that move that point.
 * So it bends with the joint, fits whoever wears it, and the leg does not come through.
 * @param {import('three').Object3D} model the character. It can be in any pose
 * @param {string} where one of `WORN_AT`: `'leftKnee'`, `'rightWrist'`, …
 * @param {object} [options] in metres for somebody 1.75 m tall. They follow the size of the character
 * @returns {SkinnedMesh} already in the character, on its skeleton. `uv.x` goes around and `uv.y` along
 */
export function wrap(model, where, { above = 0.08, below = 0.08, thickness = 0.005, pad = 0, material, sides = 40, step = 0.007, bones: byHand } = {}) {
  const [, side, joint] = /^(left|right)(Elbow|Wrist|Knee|Ankle)$/.exec(where) ?? [];
  if (!side) throw new Error(`three-ginga: wrap() takes ${WORN_AT.join(', ')}, not "${where}"`);
  const bones = findBones(model, byHand);
  const [upper, own, under, face] = JOINTS[joint];
  const bone = bones[side + own];
  model.updateWorldMatrix(true, true);

  // Everything is worked out in the space of the joint, as it was when the skin was bound: every mesh agrees there.
  const parts = skins(model).map((mesh) => ({ mesh, rest: restIn(mesh, bone) })).filter((p) => p.rest);
  if (!parts.length) throw new Error(`three-ginga: no skin of this character moves with "${bone.name}"`);
  const { rest } = parts.find((p) => p.rest.of(bones[side + upper])) ?? {};
  if (!rest) throw new Error(`three-ginga: "${bones[side + upper].name}" is not in the skeleton of the skin`);
  const top = rest.of(bones[side + upper]);
  const metre = (top.length() / v.setFromMatrixPosition(bone.matrixWorld).distanceTo(w.setFromMatrixPosition(bones[side + upper].matrixWorld))) * measureScale(bones);
  const before = top.clone().negate().normalize();
  const after = (under && rest.of(bones[side + under])?.normalize()) || before.clone();
  const along = before.clone().add(after).normalize();
  // Ahead, from three bones that every body has.
  const hip = (s) => rest.of(bones[`${s}UpperLeg`]);
  const ahead = new Vector3(0, 0, 1);
  if (hip('left') && hip('right') && rest.of(bones.head)) {
    ahead.crossVectors(v.subVectors(hip('left'), hip('right')), w.subVectors(rest.of(bones.head), hip('left').add(hip('right')).multiplyScalar(0.5))).normalize();
  }
  const front = ahead.multiplyScalar(face).addScaledVector(along, -ahead.dot(along)).normalize();
  const across = new Vector3().crossVectors(along, front);

  // Heights: close together where the two mouths close, evenly spread between them.
  const from = -above * metre;
  const to = below * metre;
  const lip = [0, 0.14, 0.4, 0.84].map((x) => x * thickness * metre);
  const count = Math.max(2, Math.round((to - from - 2 * lip[3]) / (step * metre)));
  const heights = [...lip.map((x) => from + x), ...Array.from({ length: count - 1 }, (_, i) => from + lip[3] + ((to - from - 2 * lip[3]) * (i + 1)) / count), ...lip.map((x) => to - x).reverse()];
  const rows = heights.length;
  // Somebody may stand with the joint a little bent. The two halves meet on the plane between them: on the inside of the bend each one ends before the joint, and on the outside after it.
  const [a0, b0] = [Math.max(-from, 0.05 * metre), Math.max(to, 0.05 * metre)];
  const corner = (d, out) => clamp(-out.dot(along) / d.dot(along), -0.8 * Math.min(a0, b0), 0.8 * Math.min(a0, b0));
  /** From where a point of the limb is along its bone, to a height that is 0 on that plane, and back. */
  const level = (d, t, c) => (d === before ? (t + a0) * (a0 / (c + a0)) - a0 : b0 - (b0 - t) * (b0 / (b0 - c)));
  const place = (d, h, c) => (d === before ? (h + a0) * ((c + a0) / a0) - a0 : b0 - (b0 - h) * ((b0 - c) / b0));
  const hits = Array.from({ length: rows * sides }, () => []);
  const reach = top.length() * 0.42;
  const limb = new Set([bones[side + upper], bone, under && bones[side + under]]);
  const limits = new Set(limb);
  for (const b of limb) b?.traverse((o) => limits.add(o));
  const lower = new Set();
  bone.traverse((o) => lower.add(o));

  /** The bones that move a point of the skin, given the corners of its triangle. */
  const weigh = (mix) => {
    const by = new Map();
    for (const [{ mesh, i }, x] of mix) {
      const { skinIndex, skinWeight } = mesh.geometry.attributes;
      for (let z = 0; z < 4; z++) {
        const much = nth(skinWeight, i, z) * x;
        const mover = mesh.skeleton.bones[nth(skinIndex, i, z)];
        if (much > 1e-4) by.set(mover, (by.get(mover) ?? 0) + much);
      }
    }
    return by;
  };
  /** How much of it is moved by the lower half. */
  const movedBelow = (by) => [...by].reduce((s, [b, x]) => s + (lower.has(b) ? x : 0), 0);
  /** 1 on the outside of the bend, 0 on the inside. */
  const outside = (k) => smooth((Math.cos((k / sides) * 2 * Math.PI) + 0.5) / 0.5);
  /** Where a point of the pad is, that far from the bone. `out` is left with the way straight out, on the side this column has around the joint. */
  const point = (y, k, distance, out, target) => {
    const d = heights[y] < 0 ? before : after;
    const angle = (k / sides) * 2 * Math.PI;
    out.set(0, 0, 0).addScaledVector(front, Math.cos(angle)).addScaledVector(across, Math.sin(angle));
    out.addScaledVector(along, -out.dot(d) / along.dot(d)).normalize();
    const height = place(d, heights[y], corner(d, target.copy(out).multiplyScalar(distance)));
    return target.copy(d).multiplyScalar(height).addScaledVector(out, distance);
  };

  for (const { mesh, rest: r } of parts) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const index = mesh.geometry.index;
    const mine = mesh.skeleton.bones.map((b) => limits.has(b));
    const seen = new Map();
    const read = (i) => {
      if (seen.has(i)) return seen.get(i);
      let on = 0;
      for (let k = 0; k < 4; k++) if (mine[nth(skinIndex, i, k)]) on += nth(skinWeight, i, k);
      let found = null;
      if (on > 0.6) {
        const p = new Vector3().fromBufferAttribute(position, i).applyMatrix4(r.skin);
        const d = p.dot(along) < 0 ? before : after;
        const out = p.clone().addScaledVector(d, -p.dot(d));
        const t = level(d, p.dot(d), corner(d, out));
        if (out.length() < reach && t > from - reach && t < to + reach) found = { i, p, t, far: out.length(), angle: Math.atan2(out.dot(across), out.dot(front)), mesh };
      }
      seen.set(i, found);
      return found;
    };
    const total = index ? index.count : position.count;
    for (let f = 0; f + 2 < total; f += 3) {
      const [A, B, C] = [0, 1, 2].map((k) => read(index ? index.getX(f + k) : f + k));
      if (!A || !B || !C) continue;
      const low = Math.min(A.t, B.t, C.t);
      const high = Math.max(A.t, B.t, C.t);
      if (high < from || low > to) continue;
      const near = (x) => x - Math.round((x - A.angle) / (2 * Math.PI)) * 2 * Math.PI;
      const a = [A.angle, near(B.angle), near(C.angle)];
      const least = Math.min(...a);
      const most = Math.max(...a);
      const area = (a[1] - a[0]) * (C.t - A.t) - (a[2] - a[0]) * (B.t - A.t);
      // A triangle around the axis, as at the tip of a finger, has no angle of its own.
      if (most - least > 1.8 || Math.abs(area) < 1e-12) continue;
      for (let y = 0; y < rows; y++) {
        const t = heights[y];
        if (t < low - 1e-6 * metre || t > high + 1e-6 * metre) continue;
        for (let k = Math.ceil((least / (2 * Math.PI)) * sides - 1e-4); k <= (most / (2 * Math.PI)) * sides + 1e-4; k++) {
          const x = (k / sides) * 2 * Math.PI;
          const b = ((x - a[0]) * (C.t - A.t) - (a[2] - a[0]) * (t - A.t)) / area;
          const c = ((a[1] - a[0]) * (t - A.t) - (x - a[0]) * (B.t - A.t)) / area;
          if (b < -0.002 || c < -0.002 || b + c > 1.002) continue;
          const mix = [[A, 1 - b - c], [B, b], [C, c]];
          hits[y * sides + (((k % sides) + sides) % sides)].push({ mix, far: mix.reduce((s, [e, x]) => s + e.far * x, 0) });
        }
      }
    }
  }

  // With trousers over the leg, or two layers of skin, the outer one wins. But the tail of a coat behind the knee is not the leg.
  const far = new Float32Array(rows * sides).fill(-1);
  const pull = Array(rows * sides);
  for (let y = 0; y < rows; y++) {
    const row = hits.slice(y * sides, (y + 1) * sides);
    for (const all of row) all.sort((a, b) => b.far - a.far);
    const outer = row.filter((all) => all.length).map((all) => all[0].far).sort((a, b) => a - b);
    row.forEach((all, k) => {
      const hit = all.find((h) => h.far < 1.5 * outer[outer.length >> 1]) ?? all[all.length - 1];
      hits[y * sides + k] = hit;
      if (!hit) return;
      far[y * sides + k] = hit.far;
      pull[y * sides + k] = weigh(hit.mix);
    });
  }

  // A point with no skin behind it takes the one beside it.
  let holes = far.reduce((s, x) => s + (x < 0), 0);
  if (holes > far.length * 0.3) throw new Error(`three-ginga: there is not enough skin around ${where}. Is that part of the body another mesh, or cut away?`);
  while (holes) {
    for (let y = 0; y < rows; y++) {
      for (let k = 0; k < sides; k++) {
        const o = y * sides + k;
        if (far[o] >= 0) continue;
        const beside = [y * sides + ((k + 1) % sides), y * sides + ((k + sides - 1) % sides), o - sides, o + sides].find((b) => b >= 0 && b < far.length && far[b] >= 0);
        if (beside === undefined) continue;
        far[o] = far[beside];
        pull[o] = pull[beside];
        holes--;
      }
    }
  }
  // Cloth is stretched over the body: it goes straight across a hollow, and never into the skin.
  const stretch = (times) => {
    const bare = far.slice();
    for (let pass = 0; pass < times; pass++) {
      const was = far.slice();
      for (let y = 0; y < rows; y++) {
        for (let k = 0; k < sides; k++) {
          const o = y * sides + k;
          const beside = (was[y * sides + ((k + 1) % sides)] + was[y * sides + ((k + sides - 1) % sides)]) / 2;
          const [up, low] = [Math.max(y - 1, 0), Math.min(y + 1, rows - 1)];
          const [a, b] = [heights[y] - heights[up], heights[low] - heights[y]];
          const between = (was[up * sides + k] * b + was[low * sides + k] * a) / (a + b);
          far[o] = Math.max(bare[o], y && y < rows - 1 ? (beside + between) / 2 : was[(y ? y - 1 : 1) * sides + k]);
        }
      }
    }
  };
  stretch(STRETCH);
  // On a body made of rigid pieces the bone changes from one row to the next. In front, share it over a few of them, for a round knee.
  // Behind, each half stays with its own piece: that is where they fold over each other.
  for (let pass = 0; pass < 6; pass++) {
    const was = pull.slice();
    for (let y = 1; y < rows - 1; y++) {
      for (let k = 0; k < sides; k++) {
        const by = new Map();
        const some = 0.25 * outside(k);
        for (const [z, much] of [[-1, some], [0, 1 - 2 * some], [1, some]]) for (const [b, x] of was[(y + z) * sides + k]) by.set(b, (by.get(b) ?? 0) + x * much);
        pull[y * sides + k] = by;
      }
    }
  }

  // Try it on with the joint bent. Between two vertices the skin is flat and the pad is not, so on a coarse mesh the skin would come out: let it out there.
  const flat = new Vector3();
  const at = new Vector3();
  const lift = new Float32Array(rows * sides);
  for (const angle of BENDS[joint]) {
    const bend = m.makeRotationAxis(across, (-angle * Math.PI) / 180);
    /** Where a point goes when `share` of it is moved by the lower half. */
    const go = (p, share, out) => out.copy(p).applyMatrix4(bend).lerp(p, 1 - share);
    for (let y = 0; y < rows; y++) {
      for (let k = 0; k < sides; k++) {
        const o = y * sides + k;
        if (!hits[o]) continue;
        flat.set(0, 0, 0);
        for (const [e, x] of hits[o].mix) flat.addScaledVector(go(e.p, movedBelow(weigh([[e, 1]])), v), x);
        const share = movedBelow(pull[o]);
        const length = point(y, k, far[o], n, at).length();
        go(at, share, v);
        v.multiplyScalar(1 + (Math.max(1, length / Math.max(v.length(), length * 0.2)) - 1) * outside(k));
        lift[o] = Math.max(lift[o], flat.sub(v).dot(go(n, share, w).normalize()));
      }
    }
  }
  for (let o = 0; o < lift.length; o++) far[o] += Math.min(lift[o], 0.006 * metre);
  stretch(6);

  const { mesh: host, rest: home } = parts.find((p) => [...limb].every((b) => !b || p.mesh.skeleton.bones.includes(b))) ?? parts[0];
  const back = home.skin.clone().invert();
  const total = rows * (sides + 1);
  const P = new Float32Array(total * 3);
  const U = new Float32Array(total * 2);
  const I = new Uint16Array(total * 4);
  const W = new Float32Array(total * 4);
  for (let y = 0; y < rows; y++) {
    const t = heights[y];
    const edge = Math.min(t - from, to - t) / Math.max(lip[3], 1e-9);
    const round = Math.sqrt(1 - (1 - clamp(edge, 0, 1)) ** 2);
    const middle = (t - (to + from) / 2) / ((to - from) * 0.40);
    for (let k = 0; k <= sides; k++) {
      const o = y * sides + (k % sides);
      const i = y * (sides + 1) + k;
      const angle = (k / sides) * 2 * Math.PI;
      const cushion = pad * smooth((Math.cos(angle) - 0.28) / 0.42) * smooth((1 - middle * middle) * 1.9);
      point(y, k, far[o] + (-0.2 * thickness + (1.2 * thickness + cushion) * round) * metre, n, v).applyMatrix4(back).toArray(P, i * 3);
      U[i * 2] = k / sides;
      U[i * 2 + 1] = (t - from) / (to - from);
      const four = [...pull[o]].map(([b, x]) => [host.skeleton.bones.indexOf(b), x]).filter(([b]) => b >= 0).sort((a, b) => b[1] - a[1]).slice(0, 4);
      const sum = four.reduce((s, x) => s + x[1], 0) || 1;
      four.forEach(([b, x], z) => ((I[i * 4 + z] = b), (W[i * 4 + z] = x / sum)));
      if (!four.length) W[i * 4] = 1;
    }
  }
  const X = [];
  for (let y = 0; y < rows - 1; y++) for (let k = 0; k < sides; k++) { const a = y * (sides + 1) + k, c = a + sides + 1; X.push(a, a + 1, c, a + 1, c + 1, c); }
  // Mirrored skeletons turn the triangles inside out.
  const [a, b, c] = [X[Math.floor(rows / 2) * sides * 6], X[Math.floor(rows / 2) * sides * 6 + 1], X[Math.floor(rows / 2) * sides * 6 + 2]].map((i) => new Vector3().fromArray(P, i * 3));
  n.copy(front).transformDirection(back);
  if (b.sub(a).cross(c.sub(a)).dot(n) < 0) for (let i = 0; i < X.length; i += 3) [X[i + 1], X[i + 2]] = [X[i + 2], X[i + 1]];

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(P, 3));
  geometry.setAttribute('uv', new BufferAttribute(U, 2));
  geometry.setAttribute('skinIndex', new BufferAttribute(I, 4));
  geometry.setAttribute('skinWeight', new BufferAttribute(W, 4));
  geometry.setIndex(X);
  geometry.computeVertexNormals();
  const N = geometry.attributes.normal;
  for (let y = 0; y < rows; y++) {
    const i = y * (sides + 1);
    v.fromBufferAttribute(N, i).add(w.fromBufferAttribute(N, i + sides)).normalize();
    N.setXYZ(i, v.x, v.y, v.z);
    N.setXYZ(i + sides, v.x, v.y, v.z);
  }
  const pivot = new Vector3().applyMatrix4(back);
  geometry.setAttribute('gingaJoint', new BufferAttribute(new Float32Array(total * 4).map((_, i) => [pivot.x, pivot.y, pivot.z, host.skeleton.bones.indexOf(bone)][i % 4]), 4));
  const worn = new SkinnedMesh(geometry, ownCopy(material ?? new MeshStandardMaterial({ color: '#22252d', roughness: 0.9 })));
  worn.applyBoneTransform = worn.boneTransform = bentAround;
  worn.name = where;
  worn.userData.worn = true;
  worn.position.copy(host.position);
  worn.quaternion.copy(host.quaternion);
  worn.scale.copy(host.scale);
  worn.castShadow = host.castShadow;
  worn.receiveShadow = host.receiveShadow;
  worn.frustumCulled = host.frustumCulled;
  host.parent.add(worn);
  worn.bind(host.skeleton, host.bindMatrix);
  worn.updateMatrixWorld(true);
  return worn;
}

const PARTS = { Thigh: ['UpperLeg', 'LowerLeg'], Shin: ['LowerLeg', 'Foot'] };
/** Seconds in one step of the spring of the hem. */
const STEP = 1 / 120;

/**
 * Pushes the loose part of a garment out of the limbs under it, on the graphics card and after the skinning.
 * It knows on which side of the limb each point was cut, so a knee that comes up takes the front of the skirt with it instead of going through.
 */
const GLSL = (limbs) => /* glsl */ `
#ifdef USE_SKINNING
if (gingaFree > 0.0) {
  transformed += gingaLag * gingaFree * gingaFree;
  // Right under the waist the cloth does not swing yet, but a thigh that comes up does push it.
  float gingaHeld = min(gingaFree * 14.0, 1.0);
  for (int i = 0; i < ${limbs}; i++) {
    vec3 cut = position - gingaRest[i * 2].xyz;
    vec3 was = gingaRest[i * 2 + 1].xyz;
    cut -= was * clamp(dot(cut, was) / dot(was, was), 0.0, 1.0);
    vec3 face = gingaTurn[i] * cut;
    face /= max(length(face), 1e-6);
    vec3 top = gingaLimb[i * 2].xyz;
    vec3 d = gingaLimb[i * 2 + 1].xyz;
    vec3 away = transformed - top;
    float u = clamp(dot(away, d) / dot(d, d), 0.0, 1.0);
    away -= d * u;
    float radius = gingaSkin[i] * gingaLimb[i * 2].w;
    float height = dot(away, face);
    float beside = length(away - face * height);
    float need = max(sqrt(max(radius * radius - beside * beside, 0.0)) - height, 0.0);
    float soft = radius * 0.08;
    need = (need < soft ? need * need / (2.0 * soft) : need - 0.5 * soft) * (1.0 - smoothstep(radius, radius * 2.1, beside)) * gingaHeld;
    transformed += face * need;
    #ifdef GINGA_LIT
    vNormal = normalize(mix(vNormal, normalize(normalMatrix * (away + face * need)), clamp(need / radius, 0.0, 1.0) * 0.6));
    #endif
  }
}
#endif`;

/** The loose part of a garment. Made by `drape()`. */
export class Drape {
  constructor(model, garment, { limbs = ['leftThigh', 'rightThigh'], radius = null, clearance = 0.008, loose = 0.4, follow = 0.6, blend = 0.12, lag = 1, bones: byHand } = {}) {
    if (!garment?.isSkinnedMesh) throw new Error('three-ginga: drape() takes the model and a SkinnedMesh of it: the skirt, the shirt, the coat');
    this.garment = garment;
    const bones = findBones(model, byHand);
    model.updateWorldMatrix(true, true);
    const size = measureScale(bones);
    this.lag = lag;
    this.size = size;
    this.hips = bones.hips;
    const { position } = garment.geometry.attributes;
    const { skeleton } = garment;

    /** Rest pose of a bone in the space of the vertices of the garment. */
    const unbind = garment.bindMatrix.clone().invert();
    const holder = (bone) => (skeleton.bones.includes(bone) ? garment : skins(model, garment).find((s) => s.skeleton.bones.includes(bone)));
    const inverse = (bone) => {
      const mesh = holder(bone);
      if (!mesh) throw new Error(`three-ginga: no skin of this character moves with "${bone.name}"`);
      return mesh.skeleton.boneInverses[mesh.skeleton.bones.indexOf(bone)];
    };
    const restOf = (bone) => new Vector3().setFromMatrixPosition(m.copy(inverse(bone)).invert().premultiply(unbind));
    const local = restOf(bones.leftUpperLeg).distanceTo(restOf(bones.leftLowerLeg)) / v.setFromMatrixPosition(bones.leftUpperLeg.matrixWorld).distanceTo(w.setFromMatrixPosition(bones.leftLowerLeg.matrixWorld));
    this.metre = local * size;

    this.limbs = limbs.map((name) => {
      const [, side, part] = /^(left|right)(Thigh|Shin)$/.exec(name) ?? [];
      if (!side) throw new Error(`three-ginga: drape() takes leftThigh, rightThigh, leftShin and rightShin, not "${name}"`);
      const [bone, end] = PARTS[part].map((p) => bones[side + p]);
      const a = restOf(bone);
      const given = radius && (typeof radius === 'number' ? radius : radius[part.toLowerCase()]);
      const limb = { name, side, bone, end, into: inverse(bone).clone().multiply(garment.bindMatrix), a, along: restOf(end).sub(a) };
      limb.skin = given ? () => [given * this.metre, given * this.metre] : girth(model, garment, limb);
      return limb;
    });

    // How free each point is: nothing above the waist, all of it from `loose` of the way from there to the hem.
    const axis = this.limbs.reduce((s, l) => s.add(l.along), new Vector3()).normalize();
    const waist = restOf(bones.leftUpperLeg).add(restOf(bones.rightUpperLeg)).multiplyScalar(0.5).dot(axis) - 0.11 * this.metre;
    let least = Infinity;
    let most = -Infinity;
    const down = new Float32Array(position.count);
    for (let i = 0; i < position.count; i++) {
      down[i] = v.fromBufferAttribute(position, i).dot(axis);
      least = Math.min(least, down[i]);
      most = Math.max(most, down[i]);
    }
    least = Math.max(least, waist);
    if (most <= least) throw new Error('three-ginga: this garment ends above the hips, so there is nothing to drape');
    const free = down.map((x) => smooth((x - least) / Math.max((most - least) * loose, 1e-9)));

    // Its own geometry, over the same buffers: a clone of the character shares the original.
    this.geometryWas = garment.geometry;
    garment.geometry = new BufferGeometry();
    for (const [name, attribute] of Object.entries(this.geometryWas.attributes)) garment.geometry.setAttribute(name, attribute);
    for (const x of ['index', 'morphAttributes', 'morphTargetsRelative', 'groups', 'drawRange', 'boundingBox', 'boundingSphere', 'userData']) garment.geometry[x] = this.geometryWas[x];
    garment.geometry.setAttribute('gingaFree', new BufferAttribute(free, 1));
    // How far from the bone each point has to stay, on its own side: a thigh is not a cylinder.
    // Never farther than where it was cut, so that a tight garment stays tight.
    const wide = Math.max(2, limbs.length);
    const keep = new Float32Array(position.count * wide);
    this.skin = new Float32Array(position.count * limbs.length);
    this.inside = new Float32Array(position.count * limbs.length);
    for (let i = 0; i < position.count; i++) {
      this.limbs.forEach((l, k) => {
        const p = v.fromBufferAttribute(position, i);
        const [most, skin] = l.skin(p);
        const cut = p.sub(l.a).addScaledVector(l.along, -clamp(p.dot(l.along) / l.along.lengthSq(), 0, 1)).length();
        keep[i * wide + k] = Math.min(most + clearance * this.metre, cut);
        this.skin[i * limbs.length + k] = skin;
        this.inside[i * limbs.length + k] = Math.max(0, skin - cut);
      });
    }
    garment.geometry.setAttribute('gingaSkin', new BufferAttribute(keep, wide));
    if (follow > 0) this._weigh(free, follow, blend);

    const none = (k) => Array.from({ length: k }, () => new Vector4());
    this.uniforms = {
      gingaRest: { value: this.limbs.flatMap((l) => [new Vector4(l.a.x, l.a.y, l.a.z, 0), new Vector4(l.along.x, l.along.y, l.along.z, 0)]) },
      gingaLimb: { value: none(limbs.length * 2) },
      gingaTurn: { value: limbs.map(() => new Matrix3()) },
      gingaLag: { value: new Vector3() },
    };
    this.spring = { at: null, speed: new Vector3(), bend: new Vector3(), going: new Vector3() };
    this._patch();
    this.update(0);
  }

  /** @internal Shares the loose part between the two legs, a little of each in the middle. */
  _weigh(free, follow, blend) {
    const { garment, limbs, metre } = this;
    const { skeleton, geometry } = garment;
    const pairs = [];
    for (const l of limbs) if (l.side === 'left') { const r = limbs.find((x) => x.name === l.name.replace('left', 'right')); if (r) pairs.push([l, r]); }
    if (!pairs.length || pairs.some((p) => p.some((l) => !skeleton.bones.includes(l.bone)))) return;
    const { position, skinIndex, skinWeight } = geometry.attributes;
    const index = new Uint16Array(position.count * 4);
    const weight = new Float32Array(position.count * 4);
    const own = new Set(pairs.flat().map((l) => skeleton.bones.indexOf(l.bone)));
    const across = pairs[0][0].a.clone().sub(pairs[0][1].a);
    const middle = pairs[0][0].a.clone().add(pairs[0][1].a).multiplyScalar(0.5);
    across.normalize();
    for (let i = 0; i < position.count; i++) {
      if (free[i] < 0.01) {
        for (let k = 0; k < 4; k++) (index[i * 4 + k] = nth(skinIndex, i, k)), (weight[i * 4 + k] = nth(skinWeight, i, k));
        continue;
      }
      const p = v.fromBufferAttribute(position, i);
      const s = smooth(0.5 + w.subVectors(p, middle).dot(across) / (2 * blend * metre));
      const others = [];
      for (let k = 0; k < 4; k++) {
        const b = nth(skinIndex, i, k);
        const x = nth(skinWeight, i, k);
        if (x > 0 && !own.has(b)) others.push([b, x]);
      }
      if (!others.length) others.push([Math.max(0, skeleton.bones.indexOf(this.hips)), 1]);
      const rest = others.reduce((t, x) => t + x[1], 0);
      const go = follow * free[i];
      // On a long skirt the part below the knee follows the shin, once it is past the knee.
      let of = pairs[0];
      if (pairs[1]) {
        const past = w.subVectors(p, pairs[0][0].a).dot(pairs[0][0].along) / pairs[0][0].along.lengthSq();
        if (past > 1) of = pairs[1];
      }
      const list = [...others.map(([b, x]) => [b, (x / rest) * (1 - go)]), [skeleton.bones.indexOf(of[0].bone), go * s], [skeleton.bones.indexOf(of[1].bone), go * (1 - s)]].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const sum = list.reduce((t, x) => t + x[1], 0);
      for (let k = 0; k < 4; k++) {
        index[i * 4 + k] = list[k]?.[0] ?? 0;
        weight[i * 4 + k] = list[k] ? list[k][1] / sum : 0;
      }
    }
    geometry.setAttribute('skinIndex', new BufferAttribute(index, 4));
    geometry.setAttribute('skinWeight', new BufferAttribute(weight, 4));
  }

  /** @internal */
  _patch() {
    const { garment, uniforms, limbs } = this;
    const head = `attribute float gingaFree;\nattribute vec${Math.max(2, limbs.length)} gingaSkin;\nuniform vec4 gingaRest[${limbs.length * 2}];\nuniform vec4 gingaLimb[${limbs.length * 2}];\nuniform mat3 gingaTurn[${limbs.length}];\nuniform vec3 gingaLag;\n`;
    const patch = (material, lit, from = material) => {
      const before = from.onBeforeCompile;
      const key = from === material ? '' : from.customProgramCacheKey?.() ?? '';
      material.onBeforeCompile = function (shader, renderer) {
        before?.call(this, shader, renderer);
        Object.assign(shader.uniforms, uniforms);
        const flat = lit && !/varying vec3 vNormal|normal_pars_vertex/.test(shader.vertexShader);
        shader.vertexShader = (lit && !flat ? '#ifndef FLAT_SHADED\n#define GINGA_LIT\n#endif\n' : '') + head + shader.vertexShader.replace('#include <skinning_vertex>', `#include <skinning_vertex>\n${GLSL(limbs.length)}`);
      };
      material.customProgramCacheKey = () => `${key}ginga-drape-${limbs.length}${lit}`;
      material.needsUpdate = true;
      return material;
    };
    // The same material on something else would lose the attributes this needs.
    this.was = garment.material;
    this.depthWas = garment.customDepthMaterial;
    // A clone leaves out what somebody else added to the shader.
    const own = (x) => patch(x.clone(), true, x);
    garment.material = Array.isArray(this.was) ? this.was.map(own) : own(this.was);
    garment.customDepthMaterial = patch(new MeshDepthMaterial({ depthPacking: RGBADepthPacking }), false);
  }

  /** Once per frame, after the mixers and after `ginga.update()`. */
  update(dt) {
    const { garment, limbs, uniforms, spring } = this;
    garment.updateWorldMatrix(true, false);
    const into = m.copy(garment.matrixWorld).invert();
    this.here = into.getMaxScaleOnAxis() * this.size;
    limbs.forEach((l, i) => {
      l.bone.updateWorldMatrix(true, false);
      const pose = m2.multiplyMatrices(into, l.bone.matrixWorld).multiply(l.into);
      const a = v.copy(l.a).applyMatrix4(pose);
      const b = w.copy(l.a).add(l.along).applyMatrix4(pose).sub(a);
      // A Mixamo file has its vertices in metres under an armature in centimetres.
      uniforms.gingaLimb.value[i * 2].set(a.x, a.y, a.z, b.length() / l.along.length());
      uniforms.gingaLimb.value[i * 2 + 1].set(b.x, b.y, b.z, 0);
      uniforms.gingaTurn.value[i].setFromMatrix4(pose);
    });
    // The hem is held by the waist and stays a little behind it.
    const at = n.setFromMatrixPosition(this.hips.matrixWorld);
    if (!spring.at || dt <= 0 || spring.at.distanceTo(at) > 2 * this.size) {
      (spring.at ??= new Vector3()).copy(at);
      if (dt > 0) (spring.speed.set(0, 0, 0), spring.bend.set(0, 0, 0), spring.going.set(0, 0, 0));
    } else if (this.lag > 0) {
      const t = Math.min(dt, 0.1);
      const speed = v.subVectors(at, spring.at).divideScalar(t);
      spring.at.copy(at);
      speed.y *= 0.35;
      const steps = Math.ceil(t / STEP);
      const h = t / steps;
      for (let k = 0; k < steps; k++) {
        const pushed = w.copy(spring.going);
        spring.going.lerp(speed, 1 - Math.exp(-14 * h));
        pushed.sub(spring.going).divideScalar(h).multiplyScalar(0.4 * this.lag);
        const run = spring.going.length();
        pushed.addScaledVector(spring.going, -0.24 * this.lag * run / this.size);
        spring.speed.addScaledVector(pushed, h).addScaledVector(spring.bend, -230 * h).multiplyScalar(Math.exp(-9.5 * h));
        spring.bend.addScaledVector(spring.speed, h);
      }
      const most = 0.07 * this.size * this.lag;
      if (spring.bend.length() > most) spring.bend.setLength(most);
    }
    uniforms.gingaLag.value.copy(spring.bend).applyMatrix3(m3.setFromMatrix4(into));
    return this;
  }

  /**
   * Where a vertex of the garment is on this frame, in the space of the garment. It is what the graphics card does, done here.
   * @param {boolean} [pushed] false for where the skinning alone leaves it
   */
  vertex(i, target = new Vector3(), pushed = true) {
    const { garment, uniforms, limbs } = this;
    const { position, gingaFree, gingaSkin } = garment.geometry.attributes;
    target.fromBufferAttribute(position, i);
    (garment.applyBoneTransform ?? garment.boneTransform).call(garment, i, target);
    const free = gingaFree.getX(i);
    if (!pushed || free <= 0) return target;
    target.addScaledVector(uniforms.gingaLag.value, free * free);
    const held = Math.min(free * 14, 1);
    for (let k = 0; k < limbs.length; k++) {
      const { need, face, radius, beside } = this._need(i, k, target, gingaSkin.array[i * gingaSkin.itemSize + k]);
      const soft = radius * 0.08;
      if (need > 0) target.addScaledVector(face, (need < soft ? (need * need) / (2 * soft) : need - soft / 2) * (1 - smooth((beside - radius) / (radius * 1.1))) * held);
    }
    return target;
  }

  /** @internal How far a point has to go to be outside a limb of this radius, on its own side of it. */
  _need(i, k, p, radius) {
    const { uniforms } = this;
    const [a, along] = [uniforms.gingaRest.value[k * 2], uniforms.gingaRest.value[k * 2 + 1]];
    const [top, d] = [uniforms.gingaLimb.value[k * 2], uniforms.gingaLimb.value[k * 2 + 1]];
    const at = (this.at ??= { face: new Vector3(), radius: 0, beside: 0, need: 0, u: 0 });
    const cut = v.fromBufferAttribute(this.garment.geometry.attributes.position, i).sub(a);
    cut.addScaledVector(along, -clamp(cut.dot(along) / (along.x ** 2 + along.y ** 2 + along.z ** 2), 0, 1));
    at.face.copy(cut).applyMatrix3(uniforms.gingaTurn.value[k]);
    at.face.divideScalar(Math.max(at.face.length(), 1e-6));
    const out = w.copy(p).sub(top);
    at.u = clamp(out.dot(d) / (d.x ** 2 + d.y ** 2 + d.z ** 2), 0, 1);
    out.addScaledVector(d, -at.u);
    at.radius = radius * top.w;
    const height = out.dot(at.face);
    at.beside = out.addScaledVector(at.face, -height).length();
    at.need = Math.sqrt(Math.max(at.radius ** 2 - at.beside ** 2, 0)) - height;
    return at;
  }

  /**
   * How much of the loose part is inside a limb on this frame, from 0 to 1.
   * @param {boolean} [pushed] false for what the skinning alone would show
   */
  pierced(pushed = true) {
    const { gingaFree } = this.garment.geometry.attributes;
    const p = new Vector3();
    let bad = 0;
    let all = 0;
    for (let i = 0; i < gingaFree.count; i++) {
      if (gingaFree.getX(i) < 0.5) continue;
      all++;
      this.vertex(i, p, pushed);
      for (let k = 0; k < this.limbs.length; k++) {
        const { need, beside, radius, u } = this._need(i, k, p, this.skin[i * this.limbs.length + k]);
        // What was cut inside the body does not count, unless it goes deeper.
        if (beside < radius && u > 0 && u < 1 && need > 0.003 * this.here + this.inside[i * this.limbs.length + k] * (this.here / this.metre)) {
          bad++;
          break;
        }
      }
    }
    return all ? bad / all : 0;
  }

  /** Gives the garment back as it was. */
  dispose() {
    const { garment, geometryWas } = this;
    for (const x of [garment.material, garment.customDepthMaterial].flat()) x.dispose();
    garment.material = this.was;
    garment.customDepthMaterial = this.depthWas;
    const mine = garment.geometry;
    garment.geometry = geometryWas;
    // What it shares with the original is still in use.
    for (const name of Object.keys(mine.attributes)) if (mine.attributes[name] === geometryWas.attributes[name]) mine.deleteAttribute(name);
    mine.index = null;
    mine.dispose();
  }
}

/** Angles around a limb and heights along it where the skin is measured. */
const [AROUND, ALONG] = [16, 9];

/**
 * How far the skin is from the axis of a limb.
 * Returns a function that answers it for a point beside the limb, in the space of the garment at rest: the most around there, and right there.
 */
function girth(model, garment, { bone, end, into, a, along }) {
  const table = new Float32Array(AROUND * ALONG);
  const axis = along.clone().normalize();
  const length = along.length();
  const one = new Vector3(1, 0, 0);
  if (Math.abs(axis.x) > 0.8) one.set(0, 0, 1);
  one.addScaledVector(axis, -axis.dot(one)).normalize();
  const two = new Vector3().crossVectors(axis, one);
  /** Where a point falls in the table, in cells and with decimals, how far it is and how far along. */
  const cell = (p) => {
    const t = p.sub(a).dot(axis);
    p.addScaledVector(axis, -t);
    return [((Math.atan2(p.dot(two), p.dot(one)) / (2 * Math.PI) + 1) % 1) * AROUND, clamp(t / length, 0, 1) * (ALONG - 1), p.length(), t / length];
  };
  // Twist bones are the same limb.
  const own = new Set();
  const collect = (o) => o !== end && (own.add(o), o.children.forEach(collect));
  collect(bone);
  let found = 0;
  for (const mesh of skins(model, garment)) {
    const k = mesh.skeleton.bones.indexOf(bone);
    if (k < 0) continue;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const mine = mesh.skeleton.bones.map((b) => own.has(b));
    const to = into.clone().invert().multiply(mesh.skeleton.boneInverses[k]).multiply(mesh.bindMatrix);
    for (let i = 0; i < position.count; i++) {
      let much = 0;
      for (let z = 0; z < 4; z++) if (mine[nth(skinIndex, i, z)]) much += nth(skinWeight, i, z);
      if (much < 0.4) continue;
      const [x, y, far, t] = cell(new Vector3().fromBufferAttribute(position, i).applyMatrix4(to));
      if (t < -0.12 || t > 1.12) continue;
      const at = Math.round(y) * AROUND + (Math.round(x) % AROUND);
      table[at] = Math.max(table[at], far);
      found++;
    }
  }
  if (found < 12) throw new Error(`three-ginga: could not measure the limb of "${bone.name}". Pass { radius: 0.09 }`);
  for (let pass = 0; pass < AROUND + ALONG && table.includes(0); pass++) {
    const was = table.slice();
    for (let y = 0; y < ALONG; y++) {
      for (let x = 0; x < AROUND; x++) {
        const beside = [was[y * AROUND + ((x + 1) % AROUND)], was[y * AROUND + ((x + AROUND - 1) % AROUND)], y ? was[(y - 1) * AROUND + x] : 0, y < ALONG - 1 ? was[(y + 1) * AROUND + x] : 0];
        table[y * AROUND + x] ||= Math.max(...beside);
      }
    }
  }
  // The cloth slides a little over the limb, so its neighbours count too.
  const wide = table.map((_, i) => {
    const [x, y] = [i % AROUND, Math.floor(i / AROUND)];
    let far = 0;
    for (const k of [-1, 0, 1]) for (const j of [-1, 0, 1]) far = Math.max(far, table[clamp(y + j, 0, ALONG - 1) * AROUND + ((x + k + AROUND) % AROUND)]);
    return far;
  });
  return (point) => {
    const [x, y] = cell(point.clone());
    const [x0, y0] = [Math.floor(x) % AROUND, Math.min(Math.floor(y), ALONG - 2)];
    const [u, t] = [x % 1, y - y0];
    return [wide, table].map((of) => {
      const row = (r) => of[r * AROUND + x0] * (1 - u) + of[r * AROUND + ((x0 + 1) % AROUND)] * u;
      return row(y0) * (1 - t) + row(y0 + 1) * t;
    });
  };
}

/**
 * Keeps the legs inside a skirt, a shirt, a coat or loose shorts.
 * The loose part is shared between the two legs, pushed out of them on the graphics card, and stays a little behind when the character moves off.
 * @param {import('three').Object3D} model the character. It can be in any pose
 * @param {SkinnedMesh} garment on the same skeleton, or on one with the same bones
 * @returns {Drape} call its `update(dt)` once per frame
 */
export const drape = (model, garment, options) => new Drape(model, garment, options);
