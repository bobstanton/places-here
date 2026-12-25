import { arrayOf, isFiniteNumber, optional, shape } from 'places-shared/utils';
import { assertProviderApiKey, formatProviderApiError, loggedRouteHttpClient, responseJson, toSnappedPoint, type ISnapService, type ProviderSettings, type RouteHttpClient, type SnapRequest, type SnapResult } from 'places-shared/services';

const matched = shape({ TracePoints: arrayOf(shape({
  latMatched: optional(isFiniteNumber), lonMatched: optional(isFiniteNumber), linkIdMatched: optional(isFiniteNumber),
})) });

export class HereSnapService implements ISnapService {
  constructor(private readonly settings: ProviderSettings, private readonly http: RouteHttpClient = loggedRouteHttpClient) {}

  getProviderName() { return 'here'; }

  async snapPoints(request: SnapRequest): Promise<SnapResult> {
    if (request.mode !== 'drive') throw new Error('HERE route matching requires driving mode.');
    assertProviderApiKey(this.settings.apiKey, 'HERE');
    const params = new URLSearchParams({
      routeMatch: '1', mode: 'fastest;car;traffic:disabled', apiKey: this.settings.apiKey,
    });
    const response = await this.http({
      url: `https://routematching.hereapi.com/v8/match/routelinks?${params}`,
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' },
      body: ['LATITUDE,LONGITUDE', ...request.points.map(p => `${p.latitude},${p.longitude}`)].join('\n'),
    });

    if (response.status >= 400) throw new Error(formatProviderApiError({
      provider: 'HERE', operation: 'map matching', status: response.status, json: response.json, text: response.text,
    }));
    const { TracePoints: trace } = responseJson(response, matched);

    if (trace.length !== request.points.length) throw new Error('HERE returned an incomplete trace.');
    return { points: trace.map(({ latMatched, lonMatched, linkIdMatched }, i) =>
      toSnappedPoint(linkIdMatched !== 0 && latMatched !== undefined && lonMatched !== undefined
        ? [lonMatched, latMatched] : undefined, request.points[i])) };
  }
}
