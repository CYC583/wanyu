"""Real-ESRGAN x4plus 超解析。用法：python3 upscale.py <照片> <RealESRGAN_x4plus.pth> <輸出> <遮罩>

只放大鳥所在的區域，其餘用一般縮放補滿，座標維持整張照片的 4 倍。"""
import glob, os, sys, time
import numpy as np, torch
from torch import nn
import torch.nn.functional as F
from PIL import Image

class RDB(nn.Module):
    def __init__(s, n=64, g=32):
        super().__init__()
        for i in range(5):
            setattr(s, f"conv{i+1}", nn.Conv2d(n + i * g, g if i < 4 else n, 3, 1, 1))
    def forward(s, x):
        f = [x]
        for i in range(4):
            f.append(F.leaky_relu(getattr(s, f"conv{i+1}")(torch.cat(f, 1)), 0.2))
        return s.conv5(torch.cat(f, 1)) * 0.2 + x

class RRDB(nn.Module):
    def __init__(s):
        super().__init__(); s.rdb1, s.rdb2, s.rdb3 = RDB(), RDB(), RDB()
    def forward(s, x):
        return s.rdb3(s.rdb2(s.rdb1(x))) * 0.2 + x

class Net(nn.Module):
    def __init__(s):
        super().__init__()
        c = lambda a, b: nn.Conv2d(a, b, 3, 1, 1)
        s.conv_first = c(3, 64); s.body = nn.Sequential(*[RRDB() for _ in range(23)])
        s.conv_body = c(64, 64); s.conv_up1 = c(64, 64); s.conv_up2 = c(64, 64); s.conv_hr = c(64, 64); s.conv_last = c(64, 3)
    def forward(s, x):
        x = s.conv_first(x); x = x + s.conv_body(s.body(x))
        up = lambda v: F.interpolate(v, scale_factor=2, mode="nearest")
        x = F.leaky_relu(s.conv_up1(up(x)), 0.2); x = F.leaky_relu(s.conv_up2(up(x)), 0.2)
        return s.conv_last(F.leaky_relu(s.conv_hr(x), 0.2))

src, weights, out, masks = sys.argv[1:5]
os.makedirs(out, exist_ok=True)
net = Net(); net.load_state_dict(torch.load(weights, map_location="cpu", weights_only=True)["params_ema"])
dev = "mps" if torch.backends.mps.is_available() else "cpu"
net = net.eval().half().to(dev) if dev == "mps" else net.eval()
t0 = time.time()
for f in sorted(glob.glob(f"{src}/*.jpg")):
    o = f"{out}/{os.path.basename(f)}"
    if os.path.exists(o): continue
    im = Image.open(f).convert("RGB")
    if im.width > 700: im = im.resize((640, round(im.height * 640 / im.width)), Image.LANCZOS)
    full = im.resize((im.width * 4, im.height * 4), Image.BICUBIC)
    m = np.max([np.asarray(Image.open(p).convert("L").resize(im.size)) for p in glob.glob(f"{masks}/{os.path.basename(f)[:3]}_*.png")], axis=0) > 60
    ys, xs = np.where(m)
    ox, oy = max(0, xs.min() - 14), max(0, ys.min() - 14)
    im = im.crop((ox, oy, min(im.width, xs.max() + 14), min(im.height, ys.max() + 14)))
    x = torch.from_numpy(np.asarray(im).copy()).permute(2, 0, 1)[None].float().div(255).to(dev)
    if dev == "mps": x = x.half()
    H, W = x.shape[2:]; T, P = 240, 16
    res = np.zeros((H * 4, W * 4, 3), np.uint8)
    with torch.no_grad():
        for y in range(0, H, T):
            for z in range(0, W, T):
                y0, z0 = max(0, y - P), max(0, z - P)
                r = net(x[:, :, y0:min(H, y + T + P), z0:min(W, z + T + P)])[0].float().clamp(0, 1).mul(255).round().byte().permute(1, 2, 0).cpu().numpy()
                h, w = min(T, H - y) * 4, min(T, W - z) * 4
                res[y * 4:y * 4 + h, z * 4:z * 4 + w] = r[(y - y0) * 4:(y - y0) * 4 + h, (z - z0) * 4:(z - z0) * 4 + w]
    full.paste(Image.fromarray(res), (int(ox) * 4, int(oy) * 4))
    full.save(o, quality=95)
    print(os.path.basename(f), round(time.time() - t0, 1), flush=True)
