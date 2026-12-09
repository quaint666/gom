"""Draws the motif backgrounds in wwwroot/patterns as "tossed" tiles: each motif scattered over one 256 px tile at three sizes and
several angles, with small dots between, so the repeat does not read as a grid. A wider tile keeps the same marks farther apart: H
chose the lightest of three densities (192, 224 and 256 px) on 2026-12-06. Dots to weave are hand-drawn regular repeats; stripes,
diamonds, honeycomb, crosses, zigzag and fish scales are drawn here as regular repeats too, and bubbles as a tossed tile of circles.
Run it after changing a motif, then look at the backgrounds in Settings:

    python3 design/patterns.py

A motif is drawn around (0, 0) within about 26 px. The page tints a tile through a mask (see .backdrop in Styles/30-thread.css), so only the shape
counts: lines are black, and keep their width at every size (vector-effect). Everything is written as attributes, never a <style>,
so a tile never depends on how a browser treats a style sheet inside an image under the page's Content-Security-Policy. A motif near an edge is drawn again on the
other side, so the tile repeats without a seam.
"""
import math
import re
import pathlib

OUT = pathlib.Path(__file__).resolve().parent.parent / 'src' / 'Gom.Web' / 'wwwroot' / 'patterns'
BASE = 192   # the grid the places below are written on
TILE = 256   # the tile drawn: the places are spread over it, the marks keep their size
SPREAD = TILE / BASE
REACH = 30   # how far a motif at full size reaches from its centre

# Where each motif goes: x, y, size, angle. Staggered rows with jitter, three sizes.
_PLACES = [(30, 34, 1.0, -14), (118, 22, .62, 22), (170, 92, .9, 8), (76, 96, .7, -30),
           (22, 150, .66, 34), (120, 160, 1.0, -6), (66, 178, .5, 12), (162, 180, .5, -24)]
_DOTS = [(70, 40), (150, 56), (40, 100), (116, 108), (92, 140), (170, 140), (10, 80), (140, 6)]
PLACES = [(x * SPREAD, y * SPREAD, size, angle) for x, y, size, angle in _PLACES]
DOTS = [(x * SPREAD, y * SPREAD) for x, y in _DOTS]


def star(r, points=5, inner=.45):
    corners = []
    for i in range(points * 2):
        rr = r if i % 2 == 0 else r * inner
        a = math.radians(-90 + i * 180 / points)
        corners.append(f'{rr * math.cos(a):.1f} {rr * math.sin(a):.1f}')
    return 'M' + ' L'.join(corners) + 'Z'


def blossom(r):
    petals = ''.join(f'<circle cx="{r * 1.25 * math.cos(math.radians(-90 + i * 72)):.1f}" '
                     f'cy="{r * 1.25 * math.sin(math.radians(-90 + i * 72)):.1f}" r="{r}"/>' for i in range(5))
    return petals + f'<circle r="{r * .45:.1f}" class="f"/>'


def ticks():
    return ''.join(f'M{15 * math.cos(math.radians(a)):.1f} {15 * math.sin(math.radians(a)):.1f}'
                   f'L{19 * math.cos(math.radians(a)):.1f} {19 * math.sin(math.radians(a)):.1f}' for a in range(0, 360, 30))


def ear_of_rice():
    grains = ''.join(f'<ellipse cx="-5" cy="{-12 + i * 7}" rx="2.8" ry="5.2" transform="rotate(-38 -5 {-12 + i * 7})"/>'
                     f'<ellipse cx="5" cy="{-9 + i * 7}" rx="2.8" ry="5.2" transform="rotate(38 5 {-9 + i * 7})"/>' for i in range(5))
    return '<path d="M0 24Q3 6 0 -14"/>' + grains + '<ellipse cx="0" cy="-19" rx="2.8" ry="5.2"/>'


def petals(count, distance, length, width, turn=0):
    out = ''
    for i in range(count):
        a = turn + i * 360 / count
        cx, cy = distance * math.cos(math.radians(a)), distance * math.sin(math.radians(a))
        out += f'<ellipse cx="{cx:.1f}" cy="{cy:.1f}" rx="{width}" ry="{length}" transform="rotate({a + 90:.0f} {cx:.1f} {cy:.1f})"/>'
    return out


def chrysanthemum():
    """Three rings of rounded petals, long outside and short inside, round a dot."""
    return petals(13, 14, 7.5, 3.1) + petals(10, 8.5, 5.4, 2.7, 9) + petals(7, 4.2, 3.4, 2.1, 5) + '<circle r="1.6" class="f"/>'


# code: (the motif, how big it is drawn)
MOTIFS = {
    'bamboo': ('<path class="f" d="M-16 7C-9 -4 2 -10 16 -12C7 -3 -2 3 -16 7Z"/><path d="M-16 7L4 -4"/>', 1.0),
    'clouds': ('<path d="M-20 5c0-7 6-12 12-10 2-6 10-8 15-3 5-2 10 2 9 8 4 0 6 5 2 7H-16c-3 0-4-1-4-2z"/>'
               '<path d="M-2 1c2-2 5-2 6 1"/>', 1.0),
    'lotus': ('<path d="M0 -12c5 6 5 14 0 20-5-6-5-14 0-20z"/><path d="M0 8c-4-8-12-12-18-10 2 7 10 11 18 10z'
              'M0 8c4-8 12-12 18-10-2 7-10 11-18 10z"/><path d="M-14 12h28"/>', 1.0),
    'nonla': ('<path d="M-20 7Q0 14 20 7L0 -16Z"/><path d="M0 -16L-5 9.6M0 -16L5 9.6"/><path d="M-12 10Q-8 19 0 17"/>', 1.0),
    'drum': (f'<circle r="21"/><circle r="10"/><path d="{ticks()}"/><path class="f" d="{star(7, 6, .4)}"/>', .75),
    'blossom': (blossom(6), 1.0),
    'lantern': ('<path d="M0 -22v8"/><path d="M-6 -14h12"/><ellipse rx="12" ry="13"/><path d="M0 -13v26"/>'
                '<ellipse rx="5.5" ry="13"/><path d="M-6 14h12"/><path d="M-2 14v8M2 14v8"/>', 1.0),
    'koi': ('<path d="M-23 0C-15 -11 3 -11 11 0C3 11 -15 11 -23 0Z"/><path d="M11 0L23 -9Q20 0 23 9Z"/>'
            '<path d="M-9 -7Q-5 -14 0 -9"/><circle cx="-16" cy="-1.5" r="1.7" class="f"/>', 1.0),
    'stars': (f'<path d="{star(12)}"/>', 1.0),
    'hearts': ('<path d="M0 15C-24 -2 -14 -19 0 -8C14 -19 24 -2 0 15Z"/>', 1.0),
    'kites': ('<path d="M0 -20L12 -3L0 15L-12 -3Z"/><path d="M0 -20V15M-12 -3H12"/><path d="M0 15Q-7 21 -1 26Q6 31 0 36"/>'
              '<circle cx="-1" cy="25" r="1.8" class="f"/>', .8),
    'rice': (ear_of_rice(), .95),
    'banyan': ('<path d="M0 -19C11 -10 19 0 9 10C5 14 1 14 0 12C-1 14 -5 14 -9 10C-19 0 -11 -10 0 -19Z"/><path d="M0 -17V12M0 12V22"/>'
               '<path d="M0 -4L7 -10M0 -4L-7 -10M0 5L8 0M0 5L-8 0"/>', 1.0),
    'chrysanthemum': (chrysanthemum(), 1.0),
    'moons': ('<path d="M6.5 -16.8A18 18 0 1 0 13 12.5A15 15 0 1 1 6.5 -16.8Z"/>'
              f'<path class="f" d="{star(4.2)}"/><circle cx="19" cy="9" r="1.5" class="f"/>', 1.0),
    'banhchung': ('<path d="M-14 -14H14V14H-14Z"/><path d="M-14 -4H14M-14 4H14M-4 -14V14M4 -14V14"/>', 1.0),
    'boats': ('<path d="M-19 5H19L13 14H-13Z"/><path d="M1 5V-19"/><path d="M3 -17V2H16Z"/><path d="M-1 -12V2H-12Z"/>'
              '<path d="M-22 19Q-16 15 -11 19T0 19T11 19T22 19"/>', .95),
    'dragonfly': ('<path d="M0 -13V18"/><circle cx="0" cy="-16" r="3.2"/>'
                  '<ellipse cx="-11" cy="-6" rx="10" ry="3.4" transform="rotate(-10 -11 -6)"/><ellipse cx="11" cy="-6" rx="10" ry="3.4" transform="rotate(10 11 -6)"/>'
                  '<ellipse cx="-9" cy="2" rx="9" ry="3" transform="rotate(-6 -9 2)"/><ellipse cx="9" cy="2" rx="9" ry="3" transform="rotate(6 9 2)"/>', .95),
}

# How far a motif may turn from upright (the places' angles run about -30 to 34 degrees): a kite or a banyan leaf is only ever a little
# off its upright; a chrysanthemum may face any way. Motifs not named here use the places' own angles.
TURN = {'hearts': 24, 'kites': 45, 'rice': 32, 'banyan': 40, 'chrysanthemum': 180, 'moons': 40, 'banhchung': 35, 'boats': 25, 'dragonfly': 45}

# A motif made of many shapes is drawn once in <defs> and placed with <use>: the file stays small.
REUSE = {'rice', 'chrysanthemum', 'dragonfly'}


def copies(x, y, reach):
    """The places to draw something at (x, y): there, and again across each edge it comes near."""
    xs = [x] + [x + TILE for _ in [0] if x - reach < 0] + [x - TILE for _ in [0] if x + reach > TILE]
    ys = [y] + [y + TILE for _ in [0] if y - reach < 0] + [y - TILE for _ in [0] if y + reach > TILE]
    return [(cx, cy) for cx in xs for cy in ys]


def plain(svg):
    """Each shape spelt out with attributes: a filled one (class "f") black with no line, every other one a line that keeps its width."""
    svg = svg.replace(' class="f"', ' fill="#000" stroke="none"')
    return re.sub(r'<(path|circle|ellipse)(?![^>]*stroke="none")', r'<\1 vector-effect="non-scaling-stroke"', svg)


def tile(motif, size, turn=34, reuse=False):
    parts = []
    for x, y, scale, angle in PLACES:
        s = scale * size
        turned = max(-turn, min(turn, angle * turn / 34))
        for cx, cy in copies(x, y, REACH * s):
            put = f'translate({cx:.0f} {cy:.0f}) rotate({turned:.0f}) scale({s:.2f})'
            parts.append(f'<use href="#m" transform="{put}"/>' if reuse else f'<g transform="{put}">{motif}</g>')
    for x, y in DOTS:
        for cx, cy in copies(x, y, 2):
            parts.append(f'<circle cx="{cx:.0f}" cy="{cy:.0f}" r="1.8" fill="#000" stroke="none"/>')
    defs = f'<defs><g id="m">{plain(motif)}</g></defs>' if reuse else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{TILE}" height="{TILE}" viewBox="0 0 {TILE} {TILE}" fill="none" '
            'stroke="#000" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">'
            + defs + plain(''.join(parts)) + '</svg>\n')


def svg(width, height, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{width:g}" height="{height:g}" viewBox="0 0 {width:g} {height:g}" fill="none" stroke="#000" '
            'stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">' + plain(body) + '</svg>\n')


def hexagon(cx, cy, side, w):
    corners = [(cx, cy - side), (cx + w / 2, cy - side / 2), (cx + w / 2, cy + side / 2), (cx, cy + side), (cx - w / 2, cy + side / 2), (cx - w / 2, cy - side / 2)]
    return '<path d="M' + 'L'.join(f'{x:.2f} {y:.2f}' for x, y in corners) + 'Z"/>'


def bubbles():
    """Circles of every size, each with a small highlight, spread over the tile with jitter."""
    import random
    rng = random.Random(2)
    cell = TILE / 4
    items = []
    for i in range(4):
        for j in range(4):
            x = (i + .5) * cell + rng.uniform(-.38, .38) * cell
            y = (j + .5) * cell + rng.uniform(-.38, .38) * cell
            size = rng.uniform(.35, 1.2)
            rng.random()   # the angle the first drawing spent: keeps the layout H was shown
            for cx, cy in copies(x, y, 13 * size):
                items.append(f'<g transform="translate({cx:.0f} {cy:.0f}) scale({size:.2f})"><circle r="13"/><path d="M-7 -4A8 8 0 0 1 -2 -9"/></g>')
    return svg(TILE, TILE, ''.join(items))


# The regular repeats drawn here: each tile is one period of the pattern, so it joins itself without a seam.
SIDE = 16   # the honeycomb's cell, as tall as it is from corner to corner
HEX_W = 28  # and as wide as it is across, whole pixels so the tile joins itself without a hairline (a true hexagon is 27.71)
REGULAR = {
    'stripes': svg(34, 34, '<path d="M0 34L34 0M-9 9L9 -9M25 43L43 25"/>'),
    'diamonds': svg(52, 52, '<path d="M26 0L52 26L26 52L0 26Z"/><circle cx="26" cy="26" r="3" class="f"/>'),
    'honeycomb': svg(HEX_W, 3 * SIDE, ''.join(
        hexagon(cx, cy, SIDE, HEX_W) for cx, cy in [(HEX_W / 2, SIDE), (0, 2.5 * SIDE), (HEX_W, 2.5 * SIDE), (0, -.5 * SIDE), (HEX_W, -.5 * SIDE)])),
    'crosses': svg(48, 48, '<path d="M12 6V18M6 12H18M36 30V42M30 36H42"/>'),
    'zigzag': svg(48, 36, '<path d="M0 9L12 0L24 9L36 0L48 9M0 27L12 18L24 27L36 18L48 27"/>'),
    'scales': svg(44, 44, ''.join(f'<path d="M{cx - 22} {cy}a22 22 0 0 0 44 0M{cx - 11} {cy}a11 11 0 0 0 22 0"/>' for cx, cy in [(0, 0), (44, 0), (22, 22), (0, 44), (44, 44)])),
}


# The twelve backgrounds (2026-12-09): only these four are still drawn here; men, tiles, terrazzo, chanh, lotus, dao and rice were drawn
# apart from this file and are plain files in wwwroot/patterns now.
KEPT = {'nonla', 'banhchung', 'drum', 'blossom'}

if __name__ == '__main__':
    for code, (motif, size) in MOTIFS.items():
        if code not in KEPT: continue
        path = OUT / f'{code}.svg'
        path.write_text(tile(motif, size, TURN.get(code, 34), code in REUSE))
        print(f'{path.name:16} {path.stat().st_size:6} bytes')
    for code, text in {**REGULAR, 'bubbles': bubbles()}.items():
        if code not in KEPT: continue
        path = OUT / f'{code}.svg'
        path.write_text(text)
        print(f'{path.name:16} {path.stat().st_size:6} bytes')
