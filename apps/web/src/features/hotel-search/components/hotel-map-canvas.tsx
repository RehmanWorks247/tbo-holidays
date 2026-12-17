'use client';

import 'leaflet/dist/leaflet.css';

import type { HotelCatalogMapQuery, HotelMapCluster } from '@hotel/contracts';
import * as L from 'leaflet';
import {
  ChevronLeft,
  ChevronRight,
  Hotel,
  List,
  LocateFixed,
  Maximize,
  Minimize,
  Minus,
  PersonStanding,
  Plus,
  X,
  ZoomIn,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useSitePreferences } from '@/providers/site-preferences-provider';

import { useMapPrices } from '../queries/use-map-prices';
import { useMapViewport } from '../queries/use-map-viewport';
import {
  inMapArea,
  type MapAreaResults,
  type MapPlace,
  type MapSearch,
  markerPlaces,
} from '../utils/hotel-map';
import { destinationFocus, groupMapPoints } from '../utils/map-groups';
import { globeView, hotelMapTiles, streetViewUrl } from './hotel-map-layers';
import { HotelPreview } from './hotel-map-preview';
import styles from './hotel-results-map.module.css';
import { MapPriceCheck } from './map-price-check';

const noClusters: HotelMapCluster[] = [];
type Point = MapPlace | HotelMapCluster;
type View = { map: L.Map; zoom: number; bounds: L.LatLngBounds; centre: L.LatLng };
type Selection = { ids: string[]; index: number };
const mediterranean = L.latLngBounds([
  [26, -18],
  [45, 35],
]);
const globe = L.latLngBounds([
  [-83, -180],
  [83, 180],
]);

function position(point: Point): L.LatLngTuple {
  return [point.latitude, point.longitude];
}

function extent(points: Point[]) {
  const bounds = L.latLngBounds([]);
  for (const point of points) {
    if ('count' in point) {
      bounds.extend([point.south, point.west]).extend([point.north, point.east]);
    } else {
      bounds.extend(position(point));
    }
  }
  return bounds;
}

function fit(map: L.Map, bounds: L.LatLngBounds, maxZoom: number) {
  const { x, y } = map.getSize();
  const side = Math.min(108, x / 4);
  map.fitBounds(bounds, {
    paddingTopLeft: [side, Math.min(100, y / 3)],
    paddingBottomRight: [side, Math.min(44, y / 5)],
    maxZoom,
    animate: false,
  });
}

function groupsForView(view: View, points: Point[], selected?: MapPlace) {
  const { map } = view;
  const visible: { x: number; y: number; left: number; top: number; point: Point }[] = [];
  const size = map.getSize();
  const origin = map.containerPointToLayerPoint([0, 0]);
  let width = points.some((item) => 'count' in item) ? 96 : points.length > 50 ? 74 : 58;
  for (const point of points) {
    const { x, y } = map.latLngToLayerPoint(position(point));
    const item = { x, y, point, left: x - origin.x, top: y - origin.y };
    if ('price' in point && point.price) width = Math.max(width, point.price.length * 8 + 23);
    if (point === selected) visible.unshift(item);
    else visible.push(item);
  }
  // Keep the marker's geographic anchor. For dense groups, prefer an anchor
  // away from the map controls and clipped edges when selecting a representative.
  const hidden = (item: (typeof visible)[number]) =>
    item.point !== selected &&
    (item.left < width / 2 ||
      item.left > size.x - width / 2 ||
      item.top < 36 ||
      item.top > size.y - 18 ||
      (item.left < 230 && item.top < 88) ||
      (item.left > size.x - 54 - width / 2 && item.top < 375));
  const options = { zoom: view.zoom, ...size };
  if (!points.some((item) => 'count' in item)) return groupMapPoints(visible, width, 36, options);
  // Pick a representative from the most populated cell, after any priced hotels.
  const weight = ({ point }: (typeof visible)[number]) =>
    point === selected || ('price' in point && point.price)
      ? Infinity
      : 'count' in point
        ? point.count
        : 1;
  visible.sort((a, b) => weight(b) - weight(a));
  const anchors = visible.filter(
    (item) => !hidden(item) || ('price' in item.point && item.point.price),
  );
  if (!anchors.length) return groupMapPoints(visible, width, 36, options);
  const groups = groupMapPoints(anchors, width, 36, options);
  for (const item of visible) {
    if (!hidden(item) || ('price' in item.point && item.point.price)) continue;
    const distance = (group: typeof visible) =>
      (group[0]!.x - item.x) ** 2 + (group[0]!.y - item.y) ** 2;
    const nearest = groups.reduce((a, b) => (distance(a) < distance(b) ? a : b));
    nearest.push(item);
  }
  return groups;
}

export default function HotelMapCanvas({
  places,
  clusters = noClusters,
  catalog,
  request,
  holidays,
  world,
  starCounts,
  viewportOnly,
  onAreaChange,
  expanded,
  onExpand,
}: {
  places: MapPlace[];
  clusters?: HotelMapCluster[];
  catalog?: HotelCatalogMapQuery;
  request?: MapSearch;
  holidays?: boolean;
  world: boolean;
  starCounts?: Record<string, number>;
  viewportOnly: boolean;
  onAreaChange: (area: MapAreaResults) => void;
  expanded: boolean;
  onExpand: () => void;
}) {
  const { locale } = useSitePreferences();
  const paletteId = useId();
  const container = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>();
  const [selection, setSelection] = useState<Selection>();
  const [satellite, setSatellite] = useState(false);
  const [tilesFailed, setTilesFailed] = useState(false);
  const [loadingTiles, setLoadingTiles] = useState(false);
  const destination = request?.search.destination;
  const { original, initial } = useMemo(() => {
    if (world) return { original: globe, initial: viewportOnly ? mediterranean : globe };
    const all = [...places, ...clusters];
    const bounds = extent(all);
    const focus = destination && !destination.startsWith('country:') ? destinationFocus(all) : all;
    return { original: bounds, initial: all === focus ? bounds : extent(focus) };
  }, [world, viewportOnly, places, clusters, destination]);
  const instance = useRef<L.Map>(null);
  const initialized = useRef(false);
  const tiles = useRef<L.TileLayer>(null);
  const map = view?.map;

  useEffect(() => {
    const element = container.current!;
    const map = L.map(element, {
      attributionControl: false,
      zoomControl: false,
      zoomAnimation: false,
      zoomSnap: 0.25,
      minZoom: 0,
      maxZoom: 19,
      maxBounds: [
        [-85.0511, -180],
        [85.0511, 180],
      ],
      maxBoundsViscosity: 1,
    });
    instance.current = map;
    L.DomEvent.disableClickPropagation(map.getPanes().markerPane);
    map.on('click', () => setSelection(undefined));
    map.on('moveend', () =>
      setView({ map, zoom: map.getZoom(), bounds: map.getBounds(), centre: map.getCenter() }),
    );
    const observer = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    observer.observe(element);
    return () => {
      observer.disconnect();
      instance.current = null;
      initialized.current = false;
      map.remove();
    };
  }, []);

  // Keep the map and its loaded tiles when the traveller changes prices or filters.
  useEffect(() => {
    if (!instance.current || !initial.isValid() || initialized.current) return;
    initialized.current = true;
    if (initial === mediterranean)
      instance.current.fitBounds(initial, { padding: [16, 16], animate: false });
    else fit(instance.current, initial, 16);
  }, [initial]);

  useEffect(() => {
    if (!map) return;
    const layer = hotelMapTiles(satellite);
    map.getPanes().tilePane.style.filter = satellite ? '' : `url(#${paletteId})`;
    tiles.current = layer;
    let loaded = 0;
    let timer: number | undefined;
    layer.on('loading', () => {
      loaded = 0;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setLoadingTiles(true), 450);
    });
    layer.on('tileload', () => {
      loaded++;
    });
    layer.on('load', () => {
      window.clearTimeout(timer);
      setLoadingTiles(false);
      setTilesFailed(loaded === 0);
    });
    layer.addTo(map);
    return () => {
      window.clearTimeout(timer);
      layer.remove();
      layer.off();
    };
  }, [map, satellite, paletteId]);

  const bounds = useMemo(
    () =>
      view && {
        south: Math.max(-90, view.bounds.getSouth()),
        north: Math.min(90, view.bounds.getNorth()),
        west: Math.max(-180, view.bounds.getWest()),
        east: Math.min(180, view.bounds.getEast()),
      },
    [view],
  );
  const refine = viewportOnly || (clusters.length > 0 && !view?.bounds.contains(original));
  const viewport = useMapViewport(catalog, refine ? bounds : undefined);
  const focused = viewport.data;
  const located = useMemo(() => {
    const all = focused && request ? markerPlaces(focused.hotels, request, locale) : places;
    return all.filter((hotel) => inMapArea(hotel, bounds));
  }, [focused, request, locale, places, bounds]);
  const cells = useMemo(
    () => (focused?.clusters ?? clusters).filter((cell) => inMapArea(cell, bounds)),
    [focused, clusters, bounds],
  );
  const prices = useMapPrices(request, bounds);
  const hotels = useMemo(() => {
    // Priced representatives are already counted in the catalogue grid.
    const pricedIds = new Set(prices.priced.map(({ id }) => id));
    const visible = [...prices.priced, ...located.filter(({ id }) => !pricedIds.has(id))];
    return visible.sort((a, b) => (a.priceAmount ?? Infinity) - (b.priceAmount ?? Infinity));
  }, [prices.priced, located]);
  const points = useMemo(() => [...hotels, ...cells], [hotels, cells]);
  const count = located.length + cells.reduce((total, cell) => total + cell.count, 0);
  useEffect(() => {
    if (!bounds || viewport.loading || viewport.failed) return;
    onAreaChange({
      bounds,
      count,
      hotels: located,
      clustered: cells.length > 0,
      starCounts: focused ? focused.starCounts : starCounts,
    });
  }, [
    bounds,
    count,
    located,
    cells,
    focused,
    starCounts,
    onAreaChange,
    viewport.loading,
    viewport.failed,
  ]);
  const nearby = useMemo(() => {
    if (!selection) return [];
    const byId = new Map(hotels.map((hotel) => [hotel.id, hotel]));
    return selection.ids.flatMap((id) => byId.get(id) ?? []);
  }, [hotels, selection]);
  const selected = selection && nearby.find((hotel) => hotel.id === selection.ids[selection.index]);
  const groups = useMemo(
    () => (view ? groupsForView(view, points, selected) : []),
    [view, points, selected],
  );
  const ids = new Set(
    groups.flatMap(([anchor]) => {
      if (!anchor) return [];
      const { point } = anchor;
      return ('id' in point ? point.id : point.representativeId) ?? [];
    }),
  );
  const number = new Intl.NumberFormat(locale);

  function select(hotel: MapPlace, ids = [hotel.id], index = 0) {
    if (!map) return;
    setSelection({ ids, index });
    const { x, y } = map.getSize();
    // Keep the selected pin above the bottom card, also on short phone screens.
    const bottom = Math.min(255, y * 0.5);
    map.panInside(position(hotel), {
      paddingTopLeft: [Math.min(76, x / 4), Math.min(92, y / 3)],
      paddingBottomRight: [Math.min(110, x / 3), bottom],
      animate: false,
    });
  }

  function changeHotel(direction: number) {
    if (!selected) return;
    const next = (nearby.indexOf(selected) + direction + nearby.length) % nearby.length;
    select(
      nearby[next]!,
      nearby.map(({ id }) => id),
      next,
    );
  }

  return (
    <>
      {/* Tint only the street layer. Keep text, price pins and satellite imagery unchanged. */}
      <svg width="0" height="0" aria-hidden="true" className="absolute">
        <filter
          id={paletteId}
          x="0"
          y="0"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feColorMatrix
            type="matrix"
            values="1.75 -.4 -.35 0 0   -.06 1.06 0 0 0   -.16 .23 .93 0 0    0 0 0 1 0"
          />
        </filter>
      </svg>
      <div
        ref={container}
        className={styles.canvas}
        data-satellite={satellite}
        role="region"
        aria-label="Interactive hotel map"
        dir="ltr"
      />
      {view && map && (
        <>
          {createPortal(
            groups.map((group) => {
              const { x, y, point } = group[0]!;
              const groupedArea = group.some(({ point }) => 'count' in point);
              const count = group.reduce(
                (sum, { point }) => sum + ('count' in point ? point.count : 1),
                0,
              );
              const hotel =
                'id' in point && (!groupedArea || point.price || point === selected)
                  ? point
                  : undefined;
              const label = hotel
                ? [hotel.name, hotel.price, !groupedArea && count > 1 && `${count} hotels nearby`]
                    .filter(Boolean)
                    .join(' · ')
                : `Zoom in to see ${number.format(count)} hotels`;
              return (
                <button
                  key={hotel?.id ?? `area-${x}-${y}`}
                  type="button"
                  className={styles.pin}
                  data-stack={Boolean(hotel?.price && count > 1)}
                  aria-label={label}
                  title={label}
                  aria-pressed={hotel ? hotel.id === selected?.id : undefined}
                  style={{ left: x, top: y }}
                  onClick={() => {
                    if (hotel) {
                      select(
                        hotel,
                        group.flatMap(({ point }) => ('id' in point ? [point.id] : [])),
                      );
                    } else {
                      setSelection(undefined);
                      const bounds = extent(group.map(({ point }) => point));
                      fit(map, bounds, 19);
                      if (map.getZoom() <= view.zoom || map.getZoom() < 4)
                        map.setView(bounds.getCenter(), Math.max(4, view.zoom + 2));
                    }
                  }}
                >
                  {hotel?.price || <Hotel size={17} aria-hidden="true" />}
                  {count > 1 && !hotel?.price && <span>{number.format(count)}</span>}
                </button>
              );
            }),
            map.getPanes().markerPane,
          )}
          <div className={styles.layers} role="group" aria-label="Map type">
            {['Map', 'Satellite'].map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={satellite === (name === 'Satellite')}
                onClick={() => {
                  if (satellite === (name === 'Satellite')) return;
                  setTilesFailed(false);
                  setLoadingTiles(false);
                  setSatellite(name === 'Satellite');
                }}
              >
                {name}
              </button>
            ))}
          </div>
          <div className={styles.controls}>
            <button
              type="button"
              aria-label={expanded ? 'Exit full screen' : 'Full screen'}
              title={expanded ? 'Exit full screen' : 'Full screen'}
              onClick={onExpand}
            >
              {expanded ? <Minimize size={21} /> : <Maximize size={21} />}
            </button>
            <div className={styles.zoom}>
              <button
                type="button"
                aria-label="Zoom in"
                disabled={view.zoom >= 19}
                onClick={() => map.zoomIn()}
              >
                <Plus size={24} />
              </button>
              <button
                type="button"
                aria-label="Zoom out"
                disabled={view.zoom <= 0}
                onClick={() => map.zoomOut()}
              >
                <Minus size={24} />
              </button>
            </div>
            <a
              href={
                selected
                  ? streetViewUrl(selected.latitude, selected.longitude)
                  : streetViewUrl(view.centre.lat, view.centre.lng)
              }
              target="_blank"
              rel="noreferrer"
              aria-label={
                selected
                  ? 'Open Street View near ' + selected.name + ' in Google Maps'
                  : 'Open Street View at the map centre in Google Maps'
              }
              title={
                selected
                  ? 'Street View near this hotel in Google Maps'
                  : 'Street View at the map centre in Google Maps'
              }
            >
              <PersonStanding size={28} color="#ed9e00" strokeWidth={3.5} aria-hidden="true" />
            </a>
            <button
              type="button"
              aria-label="Fit all hotels"
              title="Fit all hotels"
              disabled={!original.isValid()}
              onClick={() => {
                setSelection(undefined);
                fit(map, original, 16);
              }}
            >
              <LocateFixed size={21} />
              {initial !== original && !world && !view.bounds.contains(original) && !selected && (
                <span className={styles.fitLabel}>Fit all hotels</span>
              )}
            </button>
            {hotels.length > 1 && hotels.length <= 250 && (
              <label className={styles.picker} title="Choose a hotel on the map">
                <select
                  aria-label="Choose a hotel on the map"
                  value={selected?.id ?? ''}
                  onChange={(event) => {
                    const hotel = hotels.find(({ id }) => id === event.target.value);
                    if (hotel) select(hotel);
                    else setSelection(undefined);
                  }}
                >
                  <option value="">Choose a hotel</option>
                  {hotels.map((hotel) => (
                    <option key={hotel.id} value={hotel.id}>
                      {hotel.name}
                    </option>
                  ))}
                </select>
                <List size={22} aria-hidden="true" />
              </label>
            )}
          </div>
          {!selected && !viewport.loading && !viewport.failed && (
            <MapPriceCheck prices={prices} hotelIds={[...ids]} />
          )}
          {selected && (
            <div className={styles.selection}>
              {nearby.length > 1 && (
                <div className={styles.nearby}>
                  <button
                    type="button"
                    onClick={() => changeHotel(-1)}
                    aria-label="Previous nearby hotel"
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <span>
                    {nearby.indexOf(selected) + 1} of {nearby.length} nearby
                  </span>
                  <button
                    type="button"
                    onClick={() => changeHotel(1)}
                    aria-label="Next nearby hotel"
                  >
                    <ChevronRight size={18} />
                  </button>
                  {view.zoom < 19 && (
                    <button
                      type="button"
                      aria-label="Zoom to nearby hotels"
                      title="Zoom to nearby hotels"
                      onClick={() => {
                        fit(map, extent(nearby), 19);
                        setSelection(undefined);
                      }}
                    >
                      <ZoomIn size={18} />
                    </button>
                  )}
                </div>
              )}
              <HotelPreview
                key={selected.id}
                hotel={selected}
                holidays={holidays}
                live={!!request && !request.sample}
              />
              <button
                type="button"
                className={styles.dismiss}
                aria-label="Close hotel preview"
                onClick={() => setSelection(undefined)}
              >
                <X size={16} />
              </button>
            </div>
          )}
        </>
      )}
      {tilesFailed || viewport.failed ? (
        <div role="alert" className={styles.alert}>
          {tilesFailed ? 'Map tiles unavailable.' : 'Couldn’t load this area.'}
          <button
            type="button"
            onClick={() => {
              if (tilesFailed) tiles.current?.redraw();
              if (viewport.failed) void viewport.retry();
            }}
          >
            Try again
          </button>
        </div>
      ) : viewport.loading || loadingTiles ? (
        <span role="status" className={styles.alert}>
          {satellite && loadingTiles ? 'Loading satellite imagery…' : 'Loading this area…'}
        </span>
      ) : view && count === 0 && original.isValid() ? (
        <div className={styles.alert} role="status">
          No hotels in this area.
          <button type="button" onClick={() => fit(view.map, original, 16)}>
            Reset view
          </button>
        </div>
      ) : null}
      {view && (
        <div className={styles.attribution}>
          {!satellite ? (
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
              © OpenStreetMap contributors
            </a>
          ) : globeView(view.zoom) ? (
            <a href="https://nasa-gibs.github.io/gibs-api-docs/" target="_blank" rel="noreferrer">
              NASA Blue Marble · NASA EOSDIS GIBS
            </a>
          ) : (
            <a href="https://esa-worldcover.org/en/data-access" target="_blank" rel="noreferrer">
              © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021)
              processed by ESA WorldCover consortium
            </a>
          )}
        </div>
      )}
    </>
  );
}
