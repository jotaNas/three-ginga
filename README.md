# three-ginga

Characters that do not walk through each other, for [three.js](https://threejs.org).

![The same salsa twice. On the left, without three-ginga, a red hand is inside the body of the partner. On the right, with it, the hand rests on the back.](docs/salsa.gif)

*Two people dancing salsa, recorded together and played on two mannequins, at half speed. Red is what is inside the other body.*

## Try it in the browser

| Demo | What you see |
|---|---|
| **[Salsa](https://jotanas.github.io/three-ginga/demo/salsa.html)** | Two dancers, with and without contact, side by side |
| **[Hands](https://jotanas.github.io/three-ginga/demo/hands.html)** | Handshake, high five, fingers interlaced, arms crossed, helping somebody up |
| **[Crowd](https://jotanas.github.io/three-ginga/demo/)** | Twelve people in lanes that are too tight. Turn the contact off and on |

![Handshake, high five, arms crossed, hand in hand with the fingers interlaced, helping somebody up and petting, each one with a close-up of the hands.](docs/hands.jpg)

*Nobody animated these hands. The palms turn to each other and each finger closes until it touches.*

## What it does

Physics engines keep a character out of the walls with one capsule around the whole body. Arms and legs come from animation clips, and clips know nothing about the person standing next to them. So hands go through chests.

three-ginga is a thin layer that runs after your animations and before the render:

- **Contact.** Bodies, arms and legs of different characters stop at each other's surface. Elbows and knees bend to make room.
- **Inertia.** A change of clip never makes a bone jump. Smooth motion goes through with no delay.
- **Reach.** Puts a hand or a foot on a point in the world, such as a ball or a door handle.
- **Hands.** A handshake, a high five, helping somebody up, arms crossed, a palm on the floor or on the hip: the palm turns, arrives on the surface and stays there.
- **Kicks and punches.** The foot or the fist arrives on time, touches the surface without going in, and goes on.
- **Planted feet.** A sole against a wall does not slide while the body breathes.
- **Moves from a GIF.** Reads how a person moves in a GIF or video and plays it on any character.

The library has no dependencies besides three.js. *Ginga* is the sway in the body of a Brazilian player.

[Leia em português](README.pt-BR.md)

![On the left, a GIF of a soldier running. On the right, another character doing the same run, read from that GIF.](docs/gif-to-move.gif)

*Left: a GIF. Right: a different character playing what was read from it, with no fixing by hand.*

## When to use something else

| You want | Look at |
|---|---|
| A character that does not go through walls, or objects that fall | A physics engine, such as [Rapier](https://rapier.rs) |
| Live motion from a webcam, with face and fingers | [Kalidokit](https://github.com/yeemachine/kalidokit) |
| Hands and bodies that do not go through each other, on animations you already have | This library |

They work together. Whatever moves the bones, three-ginga runs after it and corrects the contact.

## Install

```sh
npm install three-ginga three
```

## Use

```js
import { Ginga } from 'three-ginga';

const ginga = new Ginga();
const ana = ginga.add(anaModel.scene); // any rigged humanoid, already in the scene
const leo = ginga.add(leoModel.scene);

function frame(dt) {
  anaMixer.update(dt);
  leoMixer.update(dt);
  ana.reach('rightHand', ball.position, 0.8); // optional
  ginga.update(dt);                           // last thing before rendering
  renderer.render(scene, camera);
}
```

Bones are found by name in Mixamo, Ready Player Me, Unreal, VRM and Rigify skeletons. With names nobody knows, they are found by the shape of the skeleton, for a character that stands. When something is still missing, the error message says which bone it is, and you point at it:

```js
ginga.add(model, { bones: { leftLowerArm: 'Bone_017' } });
```

### Tested with

Characters by other people, with other proportions, clothes and skeletons, none of them part of this repository:

| Character | Skeleton | Works |
|---|---|---|
| Xbot, Soldier, Michelle (three.js examples) | Mixamo | Yes. The armour of the Soldier is thick: with his arms crossed, a forearm is 5 cm in it |
| Ready Player Me avatar | Ready Player Me | Yes |
| VRM 1.0 sample | VRM | Yes |
| CesiumMan (Khronos) | Names of its own, no fingers | Yes, by shape. Without fingers there is no palm: the hands meet but do not turn |
| RobotExpressive (three.js) | Control rig, hands and feet loose | No, and the error says why |
| Kira (three.js) | Only half of the body | No, and the error says why |

In 34 handshakes among five of them, at two sizes, 28 end with the palms together, facing each other and no arm inside the body. In four of the others, one of the two is too small to reach, and the hold does not start. In two, a forearm is 2.5 cm inside the armour.

## API

### `new Ginga(options)`

| Option | Default | What it does |
|---|---|---|
| `contact` | `true` | Keeps characters out of each other |
| `joints` | `false` | Stops elbows, knees, hips, shoulders, trunk and ankles where a person stops. `true`, or your own degrees: `{ elbow: 140 }` |
| `self` | `true` | Keeps each character's arms out of its own torso, neck, head, thighs and other arm |
| `slide` | `9` | How fast a hand goes around the body when the animation takes it through, in radians per second |
| `inertia` | `true` | Keeps bones from jumping when the clip changes |
| `strikes` | `'auto'` | Which fast movements keep their speed. `'asked'`: only the limbs given to `body.strike()`. See [Fast arms](#fast-arms) |
| `iterations` | `3` | Contact rounds per frame |
| `margin` | `0.01` | Metres of air left between two adults |
| `attack`, `release` | `38`, `9` | How fast a correction comes in and goes away, per second |
| `fade` | `0.075` | Seconds an inertia offset takes to shrink to about a third |
| `ease` | `60` | How fast the correction of a hand may speed up or stop, in metres per second squared. `0` turns it off |
| `ground` | `null` | Height of a flat ground. Feet are not pushed below it, and no hand goes under it |

`joints: true` stops each joint where a person stops, with the last 10 degrees getting harder instead of a wall. The degrees are in `JOINT_RANGES`. Elbow, knee, hip and ankle come from [measurements of 674 healthy people](https://archive.cdc.gov/www_cdc_gov/ncbddd/jointrom/index.html). Use it for animations made by hand, mixed from several clips or moved from one skeleton to another. A leg that stands is left alone. Turn it off for contortionists, cartoons and ragdolls.

Options can be changed at any time through `ginga.options`.

### `ginga.add(model, { bones, scale, yields })` → `Body`

`yields` says how much the character gives way. `1` is an even share. Close to `0`, everybody else goes around it: use it for the player who has the ball, or for a boss.

### `body.reach(tip, point, weight)`

`tip` is `leftHand`, `rightHand`, `leftFoot` or `rightFoot`. Call it on every frame in which it should hold. Raise and lower `weight` over a few frames for a soft start and end.

### `ginga.hold(a, 'rightHand', b, 'rightHand', options)` → `hold`

Joins the hands of two characters. Call it once, not on every frame:

```js
const hold = ginga.hold(ana, 'rightHand', leo, 'rightHand', { grip: 0.6 });
// later
hold.release();
```

| Option | Default | What it does |
|---|---|---|
| `at` | halfway between the hands | Where to meet: a `Vector3`, or a function that returns one |
| `near` | `null` | Hold only while the animation brings the palms closer than this, in metres. Good for dances: ask once and forget |
| `grip` | `0` | Closes the fingers, from 0 to 1. Each finger stops where it meets the other hand |
| `wrist` | `1.2` | Radians the wrist may turn to show the palm |
| `bend` | `0.8` | Most radians between the forearm and the hand, about 45 degrees. People bend a wrist little: past it, the hand gives in. A hand flat on the ground ignores it |
| `lace` | `false` | Fingers between fingers, as couples walk hand in hand. For a left hand and a right one. Each finger goes down between two knuckles and rests on the back of the other hand |
| `fadeIn`, `fadeOut` | `0.2`, `0.25` | Seconds to arrive and to let go |

`hold.touching`, `hold.distance` (metres), `hold.weight` and `hold.reachable` tell how it is going. While the arms are too short it lets go by itself, and comes back when they are not.

### `ginga.shake(a, b, { hand, pumps, ...options })` → `hold`

A handshake, as people do it: the hands lock at the skin between thumb and index finger, cross on the diagonal, the fingers close around the edge onto the back of the other hand, one after the other, and the thumb closes last. Then they shake from the elbow, `pumps` times, 2 by default. `hand` is `'right'` or `'left'`. The rest is as in `hold()`. The animation only has to bring the hands close.

### `ginga.crossArms(body, { top, clothes, padding, fadeIn, fadeOut })` → `fold`

Crosses the arms of any body with nothing animated: one goes over, with the hand on the other arm just above the elbow, and one goes under, with the hand tucked by the ribs. The elbows come forward by the depth of the chest, measured on the skin. `top` is `'right'` or `'left'`. It uses `body.play()`, so another move played on that body ends it. It goes over the mixer and over `body.pose()`. `fold.release()` lets go.

### `ginga.touch(body, 'rightHand', what, options)` → `hold`

Rests a palm on something and keeps it there. `what` is one of these:

| `what` | Example | Options of its own |
|---|---|---|
| Something round: an `Object3D`, a bone or a `Vector3` | the head of a dog | `radius` in metres, `side`: world direction the palm lands from. Move `side` back and forth to stroke |
| `'ground'` | getting up, a push-up | `near`: only while the palm is closer than this, 0.15 m by default. `height`: a number or `(x, z) => y`; `options.ground` when left out |
| A part of its own body: `'head'`, `'body'`, or `left`/`right` + `UpperArm`, `LowerArm`, `Thigh`, `Knee`, `LowerLeg` | arms crossed, hand on the hip, hand on the nape | `padding` in metres, or `clothes`: the mesh of the shirt. `along`: place on a limb, from 0 to 1. `side`: which side of the limb |
| `{ body, part }` | a hand on the shoulder of a friend | the same |

```js
ginga.touch(ana, 'rightHand', 'leftUpperArm', { along: 0.7, grip: 0.7 }); // holding the other arm
ginga.touch(ana, 'leftHand', 'body', { clothes: shirt });                 // hand on the hip, over a loose shirt
ginga.touch(leo, 'leftHand', 'ground');                                   // flat on the floor when it gets there
```

The part is only where to look: the palm goes to the skin closest to where the animation already has it. `grip`, `wrist`, `fadeIn` and `fadeOut` work as in `hold()`.

### `ginga.plant(body, 'rightFoot', { at, normal, toes, on })` → `plant`

Keeps the sole of a foot on one spot, whatever the hips do: against a wall, on a step, on a ball. `at` is the place of the middle of the sole, `normal` is where the surface looks and `toes` is where the toes point. What is left out comes from where the foot is now, so `ginga.plant(ana, 'leftFoot')` freezes it. With `on`, it moves with an object. `plant.release()` lets go, and it lets go by itself while the leg is too short. Add the body while it stands: the sole is read in `add()`.

### `body.strike(tip, { at, radius, time, direction, part, follow })`

Says that a limb is striking on this frame, and makes it land. Call it on every frame of the blow, until about 0.13 s after the hit.

```js
// seconds left until the hit; the game kicks the ball at zero
kick.time -= dt;
if (kick.time <= 0 && !kick.done) launch(ball);
if (kick.time > -0.13) ana.strike('rightFoot', { at: ball, radius: 0.11, time: kick.time, direction: aim, part: 'inside' });
```

The limb and the trunk keep the speed of the animation, and with `at` the foot meets the surface at zero, goes on behind the ball and never comes back. The touch is solved on the final pose, with the foot already turned: measured before that, it came out 13 cm away in our tests. A fist stops on what it hits, unless `follow: true`. Without `at` it only lets the speed through.

It does not make the kick. The animation has to bring the foot near the ball at about the right time.

### `body.play(move, { speed, mirror, loop, fadeIn, fadeOut, loose })`

Plays a move over whatever the mixer is doing. Limbs the move does not mention keep their animation. `body.stop()` lets go of it, and `body.pose(move, time)` shows one instant, for games with their own clock.

### `body.teleport()`

Call it when you move a character on purpose, so that the jump is not smoothed.

### `body.overlap(other)`

Depth, in metres, of the worst overlap between two characters. Good for tests.

### `body.selfOverlap()`

Depth, in metres, of this character's arms inside its own body: `{ hand, forearm, upperArm, arms }`. `arms` is one arm inside the other.

### `ginga.addBall(object, radius)` → `ball`

Keeps the feet and shins out of a ball. The leg gives way and the ball is not moved: moving it is the job of your game or physics engine. Move the ball before `ginga.update()`. `ginga.removeBall(ball)` takes it away and `body.ballOverlap(ball)` returns the depth in metres.

The contact is measured on points of the character's own foot, so a boot and a bare foot both work. In a test with several players around a ball, frames with a foot more than 2 cm inside the ball, among players close to it, went from 8.6% to 0.2% on the street and from 27.8% to 1.0% on the court.

## Moves from a GIF

```sh
pip install pillow "mediapipe==0.10.21"   # Python 3.9 to 3.12
python skills/three-ginga/scripts/gif_to_move.py kick.gif
```

This writes `kick.move.json` and `kick.sheet.jpg`, with every frame, its time and the skeleton that was found. Then:

```js
const kick = await (await fetch('kick.move.json')).json();
body.play(kick);
```

A move is a list of directions over time, `[out, up, forward]` for each limb, so it does not depend on the skeleton and is easy to fix by hand:

```json
{ "duration": 0.8, "tracks": { "rightUpperArm": [[0, [0.3, -1, 0]], [0.4, [0.2, 1, 0.3]]], "turn": [[0, 0], [0.4, 35]] } }
```

The pose is found by [MediaPipe Pose](https://github.com/google-ai-edge/mediapipe), on your machine. The script reads each frame in several ways, keeps the steadiest sequence and reduces it to few keys.

**It is a draft, not motion capture.** Measured on GIFs rendered from walk and run clips, so that the right answer was known, from three angles each: limbs were 17° to 23° off on average, 20° over all. Depth is a guess, the side hidden behind the body is worse, and hands, head and feet are not read. On real footage it was only checked by eye, on one 6 second phone video of a person dancing: found in all 181 frames, crossed legs included. Jumps have not been checked on real footage. A smooth mannequin with no face confused it: use people, or characters that look like people.

Use references you have the right to use, and do not add other people's GIFs to your project.

## React Three Fiber

```jsx
import { Ginga } from 'three-ginga';
import { useGinga } from 'three-ginga/react';

const ginga = new Ginga({ ground: 0 }); // one for the whole scene, outside the components

function Player() {
  const group = useRef();
  const { scene, animations } = useGLTF('/player.glb');
  const model = useMemo(() => SkeletonUtils.clone(scene), [scene]);
  const { actions } = useAnimations(animations, group);
  const body = useGinga(ginga, group); // after useAnimations
  // body.current.reach(...), ginga.shake(body.current, other.current)
  return <group ref={group}><primitive object={model} /></group>;
}
```

Do not write a `useFrame` for `ginga.update()`. A character that is still loading subscribes its mixer after yours, so the update runs first and the mixer writes over it. In a test, an arm stayed 8 cm inside the body that way, and 0 with the hook, with characters that come late and leave.

## Fast arms

Limiting the acceleration is not enough: a quick change of pose could still spin an arm at more than 100 rad/s for a frame, which reads as a glitch. Each joint of the arm now has a ceiling, in `SPEED_LIMITS`: 15 rad/s for the shoulder, 18 for the elbow, 12 for the wrist. The joints add up, so a throw is still fast.

A punch in the animation is let through. On its first frame it looks the same as a change of clip. Then they part: a blow keeps its speed or gains more, a change of clip is over, and a pose that a program eases into starts at its fastest and only slows down. Only the first goes through, up to twice the ceiling, and so does the stop at its end. On the clips of the [animation library](https://github.com/pmndrs/ecctrl) that comes with ecctrl, the hand is 0.6 cm behind on average in a cross and 0.5 in a sword attack, 14 at the worst instant. With no such rule it was 28 and 37 at the worst.

**When the poses are made by code**, pass `strikes: 'asked'` and call `body.strike()` for the kicks and punches. Measured on 2,300 frames of six characters with poses made by code, sudden changes of speed for each 1,000 frames:

| | Foot, running | Hand, running | Foot behind the pose in a kick or tackle |
|---|---|---|---|
| No inertia | 62 | 15 | 0 |
| 0.12 | 76 | 15 | 2.0 cm |
| `'auto'` | 61 | 9 | 4.4 cm |
| `'asked'` | 34 | 7 | 1.6 cm |

A push from self-contact also grows at the speed of a quick hand, 4.5 m/s, instead of all at once.

```js
import { SPEED_LIMITS } from 'three-ginga';
SPEED_LIMITS.lowerArm = 24; // before add()
```

The price: when the animation throws a hand into the body very fast, it can be a few centimetres in for a frame or two.

## Hands

[See them moving](https://jotanas.github.io/three-ginga/demo/hands.html).

Two hands that meet are not two bodies in the way of each other. Contact keeps them apart, so a hold does the opposite, in this order:

1. **Which way the palm looks** is read from the knuckles, and how thick it is, from the skin. It works in any pose and on any rig with an index and a little finger. Without fingers, the hands meet but do not turn.
2. **The two palms turn to each other**, half of the way each. The forearm rolls first and the wrist bends what is left. When a palm cannot look straight at the other, the hands touch with the side or the back that is there, as far apart as the shape of the two needs.
3. **They meet at the closest point both arms can reach**, and the elbows bend. The contact ignores these two forearms and hands, and only them.
4. **Fingers close until they meet something**, and the ones that would go into the other hand open, thumb included.
5. If one arm has to leave its own body, **the other hand goes after it**.

6. **The correction of each hand speeds up and slows down like an arm**, never at once (`ease`). When a hold would put an arm inside a body, the pair gives in towards the side where it is free.

Measured on the salsa of the demo with `{ near: 0.12 }`, on the three.js Xbot, 18.5 seconds, in the frames in which two hands are held:

| | Before (0.6) | Now |
|---|---|---|
| Palms less than 1.5 cm apart | 95.7% | 100% |
| A finger or thumb more than 6 mm inside the other hand | 51% | 11% |
| Sudden changes of speed of a hand, more than 3 cm per frame squared | 198 | 123 |
| The strong ones, more than 6 cm | 65 | 19 |

The animation alone has 90 sudden changes, 7 of them strong, and with contact only there are 119 and 13.

The price: an arm is more than 4 cm inside its own body in 1.5% of the readings, where it was 0.6%. The animation alone has 15.7%. For a dance in which the arms wrap around the bodies, a higher `ease` gives less of it and more sudden changes. See the [hands demo](https://jotanas.github.io/three-ginga/demo/hands.html).

![Arms crossed against a wall, and sitting with a hand on the floor. On the left, the animation alone. On the right, the palm on the arm, the sole on the wall and the hand flat on the floor.](docs/touch.jpg)

*Left: animation alone. Right: `touch()` on the other arm and on the ground, and `plant()` on the wall.*

Limits of `touch()`: arms, shins and knees are cylinders of an average adult, the head and the trunk are measured on the skin. With `clothes`, up to 2,000 points of each mesh are read on every frame, so use it for the characters close to the camera. The palm follows the cloth but does not press it.

## Self-contact

Every arm carries ten particles, from the upper arm to the finger tips. Each frame:

1. **The body is measured on its own skin.** Every bone of the spine, the head and the thighs gets an outline: how far the skin is at 7 heights and in 16 directions. A chest is wide and shallow, so one radius is always wrong somewhere. Without a skinned mesh, an average adult is used.
2. **A particle inside the outline is pushed to the surface**, and the bones keep their length. Touching is fine: crossed arms and hands on hips stay as they are.
3. **It remembers the side it came from.** A hand animated straight through the belly goes around it instead of popping out of the back.
4. **It leaves at once and returns gently**, so the arm does not tremble.

Measured with `node bench/self.mjs character.glb`, frames with a part more than 2 cm inside, on the three.js Xbot:

| Clip | Off | On |
|---|---|---|
| agree, forearm | 96% (4.0 cm) | 0% (0.4 cm) |
| headShake, forearm | 67% (4.1 cm) | 0% (0.4 cm) |

It costs up to about 0.3 ms per character while touching, much less when not.

The upper arm may stay up to 3 cm in, because it grows out of the torso. Fingers are not solved one by one. Pass `hands: true` to `add()` to also keep the two hands apart; by default they may join.

The ideas come from studying [@pixiv/three-vrm-springbone](https://github.com/pixiv/three-vrm) (particles against colliders), [Real-Time Self-Penetration Repair](https://arxiv.org/abs/2611.09693) (shape taken from the skin, a small allowed depth, upper arm treated apart), [CozyClay](https://github.com/HaD0Yun/CozyClay/pull/1166) and [On Self-Contact and Human Pose](https://arxiv.org/abs/2104.03176) (contact is allowed, penetration is not). No code was copied.

## What to expect

The salsa of the demo, 19 seconds at 60 frames per second, bodies measured as the capsules the library uses:

| Share of the frames | Without | With |
|---|---|---|
| An arm more than 3 cm inside the trunk or head of the partner | 14.2% | 0.2% |
| Any part more than 3 cm inside, hands that hold each other included | 36.6% | 1.0% |
| Any part more than 8 cm inside | 9.3% | 0.0% |

This table is without holds. What is left is almost all hand against hand, because they dance holding hands: that is what [`ginga.hold()`](#hands) is for. In a longer take, two hands still went 7 cm into each other for an instant. And a hand that flies past its own head may go around it and arrive a tenth of a second late.

Measured in `demo/`, with 12 Mixamo characters walking in lanes 40 cm apart, tighter than people do:

| Frames in which somebody is inside somebody | Off | On |
|---|---|---|
| more than 3 cm deep | 80% | 30% |
| more than 8 cm deep | 47% | 3% |

Cost on one core of a cloud machine, in a packed crowd where everybody touches somebody (`npm run bench`):

| Characters | ms per frame |
|---|---|
| 2 | 0.2 |
| 10 | 1.1 |
| 22 | 4.8 |
| 50 | 18 |

### Limits

- **It is not path planning.** It fixes arms, legs and shoulders. If your game sends two characters through the same spot, they will overlap: keep their centres about 40 cm apart.
- **It is not ragdoll or a physics engine.** Use [Rapier](https://rapier.rs) for walls, objects and falls. The two work well together.
- **Between characters, bodies are capsules.** Loose clothes, long hair, props and very stylised proportions are not measured.
- **Humanoids only**, with a uniform scale.
- **Moves do not travel.** They pose the body; moving it around the scene is up to your game.
- **Self-contact is for the arms.** Legs against each other are not solved, nor is loose clothing.

## Contributing

```sh
npm install
npm test
npm run bench
npm run demo
```

Useful next steps: spatial hashing for bigger crowds, foot locking while walking, finger poses, legs against each other.

There is also a skill for coding agents in [`skills/three-ginga`](skills/three-ginga/SKILL.md). It teaches them to find the cause of a glitch, to copy a movement from a GIF and to check the result.

## Credits

The salsa is motion of subjects 60 and 61 of the CMU Graphics Lab Motion Capture Database. The data used in this project was obtained from [mocap.cs.cmu.edu](http://mocap.cs.cmu.edu). The database was created with funding from NSF EIA-0196217. The BVH conversion is by Bruce Hahne. `tools/bvh-to-move.mjs` turns its files into moves. The mannequin is Xbot, from the three.js examples, and is loaded from there.

## License

[MIT](LICENSE)
