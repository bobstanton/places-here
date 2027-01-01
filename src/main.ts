import { App, Plugin } from "obsidian";
import { IPlaceExtensionSettings, IPlacesExtensionHostSettings } from "places-shared/settings";
import { IPlacePluginExtension, IPlacePluginExtensionExports, registerPlaceExtensionLifecycle, settingsOnlyExports, PLACES_EXTENSION_API_VERSION, type ExtensionSettingsGroup } from "places-shared/obsidian/services";
import { configureRequestLogging } from "places-shared/utils";
import { apiKeySettingItem, countrySettingItem, settingsPageStatus, styleDropdownItem } from "places-shared/obsidian/ui";
import { buildImageAlignment } from "places-shared/obsidian/maplibre";
import { HereMapBlockProcessor } from "./HereMapBlockProcessor";
import { HereApiService } from "./HereApiService";
import { HereSnapService } from './HereSnapService';
import { HereRouteOverlayService } from "./HereRouteOverlayService";
import { PROVIDER_ICON } from "./provider-icon";
import { rasterTilePreset } from 'places-shared/overlay';
import { hereAttribution, hereRasterUrl, HERE_RASTER_MAX_ZOOM, HERE_STYLES, HERE_STYLE_IDS, HERE_STYLE_KINDS, hereStyleUrl } from "./HereStyles";
import "maplibre-gl/dist/maplibre-gl.css";

const DEFAULT_SETTINGS: IPlaceExtensionSettings = {
  country: "usa",
  defaultStyle: "base"
};

export default class HerePlacePluginExtension extends Plugin implements IPlacePluginExtension {
  readonly settingsDefaults = DEFAULT_SETTINGS;
  override onload() {
    registerPlaceExtensionLifecycle(this, PROVIDER_ICON);
  }

  getPlaceExports(app: App, extensionSettings: IPlaceExtensionSettings, mainSettings: IPlacesExtensionHostSettings): IPlacePluginExtensionExports {
    configureRequestLogging(mainSettings.developerMode);

    if (!extensionSettings.apiKey) {
      return settingsOnlyExports(this.settingsGroup(extensionSettings));
    }

    const mapBlockProcessor = new HereMapBlockProcessor(app, extensionSettings, mainSettings.units, mainSettings.developerMode);
    const getStyleUrl = (style?: string): string =>
      hereStyleUrl(style || extensionSettings.defaultStyle, extensionSettings.apiKey) ?? hereStyleUrl('base', extensionSettings.apiKey) ?? '';

    const tileOptions = {
      provider: 'here', attribution: hereAttribution(new Date().getFullYear()), tileSize: 256, bypassCache: true,
    } as const;

    return {
      overlayPresets: [
        ...[
          ['labels', 'Place and street names', ''],
          ['transit', 'Public transportation', 'public_transit:all_systems'],
          ['congestion-zones', 'Congestion charging zones', 'congestion_zones:all'],
          ['environmental-zones', 'Environmental zones', 'environmental_zones:all'],
          ['vehicle-restrictions', 'Vehicle access restrictions', 'vehicle_restrictions:active_and_inactive'],
          ['low-speed-zones', 'Low-speed areas', 'low_speed_zones:all'],
          ['truck-routes', 'Truck-preferred roads', 'truck_preferred_roads:all'],
          ['pois', 'Points of interest', 'pois:all'],
        ].map(([name, description, feature]) => rasterTilePreset({
          ...tileOptions, id: name + '-here', description, maxZoom: HERE_RASTER_MAX_ZOOM,
          url: () => `https://maps.hereapi.com/v3/${feature ? 'blank' : 'label'}/mc/{z}/{x}/{y}/png8?apiKey=${encodeURIComponent(extensionSettings.apiKey)}&size=256${feature ? '&features=' + feature : ''}`,
        })),
        rasterTilePreset({
          ...tileOptions, id: 'imagery-here', description: 'Satellite imagery without labels',
          url: () => hereRasterUrl('satellite.day', extensionSettings.apiKey), maxZoom: HERE_RASTER_MAX_ZOOM,
        }),
        rasterTilePreset({
          ...tileOptions, id: 'traffic-here', description: 'Current traffic flow',
          url: () => `https://traffic.maps.hereapi.com/v3/flow/mc/{z}/{x}/{y}/png?apiKey=${encodeURIComponent(extensionSettings.apiKey)}`,
        }),
      ],
      apiVersion: PLACES_EXTENSION_API_VERSION,
      providers: [
        {
          name: "here",
          mapDefaults: { style: extensionSettings.defaultStyle },
          styles: HERE_STYLE_IDS,
          styleKinds: HERE_STYLE_KINDS,
          features: {
            poiDiscovery: false,
            raster: true,
            vector: true,
            tileCache: true
          },
          map: mapBlockProcessor,
          imageAlignment: buildImageAlignment(app, 'HERE', getStyleUrl),
          geocoding: {
            service: new HereApiService(extensionSettings),
            icon: PROVIDER_ICON
          },
          snap: new HereSnapService(extensionSettings),
          routeOverlay: new HereRouteOverlayService(extensionSettings)
        }
      ],
      settingsGroup: this.settingsGroup(extensionSettings)
    };
  }

  private settingsGroup(settings: IPlaceExtensionSettings): ExtensionSettingsGroup {
    return {
      heading: "HERE",
      ...settingsPageStatus(() => Boolean(settings.apiKey?.trim())),
      reloadOn: ["apiKey", "country", "defaultStyle"],
      items: [
        apiKeySettingItem("HERE"),
        countrySettingItem({ desc: "Three-letter country codes, separated by commas.", codeLength: 3 }),
        styleDropdownItem({
          styles: HERE_STYLES,
          fallbackStyle: "base"
        }),
      ],
    };
  }
}
