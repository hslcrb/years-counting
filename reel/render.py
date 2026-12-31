"""The first song — 22 s vertical cut. See README.md for the shoot and render."""

import argparse
import json
import math
import os
import subprocess as sp
import time
from functools import lru_cache
from pathlib import Path

import cv2 as cv
import numpy as np
from PIL import Image, ImageDraw, ImageFont

cv.setNumThreads(1)
HERE = Path(__file__).resolve().parent
WORK = Path(os.environ.get("REEL_WORK", HERE / ".work"))
TAKES = WORK / "takes"
FONTS = HERE.parent / "node_modules/pretendard/dist/public/static/alternative"
FACES = {k: WORK / f"type/{k}.ttf" for k in ("ChosunGu", "YareuB", "YareuR")}
FACES.update({k: FONTS / f"Pretendard-{k}.ttf" for k in ("Bold", "Black", "Medium", "ExtraBold")})
W, H, FPS, COUNT = 1080, 1920, 30, 660
SAFE = (90, 300, 892, 1248)
CENTER = 493
WHITE, LEMON, ICE = (255, 255, 255), (255, 237, 100), (158, 213, 255)  # RGB
NAVY = (24, 9, 4)  # OpenCV uses BGR for pixels and drawing
rng = np.random.default_rng(20270101)
meta = json.loads((TAKES / "home.json").read_text())
dial = json.loads((TAKES / "clock.json").read_text())
assert meta["dpr"] == 3 and meta["width"] == 432 and meta["height"] == 896


def clamp(u):
    return min(1.0, max(0.0, u))


def smooth(u):
    v = clamp(u)
    return v * v * (3 - 2 * v)


def out(u):
    return 1 - (1 - clamp(u)) ** 4


def mix(a, b, u):
    return a + u * (b - a)


def read(path, mode=cv.IMREAD_COLOR):
    data = cv.imread(str(path), mode)
    if data is None:
        raise FileNotFoundError(path)
    return data


@lru_cache(16)
def take(name):
    return read(TAKES / f"{name}.jpg")


def xy(key, info=meta):
    box = info["boxes"][key]
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def camera(src, point, dest, zoom, angle=0):
    """Map a DOM focus in CSS pixels onto a screen point. Only resample once."""
    source = np.array(point) * 3
    m = cv.getRotationMatrix2D(source, angle, zoom / 3)
    m[:, 2] += np.array(dest) - source
    frame = cv.warpAffine(src, m, (W, H), borderValue=NAVY)
    return frame, lambda x, y: tuple(np.rint(m @ [x * 3, y * 3, 1]).astype(int))


@lru_cache(12)
def curtain(top, bottom, strength):
    y = np.arange(H)
    a = strength * np.maximum(np.clip((top - y) / 355, 0, 1), np.clip((y - bottom) / 400, 0, 1))
    return np.broadcast_to((255 * a * a * (3 - 2 * a))[:, None, None], (H, W, 3)).astype("uint8")


def shade(f, top=710, bottom=1410, strength=0.89):
    mask = curtain(top, bottom, strength)
    cv.subtract(f, cv.multiply(f, mask, scale=1 / 255), dst=f)
    cv.add(f, cv.multiply(mask, NAVY + (0,), scale=1 / 255), dst=f)


def over(f, sprite, x, y, opacity=1):
    # Straight-alpha, clipped to viewport. Operate only on the intersecting region.
    h, w = sprite.shape[:2]
    l, t = round(x - w / 2), round(y - h / 2)
    x0, y0, x1, y1 = max(l, 0), max(t, 0), min(l + w, W), min(t + h, H)
    if opacity <= 0 or x0 >= x1 or y0 >= y1:
        return
    layer = sprite[y0 - t : y1 - t, x0 - l : x1 - l]
    region = f[y0:y1, x0:x1]
    a = cv.cvtColor(layer[:, :, 3], cv.COLOR_GRAY2BGR)
    if opacity < 1:
        a = cv.convertScaleAbs(a, alpha=opacity)
    cv.add(
        cv.multiply(region, cv.bitwise_not(a), scale=1 / 255),
        cv.multiply(layer[:, :, :3], a, scale=1 / 255),
        dst=region,
    )


@lru_cache(96)
def typeset(text, face, size, rgb, tracking):
    font = ImageFont.truetype(str(FACES[face]), size * 2)
    im = Image.new("RGBA", (int(font.getlength(text)) + size * 4, size * 4))
    draw = ImageDraw.Draw(im)
    pen = float(size)
    for c in text:
        draw.text((round(pen), size * 2.6), c, fill=rgb, font=font, anchor="ls")
        pen += font.getlength(c) + 2 * tracking
    ink = im.crop(im.getbbox())
    ink = ink.resize((round(ink.width / 2), round(ink.height / 2)), Image.Resampling.LANCZOS)
    return cv.cvtColor(np.asarray(ink), cv.COLOR_RGBA2BGRA)


def caption(
    f,
    text,
    y,
    size,
    face="Black",
    color=WHITE,
    *,
    x=CENTER,
    tracking=-2,
    width=766,
    opacity=1.0,
    scale=1.0,
    tilt=0,
):
    if opacity <= 0.01:
        return
    im = typeset(text, face, size, color, tracking)
    h, w = im.shape[:2]
    z = min(1, width / w) * scale
    theta = math.radians(tilt)
    dw = math.ceil(z * (abs(w * math.cos(theta)) + abs(h * math.sin(theta))))
    dh = math.ceil(z * (abs(w * math.sin(theta)) + abs(h * math.cos(theta))))
    # Check all animated positions as well as all final holds. Shadow excluded.
    assert (
        x - dw / 2 >= SAFE[0]
        and x + dw / 2 <= SAFE[2]
        and y - dh / 2 >= SAFE[1]
        and y + dh / 2 <= SAFE[3]
    ), (text, x, y, dw, dh)
    m = cv.getRotationMatrix2D((w / 2, h / 2), tilt, z)
    m[:, 2] += [(dw - w) / 2 + 14, (dh - h) / 2 + 14]
    tile = cv.warpAffine(im, m, (dw + 28, dh + 28), flags=cv.INTER_CUBIC)
    shadow = np.empty_like(tile)
    shadow[:, :, :3] = (18, 5, 2)
    shadow[:, :, 3] = cv.GaussianBlur(cv.dilate(tile[:, :, 3], np.ones((5, 5), "uint8")), (23, 23), 5)
    over(f, shadow, x, y + 5, opacity * 0.9)
    over(f, tile, x, y, opacity)


def line(f, age, string, y=438, size=92, face="ExtraBold", color=WHITE, **opts):
    v = out(age / 0.23)
    caption(
        f,
        string,
        y + 36 * (1 - v),
        size,
        face,
        color,
        opacity=clamp(age * 10),
        scale=0.91 + 0.09 * v,
        **opts,
    )


def trace(f, vertices, amount, stroke=8, rgb=LEMON):
    points = np.array(vertices, np.float32)
    n = min(len(points), round(clamp(amount) * len(points)))
    if n > 1:
        cv.polylines(f, [np.rint(points[:n]).astype("int32")], False, rgb[::-1], stroke, cv.LINE_AA)


def marker(f, x, y, width, age):
    p = np.linspace(0, 1, 90)
    trace(
        f,
        list(zip(x + width * (p - 0.5), y - 30 * p * (1 - p) - 8 * p + 1.5 * np.sin(p * 6))),
        age * 4.2,
        9,
    )
    trace(
        f,
        list(zip(x + width * (0.45 - 0.78 * p), y + 6 - 19 * p * (1 - p) - 7 * (1 - p))),
        (age - 0.22) * 8,
        5,
    )


def star(f, x, y, r, rgb=LEMON, lean=0.16):
    path = []
    for j in range(8):
        ang = math.pi * j / 4 + lean
        k = r * (0.24 if j % 2 else 1)
        path.append((round(x + k * math.cos(ang)), round(y + 1.25 * k * math.sin(ang))))
    cv.fillPoly(f, [np.array(path)], rgb[::-1], cv.LINE_AA)


def tap(f, point, age):
    if 0 <= age < 0.45:
        v = age / 0.45
        overlay = f.copy()
        cv.circle(overlay, point, round(33 + 100 * out(v)), LEMON[::-1], 7, cv.LINE_AA)
        cv.circle(overlay, point, round(32 - 14 * v), WHITE, -1, cv.LINE_AA)
        cv.addWeighted(f, v, overlay, 1 - v, 0, dst=f)


def halo(f, x, y, radius, bgr):
    x, y, r = int(x), int(y), int(radius)
    l, t, right, bottom = max(0, x - r), max(0, y - r), min(W, x + r), min(H, y + r)
    if l >= right or t >= bottom:
        return
    dy, dx = np.ogrid[t - y : bottom - y, l - x : right - x]
    g = np.maximum(0, 1 - (dx * dx + dy * dy).astype("float32") / (r * r)) ** 4
    roi = f[t:bottom, l:right]
    cv.add(roi, (g[:, :, None] * np.asarray(bgr, np.float32)).astype("uint8"), dst=roi)


@lru_cache(1)
def backdrop():
    y, x = np.mgrid[:H, :W].astype("float32")
    b = np.exp(-((y - 412) ** 2 + (x - 339) ** 2) / 731000)
    c = np.exp(-((y - 1700) ** 2 + (x - 1090) ** 2) / 294000)
    field = np.stack((22 + 147 * b + 101 * c, 6 + 51 * b + 39 * c, 3 + 15 * b + 15 * c), axis=2)
    field += rng.normal(0, 2.4, (H, W, 1))
    return np.clip(field, 0, 255).astype("uint8")


stars = rng.uniform(size=(500, 5))


def sky(t):
    f = backdrop().copy()
    for i, (u, v, a, b, c) in enumerate(stars):
        x = round(u * W + 6 * math.sin(t + 5 * a))
        y = round((v * H - t * (5 + 21 * c)) % H)
        bright = (0.69 + 0.31 * math.sin(6 * t + 6 * b)) * (0.3 + 0.7 * a)
        color = (int(255 * bright), int(222 * bright), int(195 * bright))
        cv.circle(f, (x, y), 1 + int(a > 0.8), color, -1, cv.LINE_AA)
        if i < 23:
            halo(f, x, y, 33, (110 * bright, 55 * bright, 30 * bright))
            star(f, x, y, round(4 + bright * 11), color[::-1])
    return f


@lru_cache(1)
def vinyl():
    plate = read(WORK / "vinyl.png", cv.IMREAD_UNCHANGED)
    assert plate.shape == (1800, 1800, 4)
    return plate


def record(f, x, y, diameter, angle, tilt):
    # Light from the key stays in place while the centre label spins at 33 1/3.
    m = cv.getRotationMatrix2D((900, 900), angle - tilt, 1)
    m[:, 2] -= 558
    label = cv.warpAffine(vinyl(), m, (684, 684))
    disc = vinyl().copy()
    matte = cv.circle(np.zeros((684, 684), "uint8"), (342, 342), 339, 255, -1)
    cv.copyTo(label, matte, disc[558:1242, 558:1242])
    m = cv.getRotationMatrix2D((900, 900), tilt, diameter / 1760)
    m[:, 2] += [x - 900, y - 900]
    over(f, cv.warpAffine(disc, m, (W, H)), W / 2, H / 2)


def opener(t, end=False):
    f = sky(t)
    # The last and first frames share a label orientation for an in-feed loop.
    if not end:
        k = out(t / 0.6)
        rush = clamp((t - 1.76) / 0.24) ** 3
        d = 1660 - 360 * k - 58 * t + 2120 * rush
        y = 323 + 123 * k + 26 * t + 338 * rush
        rotation = 94 - t * 200
    else:
        k = out(t / 0.68)
        rush = smooth((t - 1.58) / 0.42)
        d = 850 + 360 * k + 450 * rush
        y = 180 + 245 * k - 102 * rush
        rotation = 494 - t * 200
    halo(f, 540, 920, 710, (65, 19, 11))
    record(f, 522, y, d, rotation, -8 + 11 * k + t * 3)
    if not end:
        v = 1 - smooth((t - 1.80) / 0.18)
        caption(
            f,
            "새해 첫 곡,",
            870 - 20 * k,
            272,
            "YareuB",
            WHITE,
            tilt=3,
            scale=1 - 0.09 * (1 - k),
            opacity=v,
        )
        caption(
            f,
            "아직도 초 세고 틀어?",
            1093 + 14 * (1 - k),
            92,
            "Black",
            LEMON,
            tilt=1,
            scale=1 - 0.07 * (1 - k),
            opacity=v,
            tracking=-3,
        )
        if v > 0.45:
            marker(f, 528, 1175, 248, t - 0.18)
            star(f, 124, 743, 33 + 6 * math.sin(t * 9))
            star(f, 867, 671, 53 + 9 * math.sin(t * 9))
            star(f, 821, 612, 19, WHITE)
    else:
        line(f, t + 0.09, "네 첫 곡은?", 834, 240, "YareuB", tilt=3)
        line(f, t + 0.04, "newyear.rhee.life", 1055, 105, "ExtraBold", LEMON)
        marker(f, CENTER, 1156, 603, t - 0.25)
        star(f, 836, 679, 42 + 10 * math.sin(t * 7))
        star(f, 156, 764, 23, WHITE)
    return f


def board(t):
    i = round(20 * t)
    source = read(TAKES / f"board{i}.jpg")
    k = out(t / 0.58)
    p = smooth((t - 0.64) / 0.66)
    q = smooth((t - 1.41) / 0.55)
    x, y = xy("home #playlist-open")
    zoom = 6.6 - 3.65 * k + 0.11 * t + 1.53 * q
    focus = (mix(315 - 93 * k, x, p), mix(571, y, p))
    f, pos = camera(source, focus, (518, 938), zoom, -7 + 10 * k - 4.5 * p)
    shade(f, 718, 1340, 0.95)
    line(f, t + 0.03, "딱 0시에 후렴 듣는 법", 429, 84)
    if t > 1.25:
        px, py = pos(x, y)
        a = np.linspace(-2, 4.55, 130)
        trace(
            f,
            list(zip(px + zoom * 92 * np.cos(a), py + zoom * 36 * np.sin(a) - 13 * np.cos(a))),
            (t - 1.28) * 3.2,
            7,
        )
        tap(f, pos(x + 48, y), t - 1.73)
    return f


@lru_cache(1)
def scroll_strip():
    # Stitch overlapping clipped captures at their actual CSS offsets. This lets
    # us ease the scroll at the output frame rate without dissolving the text.
    top = meta["scroll"]["top"]
    c = meta["boxes"]["music #playlist-list"]
    x, y, w, h = [round(c[k]) * 3 for k in ("x", "y", "width", "height")]
    crop = np.s_[y : y + h, x : x + w]
    stack = np.zeros((top * 3 + h, w, 3), np.uint8)
    stack[:h] = take("love")[crop]
    for i in range(1, 25):
        a = read(TAKES / f"scroll{i}.jpg") if i < 24 else take("loveEnd")[crop]
        dy = math.floor(i * top / 24 + 0.5) * 3
        stack[dy + h // 2 : dy + h] = a[h // 2 :]
    return crop, stack, top * 3


def library(t):
    v = out(t / 0.39)
    roll = smooth((t - 0.89) / 1.05)
    lock = out((t - 1.56) / 1.04)
    if t < 0.80:
        src = take("music")
    elif roll == 1:
        src = take("loveEnd")
    else:
        crop, stack, bottom = scroll_strip()
        src = take("love").copy()
        dy = round(roll * bottom)
        src[crop] = stack[dy : dy + src[crop].shape[0]]
    x, y = xy('loveEnd [data-track="40"]')
    focus = (mix(195 + 22 * v, x, lock), mix(343 + 118 * v + 24 * roll, y - 5, lock))
    f, pos = camera(
        src, focus, (504 + 62 * lock, 925), 3.57 - 0.71 * v + 3.56 * lock, 6 - 9 * v + 6.1 * lock
    )
    shade(f, 744, 1410, 0.95)
    line(f, t + 0.035, "71곡 중 하나 고르고", 432, 91, "Black", LEMON)
    tap(f, pos(*xy("love [role=tab][aria-selected=true]")), t - 0.63)
    tap(f, pos(x + 16, y + 6), t - 2.24)
    return f


def select(t):
    # Match cut from the album in the grid to the same sleeve in the player.
    _, y = xy('song [data-cue="136.77"]')
    move = smooth((t - 0.56) / 0.64)
    reveal = out(t / 0.39)
    lock = out((t - 1.22) / 0.98)
    pt = (mix(78 + 66 * reveal, 144 - 46 * lock, move), mix(184, y - 6, move))
    z = 6.5 - 2.68 * reveal + 2.55 * lock
    f, pos = camera(
        take("cue" if t >= 1.82 else "song"), pt, (mix(493, 510, move), 913), z, 3 - 5 * move + 3 * lock
    )
    shade(f, 755, 1390, 0.98)
    line(f, t + 0.04, "듣고 싶은 한 줄을", 396, 81)
    line(f, t - 1.16, "콕!", 533, 136, "YareuB", LEMON, tilt=5)
    tap(f, pos(117, y), t - 1.71)
    if t > 1.82:
        px, py = pos(96, y + 14)
        marker(f, px, py, 348, t - 1.82)
    return f


def booking(t):
    x, y = xy("song #playlist-arm")
    answer = smooth((t - 1.19) / 0.46)
    v = out(t / 0.57)
    # Continue a slow push during both reading holds. Anchor the line to the clock.
    zoom = 3.25 + 1.11 * v + 0.21 * t + 0.17 * answer + 0.23 * max(0, t - 1.67)
    src = take("armed" if t >= 1.09 else "cue")
    f, pos = camera(
        src,
        (mix(x + 47 - 47 * v, 179, answer), mix(y, 495, answer)),
        (511, 916),
        zoom,
        -3 + 4 * v - 1 * answer,
    )
    shade(f, 812, 1050, 0.97)
    if t < 1.24:
        line(f, t + 0.04, "자정에 맞추기", 414, 104, "Black", LEMON)
        line(f, t - 0.16, "한 번만 누르면", 543, 67, "ChosunGu")
    else:
        line(f, t - 1.22, "시작 시간은 자동으로", 433, 83)
        # Underline the real computed timestamp, not a typeset reproduction.
        px, py = pos(178, 507)
        marker(f, px, py + 12, 81 * zoom, t - 1.71)
    tap(f, pos(x + 53, y + 5), t - 0.96)
    return f


def countdown(t):
    i = round(t * FPS)
    a = t % 1
    # The 2nd, 3rd and 4th ticks land closer. Push through the last numeral.
    crash = clamp((t - 3.75) / 0.25) ** 3
    z = 2.63 + 0.085 * t + 0.25 * int(t) + 0.18 * (1 - out(a / 0.35)) + 3.8 * crash
    frame = read(TAKES / f"ring{i}.jpg")
    focus = xy("ring0 #final", dial)
    f, _ = camera(frame, focus, (514, 900), z, 0.45 * math.sin(t * 3))
    shade(f, 281, 1440, 0.8)
    return f


def burst(layer, left, top, radius, age, bgr, seed):
    """A decelerating spherical shell with ballistic fall and fading trails."""
    if age < 0 or age >= 1.54:
        return
    gen = np.random.default_rng(seed)
    halo(layer, left, top, 390, np.array(bgr) * 0.82 * (1 - out(age / 0.71)))
    a, z, speed, life = gen.uniform(size=(4, 152))
    length = radius * (0.45 + 0.55 * speed) * np.sqrt(1 - (z * 2 - 1) ** 2)
    vx, vy = np.cos(a * math.tau) * length, np.sin(a * math.tau) * length

    def coords(s):
        decay = 1 - np.exp(-2.64 * s)
        return (
            np.stack([left + vx * decay, top + vy * decay + 84 * s * s], axis=-1).round().astype("int32")
        )

    cur = coords(age)
    fade = np.clip((0.86 + 0.68 * life - age) * 1.8, 0, 1)
    flare = np.asarray(bgr) * fade[:, None]
    for j in range(1, 6):
        tail = coords(max(0, age - (0.024 + 0.017 * age) * j))
        colors = (flare * (0.85 - j * 0.15)).tolist()
        for p, q, c in zip(cur, tail, colors):
            cv.line(layer, tuple(p), tuple(q), c, 1, cv.LINE_AA)
        cur = tail
    for j, (p, c) in enumerate(zip(coords(age), flare)):
        if j % 6 == 0:
            star(layer, *p, 5, c[::-1].tolist())
        else:
            cv.circle(layer, tuple(p), 2, c.tolist(), -1, cv.LINE_AA)


def drop(t):
    v = out(t / 0.67)
    focus = xy("midnight #year", dial)
    f, _ = camera(take("midnight"), focus, (508, 829), 5.04 - 2.36 * v + 0.075 * t, -5.5 + 6.6 * v)
    shade(f, 704, 1377, 0.63)
    bursts = np.zeros_like(f)
    for n, (x, y, r, start, c) in enumerate(
        [
            (98, 469, 588, 0, (246, 198, 116)),
            (892, 317, 443, 0.1, (123, 215, 255)),
            (965, 1229, 603, 0.38, (255, 166, 78)),
            (245, 1440, 571, 0.59, (175, 206, 255)),
            (402, 180, 605, 1.01, (241, 157, 89)),
            (1040, 482, 525, 1.32, (127, 219, 255)),
            (29, 952, 416, 1.48, (255, 177, 94)),
        ]
    ):
        burst(bursts, x, y, r, t - start, c, 2027 + n)
    glow = cv.GaussianBlur(cv.resize(bursts, (270, 480), interpolation=cv.INTER_AREA), (11, 11), 2)
    cv.add(f, bursts, dst=f)
    cv.addWeighted(f, 1, cv.resize(glow, (W, H)), 1.5, 0, dst=f)
    line(f, t + 0.06, "0시에 딱!", 386, 86, "ExtraBold")
    line(f, t - 0.12, "예술이야", 550, 196, "YareuB", LEMON, tilt=4)
    star(f, 815, 502, 39 + 14 * math.sin(t * 9))
    star(f, 188, 580, 26)
    return f


def rolling(t):
    a = out(t / 0.68)
    p = smooth((t - 0.55) / 1.49)
    f, _ = camera(
        take("paper"),
        (149 + 58 * a + 28 * p, 283 + 43 * a + 89 * p),
        (512, 895),
        4.01 - 1.16 * a + 0.21 * p,
        8 - 11 * a + 4 * p,
    )
    shade(f, 805, 1420, 0.97)
    line(f, t + 0.04, "친구한텐", 377, 67, "ChosunGu")
    line(f, t - 0.09, "롤링페이퍼도!", 513, 111, "Black", LEMON)
    marker(f, 466, 615, 488, t - 0.34)
    return f


# Shot boundaries use integer frames so no rounding error accumulates.
SHOTS = [
    (0, opener),
    (60, board),
    (120, library),
    (195, select),
    (270, booking),
    (360, countdown),
    (480, drop),
    (540, rolling),
    (600, lambda t: opener(t, True)),
]


def edit(i):
    start, shot = next(cut for cut in reversed(SHOTS) if i >= cut[0])
    f = shot((i - start) / FPS)
    # Sweep into the next cut. For the downbeat we use a brief bloom instead.
    for cut in (60, 120, 270, 540, 600):
        d = i - cut
        if -4 <= d <= 1:
            width = int(43 * (1 - abs(d + 1) / 4) ** 2) * 2 + 1
            f = cv.blur(f, (1, width) if cut in (120, 270, 540) else (width, 1))
    if 479 <= i <= 487:
        flare = [34, 165, 113, 71, 46, 26, 12, 6, 2][i - 479]
        cv.add(f, (flare, flare, flare * 0.95, 0), dst=f)
    return f


def render():
    # Full-range sRGB BGR -> BT.709 limited range. Keep the sound master unchanged.
    cmd = [
        "ffmpeg",
        "-v",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "bgr24",
        "-s",
        f"{W}x{H}",
        "-framerate",
        str(FPS),
        "-i",
        "-",
        "-i",
        str(HERE / "score.flac"),
        "-map",
        "0:v",
        "-map",
        "1:a",
        "-vf",
        "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
        "-color_primaries",
        "bt709",
        "-colorspace",
        "bt709",
        "-color_trc",
        "bt709",
        "-color_range",
        "tv",
        "-c:v",
        "libx264",
        "-threads:v",
        "3",
        "-preset",
        "fast",
        "-crf",
        "16",
        "-profile:v",
        "high",
        "-level:v",
        "4.1",
        "-g",
        "60",
        "-movflags",
        "+faststart",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-map_metadata",
        "-1",
        str(WORK / "encoded.mp4"),
    ]
    t0 = time.monotonic()
    with sp.Popen(cmd, stdin=sp.PIPE) as proc:
        try:
            for i in range(COUNT):
                frame = edit(i)
                if i == 15:
                    cv.imwrite(str(HERE / "cover.jpg"), frame, [cv.IMWRITE_JPEG_QUALITY, 98])
                if i % 60 == 0:
                    print(f"{i:3} / {COUNT}  {time.monotonic() - t0:.1f} s", flush=True)
                proc.stdin.write(frame)
        finally:
            proc.stdin.close()
        if proc.wait():
            raise RuntimeError("encode failed")
    (WORK / "encoded.mp4").replace(HERE / "first-song.mp4")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--frames", nargs="+", type=int, help="preview isolated frames in the work directory")
    args = p.parse_args()
    if args.frames:
        for idx in args.frames:
            cv.imwrite(str(WORK / f"f{idx:03}.jpg"), edit(idx), [cv.IMWRITE_JPEG_QUALITY, 96])
    else:
        render()
