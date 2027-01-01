import { App } from "obsidian";
import { type UnitsSystem } from "places-shared/units";
import { IPlaceExtensionSettings, type ResolvedMapConfig } from "places-shared/settings";
import { isRecord, logger, parseJson, loggedRequestUrl as requestUrl } from "places-shared/utils";
import { MapLibreProviderBase, setGlRuntime, installMaplibreWorker } from "places-shared/obsidian/maplibre";
import * as maplibregl from 'maplibre-gl';
import type { StyleSpecification } from 'maplibre-gl';
import maplibreWorkerCode from "maplibre-worker-bundle";

import { HERE_STYLE_IDS, applyHereStyleFixups, buildHereRasterStyle, hereStyleUrl, resolveHereGlyphsUrl } from './HereStyles';

function isHereStyle(value: unknown): value is StyleSpecification {
  return isRecord(value) && value.version === 8 && isRecord(value.sources)
    && Object.values(value.sources).every(source => isRecord(source) && typeof source.type === 'string')
    && Array.isArray(value.layers)
    && value.layers.every((layer: unknown) => isRecord(layer) && typeof layer.id === 'string' && typeof layer.type === 'string');
}

export class HereMapBlockProcessor extends MapLibreProviderBase {
  constructor(app: App, extensionSettings: IPlaceExtensionSettings, units: UnitsSystem, developerMode = false) {
    super(app, extensionSettings, units, developerMode);
    installMaplibreWorker(maplibregl, maplibreWorkerCode);
    setGlRuntime(maplibregl);
  }

  protected getStyleUrl(style: string): string | StyleSpecification | undefined {
    const apiKey = this.extensionSettings.apiKey;

    return hereStyleUrl(style, apiKey) ?? buildHereRasterStyle(style, apiKey, new Date().getFullYear());
  }

  protected override async prepareStyle(blockSettings: ResolvedMapConfig): Promise<string | StyleSpecification | undefined> {
    const prepared = await super.prepareStyle(blockSettings);

    if (!prepared) return prepared;

    const style = typeof prepared === 'string' ? await this.fetchStyle(prepared) : prepared;

    if (!style) return prepared;

    return applyHereStyleFixups(style, new Date().getFullYear());
  }

  private async fetchStyle(url: string): Promise<StyleSpecification | undefined> {
    try {
      const response = await requestUrl({ url });

      const style = parseJson(new TextDecoder().decode(response.arrayBuffer));

      if (!isHereStyle(style)) throw new Error('Invalid HERE map style.');
      return style;
    } catch (error) {
      logger.scope('HERE').error('Error fetching map style:', error);

      return undefined;
    }
  }

  protected override resolveGlyphsUrl(url: string): string {
    return resolveHereGlyphsUrl(url);
  }

  protected override getSupportedStyles(): string[] {
    return HERE_STYLE_IDS;
  }

  protected getProviderClassName(): string {
    return 'here';
  }
}
