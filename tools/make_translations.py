"""Builds data/translations.json from translations_src.tsv (language, code, text)."""
import json, sys, unicodedata, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
HIGHLIGHT = {"bn", "ar", "en", "es"}  # shown in cinematic close-ups
RTL = {"ar","fa","ur","he","yi","ps","sd","ckb","ug"}
SCRIPTS = [  # (first, last, script)
 (0x0590,0x05FF,"Hebrew"),(0x0600,0x06FF,"Arabic"),(0x0900,0x097F,"Devanagari"),(0x0980,0x09FF,"Bengali"),
 (0x0A00,0x0A7F,"Gurmukhi"),(0x0A80,0x0AFF,"Gujarati"),(0x0B00,0x0B7F,"Oriya"),(0x0B80,0x0BFF,"Tamil"),
 (0x0C00,0x0C7F,"Telugu"),(0x0C80,0x0CFF,"Kannada"),(0x0D00,0x0D7F,"Malayalam"),(0x0D80,0x0DFF,"Sinhala"),
 (0x0E00,0x0E7F,"Thai"),(0x0E80,0x0EFF,"Lao"),(0x0F00,0x0FFF,"Tibetan"),(0x1000,0x109F,"Myanmar"),
 (0x10A0,0x10FF,"Georgian"),(0x1100,0x11FF,"Hangul"),(0x1200,0x139F,"Ethiopic"),(0x13A0,0x13FF,"Cherokee"),
 (0x1780,0x17FF,"Khmer"),(0x0530,0x058F,"Armenian"),(0x0370,0x03FF,"Greek"),(0x0400,0x04FF,"Cyrillic"),
 (0x3040,0x30FF,"Kana"),(0x4E00,0x9FFF,"Han"),(0xAC00,0xD7AF,"Hangul")]
def script(t):
    for ch in t:
        o = ord(ch)
        for a,b,s in SCRIPTS:
            if a <= o <= b: return "Han" if s=="Kana" else s
    return "Latin"
out = []
for line in (root/"tools/translations_src.tsv").read_text(encoding="utf-8").splitlines():
    if not line.strip(): continue
    lang, code, text = line.split("\t")
    text = unicodedata.normalize("NFC", text)
    e = {"language": lang, "code": code, "text": text, "script": script(text)}
    if code in RTL: e["dir"] = "rtl"
    if code in HIGHLIGHT: e["highlight"] = True
    out.append(e)
data = {"version": 1, "description": "\"I Love You Somprity\" in many languages. Add entries here; see README.md. Entries with \"highlight\": true get a close-up.", "translations": out}
(root/"data/translations.json").write_text(json.dumps(data, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
print(len(out), "translations;", sorted({e['script'] for e in out}))
