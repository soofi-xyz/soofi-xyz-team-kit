import { describe, expect, it } from "vitest";

import {
  POINT_IN_PARCEL_RULE,
  createParcelPolygonIndex,
  parcelPolygonsFromFeatures,
  pointInGeometry,
  pointInRing,
  pointOf,
} from "../src/permits/point-in-parcel.mjs";

const square = (x, y, size = 10) => [
  [x, y],
  [x + size, y],
  [x + size, y + size],
  [x, y + size],
  [x, y],
];

describe("point in polygon", () => {
  it("tells inside, outside and boundary for one ring", () => {
    expect(pointInRing([5, 5], square(0, 0))).toBe("inside");
    expect(pointInRing([15, 5], square(0, 0))).toBe("outside");
    expect(pointInRing([10, 5], square(0, 0))).toBe("boundary");
    expect(pointInRing([0, 0], square(0, 0))).toBe("boundary");
    // open ring (first point not repeated) and a concave shape
    const concave = [[0, 0], [10, 0], [10, 10], [5, 3], [0, 10]];
    expect(pointInRing([5, 2], concave)).toBe("inside");
    expect(pointInRing([5, 8], concave)).toBe("outside");
  });

  it("honours holes and multi-part parcels in GeoJSON and ArcGIS geometry", () => {
    const withHole = { type: "Polygon", coordinates: [square(0, 0), square(4, 4, 2)] };
    expect(pointInGeometry([1, 1], withHole)).toBe("inside");
    expect(pointInGeometry([5, 5], withHole)).toBe("outside");
    expect(pointInGeometry([4, 5], withHole)).toBe("boundary");
    const multi = { type: "MultiPolygon", coordinates: [[square(0, 0)], [square(20, 0), square(24, 4, 2)]] };
    expect(pointInGeometry([25, 1], multi)).toBe("inside");
    expect(pointInGeometry([25, 5], multi)).toBe("outside");
    expect(pointInGeometry([15, 5], multi)).toBe("outside");
    expect(pointInGeometry([5, 5], { rings: [square(0, 0), square(4, 4, 2)] })).toBe("outside");
    expect(pointInGeometry([1, 1], { rings: [square(0, 0), square(4, 4, 2)] })).toBe("inside");
    expect(pointInGeometry([1, 1], { type: "Point", coordinates: [1, 1] })).toBe("outside");
  });

  it("reads a point from the common shapes", () => {
    expect(pointOf([1, 2])).toEqual([1, 2]);
    expect(pointOf({ x: 1, y: 2 })).toEqual([1, 2]);
    expect(pointOf({ type: "Point", coordinates: [1, 2] })).toEqual([1, 2]);
    expect(pointOf({ x: null, y: 2 })).toBeNull();
    expect(pointOf(null)).toBeNull();
  });
});

describe("parcel polygon index", () => {
  const index = createParcelPolygonIndex([
    { parcelIdentifier: "A", geometry: { type: "Polygon", coordinates: [square(0, 0)] } },
    { parcelIdentifier: "B", geometry: { type: "Polygon", coordinates: [square(10, 0)] } },
    // a parcel with a hole, and the parcel that fills the hole
    { parcelIdentifier: "RING", geometry: { type: "Polygon", coordinates: [square(0, 20, 30), square(10, 30)] } },
    { parcelIdentifier: "CORE", geometry: { rings: [square(10, 30)] } },
    // two overlapping polygons (stacked units)
    { parcelIdentifier: "U1", geometry: { type: "Polygon", coordinates: [square(100, 100)] } },
    { parcelIdentifier: "U2", geometry: { type: "Polygon", coordinates: [square(105, 100)] } },
    // one parcel published as two rows
    { parcelIdentifier: "SPLIT", geometry: { type: "Polygon", coordinates: [square(200, 0)] } },
    { parcelIdentifier: "SPLIT", geometry: { type: "Polygon", coordinates: [square(205, 0)] } },
    // a very large parcel around nothing else
    { parcelIdentifier: "HUGE", geometry: { type: "Polygon", coordinates: [square(1000, 1000, 100000)] } },
    { parcelIdentifier: "", geometry: { type: "Polygon", coordinates: [square(0, 0)] } },
    { parcelIdentifier: "EMPTY", geometry: null },
  ]);

  it("links a point inside exactly one parcel and labels the rule", () => {
    expect(index.size).toBe(8);
    expect(index.linkPoint([5, 5])).toEqual({ parcelIdentifier: "A", rule: POINT_IN_PARCEL_RULE, reason: null });
    expect(index.linkPoint({ x: 15, y: 5 })).toMatchObject({ parcelIdentifier: "B", rule: "point_in_parcel" });
    expect(index.linkPoint([5, 25])).toMatchObject({ parcelIdentifier: "RING" });
    expect(index.linkPoint([15, 35])).toMatchObject({ parcelIdentifier: "CORE" });
    expect(index.linkPoint([207, 5])).toMatchObject({ parcelIdentifier: "SPLIT" });
    expect(index.linkPoint([50000, 50000])).toMatchObject({ parcelIdentifier: "HUGE" });
  });

  it("refuses a point in no parcel, in several parcels, on a boundary, or missing", () => {
    expect(index.linkPoint([50, 5])).toEqual({ parcelIdentifier: null, rule: null, reason: "point_in_no_parcel" });
    expect(index.linkPoint([107, 105])).toEqual({ parcelIdentifier: null, rule: null, reason: "point_in_several_parcels" });
    expect(index.linkPoint([10, 5])).toEqual({ parcelIdentifier: null, rule: null, reason: "point_on_parcel_boundary" });
    expect(index.linkPoint(null)).toEqual({ parcelIdentifier: null, rule: null, reason: "no_map_point" });
    expect(index.linkPoint(["x", 1])).toMatchObject({ reason: "no_map_point" });
  });

  it("reads parcel rows from GeoJSON and ArcGIS feature sets", () => {
    const geometry = { type: "Polygon", coordinates: [square(0, 0)] };
    expect(
      parcelPolygonsFromFeatures(
        { features: [{ properties: { pid: " P-1 " }, geometry }, { properties: { pid: null }, geometry }, { attributes: { pid: 7 }, geometry }] },
        { parcelProperty: "pid" },
      ),
    ).toEqual([
      { parcelIdentifier: "P-1", geometry },
      { parcelIdentifier: "7", geometry },
    ]);
    expect(() => parcelPolygonsFromFeatures({ features: [] }, {})).toThrow(/parcelProperty/);
  });
});
