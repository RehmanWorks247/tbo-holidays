"""Refresh scheduled IATA airport suggestions from OurAirports' public-domain directory."""
import csv
import io
import pathlib
import re
import urllib.request

source = "https://davidmegginson.github.io/ourairports-data/airports.csv"
target = pathlib.Path(__file__).resolve().parents[3] / "packages/contracts/data/flight-airports.tsv"
land_airports = {"small_airport", "medium_airport", "large_airport"}
military_name = re.compile(r"\b(military|RAF|army air ?field|air ?base|air force (?:base|station)|naval air)\b", re.I)


def holiday_arrival(row):
    if row["type"] not in land_airports:
        return False
    # Mixed-use fields may list both the passenger airport and its military base.
    names = row["name"].split("/")
    return any(not military_name.search(name) for name in names)


with urllib.request.urlopen(source, timeout=60) as response:
    airports = csv.DictReader(io.TextIOWrapper(response, encoding="utf-8-sig"))
    rows = sorted(
        (
            row["iata_code"], row["municipality"], row["name"], row["iso_country"],
            f'{float(row["latitude_deg"]):.5f}', f'{float(row["longitude_deg"]):.5f}',
            "1" if holiday_arrival(row) else "0",
        )
        for row in airports
        if row["scheduled_service"] == "yes" and row["type"] != "closed"
        and re.fullmatch("[A-Z]{3}", row["iata_code"])
    )
if not rows or len(rows) != len({code for code, *_ in rows}):
    raise ValueError("Expected a non-empty directory with unique IATA codes")
target.write_text("".join("\t".join(" ".join(field.split()) for field in row) + "\n" for row in rows), encoding="utf-8")
