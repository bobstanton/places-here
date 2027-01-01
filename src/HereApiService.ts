import { shape, arrayOf, optional, isText, isFiniteNumber } from "places-shared/utils";
import { Place } from "places-shared/place";
import { Coordinate, PlacesBoundingBox } from "places-shared/geo";
import { km } from "places-shared/units";
import { IPlaceExtensionSettings } from "places-shared/settings";
import { ProviderRateLimitTracker, executeRateLimited, responseJson, IPlacesService, formatProviderApiError, lookupPlaceWithNearOrInQuery } from "places-shared/services";
import { loggedRequestUrl as requestUrl, removeRedundantPlaceAddressParts, parseCountryCodes } from "places-shared/utils";

const DISCOVER_URL = "https://discover.search.hereapi.com/v1/discover";
const GEOCODE_URL = "https://geocode.search.hereapi.com/v1/geocode";
const REVGEOCODE_URL = "https://revgeocode.search.hereapi.com/v1/revgeocode";
const RESULT_LIMIT = 100;

interface HereAddress {
  label?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  countryName?: string;
}

const searchLimits = new ProviderRateLimitTracker(0, "here");

interface HereItem {
  title?: string;
  address?: HereAddress;
  position?: { lat: number; lng: number };
  mapView?: { west: number; south: number; east: number; north: number };
  categories?: Array<{ name?: string }>;
  contacts?: Array<{ www?: Array<{ value?: string }> }>;
}

const text = optional(isText);
const validItem = shape({
  title: text,
  address: optional(shape({ label: text, city: text, state: text, postalCode: text, countryName: text })),
  position: optional(shape({ lat: isFiniteNumber, lng: isFiniteNumber })),
  mapView: optional(shape({ west: isFiniteNumber, south: isFiniteNumber, east: isFiniteNumber, north: isFiniteNumber })),
  categories: optional(arrayOf(shape({ name: text }))),
  contacts: optional(arrayOf(shape({ www: optional(arrayOf(shape({ value: text }))) }))),
});

export class HereApiService implements IPlacesService {
  constructor(private readonly extensionSettings: IPlaceExtensionSettings) {}

  async lookupPlace(query: string): Promise<Place[]> {
    if (!this.extensionSettings.apiKey) return [];

    return lookupPlaceWithNearOrInQuery(query, {
      search: (searchText, proximity) => this.executeSearch(searchText, proximity),
      geocodeLocation: async (location) => {
        const bounds = await this.geocodeLocationBounds(location);

        return bounds ? { bounds } : null;
      },
      searchInBounds: (searchText, bounds) => this.lookupPlaceInBounds(searchText, bounds),
      combineFallbackQuery: (poi, location) => `${poi}, ${location}`,
      filterBoundedResults: true,
    });
  }

  async lookupPlaceInBounds(query: string, bounds: PlacesBoundingBox): Promise<Place[]> {
    if (!query.trim() || !this.extensionSettings.apiKey) return [];

    return this.fetchItems(DISCOVER_URL, {
      q: query.trim(),
      in: `bbox:${bounds.minLng},${bounds.minLat},${bounds.maxLng},${bounds.maxLat}`,
      limit: String(RESULT_LIMIT),
    }, "place search");
  }

  async lookupPlaceByCoordinates(coordinate: Coordinate): Promise<Place[]> {
    if (!this.extensionSettings.apiKey) return [];

    return this.fetchItems(REVGEOCODE_URL, {
      at: `${coordinate.latitude},${coordinate.longitude}`,
      limit: "1",
    }, "reverse geocoding");
  }

  private async executeSearch(query: string, proximity?: Coordinate): Promise<Place[]> {
    // Discover needs a location context; without one, geocode answers the same free-text query.
    return proximity
      ? this.fetchItems(DISCOVER_URL, { q: query, at: `${proximity.latitude},${proximity.longitude}`, limit: String(RESULT_LIMIT) }, "place search")
      : this.fetchItems(GEOCODE_URL, { q: query, limit: String(RESULT_LIMIT) }, "geocoding");
  }

  private async geocodeLocationBounds(location: string): Promise<PlacesBoundingBox | null> {
    const items = await this.requestItems(GEOCODE_URL, { q: location, limit: "1" }, "geocoding");
    const item = items[0];

    if (!item?.position) return null;

    const view = item.mapView;

    if (view) {
      const bounds = new PlacesBoundingBox(view.south, view.west, view.north, view.east);

      if (bounds.isValid()) return bounds;
    }

    return PlacesBoundingBox.aroundPoint({ latitude: item.position.lat, longitude: item.position.lng }, km(2));
  }

  private async fetchItems(url: string, params: Record<string, string>, operation: string): Promise<Place[]> {
    const items = await this.requestItems(url, params, operation);

    return items.filter(item => item.position).map(item => this.toPlace(item));
  }

  private async requestItems(url: string, params: Record<string, string>, operation: string): Promise<HereItem[]> {
    const search = new URLSearchParams({ ...params, apiKey: this.extensionSettings.apiKey });

    const countries = parseCountryCodes(this.extensionSettings.country, 'upper');

    if (params.q && countries.length) search.append("in", `countryCode:${countries.join(',')}`);
    const response = await executeRateLimited(searchLimits, "geocoding", () => requestUrl({ url: `${url}?${String(search)}`, throw: false }));

    if (response.status >= 400) {
      throw new Error(formatProviderApiError({
        provider: "HERE",
        operation,
        status: response.status,
        json: response.json,
        text: response.text,
        requestSummary: params.q ?? params.at ?? "",
      }));
    }

    const data = responseJson(response, shape({ items: optional(arrayOf(validItem)) }));

    return data.items ?? [];
  }

  private toPlace(item: HereItem): Place {
    const place: Place = {
      name: item.title ?? "",
      address: item.address?.label ?? "",
      city: item.address?.city ?? "",
      state: item.address?.state ?? "",
      postalCode: item.address?.postalCode ?? "",
      country: item.address?.countryName ?? "",
      latitude: item.position?.lat ?? 0,
      longitude: item.position?.lng ?? 0,
      website: item.contacts?.[0]?.www?.[0]?.value ?? "",
      tags: (item.categories ?? []).flatMap(category => (category.name ? [category.name.replace(/ /g, "-")] : [])),
      source: "here",
      attribution: "",
    };

    removeRedundantPlaceAddressParts(place);

    return place;
  }
}
