#!/usr/bin/env python3
"""
Rebuilds assets/fonts/ so every glyph used in data/translations.json is available
locally (no missing-glyph boxes, no runtime CDN dependency).

For each writing system it downloads the matching Noto font slice from Google
Fonts, then trims it with fontTools to exactly the characters the translations
use (OpenType shaping data for ligatures, conjuncts and Arabic joining is kept).
All faces share the CSS family "RoseText"; each carries a unicode-range so the
browser only downloads the faces a page actually needs.

Run it again after adding languages:
    pip install fonttools brotli
    python3 tools/build_fonts.py
Set SSL_CERT_FILE if you are behind a TLS-inspecting proxy.
"""
import io, json, pathlib, re, ssl, os, sys, urllib.request, urllib.parse
from fontTools.ttLib import TTFont
from fontTools import subset

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "fonts"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")

# script -> Google Fonts family (weight 500 reads well at small sizes)
FAMILY = {
    "Latin": "Noto Serif", "Greek": "Noto Serif", "Cyrillic": "Noto Serif",
    "Arabic": "Noto Naskh Arabic", "Hebrew": "Noto Serif Hebrew",
    "Devanagari": "Noto Serif Devanagari", "Bengali": "Noto Serif Bengali",
    "Gurmukhi": "Noto Serif Gurmukhi", "Gujarati": "Noto Serif Gujarati",
    "Oriya": "Noto Sans Oriya", "Tamil": "Noto Serif Tamil",
    "Telugu": "Noto Serif Telugu", "Kannada": "Noto Serif Kannada",
    "Malayalam": "Noto Serif Malayalam", "Sinhala": "Noto Serif Sinhala",
    "Thai": "Noto Serif Thai", "Lao": "Noto Serif Lao", "Khmer": "Noto Serif Khmer",
    "Myanmar": "Noto Serif Myanmar", "Tibetan": "Noto Serif Tibetan",
    "Georgian": "Noto Serif Georgian", "Armenian": "Noto Serif Armenian",
    "Ethiopic": "Noto Serif Ethiopic", "Cherokee": "Noto Sans Cherokee",
    "Han": "Noto Serif SC", "Hangul": "Noto Serif KR",
}
WEIGHT = 500
# Characters every face falls back to the Latin font for.
COMMON = set(" '’-.,!ʻ")
# Display face for the final message and the interface.
DISPLAY = ("Cormorant Garamond", "ital,wght@0,300;0,400;1,300;1,400",
           "One flower. A thousand languages. One feeling.0123456789·—–-,.:;!?'’() "
           "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")


def ctx():
    c = ssl.create_default_context(cafile=os.environ.get("SSL_CERT_FILE"))
    return c


def get(url, binary=False):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, context=ctx(), timeout=60) as r:
        data = r.read()
    return data if binary else data.decode("utf-8")


def parse_css(css):
    faces = []
    for block in re.findall(r"@font-face\s*{(.*?)}", css, re.S):
        url = re.search(r"url\((.*?)\)", block).group(1)
        style = re.search(r"font-style:\s*(\w+)", block).group(1)
        weight = re.search(r"font-weight:\s*(\d+)", block).group(1)
        rng = re.search(r"unicode-range:\s*([^;]+);", block)
        cps = set()
        if rng:
            for part in rng.group(1).split(","):
                part = part.strip().replace("U+", "")
                if "-" in part:
                    a, b = part.split("-")
                    cps.update(range(int(a, 16), int(b, 16) + 1))
                elif "?" in part:
                    a, b = part.replace("?", "0"), part.replace("?", "F")
                    cps.update(range(int(a, 16), int(b, 16) + 1))
                else:
                    cps.add(int(part, 16))
        faces.append({"url": url, "style": style, "weight": weight, "cps": cps})
    return faces


def ranges(cps):
    cps = sorted(cps)
    out, start, prev = [], None, None
    for c in cps:
        if start is None:
            start = prev = c
        elif c == prev + 1:
            prev = c
        else:
            out.append((start, prev)); start = prev = c
    if start is not None:
        out.append((start, prev))
    return ", ".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in out)


def subset_font(data, cps):
    font = TTFont(io.BytesIO(data))
    opts = subset.Options()
    opts.layout_features = ["*"]
    opts.flavor = "woff2"
    opts.name_IDs = ["*"]
    opts.notdef_outline = True
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=sorted(cps))
    sub.subset(font)
    buf = io.BytesIO()
    font.flavor = "woff2"
    font.save(buf)
    return buf.getvalue(), set(font.getBestCmap().keys())


def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def main():
    data = json.loads((ROOT / "data" / "translations.json").read_text("utf-8"))
    need = {}  # family -> set of code points
    for t in data["translations"]:
        fam = FAMILY.get(t.get("script", "Latin"), "Noto Serif")
        for ch in t["text"]:
            target = "Noto Serif" if ch in COMMON else fam
            need.setdefault(target, set()).add(ord(ch))
    need.setdefault("Noto Serif", set()).update(ord(c) for c in COMMON)

    OUT.mkdir(parents=True, exist_ok=True)
    for f in OUT.glob("*.woff2"):
        f.unlink()
    css = ["/* Generated by tools/build_fonts.py. Do not edit by hand. */"]
    claimed = set()
    for fam, cps in sorted(need.items(), key=lambda kv: kv[0] != "Noto Serif"):
        cps = cps - claimed
        if not cps:
            continue
        q = urllib.parse.quote(fam)
        sheet = get(f"https://fonts.googleapis.com/css2?family={q}:wght@{WEIGHT}&display=swap")
        faces = parse_css(sheet)
        left = set(cps)
        for i, face in enumerate(faces):
            want = left & face["cps"] if face["cps"] else set(left)
            if not want:
                continue
            woff, covered = subset_font(get(face["url"], True), want)
            got = want & covered
            if not got:
                continue
            name = f"{slug(fam)}-{i}.woff2"
            (OUT / name).write_bytes(woff)
            left -= got
            claimed |= got
            css.append("@font-face{font-family:'RoseText';font-style:normal;font-weight:%d;"
                       "font-display:block;src:url('%s') format('woff2');unicode-range:%s}"
                       % (WEIGHT, name, ranges(got)))
            print(f"{fam:24s} {name:28s} {len(got):3d} chars {len(woff)/1024:6.1f} KB")
        if left:
            print("WARNING: not covered by", fam, "".join(chr(c) for c in sorted(left)), file=sys.stderr)

    # Display serif
    fam, axes, text = DISPLAY
    q = urllib.parse.quote(fam)
    faces = parse_css(get(f"https://fonts.googleapis.com/css2?family={q}:{axes}&display=swap"))
    want = {ord(c) for c in text}
    for i, face in enumerate(faces):
        got_want = want & face["cps"] if face["cps"] else want
        if not got_want:
            continue
        woff, covered = subset_font(get(face["url"], True), got_want)
        got = got_want & covered
        if not got:
            continue
        name = f"{slug(fam)}-{face['style']}-{face['weight']}-{i}.woff2"
        (OUT / name).write_bytes(woff)
        css.append("@font-face{font-family:'RoseDisplay';font-style:%s;font-weight:%s;"
                   "font-display:swap;src:url('%s') format('woff2');unicode-range:%s}"
                   % (face["style"], face["weight"], name, ranges(got)))
        print(f"{fam:24s} {name:40s} {len(got):3d} chars {len(woff)/1024:6.1f} KB")
    (OUT / "fonts.css").write_text("\n".join(css) + "\n", "utf-8")
    total = sum(p.stat().st_size for p in OUT.glob("*.woff2"))
    print(f"total {total/1024:.1f} KB in {len(list(OUT.glob('*.woff2')))} files")


if __name__ == "__main__":
    main()
