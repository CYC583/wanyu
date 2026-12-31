"""老師名錄 + 新增鳥種 → birds.raw.json（給 embed.mjs 用）與 CREDITS.md。

用法：python3 tools/merge.py <新鳥照片出處 credit.json>
"""
import json, sys

D = "tools/data"
rows = lambda f: [l.rstrip("\n").split("\t") for l in open(f"{D}/{f}", encoding="utf-8") if l.strip()]
old = json.load(open("public/data/birds.json", encoding="utf-8"))
size = {b["no"]: (b["w"], b["h"]) for b in old}
birds = [b for b in old if int(b["no"]) <= 77]
credit = json.load(open(sys.argv[1], encoding="utf-8"))
habitats = dict(rows("habitats.tsv"))
clues = dict(l.rstrip("\n").split(" ", 1) for l in open(f"{D}/clues.txt", encoding="utf-8"))
# 展翅的照片最長邊是翼展，這裡記錄「體長佔最長邊的比例」，同比例排列才不會失真
LEN = {"083": 0.85, "084": 0.82, "099": 0.486, "101": 0.87, "117": 0.55}
LIC = {"cc0": "CC0 1.0", "cc-by": "CC BY 4.0"}

for b in birds:
    if b["no"] in habitats:
        b.update(habitat=habitats[b["no"]], habitatAdded=True)
for no, name, sci, cm, habitat, desc in rows("more-birds.tsv"):
    c = credit[no]
    by = c["by"].split("(c) ")[-1].split(", ")[0].strip()
    by = "iNaturalist 使用者（未具名）" if by == "no rights reserved" else by
    birds.append(dict(no=no, name=name, desc=f"體長約 {cm} 公分。{desc}", cm=int(cm), habitat=habitat, sci=sci,
                      w=size.get(no, (0, 0))[0], h=size.get(no, (0, 0))[1],
                      credit=dict(by=by, license=LIC[c["lic"]], url=f"https://www.inaturalist.org/observations/{c['obs']}")))
for b in birds:
    b["clue"] = clues[b["no"]]
    if b["no"] in LEN:
        b["len"] = LEN[b["no"]]
assert len(birds) == len({b["clue"] for b in birds}) == 125
json.dump(birds, open("public/data/birds.raw.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
with open("CREDITS.md", "w", encoding="utf-8") as f:
    f.write("# 素材出處\n\n## 編號 001–077\n\n照片與文字來自課程提供的〈台南地區常見鳥類〉素材，原檔沒有附攝影者與授權資訊，著作權屬原作者，不在本專案的 MIT 授權範圍內。\n\n"
            "## 編號 078–125\n\n照片來自 iNaturalist，皆為 CC0 或 CC BY 4.0 授權。已去背、放大與調整邊緣。文字由本專案撰寫。\n\n| 編號 | 鳥種 | 學名 | 攝影者 | 授權 | 觀察紀錄 |\n| --- | --- | --- | --- | --- | --- |\n")
    for b in birds[77:]:
        c = b["credit"]
        f.write(f"| {b['no']} | {b['name']} | *{b['sci']}* | {c['by'].replace('|', '/')} | {c['license']} | [連結]({c['url']}) |\n")
    f.write("\n## 模型與字型\n\n- bge-small-zh-v1.5（MIT）、DINOv2-small（Apache 2.0）、MediaPipe Hand Landmarker（Apache 2.0）\n- 前處理：Real-ESRGAN（BSD 3-Clause）、Depth Anything V2 Small（Apache 2.0）\n- 字型：Cactus Classical Serif、Chocolate Classical Sans（SIL OFL 1.1）\n")
print(len(birds))
