import { shape, arrayOf, optional, isText, isFiniteNumber } from "places-shared/utils";
import type * as GeoJSON from "geojson";
import { IPlaceExtensionSettings } from "places-shared/settings";
import {
  type DirectionsOverlayRequest,
  type IsochroneOverlayRequest,
  type RouteOverlayCapabilities,
  type RouteOverlayService,
  type RouteTravelMode,
  ProviderRateLimitTracker,
  appendDirectionsRouteFeatures,
  assertProviderApiKey,
  buildDirectionsRouteFeature,
  buildRouteLegMetrics,
  decorateIsochroneFeatureProperties,
  executeRateLimited,
  formatIsochroneFeatureName,
  formatProviderApiError,
  formatRouteDistance,
  getIsochroneStyleColors,
  travelMatrixOverlay,
  mapTravelMode,
  responseJson,
} from "places-shared/services";
import { loggedRequestUrl as requestUrl } from "places-shared/utils";
import { decode } from "@here/flexpolyline";

const ROUTES_URL = "https://router.hereapi.com/v8/routes";
const ISOLINES_URL = "https://isoline.router.hereapi.com/v8/isolines";

const HERE_MODES: { walk: string; bike: string; drive: string } = { walk: "pedestrian", bike: "bicycle", drive: "car" };

const hereRateLimits = new ProviderRateLimitTracker(0, "here");

const section = shape({
  polyline: optional(isText),
  summary: optional(shape({ length: optional(isFiniteNumber), duration: optional(isFiniteNumber) })),
});
const isoline = shape({
  range: optional(shape({ type: optional(isText), value: optional(isFiniteNumber) })),
  polygons: optional(arrayOf(shape({ outer: optional(isText) }))),
});

export class HereRouteOverlayService implements RouteOverlayService {
  constructor(private readonly extensionSettings: IPlaceExtensionSettings) {}

  getProviderName(): string {
    return "here";
  }

  getCapabilities(): RouteOverlayCapabilities {
    return {
      matrix: true,
      routeOptimization: false,
      distanceIsochrones: true,
      polygonIsochrones: true,
      trafficIsochrones: true,
      trafficDirections: true,
    };
  }

  async getDirectionsOverlay(request: DirectionsOverlayRequest): Promise<GeoJSON.FeatureCollection> {
    assertProviderApiKey(this.extensionSettings.apiKey, "HERE");
    if (request.matrix) return travelMatrixOverlay(request, async points => {
      const [origin, ...destinations] = points.map(point => ({ lat: point.latitude, lng: point.longitude }));
      const response = await executeRateLimited(hereRateLimits, "matrix", () => requestUrl({
        url: `https://matrix.router.hereapi.com/v8/matrix?async=false&apiKey=${encodeURIComponent(this.extensionSettings.apiKey)}`,
        method: "POST", contentType: "application/json", throw: false,
        body: JSON.stringify({ origins: [origin], destinations, regionDefinition: { type: "auto" }, transportMode: this.toTransportMode(request.mode), matrixAttributes: ["travelTimes", "distances"] }),
      }));
      if (response.status >= 400) throw new Error(formatProviderApiError({ provider: "HERE", operation: "matrix", status: response.status, json: response.json, text: response.text }));
      const { matrix } = responseJson(response, shape({ matrix: shape({ travelTimes: arrayOf(isFiniteNumber), distances: arrayOf(isFiniteNumber), errorCodes: optional(arrayOf(isFiniteNumber)) }) }));
      const reachable = (value: number, index: number) => matrix.errorCodes?.[index] ? null : value;
      return { durations: [matrix.travelTimes.map(reachable)], distances: [matrix.distances.map(reachable)] };
    });

    if (request.optimize) {
      throw new Error("HERE does not offer route optimization.");
    }

    const features: GeoJSON.Feature[] = [];

    for (let index = 0; index < request.routes.length; index++) {
      const route = request.routes[index];

      if (route.length < 2) continue;

      const params = new URLSearchParams({
        transportMode: this.toTransportMode(request.mode),
        origin: `${route[0].latitude},${route[0].longitude}`,
        destination: `${route[route.length - 1].latitude},${route[route.length - 1].longitude}`,
        return: "polyline,summary",
        apiKey: this.extensionSettings.apiKey,
      });

      for (const via of route.slice(1, -1)) {
        params.append("via", `${via.latitude},${via.longitude}`);
      }

      // Omitting departureTime routes on live traffic; `any` routes on none.
      if (!request.traffic) params.set("departureTime", "any");

      const response = await executeRateLimited(hereRateLimits, "directions", () => requestUrl({ url: `${ROUTES_URL}?${String(params)}`, throw: false }));

      if (response.status >= 400) {
        throw new Error(formatProviderApiError({
          provider: "HERE",
          operation: "directions",
          status: response.status,
          json: response.json,
          text: response.text,
          requestSummary: `${request.mode}, ${route.length} waypoint${route.length === 1 ? "" : "s"}`,
        }));
      }

      const data = responseJson(response, shape({ routes: optional(arrayOf(shape({ sections: optional(arrayOf(section)) }))) }));
      const sections = data.routes?.[0]?.sections ?? [];
      const coordinates: number[][] = [];
      let distanceMeters = 0;
      let durationSeconds = 0;

      for (const section of sections) {
        if (!section.polyline) continue;
        const points = decode(section.polyline).polyline.map(([latitude, longitude]) => [longitude, latitude]);

        // Consecutive sections repeat the shared waypoint.
        coordinates.push(...(coordinates.length > 0 ? points.slice(1) : points));
        distanceMeters += section.summary?.length ?? 0;
        durationSeconds += section.summary?.duration ?? 0;
      }

      if (coordinates.length < 2) continue;

      const legs = buildRouteLegMetrics(route, sections.map(section => ({
        distanceMeters: section.summary?.length ?? 0,
        durationSeconds: section.summary?.duration ?? 0,
      })), request.units);

      await appendDirectionsRouteFeatures(features, buildDirectionsRouteFeature({
        request,
        provider: "here",
        routeIndex: index,
        route,
        geometry: { type: "LineString", coordinates },
        optimized: false,
        distanceMeters,
        durationSeconds,
        legs,
      }), request);
    }

    return { type: "FeatureCollection", features };
  }

  async getIsochroneOverlay(request: IsochroneOverlayRequest): Promise<GeoJSON.FeatureCollection> {
    assertProviderApiKey(this.extensionSettings.apiKey, "HERE");

    const features: GeoJSON.Feature[] = [];
    const ranges = request.ranges.map(range => Math.round(range));
    const colors = getIsochroneStyleColors(ranges.length, request.style);

    for (const center of request.centers) {
      const params = new URLSearchParams({
        transportMode: this.toTransportMode(request.mode),
        origin: `${center.latitude},${center.longitude}`,
        "range[type]": request.rangeType,
        // HERE measures a time range in seconds; the block writes minutes.
        "range[values]": ranges.map(range => (request.rangeType === "time" ? range * 60 : range)).join(","),
        apiKey: this.extensionSettings.apiKey,
      });

      if (!request.traffic) params.set("departureTime", "any");

      const response = await executeRateLimited(hereRateLimits, "isochrones", () => requestUrl({ url: `${ISOLINES_URL}?${String(params)}`, throw: false }));

      if (response.status >= 400) {
        throw new Error(formatProviderApiError({
          provider: "HERE",
          operation: "isochrone",
          status: response.status,
          json: response.json,
          text: response.text,
          requestSummary: `${request.mode}, ${request.rangeType} ranges ${ranges.join(", ")}`,
        }));
      }

      const data = responseJson(response, shape({ isolines: optional(arrayOf(isoline)) }));

      (data.isolines ?? []).forEach((isoline, index) => {
        const outer = isoline.polygons?.[0]?.outer;

        if (!outer) return;

        const ring = decode(outer).polyline.map(([latitude, longitude]) => [longitude, latitude]);

        if (ring.length < 3) return;
        if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push(ring[0]);

        const requested = ranges[index] ?? ranges[ranges.length - 1];
        const color = colors[index] ?? colors[colors.length - 1];

        features.push({
          type: "Feature",
          geometry: request.polygons ? { type: "Polygon", coordinates: [ring] } : { type: "LineString", coordinates: ring },
          properties: decorateIsochroneFeatureProperties({
            name: formatIsochroneFeatureName(request.name ?? center.name, request.mode, request.rangeType === "time" ? `${requested} min` : formatRouteDistance(requested, request.units)),
            provider: "here",
            mode: request.mode,
            metric: request.rangeType,
            contour: requested,
          }, color, request.style),
        });
      });
    }

    return { type: "FeatureCollection", features };
  }

  private toTransportMode(mode: RouteTravelMode): string {
    return mapTravelMode(mode, HERE_MODES);
  }
}
