import * as L from 'leaflet';

import { publicEnvironment } from '@/config/env';

// ESA publishes Web Mercator matrices 8–14. Use NASA's global mosaic for
// smaller scales. Leaflet overzooms the last native tiles at street level.
const nasa =
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg';
const sentinel =
  'https://wmts.terrascope.be/?service=WMTS&request=GetTile&version=1.0.0&layer=esa-worldcover-s2rgbnir-10m-2021-v2_tcc&style=default&time=2021-01-01&format=image/png&tilematrixset=EPSG:3857&tilematrix={z}&tilecol={x}&tilerow={y}';

export function globeView(zoom: number) {
  return Math.round(zoom) < 8;
}

class SatelliteTiles extends L.TileLayer {
  override getTileUrl(coords: L.Coords) {
    return L.Util.template(globeView(coords.z) ? nasa : sentinel, coords);
  }
}

export function hotelMapTiles(satellite: boolean) {
  const options: L.TileLayerOptions = {
    maxZoom: 19,
    updateWhenIdle: true,
    keepBuffer: 1,
    referrerPolicy: 'strict-origin-when-cross-origin',
  };
  return satellite
    ? new SatelliteTiles(sentinel, { ...options, maxNativeZoom: 14 })
    : L.tileLayer(publicEnvironment.mapTileBase + '/{z}/{x}/{y}.png', options);
}

export function streetViewUrl(latitude: number, longitude: number) {
  const params = new URLSearchParams({
    api: '1',
    map_action: 'pano',
    viewpoint: latitude + ',' + longitude,
  });
  return 'https://www.google.com/maps/@?' + params;
}
