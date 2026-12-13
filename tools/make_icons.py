import zlib, struct, math, sys, os
out = sys.argv[1]
BG = (13, 20, 36); RING = (255, 159, 46); HAND = (230, 236, 245); GLOW = (139, 140, 255)

def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)

def pixel(u, v):
    # u,v in [0,1]; returns RGBA
    # rounded-square background
    r = 0.18
    cx = min(max(u, r), 1 - r); cy = min(max(v, r), 1 - r)
    if math.hypot(u - cx, v - cy) > r:
        return (0, 0, 0, 0)
    c = BG
    d = math.hypot(u - .5, v - .5)
    if abs(d - .33) < .13:                       # soft violet glow behind the ring
        k = max(0, 1 - abs(d - .33) / .13) * .35
        c = tuple(round(c[i] * (1 - k) + GLOW[i] * k) for i in range(3))
    if abs(d - .33) < .05:
        c = RING
    if seg_dist(u, v, .5, .5, .5, .27) < .035 or seg_dist(u, v, .5, .5, .66, .56) < .035:
        c = HAND
    if d < .05:
        c = RING
    return (*c, 255)

def png(size):
    ss = 4
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    p = pixel((x + (sx + .5) / ss) / size, (y + (sy + .5) / ss) / size)
                    a = p[3]
                    acc[0] += p[0] * a; acc[1] += p[1] * a; acc[2] += p[2] * a; acc[3] += a
            n = ss * ss
            if acc[3]:
                row += bytes([round(acc[0] / acc[3]), round(acc[1] / acc[3]), round(acc[2] / acc[3]), round(acc[3] / n)])
            else:
                row += bytes(4)
        rows.append(bytes(row))
    raw = b"".join(rows)
    def chunk(t, d):
        c = struct.pack(">I", len(d)) + t + d
        return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")

for s in (16, 32, 48, 128):
    with open(os.path.join(out, f"icon{s}.png"), "wb") as f:
        f.write(png(s))
