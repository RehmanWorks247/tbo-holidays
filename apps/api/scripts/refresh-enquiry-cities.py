"""Generate the bundled city index from GeoNames and NASA POWER. See docs/location-data.md."""

import calendar
import csv
import hashlib
from datetime import date, timedelta
import io
import json
import math
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen

import numpy as np
from numcodecs import get_codec
from PIL import Image

CACHE = Path(sys.argv[1])
CACHE.mkdir(parents=True, exist_ok=True)
ROOT = Path(__file__).resolve().parents[1]
GEONAMES = "https://download.geonames.org/export/dump/"
POWER = "https://nasa-power.s3.amazonaws.com/merra2/spatial/power_merra2_monthly_spatial_lst.zarr/"


def download(filename, url):
    path = CACHE / filename
    if not path.exists():
        with urlopen(url, timeout=75) as response:
            data = response.read()
        path.write_bytes(data)
    return path.read_bytes()


metadata = json.loads(download("monthlymetadata", POWER + ".zmetadata"))["metadata"]
assert metadata["T2M_MAX_AVG/.zattrs"]["units"] == "C"


def chunk(variable, key):
    spec = metadata[variable + "/.zarray"]
    packed = download("monthly-" + variable + "-" + key, POWER + variable + "/" + key)
    data = get_codec(spec["compressor"]).decode(packed)
    for transform in reversed(spec["filters"] or []):
        data = get_codec(transform).decode(data)
    return np.frombuffer(data, dtype=spec["dtype"]).reshape(spec["chunks"])


# At monthly resolution T2M_MAX_AVG is the mean of the daily highs. The
# precomputed climatology with the same parameter averages yearly extremes.
assert metadata["time/.zattrs"]["units"] == "days since 1981-01-31 00:00:00"
dates = [date(1981, 1, 31) + timedelta(days=int(days)) for days in chunk("time", "0")]
period = [idx for idx, value in enumerate(dates) if 1991 <= value.year <= 2020]
assert len(period) == 360
latitude = chunk("lat", "0")
longitude = chunk("lon", "0")
highs = np.zeros((12, len(latitude), len(longitude)), dtype=np.float64)
days_per_month = np.zeros(12, dtype=int)


def monthly_layer(index):
    return index, chunk("T2M_MAX_AVG", str(index) + ".0.0")[0]


# Limit the working set to one year while reusing the download workers.
with ThreadPoolExecutor(max_workers=8) as pool:
    for start in range(0, len(period), 12):
        for index, layer in pool.map(monthly_layer, period[start:start + 12]):
            day = dates[index]
            weight = calendar.monthrange(day.year, day.month)[1]
            highs[day.month - 1] += layer.astype(np.float64) * weight
            days_per_month[day.month - 1] += weight
highs /= days_per_month[:, None, None]
regions = {}
for line in download("admin.txt", GEONAMES + "admin1CodesASCII.txt").decode().splitlines():
    code, name, *_ = line.split("\t")
    regions[code] = name

# Crop a real satellite view around each coordinate at approximately 90 km across.
# Blue Marble is equirectangular, so horizontal distances vary with latitude.
BLUE_MARBLE = "https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-base/july/world.200407.3x21600x10800.jpg"
Image.MAX_IMAGE_PIXELS = 21600 * 10800
world = Image.open(io.BytesIO(download("blue-marble.jpg", BLUE_MARBLE)))
if world.size != (21600, 10800):
    raise ValueError("Unexpected Blue Marble projection size")
world.load()
tiles = ROOT.parent / "web/public/images/destinations/satellite"
tiles.mkdir(parents=True, exist_ok=True)
tile_size = 48
positions = {}
cities = []
with zipfile.ZipFile(io.BytesIO(download("cities.zip", GEONAMES + "cities15000.zip"))) as archive:
    for line in archive.read("cities15000.txt").decode().splitlines():
        fields = line.split("\t")
        gid, name, ascii_name = fields[:3]
        lat, lon = map(float, fields[4:6])
        country, admin, population = fields[8], fields[10], int(fields[14] or 0)
        lat_index = int(np.abs(latitude - lat).argmin())
        # Longitude wraps at the international date line.
        lon_index = int(np.abs((longitude - lon + 180) % 360 - 180).argmin())
        climate = highs[:, lat_index, lon_index]
        if not np.all(np.isfinite(climate) & (climate >= -125) & (climate <= 80)):
            raise ValueError("Invalid climatology for " + gid)
        temperatures = ",".join(str(math.floor(value + 0.5)) for value in climate)
        positions[gid] = (lat, lon)
        cities.append((population, [gid, name, ascii_name if ascii_name != name else "",
                                    country, regions.get(country + "." + admin, ""), temperatures]))
cities.sort(key=lambda row: (-row[0], int(row[1][0])))
for start in range(0, len(cities), 256):
    batch = cities[start:start + 256]
    sheet = Image.new("RGB", (16 * tile_size, 16 * tile_size))
    for cell, (_, row) in enumerate(batch):
        lat, lon = positions[row[0]]
        x = round((lon + 180) / 360 * world.width) % world.width
        y = round((90 - lat) / 180 * world.height)
        half_width = round(tile_size / (2 * math.cos(math.radians(lat))))
        top = min(max(0, y - tile_size // 2), world.height - tile_size)
        left = x - half_width
        crop = world.crop((left, top, x + half_width, top + tile_size))
        if left < 0:
            crop.paste(world.crop((world.width + left, top, world.width, top + tile_size)), (0, 0))
        if x + half_width > world.width:
            crop.paste(world.crop((0, top, x + half_width - world.width, top + tile_size)),
                       (world.width - left, 0))
        thumb = crop.resize((tile_size, tile_size), Image.Resampling.LANCZOS)
        sheet.paste(thumb, ((cell % 16) * tile_size, (cell // 16) * tile_size))
    encoded = io.BytesIO()
    sheet.save(encoded, format="WEBP", quality=74, method=4)
    image = encoded.getvalue()
    filename = hashlib.sha256(image).hexdigest()[:12]
    (tiles / (filename + ".webp")).write_bytes(image)
    for cell, (_, row) in enumerate(batch):
        row.extend([filename, str(cell)])
output = ROOT / "src/modules/hotels/data/enquiry-cities.tsv"
with output.with_suffix(".tmp").open("w", encoding="utf-8", newline="") as stream:
    writer = csv.writer(stream, delimiter="\t", lineterminator="\n", quoting=csv.QUOTE_NONE)
    writer.writerows(row for _, row in cities)
output.with_suffix(".tmp").replace(output)
print(f"{len(cities)} places across {len({row[3] for _, row in cities})} countries and territories")
