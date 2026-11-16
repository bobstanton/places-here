import { App, Plugin } from "obsidian";
import { IPlaceExtensionSettings, IPlacesExtensionHostSettings } from "places-shared/settings";
import { IPlacePluginExtension, IPlacePluginExtensionExports, registerPlaceExtensionLifecycle, settingsOnlyExports, PLACES_EXTENSION_API_VERSION, type ExtensionSettingsGroup } from "places-shared/obsidian/services";
import { Utilities, configureRequestLogging } from "places-shared/utils";
import { apiKeySettingItem, settingsPageStatus, styleDropdownItem } from "places-shared/obsidian/ui";
import { buildImageAlignment } from "places-shared/obsidian/maplibre";
import { HereMapBlockProcessor } from "./HereMapBlockProcessor";
import { HereApiService } from "./HereApiService";
import { HereRouteOverlayService } from "./HereRouteOverlayService";
import { PROVIDER_ICON } from "./provider-icon";
import { HERE_STYLES, HERE_STYLE_IDS, HERE_STYLE_KINDS, hereStyleUrl } from "./HereStyles";
import "maplibre-gl/dist/maplibre-gl.css";
import "places-shared/maplibre-styles.css";

const DEFAULT_SETTINGS: IPlaceExtensionSettings = {
  defaultStyle: "base"
};

export default class HerePlacePluginExtension extends Plugin implements IPlacePluginExtension {
  onload() {
    registerPlaceExtensionLifecycle(this);
  }

  getPlaceExports(app: App, extensionSettings: IPlaceExtensionSettings, mainSettings: IPlacesExtensionHostSettings): IPlacePluginExtensionExports {
    configureRequestLogging(mainSettings.developerMode);
    Utilities.applyDefaults(extensionSettings, DEFAULT_SETTINGS);

    if (!extensionSettings.apiKey) {
      return settingsOnlyExports(this.settingsGroup(extensionSettings));
    }

    const mapBlockProcessor = new HereMapBlockProcessor(app, extensionSettings, mainSettings.units, mainSettings.developerMode);
    const getStyleUrl = (style?: string): string =>
      hereStyleUrl(style || extensionSettings.defaultStyle, extensionSettings.apiKey) ?? hereStyleUrl('base', extensionSettings.apiKey) ?? '';

    return {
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
      reloadOn: ["apiKey", "defaultStyle"],
      items: [
        apiKeySettingItem("HERE"),
        styleDropdownItem({
          desc: "Default map style for HERE maps",
          styles: HERE_STYLES,
          fallbackStyle: "base"
        }),
      ],
    };
  }
}
