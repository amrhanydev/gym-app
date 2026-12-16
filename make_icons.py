from PIL import Image, ImageDraw

def icon(size, path):
    img = Image.new("RGB", (size, size), "#312E81")
    d = ImageDraw.Draw(img)
    for i in range(size):
        t = i / size
        r = int(49 + (79 - 49) * t)
        g = int(46 + (70 - 46) * t)
        b = int(129 + (229 - 129) * t)
        d.line([(0, i), (size, i)], fill=(r, g, b))
    w = size * 0.10
    d.rounded_rectangle([size * 0.36, size * 0.44, size * 0.64, size * 0.56], radius=w * 0.3, fill="white")
    for x in (0.26, 0.64):
        d.rounded_rectangle([size * x, size * 0.30, size * x + w, size * 0.70], radius=w * 0.35, fill="white")
    for x in (0.19, 0.73):
        d.rounded_rectangle([size * x, size * 0.36, size * x + w * 0.8, size * 0.64], radius=w * 0.3, fill="white")
    img.save(path)
    print("wrote", path)

icon(192, "icon-192.png")
icon(512, "icon-512.png")
