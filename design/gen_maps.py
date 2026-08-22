import json, math, random

T = json.load(open("tokens.json"))
W, H = 1048, 596
r1 = lambda v: round(v, 1)

# ---------------------------------------------------------------- satellite
# A stylised aerial: irregular perimeter blocks, varied roof tones, extrusion
# offsets standing in for building height, one sun direction for every shadow.
def satellite():
    rnd = random.Random(23)
    out = []
    a = out.append
    a(f'<rect width="{W}" height="{H}" fill="#6E6A63"/>')
    a(f'<g transform="rotate(-13 {W/2} {H/2})">')

    ROOFS = ["#ABA69B", "#9C968B", "#B5AFA3", "#8D877D", "#A29B90", "#948D83"]
    buildings = []

    ys, rowh = -150, []
    while ys < H + 190:
        h = rnd.choice([120, 148, 176, 96])
        rowh.append((ys, h)); ys += h + rnd.choice([26, 30, 34])
    xs, colw = -180, []
    while xs < W + 220:
        w = rnd.choice([150, 186, 224, 128])
        colw.append((xs, w)); xs += w + rnd.choice([24, 28, 32])

    for by, bh in rowh:
        for bx, bw in colw:
            kind = rnd.random()
            if kind < 0.10 and bw > 150 and bh > 120:        # one large structure
                m = 14
                d = rnd.choice([5, 7, 9])
                buildings.append((bx + m, by + m, bw - 2 * m, bh - 2 * m, d))
                continue
            # courtyard: paved or planted
            court = "#68705A" if rnd.random() < 0.62 else "#767268"
            a(f'<rect x="{r1(bx+14)}" y="{r1(by+14)}" width="{r1(bw-28)}" height="{r1(bh-28)}" fill="{court}"/>')
            depth = rnd.choice([26, 30, 36, 42])
            edges = [("h", bx, by, bw, depth), ("h", bx, by + bh - depth, bw, depth),
                     ("v", bx, by + depth, depth, bh - 2 * depth),
                     ("v", bx + bw - depth, by + depth, depth, bh - 2 * depth)]
            for kd, ex, ey, ew, eh in edges:
                run = ew if kd == "h" else eh
                pos = 0
                while pos < run - 12:
                    seg = min(rnd.choice([22, 28, 34, 40, 46]), run - pos)
                    x, y, w, h = (ex + pos, ey, seg - 3, eh) if kd == "h" else (ex, ey + pos, ew, seg - 3)
                    pos += seg
                    if w >= 11 and h >= 11:
                        buildings.append((x, y, w, h, rnd.choice([3, 4, 5, 6, 8])))

    # clustered picks — the optimiser favours contiguous, large, well-lit roofs
    big = [b for b in buildings if b[2] * b[3] > 1000
           and 150 < b[0] < W - 190 and 70 < b[1] < H - 175]
    seeds = rnd.sample(big, 7)
    chosen = []
    for sx, sy, sw, sh, sd in seeds:
        near = sorted(big, key=lambda b: (b[0] - sx) ** 2 + (b[1] - sy) ** 2)[:rnd.choice([3, 4, 5])]
        chosen.extend(near)
    chosen = list({(b[0], b[1]): b for b in chosen}.values())

    for x, y, w, h, d in buildings:                      # mass + roof
        a(f'<rect x="{r1(x+d*0.62)}" y="{r1(y+d)}" width="{r1(w)}" height="{r1(h)}" fill="#4A463F" opacity="0.6"/>')
        a(f'<rect x="{r1(x)}" y="{r1(y)}" width="{r1(w)}" height="{r1(h)}" fill="{ROOFS[(int(x)+int(y))%len(ROOFS)]}"/>')
    for x, y, w, h, d in chosen:                         # cast shade, one sun angle
        L = 34 + d * 4.2
        a(f'<polygon points="{r1(x+w*0.1)},{r1(y+h)} {r1(x+w)},{r1(y+h)} {r1(x+w+L*0.55)},{r1(y+h+L)} {r1(x+w*0.1-L*0.2)},{r1(y+h+L)}" '
          f'fill="{T["cool"]}" opacity="0.42"/>')
    for x, y, w, h, d in chosen:                         # selected roof
        a(f'<rect x="{r1(x)}" y="{r1(y)}" width="{r1(w)}" height="{r1(h)}" fill="{T["solar"]}" stroke="{T["ink"]}" stroke-width="1.2"/>')
    a('</g>')
    a(f'<path d="M0,{H-84} C 240,{H-128} 400,{H-40} 660,{H-66} C 850,{H-84} 960,{H-44} {W},{H-58} '
      f'L {W},{H} L 0,{H} Z" fill="#5C6A6D"/>')
    return "\n".join(out), len(chosen)

# ------------------------------------------------------------------- matrix
# Contribution-graph logic in axonometric: quantised heights, two channels
# interleaved in local clusters, empty lattice left visible between them.
def matrix():
    rnd = random.Random(5)
    TW, TH, LIFT = 42, 21, 12
    SPAN = 34
    ox, oy = W / 2 + 4, 210
    out = []
    a = out.append
    a(f'<rect width="{W}" height="{H}" fill="{T["ground"]}"/>')

    cells = []
    for i in range(-SPAN, SPAN):
        for j in range(-SPAN, SPAN):
            cx = ox + (i - j) * TW / 2
            cy = oy + (i + j) * TH / 2
            if not (-70 < cx < W + 70 and -110 < cy < H + 90):
                continue
            dens = (math.sin(i / 3.3) + math.cos(j / 2.9) + math.sin((i + j) / 5.1)) / 3
            v = dens * 2.2 + rnd.random() * 2.4 - 0.35
            if rnd.random() < 0.30:
                v = 0
            v = max(0, min(6, int(v)))
            ch = math.sin(i / 5.5) * 0.6 + math.cos(j / 4.5) * 0.6 + rnd.random() * 0.5 - 0.25
            cells.append((i, j, v, ch > 0.12))

    for i, j, v, solar in sorted(cells, key=lambda c: c[0] + c[1]):
        cx = ox + (i - j) * TW / 2
        cy = oy + (i + j) * TH / 2
        if v == 0:
            a(f'<polygon points="{r1(cx)},{r1(cy-TH/2)} {r1(cx+TW/2)},{r1(cy)} {r1(cx)},{r1(cy+TH/2)} {r1(cx-TW/2)},{r1(cy)}" '
              f'fill="{T["ground2"]}" stroke="{T["grid"]}" stroke-width="1"/>')
            continue
        z = v * LIFT
        ty = cy - z
        pal = ("sTop", "sLeft", "sRight", "sEdge") if solar else ("cTop", "cLeft", "cRight", "cEdge")
        a(f'<polygon points="{r1(cx-TW/2)},{r1(ty)} {r1(cx)},{r1(ty+TH/2)} {r1(cx)},{r1(cy+TH/2)} {r1(cx-TW/2)},{r1(cy)}" fill="{T[pal[1]]}"/>')
        a(f'<polygon points="{r1(cx+TW/2)},{r1(ty)} {r1(cx)},{r1(ty+TH/2)} {r1(cx)},{r1(cy+TH/2)} {r1(cx+TW/2)},{r1(cy)}" fill="{T[pal[2]]}"/>')
        a(f'<polygon points="{r1(cx)},{r1(ty-TH/2)} {r1(cx+TW/2)},{r1(ty)} {r1(cx)},{r1(ty+TH/2)} {r1(cx-TW/2)},{r1(ty)}" fill="{T[pal[0]]}"/>')
        a(f'<polyline points="{r1(cx-TW/2)},{r1(ty)} {r1(cx)},{r1(ty-TH/2)} {r1(cx+TW/2)},{r1(ty)}" fill="none" '
          f'stroke="{T[pal[3]]}" stroke-width="1.6"/>')
    return "\n".join(out), sum(1 for c in cells if c[2] > 0)

sat, nsel = satellite()
mat, nbar = matrix()
open("map-satellite.svg", "w").write(sat)
open("map-matrix.svg", "w").write(mat)
print(f"satellite: {len(sat)/1024:.1f} KB, {nsel} selected roofs")
print(f"matrix:    {len(mat)/1024:.1f} KB, {nbar} bars")
