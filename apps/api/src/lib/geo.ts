/** Distances between reports. Same as the apps and the old functions/scoring.py. */

/** Metres covered by the full width/height of the mobile app's neighbourhood map. */
const MAP_SPAN_METRES = 3000;
const EARTH_RADIUS_METRES = 6_371_000;

type Place = {
  mapX: number;
  mapY: number;
  latitude: number | null;
  longitude: number | null;
};

export function gpsDistance(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.asin(Math.sqrt(h));
}

/** GPS when both have it, else positions on the map drawing. */
export function reportDistance(a: Place, b: Place) {
  if (a.latitude !== null && a.longitude !== null && b.latitude !== null && b.longitude !== null) {
    return gpsDistance(
      { latitude: a.latitude, longitude: a.longitude },
      { latitude: b.latitude, longitude: b.longitude },
    );
  }
  return Math.hypot(a.mapX - b.mapX, a.mapY - b.mapY) * MAP_SPAN_METRES;
}
