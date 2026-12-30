#!/usr/bin/env python3
"""Rasterise botanical line art into braille + HTML spans for the Operon CLI design."""
import math

DOT_BITS = {(0, 0): 0x01, (0, 1): 0x02, (0, 2): 0x04, (1, 0): 0x08,
            (1, 1): 0x10, (1, 2): 0x20, (0, 3): 0x40, (1, 3): 0x80}


class Canvas:
    def __init__(self, cols, rows):
        self.cols, self.rows = cols, rows
        self.dots = {}  # (x,y) -> (prio, cls)

    def dot(self, x, y, cls, prio):
        x, y = int(round(x)), int(round(y))
        if 0 <= x < self.cols * 2 and 0 <= y < self.rows * 4:
            cur = self.dots.get((x, y))
            if cur is None or prio >= cur[0]:
                self.dots[(x, y)] = (prio, cls)

    def line(self, p0, p1, cls, prio, thick=1):
        x0, y0 = int(round(p0[0])), int(round(p0[1]))
        x1, y1 = int(round(p1[0])), int(round(p1[1]))
        dx, dy = abs(x1 - x0), abs(y1 - y0)
        sx = 1 if x0 < x1 else -1
        sy = 1 if y0 < y1 else -1
        err = dx - dy
        while True:
            self.dot(x0, y0, cls, prio)
            if thick > 1:
                self.dot(x0 + 1, y0, cls, prio)
            if x0 == x1 and y0 == y1:
                break
            e2 = 2 * err
            if e2 > -dy:
                err -= dy
                x0 += sx
            if e2 < dx:
                err += dx
                y0 += sy

    def curve(self, pts, cls, prio, thick=1):
        for a, b in zip(pts, pts[1:]):
            self.line(a, b, cls, prio, thick)

    def rows_html(self):
        out = []
        for row in range(self.rows):
            cells = []
            for col in range(self.cols):
                mask, best = 0, None
                for (dx, dy), bit in DOT_BITS.items():
                    hit = self.dots.get((col * 2 + dx, row * 4 + dy))
                    if hit:
                        mask |= bit
                        if best is None or hit[0] > best[0]:
                            best = hit
                if mask == 0:
                    cells.append(" ")
                else:
                    cells.append((chr(0x2800 + mask), best[1]))
            # merge runs of same class
            parts, i = [], 0
            while i < len(cells):
                c = cells[i]
                if isinstance(c, str):
                    j = i
                    while j < len(cells) and isinstance(cells[j], str):
                        j += 1
                    parts.append("⠀" * (j - i))
                    i = j
                else:
                    cls, j = c[1], i
                    chunk = []
                    while j < len(cells) and not isinstance(cells[j], str) and cells[j][1] == cls:
                        chunk.append(cells[j][0])
                        j += 1
                    parts.append('<i class="%s">%s</i>' % (cls, "".join(chunk)))
                    i = j
            out.append("".join(parts))
        return out

    def rows_text(self):
        lines = []
        for row in range(self.rows):
            s = []
            for col in range(self.cols):
                mask = 0
                for (dx, dy), bit in DOT_BITS.items():
                    if (col * 2 + dx, row * 4 + dy) in self.dots:
                        mask |= bit
                s.append(chr(0x2800 + mask))
            lines.append("".join(s))
        return lines

    def crop(self):
        xs = [k[0] for k in self.dots]
        ys = [k[1] for k in self.dots]
        x0, x1 = min(xs) // 2 * 2, (max(xs) // 2 + 1) * 2
        y0, y1 = min(ys) // 4 * 4, (max(ys) // 4 + 1) * 4
        new = Canvas((x1 - x0) // 2, (y1 - y0) // 4)
        for (x, y), v in self.dots.items():
            new.dots[(x - x0, y - y0)] = v
        return new


def bez(p0, c1, c2, p3, t):
    u = 1 - t
    x = u**3*p0[0] + 3*u*u*t*c1[0] + 3*u*t*t*c2[0] + t**3*p3[0]
    y = u**3*p0[1] + 3*u*u*t*c1[1] + 3*u*t*t*c2[1] + t**3*p3[1]
    return (x, y)


def bez_tan(p0, c1, c2, p3, t):
    u = 1 - t
    x = 3*u*u*(c1[0]-p0[0]) + 6*u*t*(c2[0]-c1[0]) + 3*t*t*(p3[0]-c2[0])
    y = 3*u*u*(c1[1]-p0[1]) + 6*u*t*(c2[1]-c1[1]) + 3*t*t*(p3[1]-c2[1])
    n = math.hypot(x, y) or 1
    return (x/n, y/n)


def leaf(cv, base, u, length, width, bend=0.0):
    """Outlined leaf with a midrib. u = unit direction."""
    n = (-u[1], u[0])
    outline_l, outline_r, midrib = [], [], []
    steps = 44
    for i in range(steps + 1):
        s = i / steps
        # slight backward bend along the leaf
        P = (base[0] + u[0]*length*s + n[0]*bend*math.sin(math.pi*s)*length*0.25,
             base[1] + u[1]*length*s + n[1]*bend*math.sin(math.pi*s)*length*0.25)
        w = width * (math.sin(math.pi * (s ** 0.85)) ** 0.9)
        outline_l.append((P[0] + n[0]*w, P[1] + n[1]*w))
        outline_r.append((P[0] - n[0]*w, P[1] - n[1]*w))
        midrib.append(P)
    cv.curve(outline_l, 'l', 4)
    cv.curve(outline_r, 'l', 4)
    cv.curve(midrib[2:-3], 'v', 5)


def petal(cv, center, angle, R, W):
    u = (math.cos(angle), math.sin(angle))
    n = (-u[1], u[0])
    left, right = [], []
    steps = 26
    for i in range(steps + 1):
        s = i / steps
        rr = R * s
        w = W * (math.sin(math.pi * (s ** 0.78)) ** 0.85)
        P = (center[0] + u[0]*rr, center[1] + u[1]*rr)
        left.append((P[0] + n[0]*w, P[1] + n[1]*w))
        right.append((P[0] - n[0]*w, P[1] - n[1]*w))
    cv.curve(left, 'f', 9)
    cv.curve(right, 'f', 9)


def build_plant():
    W, H = 32, 33
    cv = Canvas(W, H)
    soil = 99
    # --- roots (below soil) ---
    roots = [((22, 101), -0.9, 17), ((26, 102), -0.45, 21), ((30, 103), -0.12, 19),
             ((34, 102), 0.3, 22), ((38, 101), 0.65, 19), ((42, 100), 1.0, 14),
             ((18, 100), -1.25, 12), ((45, 99), 1.3, 11)]
    for (bx, by), ang, L in roots:
        for i in range(0, 30, 2):
            t = i / 29
            x = bx + math.cos(ang)*L*t + math.sin(t*7 + ang*3) * 1.8
            y = by + -math.sin(ang)*0 + abs(math.sin(ang))*0 + L*t*0.95
            # spread downward: angle measured from horizontal
            x = bx + math.cos(ang)*L*t + math.sin(t*6 + ang*4)*1.6
            y = by + math.sin(abs(ang)*0.55 + 1.0)*L*t*0.9
            cv.dot(x, y, 'r', 2)
            if i % 8 == 0:
                cv.dot(x + math.cos(ang)*2.2, y + 2.0, 'r', 2)
                cv.dot(x - math.cos(ang)*1.8, y + 2.4, 'r', 2)

    # --- soil line + grass ---
    for x in range(4, 61, 2):
        cv.dot(x, soil + (1 if (x // 2) % 3 == 0 else 0), 'g', 2)
    for gx, gh, lean in [(8, 7, -0.5), (11, 10, -0.2), (15, 6, 0.3), (46, 8, -0.25), (50, 6, 0.35), (53, 9, 0.15)]:
        for i in range(gh):
            cv.dot(gx + lean*i*0.9 + math.sin(i/2.2)*0.7, soil - i, 'g', 3)

    # --- stem: graceful S-curve ---
    p0, c1, c2, p3 = (31, soil), (20, 80), (46, 60), (32, 40)
    stem = [bez(p0, c1, c2, p3, t/110) for t in range(111)]
    cv.curve(stem, 's', 3)
    # thickness at the base
    for t in [0.0, 0.02, 0.04, 0.06]:
        pt = bez(p0, c1, c2, p3, t)
        cv.dot(pt[0]+1, pt[1], 's', 3)

    # --- leaves ---
    specs = [(0.15, +1, 15, 5.0, -0.3), (0.30, -1, 18, 6.0, 0.3), (0.45, +1, 20, 6.6, -0.3),
             (0.60, -1, 19, 6.4, 0.3), (0.74, +1, 17, 5.8, -0.25), (0.86, -1, 13, 4.6, 0.25)]
    for t, side, L, Wd, bend in specs:
        b = bez(p0, c1, c2, p3, t)
        T = bez_tan(p0, c1, c2, p3, t)
        n = (-T[1]*side, T[0]*side)
        if n[1] > 0:
            n = (-n[0], -n[1])
        ux, uy = n[0]*0.95, n[1] - 0.32
        m = math.hypot(ux, uy)
        leaf(cv, (b[0], b[1] - 1), (ux/m, uy/m), L, Wd, bend * side)

    # --- pedicel + flower ---
    cv.curve([(32, 41), (32, 38), (32, 35), (32, 32)], 's', 3)
    C = (32, 21)
    for k in range(6):
        ang = math.radians(-90 + 15 + k * 60)
        petal(cv, C, ang, 12.0, 5.2)
    # golden heart
    for yy in range(-3, 4):
        for xx in range(-3, 4):
            if xx*xx + yy*yy <= 6.5:
                cv.dot(C[0] + xx, C[1] + yy, 'o', 10)
    # small bud on the right shoulder
    cv.curve([(36, 58), (40, 55), (43, 51)], 's', 3)
    for i in range(9):
        s = i / 8
        cv.dot(44 + math.sin(s*3.14)*2.0, 50 - s*5, 'f', 8)
        cv.dot(44 - math.sin(s*3.14)*2.0, 50 - s*5, 'f', 8)
    return cv


def build_sprout():
    W, H = 22, 12
    cv = Canvas(W, H)
    soil = 40
    for x in range(2, 43, 2):
        cv.dot(x, soil + (1 if (x // 2) % 3 == 0 else 0), 'g', 2)
    for gx, gh, lean in [(4, 5, -0.4), (7, 7, 0.2), (34, 6, -0.2), (38, 5, 0.3)]:
        for i in range(gh):
            cv.dot(gx + lean*i, soil - i, 'g', 3)
    p0, c1, c2, p3 = (22, soil), (21, 32), (24, 26), (22, 20)
    cv.curve([bez(p0, c1, c2, p3, t/30) for t in range(31)], 's', 3)
    b = (21, 28)
    leaf(cv, b, (-0.82, -0.57), 13, 4.6, -0.25)
    b2 = (23, 24)
    leaf(cv, b2, (0.86, -0.5), 11, 4.0, 0.25)
    # seed husk
    for dx in (-2, -1, 0, 1, 2):
        cv.dot(22 + dx, soil - 1, 'r', 4)
    return cv


def emit(name, cv, path, ghost=(), tip=None):
    rows = cv.rows_html()
    out = []
    for idx, r in enumerate(rows):
        cls = "pr"
        if idx in ghost:
            cls += " gh"
        if idx == tip:
            cls += " tip"
        out.append('<div class="%s">%s</div>' % (cls, r))
    with open(path, "w") as f:
        f.write("\n".join(out))
    print("%s: %d rows x %d cols, %d bytes" % (name, cv.rows, cv.cols, sum(len(x) for x in out)))


def svg_paths(cv):
    """Turn the dot grid into compact horizontal runs, one path per colour class."""
    by_cls = {}
    for (x, y), (prio, cls) in cv.dots.items():
        by_cls.setdefault(cls, {}).setdefault(y, []).append(x)
    out = []
    for cls, rows in by_cls.items():
        segs = []
        for y in sorted(rows):
            xs = sorted(set(rows[y]))
            i = 0
            while i < len(xs):
                j = i
                while j + 1 < len(xs) and xs[j + 1] == xs[j] + 1:
                    j += 1
                n = xs[j] - xs[i]
                segs.append("M%d %d%s" % (xs[i], y, ("h%d" % n) if n else "h.01"))
                i = j + 1
        chunks = ["".join(segs[i:i + 12]) for i in range(0, len(segs), 12)]
        d = "\n".join(chunks)
        out.append('<path class="c-%s" d="%s"/>' % (cls, d))
    return "\n".join(out)


def emit_svg(name, cv, path):
    w, h = cv.cols * 2, cv.rows * 4
    svg = ('<svg class="art" viewBox="0 0 %d %d" preserveAspectRatio="xMidYMax meet" aria-hidden="true">\n%s\n</svg>'
           % (w, h, svg_paths(cv)))
    with open(path, "w") as f:
        f.write(svg)
    print("%s: %d x %d, %d bytes" % (name, w, h, len(svg)))


if __name__ == "__main__":
    base = ".lovecode/designs/operon-cli"
    plant = build_plant().crop()
    n = plant.rows
    # plan: the whole shape in outline
    emit("plan", plant, base + "/_art_plan.html", ghost=range(0, n - 2))
    # work: grown from the soil to just past halfway, glowing tip
    cut = int(n * 0.46)
    emit("work", plant, base + "/_art_work.html", ghost=range(0, cut), tip=cut)
    # review: everything grown except the topmost leaves
    emit("review", plant, base + "/_art_review.html", ghost=range(0, 3))
    # ship: full bloom
    emit("ship", plant, base + "/_art_ship.html")
    sprout = build_sprout().crop()
    emit("sprout", sprout, base + "/_art_sprout.html")
    emit_svg("plant", build_plant().crop(), base + "/_svg_plant.html")
    emit_svg("sprout", build_sprout().crop(), base + "/_svg_sprout.html")

    import random
    def stars(n, seed, warm=0.15):
        rnd = random.Random(seed)
        parts = []
        for _ in range(n):
            x, y = rnd.uniform(1, 99), rnd.uniform(1, 98)
            size = rnd.choice([1, 1, 1, 1.2, 1.5, 1.8])
            op = rnd.uniform(0.22, 0.85)
            col = "#ffd9b0" if rnd.random() < warm else "#dbe4ff"
            parts.append("radial-gradient(%.1fpx %.1fpx at %.1f%% %.1f%%,%s%s,transparent)"
                         % (size, size, x, y, col, format(int(op * 255), "02x")))
        return ",".join(parts)
    with open(base + "/_stars.css", "w") as f:
        f.write(":root{--stars:" + stars(40, 7).replace("),radial", "),\nradial") + "}\n")
        f.write(".skyst{background-image:var(--stars);background-repeat:no-repeat}\n")
    print("stars written")
    print("\n".join(plant.rows_text()))
