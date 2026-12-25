import { styleIds, styleKindMap, type BasemapStyle, type MapStyleKind } from 'places-shared/map';

export const HERE_VECTOR_STYLES: ReadonlyArray<BasemapStyle> = [
  { value: 'base', name: 'Base (Vector)' },
  { value: 'day', name: 'Day (Vector)' },
  { value: 'night', name: 'Night (Vector)' },
];

export const HERE_RASTER_STYLES: ReadonlyArray<BasemapStyle> = [
  { value: 'explore.day', name: 'Explore day (Raster)' },
  { value: 'explore.night', name: 'Explore night (Raster)' },
  { value: 'lite.day', name: 'Lite day (Raster)' },
  { value: 'lite.night', name: 'Lite night (Raster)' },
  { value: 'topo.day', name: 'Topo day (Raster)' },
  { value: 'topo.night', name: 'Topo night (Raster)' },
  { value: 'logistics.day', name: 'Logistics day (Raster)' },
  { value: 'logistics.night', name: 'Logistics night (Raster)' },
  { value: 'satellite.day', name: 'Satellite (Raster)' },
  { value: 'explore.satellite.day', name: 'Explore satellite (Raster)' },
  { value: 'lite.satellite.day', name: 'Lite satellite (Raster)' },
  { value: 'logistics.satellite.day', name: 'Logistics satellite (Raster)' },
];

export const HERE_STYLES: ReadonlyArray<BasemapStyle> = [...HERE_VECTOR_STYLES, ...HERE_RASTER_STYLES];

export const HERE_STYLE_KINDS: Readonly<Record<string, MapStyleKind>> = {
  ...styleKindMap(HERE_VECTOR_STYLES, 'vector'),
  ...styleKindMap(HERE_RASTER_STYLES, 'raster'),
};

export const HERE_VECTOR_STYLE_IDS = styleIds(HERE_VECTOR_STYLES);
export const HERE_RASTER_STYLE_IDS = styleIds(HERE_RASTER_STYLES);
export const HERE_STYLE_IDS = styleIds(HERE_STYLES);

export const HERE_TILE_MAX_ZOOM = 17;
export const HERE_RASTER_MAX_ZOOM = 20;

export const HERE_FONT_STACKS = ['Fira GO Regular', 'Fira GO Bold', 'Fira GO Italic'];
export const HERE_GLYPHS_URL = 'https://assets.vector.hereapi.com/fonts/{fontstack}/{range}.pbf';

export function hereAttribution(year: number): string {
  return `&copy; ${year} <a href="https://legal.here.com/terms" target="_blank">HERE</a>`;
}

export function hereStyleUrl(styleId: string, apiKey: string): string | undefined {
  if (!apiKey || !HERE_VECTOR_STYLE_IDS.includes(styleId)) return undefined;

  return `https://assets.vector.hereapi.com/styles/berlin/${styleId}/mapbox/tilezen?apikey=${apiKey}`;
}

interface RasterStyleSpec {
  version: 8;
  name: string;
  sources: Record<string, { type: 'raster'; tiles: string[]; tileSize: number; maxzoom: number; attribution: string }>;
  layers: Array<{ id: string; type: 'raster'; source: string }>;
  glyphs: string;
}

export function hereRasterUrl(styleId: string, apiKey: string): string {
  const format = styleId.includes('satellite') ? 'jpeg' : 'png8';

  return `https://maps.hereapi.com/v3/base/mc/{z}/{x}/{y}/${format}?apiKey=${encodeURIComponent(apiKey)}&style=${styleId}&size=512&ppi=200`;
}

export function buildHereRasterStyle(styleId: string, apiKey: string, year: number): RasterStyleSpec | undefined {
  if (!apiKey || !HERE_RASTER_STYLE_IDS.includes(styleId)) return undefined;

  const tiles = hereRasterUrl(styleId, apiKey);

  return {
    version: 8,
    name: `HERE ${styleId}`,
    sources: {
      'here-raster': {
        type: 'raster',
        tiles: [tiles],
        tileSize: 256,
        maxzoom: HERE_RASTER_MAX_ZOOM,
        attribution: hereAttribution(year),
      },
    },
    layers: [{ id: 'here-raster', type: 'raster', source: 'here-raster' }],
    glyphs: HERE_GLYPHS_URL,
  };
}

interface StyleSources {
  sources?: Record<string, { type?: string; maxzoom?: number; attribution?: string }>;
}

export function applyHereStyleFixups<T extends StyleSources>(style: T, year: number): T {
  for (const source of Object.values(style.sources ?? {})) {
    if (source.type !== 'vector') continue;
    source.maxzoom ??= HERE_TILE_MAX_ZOOM;
    source.attribution ??= hereAttribution(year);
  }

  return style;
}

export function resolveHereGlyphsUrl(url: string): string {
  const requested = /\/fonts\/([^/]+)\//.exec(url)?.[1];

  if (!requested) return url;

  const stack = decodeURIComponent(requested);

  if (HERE_FONT_STACKS.includes(stack)) return url;

  const replacement = /bold/i.test(stack) ? 'Fira GO Bold' : 'Fira GO Regular';

  return url.replace(/\/fonts\/[^/]+\//, `/fonts/${encodeURIComponent(replacement)}/`);
}
