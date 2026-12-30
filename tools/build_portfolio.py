#!/usr/bin/env python3
"""
Build the portfolio from content/portfolio/books/*.json (books with credits)
and content/portfolio/projects/*.json (other illustration work: character sets, scenes, props ...)

  - reads original artwork from   assets-src/portfolio/<slug>/   (never modified)
  - writes optimised WebP to      assets/img/portfolio/<slug>/<id>-<width>.webp
  - writes the site data file     js/portfolio-data.js
  - writes the DB import file     content/portfolio/build/projects.generated.json  (used by `npm run import:portfolio`)

Requires: Python 3 and Pillow  (pip install pillow)
Run from the project root:  python tools/build_portfolio.py
"""
import json, pathlib, sys
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "assets-src" / "portfolio"
OUT = ROOT / "assets" / "img" / "portfolio"
MAN_BOOKS = ROOT / "content" / "portfolio" / "books"
MAN_WORK = ROOT / "content" / "portfolio" / "projects"
WIDTHS = (640, 1280, 2400)        # display sizes; never upscaled
QUALITY = 86

def trim_transparent(im, margin=0.03):
    """Crop empty transparent canvas around cut-out artwork (keeps `margin` of the longest side as breathing room)."""
    a = im.getchannel("A")
    if a.getextrema()[0] > 250:
        return im                                            # opaque: nothing to trim
    box = a.point(lambda v: 255 if v > 12 else 0).getbbox()
    if not box: return im
    pad = round(max(im.size) * margin)
    return im.crop((max(0, box[0] - pad), max(0, box[1] - pad), min(im.width, box[2] + pad), min(im.height, box[3] + pad)))

def build_project(m, is_book):
    slug = m["slug"]; outdir = OUT / slug; outdir.mkdir(parents=True, exist_ok=True)
    images, srcsets, alts, labels, dims = [], [], [], [], []
    for img in m["images"]:
        src = SRC / slug / img["source"]
        if not src.exists():
            sys.exit(f"missing original: {src}")
        im = Image.open(src).convert("RGBA")
        if "crop" in img:                                   # fractional crop box (x0, y0, x1, y1)
            w, h = im.size; x0, y0, x1, y1 = img["crop"]
            im = im.crop((round(w * x0), round(h * y0), round(w * x1), round(h * y1)))
        if img.get("trim", True): im = trim_transparent(im)
        if im.getchannel("A").getextrema()[0] == 255:       # fully opaque -> store as RGB
            im = im.convert("RGB")
        made = []
        for w in WIDTHS:
            if w > im.width and made: continue              # no upscaling (always keep one size)
            t = im.copy()
            if t.width > w: t = t.resize((w, round(t.height * w / t.width)), Image.LANCZOS)
            name = f"{img['id']}-{t.width}.webp"
            t.save(outdir / name, "WEBP", quality=QUALITY, method=6)
            made.append((t.width, f"assets/img/portfolio/{slug}/{name}"))
        mid = min(made, key=lambda x: abs(x[0] - 1280))[1]
        images.append(mid)
        srcsets.append(", ".join(f"{u} {w}w" for w, u in made))
        alts.append(img["alt"]); labels.append(img["label"]); dims.append([im.width, im.height])
    out = {
        "_manifest": {"slug": slug, "category": m["category"], "projectType": m["projectType"], "title": m["title"],
                      "subtitle": m.get("subtitle"), "author": m.get("author"), "illustrators": m.get("illustrators", []),
                      "publisher": m.get("publisher"), "publisherUrl": m.get("publisherUrl"), "isbn": m.get("isbn"), "featured": bool(m.get("featured")), "sortOrder": m.get("sortOrder", 999),
                      "description": m["description"]},
        "id": ("book-" if is_book else "work-") + slug, "slug": slug, "cat": m["category"], "title": m["title"],
        "type": m["projectType"], "featured": bool(m.get("featured")), "home": m.get("homeFeatured"), "sample": False,
        "desc": m["description"],
        "images": images, "srcsets": srcsets, "alts": alts, "labels": labels, "dims": dims,
    }
    if is_book:
        out["book"] = {"subtitle": m.get("subtitle"), "author": m.get("author"),
                       "illustrators": m.get("illustrators", []), "publisher": m.get("publisher"),
                       "publisherUrl": m.get("publisherUrl"), "isbn": m.get("isbn")}
        if m.get("extraCredits"): out["book"]["extraCredits"] = m["extraCredits"]
    else:
        out["fit"] = "contain"                               # artwork is shown whole (never cropped) on a soft backdrop
        if m.get("style"): out["style"] = m["style"]
    return out

def load(folder, is_book):
    files = sorted(folder.glob("*.json"), key=lambda p: (json.loads(p.read_text("utf-8")).get("sortOrder", 999), p.name))
    out = []
    for f in files:
        out.append(build_project(json.loads(f.read_text("utf-8")), is_book)); print("built", f.name)
    return out

def main():
    items = load(MAN_BOOKS, True) + load(MAN_WORK, False)
    slugs = [i["slug"] for i in items]
    if len(slugs) != len(set(slugs)): sys.exit("duplicate project slug in manifests")
    gen = ROOT / "content" / "portfolio" / "build"; gen.mkdir(parents=True, exist_ok=True)
    (gen / "projects.generated.json").write_text(json.dumps(items, ensure_ascii=False, indent=1), "utf-8")
    old = gen / "books.generated.json"
    if old.exists(): old.unlink()                            # superseded by projects.generated.json
    for b in items: b.pop("_manifest", None)
    js = ("/* GENERATED by tools/build_portfolio.py from content/portfolio/{books,projects}/*.json — do not edit by hand. */\n"
          "window.FF_PROJECTS = " + json.dumps(items, ensure_ascii=False, indent=1) + ".concat(window.FF_PROJECTS || []);\n")
    (ROOT / "js" / "portfolio-data.js").write_text(js, "utf-8")
    print(f"wrote js/portfolio-data.js ({len(items)} project(s))")

if __name__ == "__main__":
    main()
