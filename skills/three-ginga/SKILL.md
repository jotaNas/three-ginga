---
name: three-ginga
description: "Use when humanoid characters in three.js or React Three Fiber go through each other, their own body or a ball, when an arm spins or a body jumps on a clip change, when a hand or foot must touch a point, when two hands must meet (handshake, high five, helping up), when arms must cross, when a palm rests on the floor, a dog or a body, when a foot stays planted, or when a character should copy a movement seen in a GIF or video."
---

# three-ginga

A post-animation layer for three.js: body-to-body contact, self-contact of the arms, pose inertia, reach, and hands that meet, and moves copied from a GIF. It runs after every `AnimationMixer` and before the render.

Install with `npm install three-ginga`. If it is not on npm yet, copy the `lib` folder next to this file into the project and import from its `src/index.js`. This is version 0.13. It needs three.js 0.137 or later: with an older one, update three.js first.

## Find the cause first

| What the person sees | What fixes it |
|---|---|
| Hand, arm or leg inside another character | `Ginga` contact |
| Whole bodies on the same spot | Steering or a minimum distance of about 0.4 m between centres, then contact |
| Character through a wall, floor or object | A physics engine such as Rapier, not this |
| Body jumps when the clip changes | `Ginga` inertia, plus `crossFadeTo` |
| Hand misses the ball, the handle, the wheel | `body.reach()` |
| Two hands that should be together are apart, or one goes through the other | `ginga.hold()`, version 0.5 or later. See "Hands" below |
| Hand should rest on a dog, a shoulder, a railing | `ginga.touch()`, version 0.5 or later |
| Hand under the floor, or not flat on it when getting up | `ground` in the options, plus `ginga.touch(body, hand, 'ground')`, version 0.6 or later |
| Crossed arms, hand on the hip, chest, knee, face or nape floats or sinks | `ginga.touch(body, hand, part)`, version 0.6 or later. See "Hands" |
| Foot against a wall or on a step slides while the body sways | `ginga.plant()`, version 0.6 or later |
| Hand or arm through the character's own chest, belly, head or thigh | `Ginga` self-contact, on by default (`self: true`, version 0.2 or later) |
| Foot or shin through a ball | `ginga.addBall(object, radius)`, version 0.3 or later |
| Arm spins or snaps on a fast move | `Ginga` inertia with the ceilings in `SPEED_LIMITS`, version 0.3 or later |
| A gesture, kick or celebration should look like one in a GIF or video | `body.play(move)`, version 0.4 or later. See "Copy a movement" below |
| Sleeve or skirt through the character's own body | Skin weights or cloth, not this |

## Set up

```js
import { Ginga } from 'three-ginga';

const ginga = new Ginga({ ground: 0 });
const body = ginga.add(gltf.scene); // after scene.add(), at its final scale

// each frame, in this order
mixer.update(dt);
model.position.copy(gamePosition);
body.reach('rightHand', point, weight); // only while it should hold
ginga.update(dt);
renderer.render(scene, camera);
```

- One `Ginga` for the whole scene. Characters in different instances do not see each other.
- Clone skinned models with `SkeletonUtils.clone`. A plain `clone()` shares the skeleton.
- Call `body.teleport()` after a respawn or a cut.
- Call `ginga.remove(body)` when the character leaves.
- Give the character that must not move `yields: 0.1`.
- In React Three Fiber, use the hook and never a `useFrame` of your own for `ginga.update()`: a character that is still loading subscribes its mixer later, and it would write over the correction.

```jsx
import { useGinga } from 'three-ginga/react'; // or lib/src/react.js
const ginga = new Ginga({ ground: 0 });       // outside the components, one for the scene
// in the character, after useAnimations(animations, group):
const body = useGinga(ginga, group);          // body.current is the Body
```

- FBX files are usually in centimetres and get a scale such as 0.01 or 0.1. Any scale works, as long as it is set before `add()`.
- Characters made only of a head and a trunk, as many toy monsters, have no limbs to solve: `add()` throws. Leave them out.

Bones with unknown names are found by the shape of the skeleton, so call `add()` while the character stands. If `add()` says that a bone does not hang from another, the file has a control rig: export it again with the deform bones only. If it throws about missing bones, list the names with `root.traverse((o) => o.isBone && console.log(o.name))` and pass them in `bones`.

## Hands

Contact keeps bodies apart, so on its own it never lets two hands meet. Do not fight it with two `reach()` calls on the same point: the wrists would go there, not the palms, and the contact would push them apart. Use a hold:

```js
const hold = ginga.shake(ana, leo);      // handshake. Once, not on every frame
if (done) hold.release();
const fold = ginga.crossArms(ana);       // arms crossed, nothing to animate
const clap = ginga.hold(ana, 'rightHand', leo, 'rightHand'); // palm on palm
const walk = ginga.hold(ana, 'leftHand', leo, 'rightHand', { lace: true, fadeIn: 0.5 }); // fingers between fingers
const pat = ginga.touch(leo, 'rightHand', dog.head, { radius: 0.1, side: new Vector3(0, 1, 0) });
```

- **The animation brings the hands close, the hold closes the gap.** Write or choose poses in which each hand is already in front, within about 30 cm. A hold from arms hanging down works, but looks like a magnet.
- **Start it when the arm is already going.** For a high five, start about 0.15 s before the clap, with `fadeIn: 0.14`, and release 0.1 s after it.
- **Place the bodies.** Face to face, centres 0.7 to 0.85 m apart. If `hold.reachable` is false, move the characters: never stretch the arm.
- **Somebody on the floor.** The model's position is not where the body is. Steer the helper by the hip bone of the other one, `body.bones.hips.getWorldPosition()`, turn to it, and lean the chest forward.
- **Dance or recorded pair.** Ask for each pair of hands once with `{ near: 0.12 }`. It holds and lets go with the animation.
- **Fingers between fingers.** `lace: true`, for a left hand and a right one, with both arms pointing about the same way. Give it half a second to come in, and let go before the arms part. It needs four fingers of three bones on both hands: with less, it is a plain hold.
- **Grip.** 0 for a clap, 0.5 to 0.7 to pull somebody up. For a handshake use `shake()`, not `hold()`: people do not meet palm on palm, they lock between thumb and index, on the diagonal, and the thumb closes last. Fingers stop where they meet the other hand.
- **Wrists.** Nobody shakes hands with the wrist at 90 degrees. The hold stops at `bend` (0.8 rad). When a wrist still looks folded, the elbow is in the wrong place: lower it, or bring the bodies apart, so that the forearm points to the other hand.
- **Petting.** Move `side` (it is read on every frame) back and forth over the head. The hand strokes on the surface.
- **Palm at a bad angle.** The library rolls the forearm and bends the wrist, but it cannot turn the elbow. If the palms still do not face each other, turn the elbow in the pose.
- **Check it:** `hold.distance` in metres on every frame while `hold.weight === 1`. It should stay under 0.015. Then look from close up at the palm, not only at the arm.
- **When the hand stops short.** On the own body, a hand that could only arrive with the forearm through the chest stays away, and `hold.touching` is false. Bring the other arm forward in the animation.
- **On the own body.** `ginga.touch(body, 'rightHand', 'leftUpperArm', { along: 0.7, grip: 0.7 })`. Parts: `head`, `body`, and left or right `UpperArm`, `LowerArm`, `Thigh`, `Knee`, `LowerLeg`. The pose puts the hand about there, within 15 cm, and the touch does the last centimetres. For somebody else's body, `{ body, part }`.
- **Over clothes.** The skin is not where the eye sees the body. Pass `clothes: shirtMesh`, or `padding` in metres when the cloth is moved in a shader.
- **Crossed arms.** Use `ginga.crossArms(body, { top: 'right' })`. About half of the people put the left arm on top, so vary it in a crowd. It goes over the mixer and over `body.pose()`, but another `body.play()` ends it. To write the pose by hand instead: decide which arm goes on top. That one gets the elbow forward and the touch on the other upper arm. The one below gets the elbow back and `'body'`. If both hands end up on top, the elbow of the upper arm is too far back.
- **On the ground.** Ask once with `'ground'`: it waits until the hand is within `near`. A hand on its back stays as it is.
- **Planted feet.** Give `at`, `normal` and `toes` in the world, not relative to the character: the root of a character sways. If the hips sway more than a few centimetres, calm them down too, or the knee will pump.
- A rig without an index and a little finger has no palm to read: the hands meet, but do not turn.

## Copy a movement from a GIF or video

Never write a movement from memory: it comes out generic, and the timing is what gives it away. Get the reference, read it frame by frame, then write it.

1. **Get the file.** Use the one the person gave. If they only named the movement, look for a GIF and confirm it is the one they mean. One person, whole body visible, no cut in the middle. The reference is for study: do not put it in the project or publish it.
2. **Read it.** The script is next to this file.

   ```sh
   pip install pillow "mediapipe==0.10.21"   # Python 3.9 to 3.12
   python scripts/gif_to_move.py kick.gif --from 0.4 --to 1.6
   ```

   It writes `kick.move.json` (the movement) and `kick.sheet.jpg` (every frame with its time and the skeleton that was found). Without MediaPipe, `--sheet-only` gives the frames, and you write the keys by hand from them.
3. **Open the sheet and look.** Yellow must be on the person's left limbs. If a frame jumps to somebody else, use `--crop x,y,w,h`. If the camera moves, or nobody leaves the floor, use `--no-air`. If the skeleton is wrong all the way, write the move by hand.
4. **Describe it before touching the keys**, with times: where it winds up, the fastest instant, where it holds, which part leads and which one follows, how far the body turns, when the feet leave the ground.
5. **Play it.** `body.play(move)` runs over the mixer, and contact, self-contact and inertia still apply. `mirror: true` swaps the sides, `loop: true` repeats, `body.pose(move, time)` shows one instant when the game has its own clock.
6. **Compare at the same times.** Render the character from the angle of the camera of the GIF, at the times on the sheet, and put both side by side. Fix the frame that differs most, and look again. Two or three rounds are normal. Then watch it at full speed: right poses with wrong timing still look wrong.

The reading is a draft. In a test with known answers, limbs were off by about 20 degrees on average. Depth is a guess, so arms that point at the camera and a side hidden behind the body are the first things to fix. Hands, head and feet are not read: add `head`, `leftHand` and `rightHand` by hand.

```js
const punch = {
  duration: 0.9, // seconds
  tracks: {
    // [time, [out, up, forward]]: out is away from the middle, on the side of that limb
    rightUpperArm: [[0, [0.3, -1, 0.1]], [0.25, [0.5, -0.4, -0.6]], [0.42, [0.2, 1, 0.3]], [0.6, [0.2, 1, 0.3]]],
    rightLowerArm: [[0, [0, -0.6, 0.8]], [0.25, [0.1, 0.9, 0.4]], [0.42, [0, 1, 0.1]]],
    turn: [[0, 0], [0.2, -40], [0.45, 35]],   // degrees of the whole body, positive to its left
    twist: [[0, 0], [0.2, -20], [0.45, 15]],  // degrees of the shoulders over the hips
    air: [[0.2, 0], [0.42, 0.45], [0.7, 0]], // metres the lowest foot is off the floor
  },
};
body.play(punch);
```

- Directions and not angles, so the same move works on any skeleton.
- The tracks are `chest`, `head`, and for each side `UpperArm`, `LowerArm`, `Hand`, `UpperLeg`, `LowerLeg`. Limbs left out keep the animation of the mixer: for a wave while walking, delete the legs.
- With `air`, the lowest foot is put on the floor (or that high over it) and the hips follow, on legs of any length. A move with `[[0, 0]]` never floats. `lift` moves the hips by hand instead; do not use both.
- The game owns the position: for a real jump, move the model and leave `air` out. Steps to the side are not read either.
- To hold a pose, repeat the key. The curve does not go past the keys.
- A blow that still looks soft: raise `loose` (3 by default).

## Joints that go too far

`new Ginga({ joints: true })` stops elbows, knees, hips, shoulders, trunk and ankles where a person stops. Means of healthy people: elbow 145 to 150 degrees, knee 138 to 142, hip 130 to 135 forward and about 18 back, ankle about 15 up and 55 to 60 pointed, neck 70 to each side. Everyday gestures use much less: when a pose needs the limit, move the next joint up the chain instead. A folded wrist is an elbow in the wrong place, and a twisted elbow is a shoulder in the wrong place.

## Check it with numbers

Do not judge by one screenshot. Play the real situation for a minute and count:

```js
const depth = a.overlap(b); // metres
```

For an arm against its own body, use `body.selfOverlap()`, which returns `{ hand, forearm, upperArm, arms }`, and count frames above 0.02.

Report the share of frames above 0.03 and above 0.08, with contact off and on, using the same random seed. Then look at the worst frame from close up. Also check that nothing trembles: the hands should not have more sudden changes of speed than before.

## Self-contact: what matters

- Add the body at its final look: the outline is measured on the skin of the model, once, in `add()`. After changing the mesh, `remove()` and `add()` again.
- Write poses relative to the chest bone, not to the root. The chest sways with the breath, and a hand tied to the root opens a gap and then goes in.
- Fix a bad pose at the source. The solver only takes the arm to the surface: it does not make crossed arms look right. In real crossed arms the elbows stay low by the ribs, the wrist only reaches the middle of the chest, and the hand rests on the other arm.
- Contact is allowed, penetration is not. The upper arm may stay up to 3 cm in, because it grows out of the torso.
- After anything that skips frames, call `teleport()`: it also clears the side each hand came from.
- When writing a solver of your own: take the shape from the skin (never one radius for the torso), remember the side the hand came from, push out at once, come back gently, and give up the way around when another part of the body closes it.

Studied for this: @pixiv/three-vrm-springbone (particles against colliders), arXiv 2611.09693 (shape from the skin, small allowed depth, upper arm apart), CozyClay PR 1166, and arXiv 2104.03176 (contact allowed, penetration not).

## Feet and balls

- Move the ball first, then call `ginga.update(dt)`. If the ball is placed after it, the contact is one frame late.
- The leg gives way and the ball stays: use the game or a physics engine to move the ball.
- **Kick that leaves before the foot arrives, or a foot that misses the ball:** `body.strike('rightFoot', { at: ball, radius: 0.11, time, direction, part: 'inside' })` on every frame, with `time` counting down to the hit and below zero after it, until -0.13. The game still launches the ball, at zero. For a fist: `at` is the head bone, `radius` about 0.1.
- When a foot jumps back on the frame of the hit, look for a wind-up pose that comes on again when the game clears its "about to kick" flag. That is a bug of the game, and no solver hides it.
- In a solver of your own, turn the foot first and solve the touch last. A touch solved before the last turn is off by the length of that turn.
- Check with `body.ballOverlap(ball)`, only on frames where the player is close to the ball.

## Fast arms

- Recorded clips: nothing to do. A punch, a kick or a sword attack goes through by itself.
- Poses made by code (procedural run, gestures, blends of your own): pass `strikes: 'asked'` to `new Ginga()` and call `body.strike('rightFoot')` on each frame of a kick, tackle or punch. Without it the run gets jerky, because an eased change of pose looks like a blow.
- If a blow still looks late, compare `body.bones.rightHand` with `inertia` on and off before changing a limit.

- Measure before changing: angular speed of the upper arm, forearm and hand relative to the chest, per frame. Skip frames where the character was teleported, or the cut will look like a glitch. A quick human arm is about 20 rad/s; more than 45 is a bug.
- A limit on acceleration alone does not stop a spike. A ceiling on speed does: 15 rad/s for the shoulder, 18 for the elbow, 12 for the wrist.
- Corrections can cause spikes too. Let them grow at about 4.5 m/s instead of all at once, and accept a hand a few centimetres in for a frame or two.

## Tune

| Symptom | Change |
|---|---|
| Still a little inside | `iterations: 5`, or `margin: 0.02` |
| Hand goes around the body too slowly or too fast | `slide`, 9 by default |
| The two hands go into each other | Pass `hands: true` to `add()` |
| Correction too abrupt | Lower `ease` to about 40, then `attack` to about 20 |
| A hold takes an arm through its own body | Raise `ease` to about 120, or `release()` the hold on that part of the dance |
| Limb lets go too fast | Lower `release` to about 5 |
| Slow with more than about 30 characters | Set `body.enabled = false` for the ones far from the camera |
| A blow should land hard | `body.strike(tip)` on each of its frames |
| Running or gestures made by code are jerky | `strikes: 'asked'` |

## Performance checks for scenes with many characters

- `renderer.info.render.calls`: merge still meshes that share a material, and let a single merged mesh cast their shadows.
- `renderer.info.memory`: leave and enter the scene twice. If the numbers grow, something is not disposed. `skeleton.dispose()` is the one most people forget, because each skeleton keeps a texture.
