"""照片外形特徵 → 相似鄰居與 t-SNE 座標，輸出 birds.json。用法：python3 similarity.py <features.json> <data 資料夾>"""
import json, os, sys
import numpy as np
from sklearn.manifold import TSNE

feat, data = json.load(open(sys.argv[1])), sys.argv[2]
birds = json.load(open(f"{data}/birds.raw.json"))
photo = np.array(feat["photos"]); shape = np.array(feat["shapes"])
photo -= photo.mean(0); photo /= np.linalg.norm(photo, axis=1, keepdims=True)
sm = shape - shape.mean(0); sm /= np.linalg.norm(sm, axis=1, keepdims=True)
flip = np.maximum(sm[::2] @ sm[::2].T, sm[::2] @ sm[1::2].T)
sim = 0.6 * (photo @ photo.T) + 0.4 * (flip + flip.T) / 2
dist = np.clip(1 - sim, 0, None); np.fill_diagonal(dist, 0)
xy = TSNE(metric="precomputed", init="random", perplexity=12, random_state=7).fit_transform(dist)
xy = (xy - xy.min(0)) / (xy.max(0) - xy.min(0))
for i, b in enumerate(birds):
    b.update(id=i, map=[round(float(v), 4) for v in xy[i]], near=[int(j) for j in np.argsort(-sim[i]) if j != i][:8])
json.dump(birds, open(f"{data}/birds.json", "w"), ensure_ascii=False, separators=(",", ":"))
os.remove(f"{data}/birds.raw.json")
for i in (12, 53, 69, 63, 51, 21, 67, 36):
    print(birds[i]["name"], "→", [birds[j]["name"] for j in birds[i]["near"][:5]])
from collections import Counter; print(Counter(b["habitat"] for b in birds))
