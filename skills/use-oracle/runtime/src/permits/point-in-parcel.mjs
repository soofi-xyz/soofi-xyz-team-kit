/**
 * Permit → parcel link rule for sources that publish a map point: the point
 * links only when it lies strictly inside EXACTLY ONE parcel polygon.
 *
 *   point_in_parcel   map point inside exactly one roll parcel
 *
 * Refused, with a reason, when the point is in no parcel, in more than one
 * parcel (overlapping polygons, stacked condominium units), or exactly on a
 * parcel boundary. Never the nearest parcel.
 *
 * Geometry accepted: GeoJSON `Polygon` / `MultiPolygon`, or an ArcGIS polygon
 * (`{rings}`). Inside is the even-odd rule over all rings, so holes and
 * multi-part parcels need no ring-orientation convention. Points and polygons
 * must be in the same coordinate reference system; nothing is reprojected
 * here. Pure JavaScript, no dependency.
 */
export const POINT_IN_PARCEL_RULE = "point_in_parcel";
export const POINT_IN_PARCEL_RULE_DESCRIPTION =
  "Map point strictly inside exactly one roll parcel polygon";

/** Every ring of a GeoJSON Polygon / MultiPolygon or an ArcGIS `{rings}` polygon. */
export function ringsOf(geometry) {
  if (!geometry || typeof geometry !== "object") return [];
  if (Array.isArray(geometry.rings)) return geometry.rings;
  if (geometry.type === "Polygon") return geometry.coordinates ?? [];
  if (geometry.type === "MultiPolygon") return (geometry.coordinates ?? []).flat();
  return [];
}

/** `[x, y]` from `[x, y]`, `{x, y}` or a GeoJSON `Point`; null when not finite. */
export function pointOf(value) {
  const pair = Array.isArray(value)
    ? value
    : value?.type === "Point"
      ? value.coordinates
      : value && typeof value === "object"
        ? [value.x, value.y]
        : null;
  if (!pair || pair.length < 2 || pair[0] === null || pair[1] === null) return null;
  const x = Number(pair[0]);
  const y = Number(pair[1]);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

/**
 * Ray casting against one ring. Returns "inside", "outside" or "boundary".
 * The ring may be open or closed.
 */
export function pointInRing([x, y], ring) {
  let inside = false;
  const count = ring.length;
  for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const cross = (xj - xi) * (y - yi) - (yj - yi) * (x - xi);
    if (
      cross === 0 &&
      x >= Math.min(xi, xj) &&
      x <= Math.max(xi, xj) &&
      y >= Math.min(yi, yj) &&
      y <= Math.max(yi, yj)
    ) {
      return "boundary";
    }
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside ? "inside" : "outside";
}

/** Even-odd test over all rings of a geometry: "inside", "outside" or "boundary". */
export function pointInGeometry(point, geometry) {
  let crossings = 0;
  for (const ring of ringsOf(geometry)) {
    if (!Array.isArray(ring) || ring.length < 3) continue;
    const where = pointInRing(point, ring);
    if (where === "boundary") return "boundary";
    if (where === "inside") crossings += 1;
  }
  return crossings % 2 === 1 ? "inside" : "outside";
}

function boundsOf(rings) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

const MAXIMUM_CELLS_PER_PARCEL = 4096;

/**
 * Index parcel polygons for `linkPoint`. A grid over the parcels' bounding
 * boxes keeps a lookup to the few parcels near the point.
 *
 * @param {Iterable<{parcelIdentifier: string, geometry: object}>} parcels
 *   Several rows with the same identifier are treated as parts of one parcel.
 * @param {{cellSize?: number}} [options] grid cell size in coordinate units;
 *   default is the mean parcel bounding-box side.
 */
export function createParcelPolygonIndex(parcels, { cellSize } = {}) {
  const entries = [];
  const ids = new Set();
  for (const parcel of parcels) {
    const id = parcel?.parcelIdentifier;
    const rings = ringsOf(parcel?.geometry).filter(
      (ring) => Array.isArray(ring) && ring.length >= 3,
    );
    const bounds = boundsOf(rings);
    if (!id || !bounds) continue;
    ids.add(id);
    entries.push({ id, geometry: { rings }, bounds });
  }
  let size = cellSize;
  if (!(size > 0)) {
    let total = 0;
    for (const { bounds } of entries) {
      total += Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
    }
    size = entries.length && total > 0 ? total / entries.length : 1;
  }
  const cells = new Map();
  const everywhere = [];
  const cellOf = (value) => Math.floor(value / size);
  for (const entry of entries) {
    const { minX, minY, maxX, maxY } = entry.bounds;
    const x0 = cellOf(minX);
    const x1 = cellOf(maxX);
    const y0 = cellOf(minY);
    const y1 = cellOf(maxY);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAXIMUM_CELLS_PER_PARCEL) {
      everywhere.push(entry);
      continue;
    }
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cy = y0; cy <= y1; cy += 1) {
        const key = `${cx}:${cy}`;
        const bucket = cells.get(key);
        if (bucket) bucket.push(entry);
        else cells.set(key, [entry]);
      }
    }
  }

  /** `{parcelIdentifier, rule, reason}`; a link only for exactly one parcel. */
  function linkPoint(value) {
    const point = pointOf(value);
    if (!point) return { parcelIdentifier: null, rule: null, reason: "no_map_point" };
    const [x, y] = point;
    const candidates = [
      ...(cells.get(`${cellOf(x)}:${cellOf(y)}`) ?? []),
      ...everywhere,
    ];
    const hits = new Set();
    let onBoundary = false;
    for (const { id, geometry, bounds } of candidates) {
      if (x < bounds.minX || x > bounds.maxX || y < bounds.minY || y > bounds.maxY) continue;
      const where = pointInGeometry(point, geometry);
      if (where === "boundary") onBoundary = true;
      else if (where === "inside") hits.add(id);
    }
    if (onBoundary) {
      return { parcelIdentifier: null, rule: null, reason: "point_on_parcel_boundary" };
    }
    if (hits.size === 1) {
      return { parcelIdentifier: [...hits][0], rule: POINT_IN_PARCEL_RULE, reason: null };
    }
    return {
      parcelIdentifier: null,
      rule: null,
      reason: hits.size === 0 ? "point_in_no_parcel" : "point_in_several_parcels",
    };
  }

  return Object.freeze({ size: ids.size, linkPoint });
}

/**
 * Parcel rows from a GeoJSON FeatureCollection or an ArcGIS feature set
 * (`{features: [{attributes, geometry}]}`); `parcelProperty` names the
 * property holding the parcel identifier.
 */
export function parcelPolygonsFromFeatures(collection, { parcelProperty }) {
  if (!parcelProperty) throw new Error("parcelProperty is required");
  const rows = [];
  for (const feature of collection?.features ?? []) {
    const id = (feature.properties ?? feature.attributes ?? {})[parcelProperty];
    if (id === undefined || id === null || String(id).trim() === "") continue;
    rows.push({ parcelIdentifier: String(id).trim(), geometry: feature.geometry });
  }
  return rows;
}
