"""Depth Anything V2 深度。用法：python3 depth.py <照片> <模型> <輸出 npz>"""
import glob, os, sys
import numpy as np, torch
from PIL import Image
from transformers import AutoImageProcessor, AutoModelForDepthEstimation

src, model, out = sys.argv[1:4]
proc = AutoImageProcessor.from_pretrained(model, local_files_only=True)
net = AutoModelForDepthEstimation.from_pretrained(model, local_files_only=True).eval()
dev = "mps" if torch.backends.mps.is_available() else "cpu"
net = net.to(dev)
res = {}
for f in sorted(glob.glob(f"{src}/*.jpg")):
    im = Image.open(f).convert("RGB")
    with torch.no_grad():
        res[os.path.basename(f)[:3]] = net(**proc(images=im, return_tensors="pt").to(dev)).predicted_depth[0].cpu().numpy()
np.savez_compressed(out, **res)
print(len(res))
