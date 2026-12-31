---
name: three-ginga
description: "Use when humanoid characters in three.js or React Three Fiber look wrong when they move: bodies, hands, feet or legs go through each other or through clothes, feet slide, arms spin, a fall freezes, hands must meet or touch, a skirt or a knee pad does not fit, a move comes from a GIF, or a crowd is needed."
---

# three-ginga

A layer for three.js that runs after every `AnimationMixer` and before the render. It keeps characters out of each other and out of themselves, keeps feet where they land, gives weight to the body, makes hands meet, keeps legs inside skirts, and poses crowds of thousands.

```sh
npm install three-ginga three
```

Look at the version that was installed. `feet`, `weight`, `body.rest()` and `three-ginga/crowd` need 0.14 or later, `three-ginga/wear` needs 0.15, and a scale that changes after `add()`, `swept` and `ginga.report()` need 0.16. If npm has an older one, install from the repository: `npm install github:jotanas/three-ginga`. It needs three.js 0.137 or later. Every option, with measurements, is in `node_modules/three-ginga/README.md`: read the section you need there instead of guessing.

## Find the cause first

| What the person sees | What fixes it |
|---|---|
| Hand, arm or leg inside another character | Contact, on by default |
| Hand or arm through the character's own chest, head or thigh | Self-contact, on by default |
| Two hands swap sides in a clap, more at a low frame rate | 0.16 or later: `swept`, on by default. For palm on palm, `ginga.hold()` |
| Too much air, or still inside, next to somebody tall, short or scaled | 0.16 or later. The same scale on the three axes. Look at it with `ginga.report()` |
| Whole bodies on the same spot | Steering: about 0.4 m between centres. Then contact |
| Character through a wall or floor, objects that fall | A physics engine such as Rapier, not this |
| Feet slide, skate or moonwalk | `new Ginga({ ground: 0, feet: true })` |
| Feet spin when somebody turns on the spot | The same |
| It moves like a puppet: everything starts and stops together | `weight: 1` |
| Body jumps when the clip changes, or an arm spins | Inertia, on by default, plus `crossFadeTo` |
| Somebody falls and freezes with an arm or a leg in the air | `body.rest()` when the falling clip ends |
| Elbow or knee bends the wrong way, or too far | `joints: true` |
| Hand misses the handle, the wheel, the ball | `body.reach()` |
| Two hands that should be together are apart, or cross | `ginga.shake()` or `ginga.hold()` |
| Hand should rest on a dog, a shoulder, the hip, the floor | `ginga.touch()` |
| Arms should be crossed | `ginga.crossArms(body)` |
| Foot on a wall, a step or a pedal slides | `ginga.plant()` |
| Foot or shin through a ball | `ginga.addBall(object, radius)` |
| Kick or punch arrives late, early or beside | `body.strike()` |
| A gesture should look like the one in a GIF or video | `body.play(move)`. See "Copy a movement" |
| The stands or the street are empty, or full of still figures | `Crowd`. See "Crowds" |
| Legs through a skirt, a coat, loose shorts or the hem of a shirt | `drape()`. See "Clothes and pads" |
| Knee pad, sock or wristband floats, sinks in, or gets thin when the joint bends | `wrap()`. The same section |
| Sleeve through the own arm, cloth that must fold or fly | Skin weights or a cloth simulation, not this |

## Set up

```js
import { Ginga } from 'three-ginga';

const ginga = new Ginga({ ground: 0, feet: true, weight: 1 });
const body = ginga.add(gltf.scene); // after scene.add(), while it stands, at any size but 0. It may be scaled later

// each frame, in this order
mixer.update(dt);
model.position.copy(gamePosition);
body.reach('rightHand', point, weight); // only while it should hold
ginga.update(dt);
renderer.render(scene, camera);
```

- One `Ginga` for the whole scene. Characters in different instances do not see each other.
- Clone skinned models with `SkeletonUtils.clone`. A plain `clone()` shares the skeleton.
- Call `body.teleport()` after a respawn, a cut, or anything that skips frames, and `ginga.remove(body)` when the character leaves.
- `yields: 0.1` for the character that must not give way. `body.enabled = false` for the ones far from the camera.
- Poses made by code (a procedural run, blends of your own): pass `strikes: 'asked'` and call `body.strike(tip)` on each frame of a blow.
- If `add()` says that bones are missing, list them with `root.traverse((o) => o.isBone && console.log(o.name))` and pass them in `bones`. If it says that a bone does not hang from another, the file has a control rig: export only the deform bones.
- React Three Fiber: use the hook, never a `useFrame` of your own for `ginga.update()`. A character that is still loading would write over the correction.

```jsx
import { useGinga } from 'three-ginga/react';
const ginga = new Ginga({ ground: 0 }); // one, outside the components
const body = useGinga(ginga, group);    // in the character, after useAnimations. body.current is the Body
```

## Make it look alive

In the order of what gives it away the most. Do one, look, then the next.

1. **Feet.** A foot that slides ruins everything above it. `feet: true`.
2. **Weight.** The trunk leads, the arm comes after, the hand last. `weight: 1`, less for a robot.
3. **Timing from a reference.** Never write a movement from memory. See "Copy a movement".
4. **No mirror.** Two arms at the same height and angle look like a doll. In a run the arms go against the legs, and a balance arm is never the twin of the other.
5. **Hands.** Half closed and loose, not flat like a paddle. The wrist stays near straight: a folded wrist is an elbow in the wrong place.
6. **Nobody is ever still.** Breath in the chest, a blink every 2 to 6 seconds, the eyes go first, then the head, then the body.
7. **The body answers.** A shoulder gives way in a bump. A fall ends with `rest()`.
8. **Clothes.** A thigh through the skirt or a pad that floats is seen from far away. `drape()` and `wrap()`.
9. **People in the back**, each at another point of the clip.

Look at eight to twelve frames of the movement in a row, from close up, and again at full speed. One good frame proves nothing.

## Feet and weight

- `feet` needs `ground`, and the ground is flat. For stairs, use `plant()` on each step.
- It fits the stride from 75% to 130% of the clip. Further than that, change the `timeScale` of the action too: speed of the character divided by the speed of the clip.
- A leg given to `reach()`, `strike()` or `plant()` is left alone. Set `body.feet = false` to swim, climb, ride or fall.
- **Check it:** add up `body.footSlide(0)` once per frame, after `ginga.update()`, with `feet` off and on. Good: under 3 cm per second. It costs about 0.02 ms per character.
- `weight` does not change a still pose, and leaves alone a limb that has a target. If an exact pose comes out soft, turn it down for that scene.

## After a fall

```js
if (falling.time >= falling.getClip().duration) rest = body.rest(); // once, on the ground
if (gettingUp) rest.release();
```

It finishes a fall that was animated. It is not a ragdoll: for a body that falls down the stairs, use a physics engine.

## Hands

Contact keeps bodies apart, so on its own it never lets two hands meet. Do not fight it with two `reach()` calls on the same point: the wrists would go there, not the palms.

```js
const hold = ginga.shake(ana, leo);                                       // handshake. Once, not on every frame
ginga.hold(ana, 'rightHand', leo, 'rightHand', { grip: 0.6 });            // palm on palm, or pulling somebody up
ginga.hold(ana, 'leftHand', leo, 'rightHand', { lace: true, fadeIn: 0.5 }); // fingers between fingers
ginga.touch(leo, 'rightHand', dog.head, { radius: 0.1, side: up });       // move `side` back and forth to stroke
ginga.touch(ana, 'rightHand', 'leftUpperArm', { along: 0.7, grip: 0.7 }); // on the own body
ginga.touch(ana, 'leftHand', 'body', { clothes: shirtMesh });             // over a loose shirt
hold.release();
```

- **The animation brings the hands close, the hold closes the gap.** Choose poses with each hand already in front, within about 30 cm.
- **Place the bodies.** Face to face, centres 0.7 to 0.85 m apart. If `hold.reachable` is false, move the characters: never stretch the arm.
- **High five:** start 0.15 s before the clap, with `fadeIn: 0.14`, and release 0.1 s after it. When the hand swings in 0.15 s or less, also call `body.strike('rightHand')` on those frames.
- **Dance or recorded pair:** ask for each pair of hands once, with `{ near: 0.12 }`. It holds and lets go with the animation.
- **Somebody on the floor:** steer the helper by the hip bone of the other one, `body.bones.hips.getWorldPosition()`. The position of the model is not where the body is.
- **Palms that do not face each other:** turn the elbow in the pose. The library rolls the forearm and bends the wrist, not the elbow.
- **Crossed arms:** half of the people put the left arm on top. Vary `top` in a crowd.
- **Check it:** `hold.distance` under 0.015 m on every frame while `hold.weight === 1`. Then look at the palm from close up.

## Arms against the own body

- Add the body at its final look. The outline is measured on the skin, once, in `add()`: after changing the mesh, `remove()` it and `add()` it again. A change of scale is followed by itself.
- Write poses relative to the chest bone, not to the root. The chest sways with the breath, and a hand tied to the root opens a gap and then goes in.
- Fix a bad pose at the source. The solver only takes the arm to the surface.
- Contact is allowed, penetration is not. The upper arm may stay up to 3 cm in, because it grows out of the torso.
- A limit on acceleration alone does not stop an arm that spins. A ceiling on speed does: 15 rad/s for the shoulder, 18 for the elbow and 12 for the wrist, in `SPEED_LIMITS`. The price is a hand a few centimetres in for a frame or two.
- In a solver of your own: take the shape from the skin and never one radius for the torso, remember the side the hand came from, let the push grow at about 4.5 m/s, come back gently, and give up the way around when another part of the body closes it. Studied for this: @pixiv/three-vrm-springbone, arXiv 2611.09693, CozyClay PR 1166 and arXiv 2104.03176.

## Kicks, punches and balls

- Move the ball first, then call `ginga.update(dt)`, or the contact is one frame late. The leg gives way and the ball stays: moving it is the job of the game.
- `body.strike('rightFoot', { at: ball, radius: 0.11, time, direction, part: 'inside' })` on every frame, with `time` counting down to the hit and below zero after it, until -0.13. The game launches the ball at zero. For a fist, `at` is the head bone and `radius` about 0.1.
- A foot that jumps back on the frame of the hit is a wind-up pose that comes on again when the game clears its flag. Fix it in the game.
- In a solver of your own, turn the foot first and solve the touch last.

## Copy a movement from a GIF or video

1. **Get the file.** One person, whole body visible, no cut in the middle. It is for study: do not put it in the project.
2. **Read it.** The script comes in the package:

   ```sh
   pip install pillow "mediapipe==0.10.21"   # Python 3.9 to 3.12
   python node_modules/three-ginga/skills/three-ginga/scripts/gif_to_move.py wave.gif --from 0.4 --to 1.6
   ```

   It writes `wave.move.json` and `wave.sheet.jpg`, with every frame, its time and the skeleton it found. Without MediaPipe, `--sheet-only` gives the frames and you write the keys by hand.
3. **Open the sheet and look.** Yellow must be on the person's left limbs. `--crop x,y,w,h` when it jumps to somebody else, `--no-air` when nobody leaves the floor.
4. **Say it in words before touching the keys**, with times: where it winds up, the fastest instant, where it holds, which part leads, how far the body turns.
5. **Play it:** `body.play(move)` goes over the mixer. `mirror`, `loop`, `speed`, or `body.pose(move, time)` when the game has its own clock.
6. **Compare at the same times**, from the angle of the camera of the GIF, side by side. Fix the frame that differs most and look again. Two or three rounds are normal.

The reading is a draft: limbs are off by about 20 degrees on average, depth is a guess, and hands, head and feet are not read.

```js
const punch = {
  duration: 0.9, // seconds
  tracks: {
    // [time, [out, up, forward]]: out is away from the middle, on the side of that limb
    rightUpperArm: [[0, [0.3, -1, 0.1]], [0.25, [0.5, -0.4, -0.6]], [0.42, [0.2, 1, 0.3]]],
    rightLowerArm: [[0, [0, -0.6, 0.8]], [0.25, [0.1, 0.9, 0.4]], [0.42, [0, 1, 0.1]]],
    turn: [[0, 0], [0.2, -40], [0.45, 35]],  // degrees of the whole body
    twist: [[0, 0], [0.2, -20], [0.45, 15]], // degrees of the shoulders over the hips
    air: [[0.2, 0], [0.42, 0.45], [0.7, 0]], // metres the lowest foot is off the floor
  },
};
```

The tracks are `chest`, `head`, and for each side `UpperArm`, `LowerArm`, `Hand`, `UpperLeg`, `LowerLeg`. What is left out keeps the animation of the mixer. For a real jump, move the model and leave `air` out.

## Clothes and pads

```js
import { drape, wrap } from 'three-ginga/wear';
wrap(model, 'leftKnee', { pad: 0.012 });                              // knee pad. Once, nothing per frame
wrap(model, 'rightElbow', { above: 0.06, below: 0.065, pad: 0.01 });  // `pad` goes behind an elbow, in front of a knee
wrap(model, 'leftWrist', { above: 0.055, below: -0.005, thickness: 0.004, material }); // wristband: stops before the hand
wrap(model, 'leftAnkle', { above: 0.2, below: 0.03, material });      // sock
const hem = drape(model, skirt); // a SkinnedMesh the character already wears
hem.update(dt);                  // on each frame, after ginga.update()
```

- **Find out which it is.** Look at the garment standing still. If the body already comes out there, fix the model: `drape()` keeps the shape it was made with.
- Do not hang a cylinder on a bone and do not enlarge the skin mesh. Both show the limb as soon as the joint bends.
- `wrap()` goes over trousers and sleeves. If a slit of them shows behind a bent knee, the cloth has few polygons: raise `thickness` to about 0.01.
- Lengths are for somebody 1.75 m tall and follow the size of the character. Check from close up with the joint at 0, 45, 90 and 120 degrees, from the front, the side and behind.
- Below the knee, add the shins: `limbs: ['leftThigh', 'rightThigh', 'leftShin', 'rightShin']`.
- Stiff cloth, such as leather: `lag: 0.3, follow: 0.8`. A garment whose own weights are good: `follow: 0`.
- **Check it:** `hem.pierced(false)` is the share of the garment with a leg through it without the push, and `hem.pierced()` with it. Good: under 0.02 on every frame. It reads every vertex: use it in tests, not in the game.
- Both copy the material and add to its vertex shader. Change the copy, `skirt.material`. `WebGLRenderer` only.
- It is not a cloth simulation: no folds, no wind, no layer over another. Add folds with a normal map.

## Crowds

For people nobody touches: stands, streets, the back of the scene. One draw per mesh of the character, however many they are.

```js
import { Crowd, bakeCrowd } from 'three-ginga/crowd';
const baked = bakeCrowd(gltf.scene, gltf.animations); // once, at load
const crowd = new Crowd(baked, 2000, { castShadow: true });
scene.add(crowd);
crowd.set(i, { position, turn, color, clip: 'idle', time: Math.random() * 5, speed: 0.9 + Math.random() * 0.2 });
crowd.play(i, 'cheer', 0.4);    // when something happens, not all in the same frame
crowd.watch(i, ball.position);  // turns the head. On each frame
crowd.update(dt);               // on each frame
```

- **Use a light character**, one or two thousand triangles. `MeshoptSimplifier.simplify()` on the index, before baking, is enough.
- Give each person another `time` and `speed`, start reactions 0 to 0.5 s apart, and let one in five not react. People who move as one look like a machine.
- Move walkers at the speed of the clip times `speed`: nobody locks these feet.
- `WebGLRenderer` only. No morph targets, and a hat that is its own mesh is not shown.
- Empty seats between people look right. Every seat taken looks like a pattern.

## Check it with numbers

Do not judge by one screenshot. Play the real situation for a minute, with the same random seed, off and on:

```js
a.overlap(b);        // metres one body is inside the other: share of frames above 0.03 and 0.08
body.selfOverlap();  // { hand, forearm, upperArm, arms }: share of frames above 0.02
body.footSlide(0);   // metres the feet slid on this frame
body.ballOverlap(b); // only on frames where the character is close to the ball
```

Do it at 60 and at 15 frames per second, with `ginga.update(1 / 15)`: what only goes wrong at 15 goes through between two frames. And with a tall character next to a short one.

Then look at the worst frame from close up. Also check that nothing trembles: the hands should not have more sudden changes of speed than before. A quick human arm is about 20 rad/s, and more than 45 is a bug. Skip frames with a teleport.

## Tune

| Symptom | Change |
|---|---|
| Still a little inside | `iterations: 5`, or `margin: 0.02` |
| Hand goes around the body too slowly or too fast | `slide`, 9 by default |
| The two hands go into each other | `hands: true` in `add()` |
| Correction too abrupt | Lower `ease` to about 40, then `attack` to about 20 |
| A hold takes an arm through its own body | Raise `ease` to about 120, or release it on that part |
| Limb lets go too fast | Lower `release` to about 5 |
| Running or gestures made by code are jerky | `strikes: 'asked'` |
| None of these helps | Open an issue with what `console.log(ginga.report())` prints, the model and the clip |
| Head or hands swing too much | Lower `weight`, or the first number of that part in `WEIGHT`, before `add()` |

## When the light gives it away

Found the hard way, in shaders written around characters:

- **Black dots on hair or on far bodies** in an antialiased half-float target: the vertex colour leaves its range at the edge of a triangle and goes below zero. Clamp `vColor` where it is used.
- **Black dots or holes after bloom:** a `normalize()` of a zero vector. Read the target back and count values that are not finite or are below zero. It must be zero of them.
- **Shadow that does not follow** cloth, wind or instanced bodies: what moves in the vertex shader needs the same code in `customDepthMaterial`.
- **An effect that never shows:** code inside `#if NUM_DIR_LIGHTS == 1` does not run when there is a sun and a fill light.
- **Noise that swims:** a texture read by world position is only for things that do not move.
- **Two programs, one key:** after changing `onBeforeCompile`, give each variation its own `customProgramCacheKey`.
- **Something added to the shader is gone:** `material.clone()` leaves `onBeforeCompile` behind. Put it back on the copy.
- **Cloth or skin that explodes in one file and not in another:** the vertices are in metres and the armature in centimetres, so after `<skinning_vertex>` a length is 100 times what it was in `position`. Take the scale from the bone matrix, never from a constant.
- **Black pixels that come and go in a beam or a halo:** `pow()` of a number a little below zero. `max(x, 0.0)` first.

## Performance

- `renderer.info.render.calls`: merge still meshes that share a material, and let one merged mesh cast their shadows.
- `renderer.info.memory`: enter and leave the scene twice. If the numbers grow, something is not disposed. `skeleton.dispose()` is the one most people forget, because each skeleton keeps a texture.
- About 0.5 ms per frame for 2 characters in contact, 2 for 10 and 6 for 22. Past 30, turn off the far ones, or put them in a `Crowd`.
- A headless browser draws in software: it tells what is right, not how fast it is. Say so instead of promising a frame rate.
