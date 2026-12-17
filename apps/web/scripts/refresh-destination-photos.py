"""Regenerate licensed destination thumbnails, the search index and public credits.

Run from any directory: python3 apps/web/scripts/refresh-destination-photos.py
The approved city IDs and source file titles live beside this script.
"""
import csv
import html
import json
import re
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlparse
from urllib.request import Request, urlopen

WEB = Path(__file__).resolve().parents[1]
CITIES = WEB.parent / "api/src/modules/hotels/data/enquiry-cities.tsv"
SOURCES = Path(__file__).with_name("destination-photo-sources.json")
AGENT = "BestHolidays photo credits/1.0 (https://omrapackages.co.uk)"
LICENSE = re.compile(r"CC (?:BY|BY-SA) (?:1\.0|2\.0|2\.5|3\.0|4\.0)(?: [a-z]{2})?")


def get(url):
    request = Request(url, headers={"User-Agent": AGENT})
    for attempt in range(3):
        try:
            with urlopen(request, timeout=35) as response:
                return response.read()
        except HTTPError as error:
            if attempt == 2 or error.code not in [429, 500, 502, 503, 504]:
                raise
            delay = error.headers.get("Retry-After", "")
            time.sleep(min(int(delay), 60) if delay.isdigit() else 2 ** attempt)
        except (TimeoutError, URLError):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


class PlainText(HTMLParser):
    """Commons credit metadata can contain links and other HTML."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.fragments = []

    def handle_data(self, data):
        self.fragments.append(data)


def plain(value):
    parser = PlainText()
    parser.feed(value)
    return " ".join(" ".join(parser.fragments).split())


def title_key(value):
    return value.replace("_", " ").casefold()


def metadata_for(titles):
    result = {}
    for start in range(0, len(titles), 12):
        batch = titles[start:start + 12]
        params = {"action": "query", "format": "json", "formatversion": 2,
                  "redirects": 1, "prop": "imageinfo", "iiprop": "extmetadata|url|mime",
                  "iiurlwidth": 330, "iiurlheight": 330, "iiextmetadatalanguage": "en",
                  "titles": "|".join(batch)}
        query = json.loads(get("https://en.wikipedia.org/w/api.php?" + urlencode(params)))["query"]
        pages = {title_key(page["title"]): page for page in query["pages"]}
        redirects = {title_key(row["from"]): title_key(row["to"]) for row in query.get("redirects", [])}
        for title in batch:
            key = title_key(title)
            page = pages[redirects.get(key, key)]
            if page.get("imagerepository") != "shared":
                raise ValueError("Expected a Wikimedia Commons file: " + title)
            result[title] = page["imageinfo"][0]
    return result


def read_credit(info):
    meta = info["extmetadata"]
    def value(key):
        return plain(meta.get(key, {}).get("value", ""))
    name = value("LicenseShortName")
    licence = value("LicenseUrl").replace("http://", "https://")
    if name == "Public domain" and value("License") == "pd" and value("Copyrighted") == "False":
        licence = "https://creativecommons.org/publicdomain/mark/1.0/"
    elif name != "CC0" and not LICENSE.fullmatch(name):
        raise ValueError("File needs licence review: " + info["descriptionurl"])
    if urlparse(licence).hostname != "creativecommons.org" or value("Restrictions"):
        raise ValueError("Review additional file restrictions or licence: " + info["descriptionurl"])
    if info["mime"] != "image/jpeg" or not value("Artist"):
        raise ValueError("Expected a credited JPEG: " + info["descriptionurl"])
    source = info["descriptionurl"]
    if urlparse(source).hostname != "commons.wikimedia.org":
        raise ValueError("Unexpected file description host: " + source)
    extra = []
    for field in ["Attribution", "Credit"]:
        item = value(field)
        if item and item not in [value("Artist"), "Own work", "Self-photographed", "own work"] and item not in extra:
            extra.append(item)
    return {"author": value("Artist"), "source": source, "licence": licence,
            "name": name, "extra": " · ".join(extra)}


def link(url, label):
    return '<a href="' + html.escape(url, quote=True) + '">' + html.escape(label) + '</a>'


def credits_page(items, editorial):
    def credit_item(item):
        credit = item["credit"]
        extra = " · " + html.escape(credit["extra"]) if credit["extra"] else ""
        anchor = "geonames-" + item["id"] if "id" in item else "hotel-" + item["key"]
        return ('<li id="' + html.escape(anchor, quote=True) + '"><strong>' + html.escape(item["name"]) + "</strong> — " +
                html.escape(credit["author"]) + " · " + link(credit["source"], item["title"][5:]) +
                " · " + link(credit["licence"], credit["name"]) + extra + "</li>")
    def editorial_item(item):
        return ("<li><strong>" + html.escape(item["name"]) + "</strong> — " +
                html.escape(item["photographer"]) + " · " + link(item["source"], "Original photo") +
                " · " + link(item["licence"], "Licence") + "</li>")
    return """<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Photo credits | Best Holidays</title>
<script>
  // Match next-themes before the static credits page paints.
  try {
    const theme = localStorage.getItem('theme');
    if (theme === 'light' || theme === 'dark') document.documentElement.style.colorScheme = theme;
  } catch {
    // Use the system preference when browser storage is unavailable.
    document.documentElement.style.colorScheme = 'light dark';
  }
</script>
<link rel="stylesheet" href="/destination-photo-credits.css"></head>
<body><header><a href="/"><img src="/images/best-holiday-packages-logo.png" alt="Best Holidays home" width="1044" height="653"></a></header>
<main><h1>Destination and hotel photo credits</h1>
<h2>Wikimedia Commons</h2><p>The thumbnails are reduced copies of the linked works. Search cards may crop them to fit. Each image and its cropped display retain the licence shown beside its credit.</p><ul>
""" + "\n".join(credit_item(x) for x in sorted(items, key=lambda x: x["name"])) + """
</ul><h2>Editorial destination photography</h2><ul>
""" + "\n".join(editorial_item(x) for x in sorted(editorial, key=lambda x: x["name"])) + """
</ul><h2>Satellite location views</h2><p>Reto Stöckli/NASA Earth Observatory, July 2004.
<a href="https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-map/">Blue Marble: Next Generation</a>.
These local crops are centred on the destination’s GeoNames coordinates.</p></main></body></html>
"""


def main():
    manifest = json.loads(SOURCES.read_text())
    with CITIES.open(encoding="utf-8") as stream:
        directory = {row[0]: row for row in csv.reader(stream, delimiter="\t")}
    items = []
    city_index = {}
    for city in manifest["cities"]:
        gid = city["id"]
        row = directory[gid]
        if row[1] != city["name"] or row[3] != city["country"] or gid in city_index:
            raise ValueError("City identity changed, review GeoNames " + gid)
        city_index[gid] = {"name": row[1], "country": row[3], "region": row[4], "aliases": city["aliases"]}
        items.append({**city, "path": "images/destinations/world/" + gid + ".jpg"})
    for hotel in manifest["hotels"]:
        items.append({**hotel, "path": "images/hotels/verified/" + hotel["key"] + ".jpg"})
    info = metadata_for([row["title"] for row in items])
    with tempfile.TemporaryDirectory() as tmp:
        staging = Path(tmp)
        def download(item):
            metadata = info[item["title"]]
            item["credit"] = read_credit(metadata)
            url = metadata["thumburl"]
            if urlparse(url).hostname not in ["thumb.wikimedia.org", "upload.wikimedia.org"]:
                raise ValueError("Unexpected thumbnail host: " + url)
            data = get(url)
            if not data.startswith(b"\xff\xd8") or len(data) > 300_000:
                raise ValueError("Expected a small JPEG: " + item["title"])
            path = staging / item["path"]
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        with ThreadPoolExecutor(max_workers=3) as executor:
            list(executor.map(download, items))
        index_file = WEB / "src/features/hotel-search/data/world-city-photos.json"
        for item in items:
            path = WEB / "public" / item["path"]
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes((staging / item["path"]).read_bytes())
        index_file.write_text(json.dumps(city_index, indent=2, ensure_ascii=False) + "\n")
        (WEB / "public/destination-photo-credits.html").write_text(credits_page(items, manifest["editorial"]))
    print(f"Imported {len(city_index)} city and {len(manifest['hotels'])} hotel photographs.")


if __name__ == "__main__":
    main()
