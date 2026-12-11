# Location search data

The Hotels picker searches the imported TBO account catalogue for destinations and named hotels. Matching GeoNames records can add climate and location imagery to these supplier suggestions. The Flights + hotel picker also searches an independent directory for places and named properties that travellers can request in a package enquiry. A hotel's city determines its departure suggestions. TBO supplies dated room availability and prices for its imported properties.

## Places and temperatures

The 26 November 2026 snapshot contains 34,247 populated places in 244 countries and territories from GeoNames cities15000. The extract retains the place ID, name, alternate ASCII spelling and country, joins the first-level administrative region and orders records by population. The maximum temperature for each calendar month is the 1991–2020 average daily high for the NASA POWER grid cell nearest the place coordinates. The import uses the average of daily maxima at monthly resolution and weights each month by its number of days. The figures are rounded to whole degrees Celsius. Each grid cell spans 0.5° latitude by 0.625° longitude, so local elevation and coastal conditions can differ. [GeoNames data and export specification](https://download.geonames.org/export/dump/readme.txt) · [GeoNames CC BY 4.0 licence](https://creativecommons.org/licenses/by/4.0/) · [NASA POWER temporal processing](https://power.larc.nasa.gov/docs/methodology/data/processing/) · [NASA open data](https://registry.opendata.aws/nasa-power/)

The POWER Project receives funding from NASA's Earth Science Division. The historical figures describe the selected month's climate. Scheduled weather reports and future forecasts are separate data products. Featured destination images and named regional reference locations are documented in [destination climate](destination-climate.md) and [photography credits](image-sources.md).

For a place without a curated photograph, its coordinates select a satellite view covering roughly 90 km around the city. These regional images are crops of the July 2004 Blue Marble composite by Reto Stöckli and NASA Earth Observatory. The web build serves the locally bundled WebP images. [NASA Blue Marble base map](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-map/)

To refresh, install Python with NumPy, numcodecs and Pillow in a temporary virtual environment, then run the following from the repository root, with a new cache directory for each data release. Deploy the generated TSV with the API and its corresponding content-hashed image sheets with the web application. Requests do not access GeoNames or NASA at runtime.

```sh
python3 apps/api/scripts/refresh-enquiry-cities.py /tmp/umrah-location-refresh
```

## Hotel enquiry preferences

The independent shortlist uses property names and cities published by hotel operators, checked 26 November 2026. Catalogue matches take precedence when available. The shortlist carries a name and location into the enquiry. Staff confirm availability, conditions and rates.

- Makkah and Madinah are covered by [Fairmont](https://www.fairmont.com/en/hotels/makkah/makkah-clock-royal-tower.html), [Pullman](https://all.accor.com/hotel/9245/index.en.shtml), [Conrad](https://stories.hilton.com/conrad-hotels-resorts-fact-sheet) and [Raffles](https://www.raffles.com/hotels-resorts/).
- Dubai properties come from [Jumeirah's own directory](https://www.jumeirah.com/en/jumeirah-group/terms-and-conditions/country-managers) and [Raffles](https://www.raffles.com/hotels-resorts/).
- The remaining names and cities are sourced from [The Savoy](https://www.fairmont.com/en/hotels/london/the-savoy.html), [Hilton's Conrad portfolio](https://stories.hilton.com/conrad-hotels-resorts-fact-sheet) and the [Raffles property directory](https://www.raffles.com/hotels-resorts/).

See [departure suggestions](booking-flow.md#departure-suggestions) for the airport data and [catalogue synchronization](catalogue-sync.md) for the TBO hotel inventory.
