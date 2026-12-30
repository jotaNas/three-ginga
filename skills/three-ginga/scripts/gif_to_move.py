#!/usr/bin/env python3
"""Reads the movement of one person in a GIF or video and writes a move for three-ginga.

    python gif_to_move.py kick.gif                    kick.move.json and kick.sheet.jpg
    python gif_to_move.py kick.gif --sheet-only       only the frames with their times (needs nothing but Pillow)
    python gif_to_move.py kick.gif --from 0.4 --to 1.6 --crop 120,0,300,400

The move comes from MediaPipe Pose, with the model that ships inside the package (Python 3.9 to 3.12):

    pip install pillow "mediapipe==0.10.21"
"""
import argparse, json, math, sys
from pathlib import Path

SIDES = {'left': 0, 'right': 1}
# MediaPipe landmark numbers, left then right.
SHOULDER, ELBOW, WRIST, HIP, KNEE, ANKLE, HEEL, TOE = (11, 12), (13, 14), (15, 16), (23, 24), (25, 26), (27, 28), (29, 30), (31, 32)
LIMBS = {'UpperArm': (SHOULDER, ELBOW), 'LowerArm': (ELBOW, WRIST), 'UpperLeg': (HIP, KNEE), 'LowerLeg': (KNEE, ANKLE)}
BODY = list(SHOULDER + ELBOW + WRIST + HIP + KNEE + ANKLE)
BONES = [(a[s], b[s]) for a, b in LIMBS.values() for s in (0, 1)] + [(11, 12), (23, 24), (11, 23), (12, 24)]


def read_frames(path, start, end, crop):
    """[(time in seconds, RGB image)]. A GIF holds each frame for its own time, so the times are not even."""
    from PIL import Image
    out, t = [], 0.0
    if Path(path).suffix.lower() in ('.gif', '.webp', '.png'):
        im = Image.open(path)
        for i in range(getattr(im, 'n_frames', 1)):
            im.seek(i)
            # Browsers show a delay under 20 ms as 100 ms.
            hold = im.info.get('duration', 100)
            hold = 100 if hold < 20 else hold
            if start <= t <= end:
                out.append((t, im.convert('RGB')))
            t += hold / 1000
    else:
        try:
            import cv2
        except ImportError:
            sys.exit('Reading a video needs OpenCV: pip install opencv-python')
        cap = cv2.VideoCapture(str(path))
        fps = cap.get(cv2.CAP_PROP_FPS) or 30
        i = 0
        while True:
            ok, frame = cap.read()
            if not ok or i / fps > end:
                break
            if i / fps >= start:
                out.append((i / fps, Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))))
            i += 1
    if not out:
        sys.exit(f'No frames between {start} and {end} s in {path}')
    if crop:
        x, y, w, h = crop
        out = [(t, im.crop((x, y, x + w, y + h))) for t, im in out]
    return out


def save_sheet(frames, path, points=None, most=40, width=1600):
    """All the frames on one image, each with its number and time. Look at this before writing or fixing a move."""
    from PIL import Image, ImageDraw
    step = max(1, math.ceil(len(frames) / most))
    chosen = list(range(0, len(frames), step))
    w0, h0 = frames[0][1].size
    cols = min(len(chosen), 8 if h0 >= w0 else 5)
    w = width // cols
    h = round(w * h0 / w0)
    sheet = Image.new('RGB', (w * cols, h * math.ceil(len(chosen) / cols)))
    for n, i in enumerate(chosen):
        t, im = frames[i]
        im = im.resize((w, h))
        d = ImageDraw.Draw(im)
        if points and points[i] is not None:
            p = points[i]['image']
            for a, b in BONES:
                colour = '#ffd21f' if a % 2 else '#3aa0ff'  # yellow: the person's left
                d.line([p[a][0] * w, p[a][1] * h, p[b][0] * w, p[b][1] * h], fill=colour, width=3)
        label = f'{i}  {t:.2f} s'
        d.rectangle([0, 0, d.textlength(label) + 8, 16], fill='black')
        d.text((4, 2), label, fill='white')
        sheet.paste(im, (n % cols * w, n // cols * h))
    sheet.save(path, quality=88)


def find_people(frames):
    """One entry per frame: metres around the hips (x right, y up, z towards the camera), the place on the image, and how visible each point is."""
    try:
        import mediapipe as mp
        import numpy as np
        Pose = mp.solutions.pose.Pose
    except (ImportError, AttributeError):
        sys.exit('Reading the pose needs MediaPipe 0.10 (Python 3.9 to 3.12): pip install "mediapipe==0.10.21"\nWith --sheet-only you get the frames, to write the move by hand.')
    size = np.array(frames[0][1].size, float)

    def look(pose, i, box=(0, 0, 1, 1)):
        x0, y0, x1, y1 = box
        im = frames[i][1]
        if box != (0, 0, 1, 1):
            im = im.crop((round(x0 * size[0]), round(y0 * size[1]), round(x1 * size[0]), round(y1 * size[1])))
        if im.height < 512:
            im = im.resize((round(im.width * 512 / im.height), 512))
        r = pose.process(np.asarray(im))
        if not r.pose_world_landmarks:
            return
        seen[i].append({
            'world': np.array([[p.x, -p.y, -p.z] for p in r.pose_world_landmarks.landmark]),
            'image': np.array([[x0 + p.x * (x1 - x0), y0 + p.y * (y1 - y0)] for p in r.pose_landmarks.landmark]),
            'seen': np.array([p.visibility for p in r.pose_landmarks.landmark]),
            'size': size,
        })

    # The detector misses or misplaces the person in some frames. So each frame is read in several ways:
    # alone, following the clip forwards and backwards, and close up.
    seen = [[] for _ in frames]
    order = range(len(frames))
    with Pose(static_image_mode=True, model_complexity=1, min_detection_confidence=0.3) as pose:
        for i in order:
            look(pose, i)
    for way in (order, reversed(order)):
        with Pose(static_image_mode=False, model_complexity=1, smooth_landmarks=False, min_detection_confidence=0.3, min_tracking_confidence=0.3) as pose:
            for i in way:
                look(pose, i)
                look(pose, i)
    boxes = [np.r_[c['image'].min(0), c['image'].max(0)] for one in seen for c in one if c['seen'][BODY].mean() > 0.6]
    if boxes:
        x0, y0 = np.percentile([b[:2] for b in boxes], 10, axis=0)
        x1, y1 = np.percentile([b[2:] for b in boxes], 90, axis=0)
        for margin in (0.12, 0.3):
            px, py = margin * (y1 - y0) * size[1] / size[0], margin * (y1 - y0)
            box = (max(0, x0 - px), max(0, y0 - py), min(1, x1 + px), min(1, y1 + py))
            with Pose(static_image_mode=True, model_complexity=1, min_detection_confidence=0.3) as pose:
                for i in order:
                    look(pose, i, box)

    # Then the readings that make the calmest sequence win (shortest path over the frames).
    if not any(seen):
        return [None] * len(frames)
    tall = np.median([np.ptp(c['image'][:, 1]) for one in seen for c in one])
    def fits(c):
        """How far the points on the image are from the body in metres seen from the front: a skeleton squeezed into half a person does not fit."""
        flat = (c['image'] * size * [1, -1])[BODY]
        real = c['world'][BODY][:, :2]
        flat, real = flat - flat.mean(0), real - real.mean(0)
        return np.linalg.norm(flat * (flat * real).sum() / (flat**2).sum() - real, axis=1).mean()
    own = lambda c: 1.2 * (1 - c['seen'][BODY].mean()) + 2 * abs(math.log(max(1e-3, np.ptp(c['image'][:, 1])) / tall)) + 8 * fits(c)
    def step(a, b):
        flat = np.linalg.norm((a['image'] - b['image'])[BODY] * size / size[1], axis=1).mean() / tall
        deep = np.linalg.norm((a['world'] - b['world'])[BODY], axis=1).mean()
        return 6 * flat + 2 * deep
    best, back, last = {}, {}, None
    for i in order:
        if not seen[i]:
            continue
        for k, c in enumerate(seen[i]):
            if last is None:
                best[i, k] = own(c)
                continue
            cost, j = min((best[last, j] + step(p, c) / (i - last), j) for j, p in enumerate(seen[last]))
            best[i, k], back[i, k] = cost + own(c), (last, j)
        last = i
    out = [None] * len(frames)
    at = min(((last, k) for k in range(len(seen[last]))), key=best.get)
    while at:
        out[at[0]] = seen[at[0]][at[1]]
        at = back.get(at)
    return out


def smooth(times, values, seen, width):
    """Weighted average over time, so that a badly seen frame leans on its neighbours."""
    import numpy as np
    out = np.empty_like(values)
    for i, t in enumerate(times):
        w = np.exp(-0.5 * ((times - t) / width) ** 2) * np.maximum(seen, 0.02) ** 2
        out[i] = (values * w[:, None]).sum(0) / w.sum()
    return out


def sample(keys, values, t):
    """The same curve the library uses: monotone cubic."""
    n = len(keys)
    if t <= keys[0]:
        return values[0]
    if t >= keys[-1]:
        return values[-1]
    i = next(k for k in range(1, n) if keys[k] >= t)
    out = []
    for c in range(len(values[0])):
        s = lambda a: (values[a + 1][c] - values[a][c]) / (keys[a + 1] - keys[a])
        def m(a):
            if a in (0, n - 1):
                return 0
            l, r = s(a - 1), s(a)
            return 0 if l * r <= 0 else 2 * l * r / (l + r)
        h = keys[i] - keys[i - 1]
        x = (t - keys[i - 1]) / h
        out.append((2 * x**3 - 3 * x**2 + 1) * values[i - 1][c] + (x**3 - 2 * x**2 + x) * h * m(i - 1) + (3 * x**2 - 2 * x**3) * values[i][c] + (x**3 - x**2) * h * m(i))
    return out


def along_arc(keys, values):
    """Directions far apart are joined by the arc between them, like in the library."""
    kt, kv = [], []
    for i, (t, v) in enumerate(zip(keys, values)):
        if i:
            a, turn = values[i - 1], math.radians(angle(values[i - 1], v))
            n = math.ceil(turn / 0.6)
            for k in range(1, n):
                f = k / n
                p, q = (math.sin((1 - f) * turn) / math.sin(turn), math.sin(f * turn) / math.sin(turn)) if turn < 3.1 else (1 - f, f)
                kt.append(keys[i - 1] + (t - keys[i - 1]) * f)
                kv.append([p * x + q * y for x, y in zip(a, v)])
        kt.append(t)
        kv.append(v)
    return kt, kv


def reduce_keys(times, values, wrong, limit):
    """Keeps the fewest keys that stay within `limit` of the original. Fewer keys are easier to fix by hand."""
    keep = {0, len(times) - 1}
    while len(keep) < len(times):
        k = sorted(keep)
        kt, kv = [times[i] for i in k], [values[i] for i in k]
        if wrong is angle:
            kt, kv = along_arc(kt, kv)
        errors = [0 if i in keep else wrong(sample(kt, kv, t), values[i]) for i, t in enumerate(times)]
        worst = max(range(len(times)), key=errors.__getitem__)
        if errors[worst] <= limit:
            break
        keep.add(worst)
    return sorted(keep)


def angle(a, b):
    d = sum(x * y for x, y in zip(a, b)) / max(1e-9, math.hypot(*a) * math.hypot(*b))
    return math.degrees(math.acos(max(-1, min(1, d))))


def build(frames, people, width, tolerance, with_air):
    import numpy as np
    good = [i for i, p in enumerate(people) if p is not None]
    if len(good) < 2:
        sys.exit('Nobody was found in the frames. Try --crop around one person, or write the move by hand from the sheet.')
    first = frames[good[0]][0]
    times = np.array([frames[i][0] - first for i in good])
    world = np.array([people[i]['world'] for i in good])
    seen = np.array([people[i]['seen'] for i in good])
    pair = lambda p: seen[:, list(p)].min(1)
    yaw_of = lambda p: np.degrees(np.arctan2(*[(world[:, p[0]] - world[:, p[1]])[:, k] for k in (2, 0)])) * -1
    # Left hip minus right hip points to the person's left; facing is a quarter turn from it.
    hips = np.degrees(np.unwrap(np.radians(yaw_of(HIP))))
    shoulders = yaw_of(SHOULDER)
    twist = (shoulders - hips + 180) % 360 - 180
    hips = smooth(times, hips[:, None], pair(HIP), width)[:, 0]
    twist = np.clip(smooth(times, twist[:, None], pair(SHOULDER), width)[:, 0], -60, 60)
    a = np.radians(hips)
    left = np.stack([np.cos(a), 0 * a, -np.sin(a)], 1)
    ahead = np.stack([np.sin(a), 0 * a, np.cos(a)], 1)
    tracks, weak = {}, []

    def aims(name, v, confidence, out):
        v = v / np.linalg.norm(v, axis=1, keepdims=True)
        d = np.stack([(v * left).sum(1) * out, v[:, 1], (v * ahead).sum(1)], 1)
        d = smooth(times, d, confidence, width)
        d /= np.maximum(1e-6, np.linalg.norm(d, axis=1, keepdims=True))
        k = reduce_keys(times, d.tolist(), angle, tolerance)
        tracks[name] = [[round(float(times[i]), 3), [round(float(x), 2) for x in d[i]]] for i in k]
        if np.mean(confidence < 0.5) > 0.25:
            weak.append(name)

    def number(name, v, limit):
        k = reduce_keys(times, [[float(x)] for x in v], lambda p, q: abs(p[0] - q[0]), limit)
        tracks[name] = [[round(float(times[i]), 3), round(float(v[i]), 2 if name == 'air' else 0)] for i in k]

    if np.ptp(hips) > 12:
        number('turn', hips - hips[0], 5)
    if np.ptp(twist) > 10:
        number('twist', twist, 4)
    middle = lambda p: world[:, list(p)].mean(1)
    aims('chest', middle(SHOULDER) - middle(HIP), np.minimum(pair(SHOULDER), pair(HIP)), 1)
    for side, s in SIDES.items():
        for part, (p, q) in LIMBS.items():
            aims(side + part, world[:, q[s]] - world[:, p[s]], seen[:, [p[s], q[s]]].min(1), 1 if s == 0 else -1)

    if with_air:
        # How far the lowest foot is over the floor. The library puts the hips where the legs ask for.
        size = np.array([people[i]['size'] for i in good], float)
        image = np.array([people[i]['image'] for i in good]) * size[:, None]
        body = list(SHOULDER + HIP + KNEE + ANKLE)
        spread = lambda p: np.sqrt(((p[:, body] - p[:, body].mean(1, keepdims=True)) ** 2).sum((1, 2)))
        metre = np.median(spread(world[:, :, :2]) / spread(image))
        lowest = image[:, list(HEEL + TOE), 1].max(1)
        height = (np.percentile(lowest, 90) - lowest) * metre
        # A step away from the camera also moves the foot up on the image, so only a clear jump counts.
        height = smooth(times, height[:, None], pair(ANKLE), width)[:, 0]
        height = np.where(height > 0.12, height, 0)
        number('air', height, 0.03)
    return {'duration': round(float(times[-1]), 3), 'tracks': tracks}, weak, len(frames) - len(good)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('file')
    ap.add_argument('--from', dest='start', type=float, default=0, help='seconds')
    ap.add_argument('--to', dest='end', type=float, default=math.inf, help='seconds')
    ap.add_argument('--crop', type=lambda s: [int(v) for v in s.split(',')], help='x,y,width,height around one person, in pixels')
    ap.add_argument('--smooth', type=float, default=0.035, help='seconds; more is calmer and less sharp')
    ap.add_argument('--tolerance', type=float, default=6, help='degrees a reduced track may differ from what was read')
    ap.add_argument('--no-air', action='store_true', help='keep a foot on the floor all the time; use it when the camera moves or nobody jumps')
    ap.add_argument('--sheet-only', action='store_true')
    ap.add_argument('--out', help='name of the results, without extension')
    o = ap.parse_args()
    out = o.out or str(Path(o.file).with_suffix(''))
    frames = read_frames(o.file, o.start, o.end, o.crop)
    if o.sheet_only:
        save_sheet(frames, out + '.sheet.jpg')
        print(f'{len(frames)} frames, {frames[0][0]:.2f} to {frames[-1][0]:.2f} s: {out}.sheet.jpg')
        return
    people = find_people(frames)
    save_sheet(frames, out + '.sheet.jpg', people)
    move, weak, lost = build(frames, people, o.smooth, o.tolerance, not o.no_air)
    Path(out + '.move.json').write_text('{\n  "duration": %s,\n  "tracks": {\n%s\n  }\n}\n' % (move['duration'], ',\n'.join(f'    "{k}": {json.dumps(v)}' for k, v in move['tracks'].items())))
    print(f'{out}.move.json: {move["duration"]} s, {sum(map(len, move["tracks"].values()))} keys from {len(frames)} frames')
    print(f'{out}.sheet.jpg: check that yellow is on the left limbs of the person and that no frame jumps to somebody else')
    if lost:
        print(f'Nobody found in {lost} frames: the curve goes straight through them')
    if weak:
        print('Badly seen, fix by hand: ' + ', '.join(weak))


if __name__ == '__main__':
    main()
