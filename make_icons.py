# -*- coding: utf-8 -*-
"""يولّد أيقونات التطبيق دائرية بدون أي مكتبات خارجية (PNG مكتوب يدويًا).
بيشتغل في GitHub Actions: icon-192 / icon-512 / maskable / apple-touch."""
import zlib, struct

C1 = (49, 46, 129)    # #312E81
C2 = (79, 70, 229)    # #4F46E5
SS = 3                # تكبير للتنعيم

def write_png(path, w, h, rgba):
    raw = bytearray()
    stride = w * 4
    for y in range(h):
        raw.append(0)
        raw.extend(rgba[y * stride:(y + 1) * stride])
    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(raw), 9))
    png += chunk(b"IEND", b"")
    open(path, "wb").write(png)

def rr(px, py, cx, cy, hw, hh, r):
    """هل النقطة داخل مستطيل بحواف مدورة؟"""
    dx = abs(px - cx) - (hw - r)
    dy = abs(py - cy) - (hh - r)
    if dx <= 0 and dy <= 0:
        return True
    dx = max(dx, 0.0)
    dy = max(dy, 0.0)
    return dx * dx + dy * dy <= r * r

def shapes(scale):
    """قائمة المستطيلات المدورة للدمبل بإحداثيات نسبية 0..1"""
    s = scale
    out = []
    out.append((0.5, 0.5, 0.20 * s, 0.0425 * s, 0.0425 * s))            # العمود
    for sign in (-1, 1):
        out.append((0.5 + sign * 0.20 * s, 0.5, 0.055 * s, 0.155 * s, 0.05 * s))   # أقراص داخلية
    for sign in (-1, 1):
        out.append((0.5 + sign * 0.265 * s, 0.5, 0.075 * s, 0.125 * s, 0.055 * s)) # أقراص خارجية
    return out

def render(size, circle=True, logo_scale=1.0):
    W = size * SS
    rects = shapes(logo_scale)
    buf = bytearray(W * W * 4)
    cx = cy = W / 2.0
    rad = W / 2.0
    for y in range(W):
        for x in range(W):
            i = (y * W + x) * 4
            inside = True
            if circle:
                dx = x + 0.5 - cx
                dy = y + 0.5 - cy
                inside = (dx * dx + dy * dy) <= rad * rad
            if not inside:
                continue
            t = (x + y) / (2.0 * W - 2.0)
            r = int(C1[0] + (C2[0] - C1[0]) * t)
            g = int(C1[1] + (C2[1] - C1[1]) * t)
            b = int(C1[2] + (C2[2] - C1[2]) * t)
            white = False
            nx = x / W
            ny = y / W
            for (scx, scy, hw, hh, rr_) in rects:
                if rr(nx, ny, scx, scy, hw, hh, rr_):
                    white = True
                    break
            if white:
                r = g = b = 255
            buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255
    # تصغير بمتوسط بسيط
    out = bytearray(size * size * 4)
    for y in range(size):
        for x in range(size):
            tr = tg = tb = ta = 0
            for dy in range(SS):
                for dx in range(SS):
                    j = ((y * SS + dy) * W + (x * SS + dx)) * 4
                    tr += buf[j]; tg += buf[j + 1]; tb += buf[j + 2]; ta += buf[j + 3]
            n = SS * SS
            k = (y * size + x) * 4
            out[k] = tr // n; out[k + 1] = tg // n; out[k + 2] = tb // n; out[k + 3] = ta // n
    return out

def save(path, size, circle=True, logo_scale=1.0):
    write_png(path, size, size, render(size, circle, logo_scale))
    print("wrote", path)

def write_ico(path, png_path, size):
    png = open(png_path, "rb").read()
    header = struct.pack("<HHH", 0, 1, 1)
    entry = struct.pack("<BBBBHHII", 0 if size >= 256 else size, 0 if size >= 256 else size, 0, 0, 1, 32, len(png), 22)
    open(path, "wb").write(header + entry + png)
    print("wrote", path)

save("icon-192.png", 192, True)
save("icon-512.png", 512, True)
save("icon-maskable-512.png", 512, False, 0.72)
save("apple-touch-icon-180.png", 180, False, 0.82)
save("icon-256.png", 256, True)
write_ico("icon.ico", "icon-256.png", 256)
