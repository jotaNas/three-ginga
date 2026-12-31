import { AnimationMixer, BufferAttribute, Color, DataTexture, DataUtils, FloatType, Group, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, MeshDepthMaterial, MeshDistanceMaterial, NearestFilter, Quaternion, RGBAFormat, RGBADepthPacking, Vector3 } from 'three';
import { findBones, nth } from './rig.js';

/** Texels each person takes: place and turn; size, frame, next frame and mix; colour and how much of it; look; and the frame it is leaving. */
const TEXELS = 4;
const m = new Matrix4();
const p = new Vector3();
const q = new Quaternion();
const s = new Vector3();
const colour = new Color();
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Skins on the graphics card, from poses that are already in a texture. The same code for the image and for the shadow. */
const GLSL = /* glsl */ `
attribute float person;
attribute vec4 boneId;
attribute vec4 boneWeight;
attribute float ofHead;
uniform highp sampler2D gingaPoses;
uniform highp sampler2D gingaPeople;
uniform int gingaHead;
varying vec4 vGingaColor;
vec3 gingaTurn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void gingaBone(int bone, float frame, out vec4 turn, out vec4 place) {
  int row = int(floor(frame));
  vec4 a = texelFetch(gingaPoses, ivec2(bone * 2, row), 0);
  vec4 b = texelFetch(gingaPoses, ivec2(bone * 2, row + 1), 0);
  if (dot(a, b) < 0.0) b = -b;
  turn = normalize(mix(a, b, fract(frame)));
  place = mix(texelFetch(gingaPoses, ivec2(bone * 2 + 1, row), 0), texelFetch(gingaPoses, ivec2(bone * 2 + 1, row + 1), 0), fract(frame));
}
void gingaPose(float frame, vec3 v, vec3 n, out vec3 outV, out vec3 outN) {
  outV = vec3(0.0);
  outN = vec3(0.0);
  float sum = 0.0;
  for (int i = 0; i < 4; i++) {
    float w = boneWeight[i];
    if (w < 0.004) continue;
    vec4 turn, place;
    gingaBone(int(boneId[i] + 0.5), frame, turn, place);
    outV += w * (gingaTurn(turn, v) * place.w + place.xyz);
    outN += w * gingaTurn(turn, n);
    sum += w;
  }
  outV /= max(sum, 1e-4);
}
void gingaSkin(inout vec3 v, inout vec3 n) {
  int row = int(person + 0.5);
  vec4 where = texelFetch(gingaPeople, ivec2(0, row), 0);
  vec4 when = texelFetch(gingaPeople, ivec2(1, row), 0);
  vec4 look = texelFetch(gingaPeople, ivec2(3, row), 0);
  vGingaColor = texelFetch(gingaPeople, ivec2(2, row), 0);
  vec3 a, b, na, nb;
  gingaPose(when.y, v, n, a, na);
  if (when.w > 0.0) {
    gingaPose(when.z, v, n, b, nb);
    a = mix(a, b, when.w);
    na = mix(na, nb, when.w);
  }
  if (ofHead > 0.0 && gingaHead >= 0 && abs(look.x) + abs(look.y) > 0.001) {
    vec4 turn, neck;
    gingaBone(gingaHead, when.y, turn, neck);
    float cy = cos(look.x * ofHead), sy = sin(look.x * ofHead), cp = cos(look.y * ofHead), sp = sin(look.y * ofHead);
    mat3 r = mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy) * mat3(1.0, 0.0, 0.0, 0.0, cp, sp, 0.0, -sp, cp);
    a = neck.xyz + r * (a - neck.xyz);
    na = r * na;
  }
  float c = cos(where.w), d = sin(where.w);
  mat3 around = mat3(c, 0.0, -d, 0.0, 1.0, 0.0, d, 0.0, c);
  v = around * (a * when.x) + where.xyz;
  // A normal of zero becomes a black dot, or a hole in whatever blurs the image later.
  na = around * na;
  float size = length(na);
  n = size > 1e-3 ? na / size : vec3(0.0, 1.0, 0.0);
}
`;

function patch(material, uniforms, tints) {
  const before = material.onBeforeCompile;
  const key = material.customProgramCacheKey?.() ?? '';
  material.onBeforeCompile = (shader, renderer) => {
    before?.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = GLSL + shader.vertexShader
      .replace('void main() {', 'void main() {\nvec3 gingaPosition = position;\nvec3 gingaNormal = normal;\ngingaSkin(gingaPosition, gingaNormal);')
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = gingaNormal;\n#ifdef USE_TANGENT\nvec3 objectTangent = vec3(tangent.xyz);\n#endif')
      .replace('#include <begin_vertex>', 'vec3 transformed = gingaPosition;');
    if (tints) shader.fragmentShader = `varying vec4 vGingaColor;\n${shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vGingaColor.rgb, vGingaColor.a);')}`;
  };
  material.customProgramCacheKey = () => `${key}|ginga-crowd${tints ? '-tint' : ''}`;
  return material;
}

/**
 * Plays every clip once and writes the poses down, so that later a whole crowd costs one draw per mesh of the character.
 * @param {import('three').Object3D} model a rigged character. A light one: a few thousand triangles are plenty for somebody in a crowd
 * @param {import('three').AnimationClip[]} clips
 * @param {{fps?: number, inPlace?: boolean}} [options]
 *   `fps`: poses written per second. They are blended, so 15 to 20 is enough.
 *   `inPlace`: take out the distance a looping clip travels, because the crowd moves people by itself. True when left out
 * @returns {BakedCrowd}
 */
export function bakeCrowd(model, clips, { fps = 20, inPlace = true } = {}) {
  if (!clips?.length) throw new Error('three-ginga: bakeCrowd() needs at least one clip');
  const skinned = [];
  model.traverse((o) => o.isSkinnedMesh && skinned.push(o));
  if (!skinned.length) throw new Error('three-ginga: bakeCrowd() found no SkinnedMesh in the model');
  const before = [];
  model.traverse((o) => before.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
  model.updateWorldMatrix(true, true);

  // Meshes of the same character share their bones, but not always the pose in which each one was tied to them.
  const joints = [];
  const known = new Map();
  const jointOf = (bone, inverse) => {
    const key = `${bone.uuid}|${inverse ? inverse.elements.map((x) => x.toPrecision(6)).join() : 'joint'}`;
    if (!known.has(key)) known.set(key, joints.push({ bone, inverse }) - 1);
    return known.get(key);
  };
  let head = null;
  try {
    ({ head } = findBones(model));
  } catch {
    // Not a person. It can still be in a crowd, but it will not look around.
  }
  const inHead = (bone) => {
    for (let o = bone; o; o = o.parent) if (o === head) return true;
    return false;
  };
  const parts = skinned.map((mesh) => {
    const { geometry, skeleton } = mesh;
    const from = geometry.attributes;
    const count = from.position.count;
    const joint = skeleton.bones.map((bone, i) => jointOf(bone, skeleton.boneInverses[i]));
    const id = new Uint16Array(count * 4);
    const weight = new Float32Array(count * 4);
    const ofHead = new Float32Array(count);
    const turns = skeleton.bones.map((bone) => (head && inHead(bone) ? 1 : 0));
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < 4; k++) {
        const bone = nth(from.skinIndex, i, k);
        const w = nth(from.skinWeight, i, k);
        id[i * 4 + k] = joint[bone];
        weight[i * 4 + k] = w;
        ofHead[i] += w * turns[bone];
      }
    }
    const attributes = { ...from, boneId: new BufferAttribute(id, 4), boneWeight: new BufferAttribute(weight, 4), ofHead: new BufferAttribute(ofHead, 1) };
    delete attributes.skinIndex;
    delete attributes.skinWeight;
    if (!mesh.bindMatrix.equals(m.identity())) {
      attributes.position = from.position.clone().applyMatrix4(mesh.bindMatrix);
      if (from.normal) attributes.normal = from.normal.clone().transformDirection(mesh.bindMatrix);
    }
    return { attributes, index: geometry.index, groups: geometry.groups, material: mesh.material, name: mesh.name };
  });
  const headJoint = head ? jointOf(head, null) : -1;

  const table = {};
  let rows = 0;
  for (const clip of clips) {
    const frames = Math.max(1, Math.round(clip.duration * fps));
    // One pose more, for the last one to blend into.
    table[clip.name] = { start: rows, frames, duration: clip.duration };
    rows += frames + 1;
  }
  const width = joints.length * 2;
  const data = new Uint16Array(width * rows * 4);
  const mixer = new AnimationMixer(model);
  const home = new Matrix4();
  const hips = findRoot(skinned);
  for (const clip of clips) {
    const { start, frames, duration } = table[clip.name];
    const action = mixer.clipAction(clip).reset().play();
    const at = (t) => {
      // A hair before the end: a loop at its last instant is already back at the first.
      action.time = Math.min(t, duration * (1 - 1e-5));
      mixer.update(0);
      model.updateWorldMatrix(true, true);
      home.copy(model.matrixWorld).invert();
    };
    const travel = new Vector3();
    if (inPlace) {
      const place = () => p.setFromMatrixPosition(hips.matrixWorld).applyMatrix4(home).clone();
      at(0);
      const first = place();
      at(duration);
      travel.copy(place()).sub(first).setY(0);
    }
    for (let f = 0; f <= frames; f++) {
      const t = f / frames;
      at(t * duration);
      joints.forEach(({ bone, inverse }, j) => {
        m.multiplyMatrices(home, bone.matrixWorld);
        if (inverse) m.multiply(inverse);
        m.decompose(p, q, s);
        p.addScaledVector(travel, -t);
        const o = ((start + f) * width + j * 2) * 4;
        [q.x, q.y, q.z, q.w, p.x, p.y, p.z, (s.x + s.y + s.z) / 3].forEach((x, k) => (data[o + k] = DataUtils.toHalfFloat(x)));
      });
    }
    action.stop();
  }
  mixer.uncacheRoot(model);
  for (const [o, position, quaternion, scale] of before) {
    o.position.copy(position);
    o.quaternion.copy(quaternion);
    o.scale.copy(scale);
  }
  model.updateWorldMatrix(true, true);
  const poses = new DataTexture(data, width, rows, RGBAFormat, HalfFloatType);
  poses.minFilter = poses.magFilter = NearestFilter;
  poses.needsUpdate = true;
  return { parts, poses, clips: table, headJoint, joints: joints.length };
}

/** The bone that carries the body around: the first one above all the others. */
function findRoot(meshes) {
  let bone = meshes[0].skeleton.bones[0];
  while (bone.parent?.isBone) bone = bone.parent;
  return bone;
}

/**
 * Hundreds or thousands of people, each one in its own clip and at its own time, with one draw per mesh of the character.
 * They do not touch each other and nothing is solved for them: they are for the stands, the street and the back of the scene.
 */
export class Crowd extends Group {
  /**
   * @param {BakedCrowd} baked what `bakeCrowd()` returned. Several crowds can share it
   * @param {number} count
   * @param {{castShadow?: boolean, receiveShadow?: boolean, tint?: string[]}} [options]
   *   `tint`: names of the materials that take the colour of each person. All of them when left out
   */
  constructor(baked, count, { castShadow = false, receiveShadow = true, tint = null } = {}) {
    super();
    this.baked = baked;
    this.count = count;
    this.names = Object.keys(baked.clips);
    this.data = new Float32Array(count * TEXELS * 4);
    this.clip = new Int16Array(count);
    this.time = new Float32Array(count);
    this.speed = new Float32Array(count).fill(1);
    /** The clip each person is leaving, or -1. */
    this.from = new Int16Array(count).fill(-1);
    this.fromTime = new Float32Array(count);
    this.fade = new Float32Array(count);
    this.fades = new Float32Array(count);
    this.people = new DataTexture(this.data, TEXELS, count, RGBAFormat, FloatType);
    this.people.minFilter = this.people.magFilter = NearestFilter;
    for (let i = 0; i < count; i++) this.data.set([0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0], i * TEXELS * 4);
    const uniforms = { gingaPoses: { value: baked.poses }, gingaPeople: { value: this.people }, gingaHead: { value: baked.headJoint } };
    const ids = new InstancedBufferAttribute(Float32Array.from({ length: count }, (_, i) => i), 1);
    for (const part of baked.parts) {
      const geometry = new InstancedBufferGeometry();
      for (const [name, a] of Object.entries(part.attributes)) geometry.setAttribute(name, a);
      geometry.setAttribute('person', ids);
      geometry.setIndex(part.index);
      for (const g of part.groups) geometry.addGroup(g.start, g.count, g.materialIndex);
      geometry.instanceCount = count;
      const own = [part.material].flat().map((x) => patch(x.clone(), uniforms, !tint || tint.includes(x.name)));
      const mesh = new Mesh(geometry, Array.isArray(part.material) ? own : own[0]);
      mesh.name = part.name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      // The shape on the processor is one person at the origin: it says nothing about where the crowd is.
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
      const { map = null, alphaTest = 0, side } = own[0];
      mesh.customDepthMaterial = patch(new MeshDepthMaterial({ depthPacking: RGBADepthPacking, map: alphaTest ? map : null, alphaTest, side }), uniforms, false);
      mesh.customDistanceMaterial = patch(new MeshDistanceMaterial({ map: alphaTest ? map : null, alphaTest }), uniforms, false);
      this.add(mesh);
    }
    this.update(0);
  }

  /** @internal */
  index(name) {
    const i = this.names.indexOf(name);
    if (i < 0) throw new Error(`three-ginga: this crowd has no clip "${name}". It has ${this.names.join(', ')}`);
    return i;
  }

  /**
   * Places somebody, dresses them and says what they are doing. What is left out stays as it was.
   * @param {number} i
   * @param {{position?: Vector3, turn?: number, scale?: number, color?: import('three').ColorRepresentation, clip?: string, time?: number, speed?: number}} what
   *   `turn`: radians around the vertical. `time`: where in the clip to start, in seconds. Give each person another one, or they move as one
   */
  set(i, { position, turn, scale, color, clip, time, speed }) {
    const o = i * TEXELS * 4;
    if (position) this.data.set([position.x, position.y, position.z], o);
    if (turn !== undefined) this.data[o + 3] = turn;
    if (scale !== undefined) this.data[o + 4] = scale;
    if (color !== undefined) colour.set(color).toArray(this.data, o + 8);
    if (speed !== undefined) this.speed[i] = speed;
    if (clip !== undefined) {
      this.clip[i] = this.index(clip);
      this.from[i] = -1;
      if (time === undefined) this.time[i] = 0;
    }
    if (time !== undefined) this.time[i] = time;
    return this;
  }

  /** Goes from what somebody is doing to another clip, over `fade` seconds. Asked again for the same clip, it does nothing. */
  play(i, clip, fade = 0.35, time = 0) {
    const next = this.index(clip);
    if (this.clip[i] === next) return this;
    this.from[i] = fade > 0 ? this.clip[i] : -1;
    this.fromTime[i] = this.time[i];
    this.fade[i] = 0;
    this.fades[i] = fade;
    this.clip[i] = next;
    this.time[i] = time;
    return this;
  }

  /** Turns the head of somebody, over the clip: radians to its left and up. A person turns it about 1.2 to each side. */
  look(i, yaw, pitch = 0) {
    const o = i * TEXELS * 4 + 12;
    this.data[o] = yaw;
    this.data[o + 1] = -pitch;
    return this;
  }

  /** Turns the head of somebody towards a place, in the space of the crowd. `most`: radians to each side; past them, the head stays ahead. */
  watch(i, point, most = 1.2, height = 1.6) {
    const o = i * TEXELS * 4;
    const [x, y, z, turn, scale] = this.data.subarray(o, o + 5);
    const flat = Math.hypot(point.x - x, point.z - z);
    const yaw = Math.atan2(point.x - x, point.z - z) - turn;
    const wrapped = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    // Somebody who would have to look over the shoulder looks ahead, and does not snap from one side to the other.
    const share = clamp((Math.PI - Math.abs(wrapped)) / (Math.PI - most), 0, 1);
    return this.look(i, clamp(wrapped, -most, most) * (Math.abs(wrapped) > most ? share : 1), clamp(Math.atan2(point.y - y - height * scale, flat), -0.6, 0.5));
  }

  /** @internal The row of the pose texture for a time of a clip. */
  row(clip, time) {
    const { start, frames, duration } = this.baked.clips[this.names[clip]];
    if (!(duration > 0)) return start;
    const t = time / duration;
    return start + (t - Math.floor(t)) * frames;
  }

  /** Once per frame. Far away, 20 or 30 times per second look the same. */
  update(dt) {
    const { data } = this;
    for (let i = 0; i < this.count; i++) {
      const o = i * TEXELS * 4 + 4;
      this.time[i] += dt * this.speed[i];
      data[o + 1] = this.row(this.clip[i], this.time[i]);
      let mix = 0;
      if (this.from[i] >= 0) {
        this.fade[i] += dt;
        this.fromTime[i] += dt * this.speed[i];
        const u = clamp(this.fade[i] / this.fades[i], 0, 1);
        mix = 1 - u * u * (3 - 2 * u);
        if (u >= 1) this.from[i] = -1;
        else data[o + 2] = this.row(this.from[i], this.fromTime[i]);
      }
      data[o + 3] = mix;
    }
    this.people.needsUpdate = true;
    return this;
  }

  /** Frees what belongs to this crowd. What was baked stays, for the other crowds. */
  dispose() {
    this.removeFromParent();
    for (const mesh of this.children) {
      // The shape is shared with the other crowds. Only what is of this one goes.
      for (const name of Object.keys(mesh.geometry.attributes)) if (name !== 'person') mesh.geometry.deleteAttribute(name);
      mesh.geometry.setIndex(null);
      mesh.geometry.dispose();
      for (const x of [mesh.material].flat()) x.dispose();
      mesh.customDepthMaterial.dispose();
      mesh.customDistanceMaterial.dispose();
    }
    this.people.dispose();
  }
}
