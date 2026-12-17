# CS8's joins: counts the gaps between slabs in run.mjs joins' pictures (slabs' tops and undersides white, their sides
# black, on magenta). A gap pixel is not white (a side face through a slit, or the magenta behind) with white within 2
# pixels on both sides, across or up and down, each side's white at least 8 pixels deep from there: a crack between
# two near slabs, not the space between streets (many pixels wide) nor the thin lines between distant slabs at the
# horizon. Writes <view>-gaps.png, the gaps in red.
import sys
from PIL import Image

out, views = sys.argv[1], sys.argv[2:]
for v in views:
    im = Image.open(f'{out}/{v}.png').convert('RGB')
    w, h = im.size
    px = im.load()
    white = lambda x, y: 0 <= x < w and 0 <= y < h and min(px[x, y]) > 200
    magenta = lambda x, y: px[x, y][0] > 200 and px[x, y][1] < 60 and px[x, y][2] > 200
    mask = Image.new('RGB', (w, h), (0, 0, 0))
    mk = mask.load()
    gaps = slab = 0
    for y in range(h):
        for x in range(w):
            if white(x, y):
                slab += 1
                mk[x, y] = (90, 90, 90)
                continue
            deep = lambda x0, y0, dx, dy: any(all(white(x0 + dx * (i + j), y0 + dy * (i + j)) for j in range(8)) for i in (1, 2))
            across = deep(x, y, -1, 0) and deep(x, y, 1, 0)
            updown = deep(x, y, 0, -1) and deep(x, y, 0, 1)
            if across or updown:
                gaps += 1
                mk[x, y] = (255, 0, 0)
    mask.save(f'{out}/{v}-gaps.png')
    print(f'{v}: {gaps} gap pixels among {slab} of slabs ({1e6 * gaps / max(slab, 1):.0f} per million)')
