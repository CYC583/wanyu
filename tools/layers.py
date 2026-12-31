"""超解析照片 + Vision 遮罩 + 深度 → 768px 圖層。

用法：python3 layers.py <超解析照片> <遮罩> <深度 npz> <birds.raw.json> <輸出資料夾> [只做這些編號]
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

photos, masks, depth_file, birds_file, out = sys.argv[1:6]
SIZE = 768
PAD = 20
LOGICAL = 384  # birds.json 的 w、h 以 384 為單位，網頁排版沿用
os.makedirs(out, exist_ok=True)
depth = np.load(depth_file)

# 座標以 640×480 為準。鳥以外的東西（棲木、花、雛鳥、倒影）會讓體長比例與剪影失真，逐張修掉。
CUT = {
    "066": [(399, 316), (420, 316), (420, 365), (384, 354), (390, 336)],
    "014": [(360, 202), (370, 201), (385, 203), (398, 207), (408, 212), (416, 219), (420, 225), (433, 236), (457, 246), (471, 257), (453, 258), (430, 255), (410, 256), (404, 262), (401, 290), (397, 310), (394, 320), (470, 320), (640, 262), (640, 140), (360, 140)],
    "072": [(415, 390), (640, 390), (640, 480), (415, 480)],
    "007": [(265, 292), (345, 290), (390, 335), (390, 480), (265, 480)],
    "009": [(280, 322), (400, 312), (400, 480), (280, 480)],
    "011": [(160, 175), (340, 170), (372, 172), (405, 190), (470, 192), (482, 212), (482, 480), (160, 480)],
    "012": [(0, 230), (262, 230), (300, 278), (330, 285), (440, 291), (525, 298), (527, 262), (640, 262), (640, 480), (0, 480)],
    "015": [(0, 0), (150, 0), (150, 118), (157, 133), (215, 136), (243, 165), (258, 215), (285, 262), (306, 283), (306, 480), (0, 480)],
    "027": [(0, 120), (315, 120), (336, 212), (240, 330), (330, 480), (560, 480), (426, 301), (428, 268), (640, 460), (640, 480), (0, 480)],
    "028": [(0, 270), (238, 283), (272, 350), (252, 395), (240, 480), (0, 480)],
    "031": [(245, 350), (318, 350), (390, 388), (392, 480), (245, 480)],
    "036": [(560, 280), (392, 281), (374, 296), (344, 304), (325, 320), (320, 340), (316, 366), (560, 420)],
    "037": [(409, 236), (405, 262), (394, 272), (388, 292), (391, 384), (640, 420), (640, 236)],
    "045": [(0, 313), (640, 313), (640, 480), (0, 480)],
    "049": [(0, 397), (640, 397), (640, 480), (0, 480)],
    "078": [(285, 343), (325, 352), (360, 354), (365, 400), (280, 400)],
    "079": [(328, 312), (360, 325), (360, 350), (325, 334)],
    "085": [(215, 345), (290, 364), (290, 380), (215, 380)],
    "095": [(180, 283), (258, 286), (262, 300), (310, 302), (338, 304), (372, 346), (410, 362), (405, 395), (180, 330)],
    "097": [(357, 158), (390, 158), (390, 262), (345, 325), (322, 325), (332, 290), (346, 262), (356, 232), (386, 228), (386, 183), (363, 178)],
    "100": [(318, 285), (330, 270), (400, 270), (400, 320), (318, 320)],
    "118": [(200, 332), (330, 332), (330, 360), (200, 360)],
}
ADD = {"001": [(268, 312), (303, 312), (299, 448), (285, 453), (270, 448)], "095": [(338, 280), (364, 280), (394, 332), (378, 344), (345, 303)]}
INSTANCE = {"014": 2}
# 擋在鳥身上的葉子或染到背景色的羽尖：用旁邊的羽色補上
# 補色範圍太大時，從身體別處複製羽毛（往右、往下移的像素）
CLONE = {"095": (75, 108)}
PAINT = {"066": [(340, 306), (355, 306), (412, 340), (412, 352), (385, 350), (340, 320)], "045": [(300, 140), (338, 152), (338, 172), (300, 165)],
         "079": [(230, 272), (258, 282), (330, 316), (330, 338), (300, 327), (232, 296)],
         "095": [(290, 266), (376, 262), (412, 330), (388, 366), (330, 322), (290, 308)],
         "119": [(396, 320), (448, 316), (450, 350), (396, 350)]}



def poly(size, pts):
    m = Image.new("L", size)
    ImageDraw.Draw(m).polygon([(x * size[0] / 640, y * size[1] / 480) for x, y in pts], fill=255)
    return np.asarray(m.convert("L")) / 255.0


birds = json.load(open(birds_file))
only = sys.argv[6:]  # 只重做指定編號
for b in birds:
    no = b["no"]
    if only and no not in only or not os.path.exists(f"{photos}/{no}.jpg"):
        continue
    im = Image.open(f"{photos}/{no}.jpg").convert("RGB")
    a = np.asarray(Image.open(f"{masks}/{no}_{INSTANCE.get(no, 1)}.png").convert("L").resize(im.size, Image.BICUBIC)) / 255.0
    if no in PAINT:
        px = np.asarray(im)
        bad = (poly(im.size, PAINT[no]) > 0.5) | (a < 0.9)
        src = ndimage.distance_transform_edt(bad, return_distances=False, return_indices=True)
        fill = ndimage.gaussian_filter(px[src[0], src[1]].astype(np.float32), (5, 5, 0))
        if no in CLONE:
            fill = np.roll(px, CLONE[no], (1, 0)).astype(np.float32)
        spot = ndimage.gaussian_filter(poly(im.size, PAINT[no]), 2)[..., None]
        im = Image.fromarray((px * (1 - spot) + fill * spot).astype(np.uint8))
    if no in ADD:
        a = np.maximum(a, poly(im.size, ADD[no]))
    if no in CUT:
        a = a * (1 - poly(im.size, CUT[no]))
    # 清掉零星碎塊，保留超過主體 1% 的部分（例如被樹枝隔開的尾羽）
    lab, n = ndimage.label(a > 0.5)
    sizes = ndimage.sum_labels(np.ones(lab.shape), lab, np.arange(1, n + 1))
    good = np.isin(lab, 1 + np.where(sizes > sizes.max() * 0.01)[0])
    a = a * ndimage.binary_dilation(good, iterations=3)
    ys, xs = np.where(a > 0.5)
    x0, x1, y0, y1 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
    s = (SIZE - 2 * PAD) / max(x1 - x0, y1 - y0)
    w, h = max(1, round((x1 - x0) * s)), max(1, round((y1 - y0) * s))
    ox, oy = (SIZE - w) // 2, (SIZE - h) // 2
    box = (x0 - ox / s, y0 - oy / s, x0 - ox / s + SIZE / s, y0 - oy / s + SIZE / s)
    cut = lambda i: i.transform((SIZE, SIZE), Image.AFFINE, (1 / s, 0, box[0], 0, 1 / s, box[1]), Image.BICUBIC) if s > 0.5 else i.resize((round(i.width * s * 2), round(i.height * s * 2)), Image.LANCZOS).transform((SIZE, SIZE), Image.AFFINE, (2, 0, box[0] * s * 2, 0, 2, box[1] * s * 2), Image.BICUBIC)
    C = np.asarray(cut(im)).astype(np.float32)
    A = np.asarray(cut(Image.fromarray((a * 255).astype(np.uint8)))) / 255.0
    d = Image.fromarray(depth[no].astype(np.float32)).resize(im.size, Image.BICUBIC)
    D = np.asarray(d.transform((SIZE, SIZE), Image.AFFINE, (1 / s, 0, box[0], 0, 1 / s, box[1]), Image.BILINEAR)).astype(np.float32)
    A = ndimage.gaussian_filter(A, 1.6)
    A = np.clip((A - 0.5) * 2.2 + 0.42, 0, 1)
    inner = ndimage.distance_transform_edt(A > 0.5)
    # 邊緣深度混到背景：用離邊緣較遠的像素加權往外推
    lo, hi = np.percentile(D[inner > min(6, inner.max() * 0.6)], [3, 97])
    D = np.clip((D - lo) / max(hi - lo, 1e-3), 0, 1)
    wt = np.minimum(inner, 14.0) ** 2
    D = ndimage.gaussian_filter(D * wt, 9) / np.maximum(ndimage.gaussian_filter(wt, 9), 1e-6)
    # 邊緣顏色混到背景：最外 5px 由內側顏色取代，細腳則取中線
    ridge = ndimage.maximum_filter(inner, 13)
    core = (inner > 0) & (inner >= np.minimum(5.0, ridge * 0.8))
    near = ndimage.distance_transform_edt(~core, return_distances=False, return_indices=True)
    pushed = ndimage.gaussian_filter(C[near[0], near[1]], (1.2, 1.2, 0))
    keep = np.clip(inner / np.maximum(np.minimum(5.0, ridge * 0.8), 1), 0, 1)[..., None] ** 1.5
    C = C * keep + pushed * (1 - keep)
    Image.fromarray(np.clip(C, 0, 255).astype(np.uint8)).save(f"{out}/{no}.webp", quality=88)
    shape = np.dstack([np.clip(D, 0, 1), A, np.zeros_like(A)])
    Image.fromarray((shape * 255).astype(np.uint8)).save(f"{out}/{no}_s.webp", lossless=True)
    b["w"], b["h"] = round(w * LOGICAL / SIZE), round(h * LOGICAL / SIZE)
json.dump(birds, open(birds_file, "w"), ensure_ascii=False, indent=1)
print("layers", len(birds))
