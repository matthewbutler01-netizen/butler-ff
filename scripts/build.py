"""Assemble the site: src/app.html -> site/index.html, data.json beside it (fetched fresh on every visit),
plus the app manifest, icons and offline worker.

Usage: python3 scripts/build.py data/data.json site            # hosted site
       python3 scripts/build.py data/data.json out --single    # one self-contained HTML file with data inside
       add --licensed-only to leave out the unofficial Sleeper and ESPN projection feeds (for a commercial version)
"""
import json, re, shutil, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = "https://fourthandflex.com/"      # also in public/robots.txt and public/sitemap.xml
LATIN = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD"
FONTS = [("Big Shoulders Display", "big-shoulders-display", (600, 800)),
         ("Public Sans", "public-sans", (400, 500, 600, 700)),
         ("IBM Plex Mono", "ibm-plex-mono", (400, 500))]
data_path, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)

app = (ROOT / "src/app.html").read_text()
single = "--single" in sys.argv
licensed = "--licensed-only" in sys.argv   # leave out the unofficial Sleeper/ESPN projection feeds
data = data_path.read_text().replace("</", "<\\/") if single else ""
meta = json.loads(data_path.read_text())["meta"]

head = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#1D5A39">
<meta name="description" content="Weekly NFL fantasy rankings, start/sit, trades, waivers and mock drafts. No betting data.">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icons/icon-192.png" type="image/png">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="4&amp;F">
<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui,sans-serif}img{max-width:100%}[hidden]{display:none!important}</style>
"""
sw = """<script>
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
// Android and desktop browsers offer to install the app once; keep the offer so the app's Install button can use it
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); window.__bip = e; document.dispatchEvent(new Event('fumble-installable')); });
</script>
"""
# The app template starts with its <title>, font links and <style>; those belong in <head>.
split = app.index('<header class="top">')
if not single:
    # Hosted site: fonts come from the site itself (no extra connections, cached for offline use),
    # and the projections request starts as soon as <head> is read instead of after the whole page.
    gf = re.search(r'<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="stylesheet" href="https://fonts.googleapis.com/[^"]*">\n', app)
    faces = "".join(
        f"@font-face{{font-family:'{fam}';font-style:normal;font-weight:{w};font-display:swap;src:url(fonts/{slug}-latin-{w}-normal.woff2) format('woff2');unicode-range:{LATIN}}}"
        for fam, slug, ws in FONTS for w in ws)
    local = (f"<style>{faces}</style>\n"
             "<script>window.__dataP=fetch('data.json',{cache:'no-cache'});window.__dataP.catch(function(){});</script>\n")
    app = app.replace(gf.group(0), local) if gf else local + app
    split = app.index('<header class="top">')
cfg = '<script>window.BFF_CONFIG={outside:false};</script>\n' if licensed else ''
# Address of the push-notification service, written by the worker's deploy job once it exists.
push_url = (ROOT / "worker" / "PUSH_URL").read_text().strip() if (ROOT / "worker" / "PUSH_URL").exists() else ""
if push_url and not single:
    cfg += f'<script>window.BFF_PUSH={json.dumps(push_url)};</script>\n'

# The hosted site names its main address, so search engines treat every other form of it as the same page.
canon = '' if single else f'<link rel="canonical" href="{SITE}">\n'

page = head + canon + cfg + app[:split] + "</head><body>\n" + app[split:].replace("__DATA__", data) + sw + "</body></html>\n"
(out / "index.html").write_text(page)
if single:
    (out / "butler-ff.html").write_text(page.replace(sw, ""))
    (out / "index.html").unlink()
    print(f"Built self-contained Week {meta['week']} → {out/'butler-ff.html'}")
    sys.exit(0)
shutil.copyfile(data_path, out / "data.json")
# A small injury file for the push-notification service: name, position, team and status for every player,
# so the service never has to parse the full projections.
D = json.loads(Path(data_path).read_text())
inj = {p["id"]: [p.get("n",""), p.get("p",""), p.get("t",""), p.get("tag") or "", p.get("inj") or ""]
       for p in D.get("players", []) + D.get("k", []) if p.get("id")}
(out / "injuries.json").write_text(json.dumps({"built": meta["built"], "week": meta["week"], "p": inj}, separators=(",", ":")))
hist = data_path.parent / "history.json"          # fumble's past weekly projections, for the Report Card
if hist.exists():
    shutil.copyfile(hist, out / "history.json")
shutil.copytree(ROOT / "public", out, dirs_exist_ok=True)
# Bump the worker's cache name each build so installed apps pick up new projections.
swp = out / "sw.js"
swp.write_text(swp.read_text().replace("__BUILD__", meta["built"].replace(" ", "_")))
print(f"Built Week {meta['week']} ({meta.get('weekDates','')}) → {out/'index.html'} ({len(page)//1024} KB)")
