import assert from "node:assert/strict";
import test from "node:test";

import {
  adaptContoursToCanvas,
  bakeRuntimeProfile,
  createSegmentedProfileModel,
  renderProfile,
  type SegmentedCenterline,
  type WidthProfile,
} from "../src/render/profile/index.js";

const linePath: SegmentedCenterline = {
  start: { x: 0, y: 0 },
  segments: [
    { kind: "line", to: { x: 10, y: 0 } },
    { kind: "line", to: { x: 30, y: 0 } },
  ],
  closed: false,
};

function model(profile: WidthProfile, centerline = linePath, id = "advanced-profile") {
  return createSegmentedProfileModel(centerline, profile, {
    id,
    coordinateSpaceId: "test:logical",
    sourceIds: ["authored-centerline", "authored-profile"],
  });
}

function approximately(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected} by more than ${tolerance}`);
}

function bounds(points: readonly { readonly x: number; readonly y: number }[]) {
  return points.reduce((result, point) => ({
    minX: Math.min(result.minX, point.x), minY: Math.min(result.minY, point.y),
    maxX: Math.max(result.maxX, point.x), maxY: Math.max(result.maxY, point.y),
  }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
}

test("segmented centerlines use normalized total arc length across segments", () => {
  const result = renderProfile(model({ kind: "constant", width: 4 }), { cap: "butt", join: "bevel" });
  assert.deepEqual(result.samples.map(({ distance }) => distance), [0, 10, 30]);
  assert.deepEqual(result.samples.map(({ u }) => u), [0, 1 / 3, 1]);
  assert.deepEqual(result.samples.map(({ segmentIndex, segmentT }) => [segmentIndex, segmentT]), [[0, 0], [0, 1], [1, 1]]);
});

test("constant, knot, asymmetric, taper, and runtime profiles evaluate explicit extents", () => {
  const normalized = { kind: "normalized-arc-length" as const };
  const profiles: Array<[WidthProfile, readonly [number, number][]]> = [
    [{ kind: "constant", width: 8 }, [[4, 4], [4, 4], [4, 4]]],
    [{ kind: "knots", interpolation: "linear", knots: [
      { u: 0, width: 2, attachment: normalized },
      { u: 1, width: 14, attachment: normalized },
    ] }, [[1, 1], [3, 3], [7, 7]]],
    [{ kind: "asymmetric-knots", interpolation: "linear", knots: [
      { u: 0, leftExtent: 2, rightExtent: 6, attachment: normalized },
      { u: 1, leftExtent: 8, rightExtent: 4, attachment: normalized },
    ] }, [[2, 6], [4, 16 / 3], [8, 4]]],
    [{ kind: "taper", startWidth: 2, endWidth: 14, easing: "linear" }, [[1, 1], [3, 3], [7, 7]]],
    [{ kind: "runtime", id: "test.runtime", version: "1", parameters: { gain: 3 }, evaluate: ({ u }) => ({ leftExtent: 1 + u * 3, rightExtent: 2 + u * 6 }) }, [[1, 2], [2, 4], [4, 8]]],
  ];
  for (const [profile, expected] of profiles) {
    const result = renderProfile(model(profile), { cap: "butt", join: "bevel" });
    result.samples.forEach((sample, index) => {
      approximately(sample.leftExtent, expected[index]![0]);
      approximately(sample.rightExtent, expected[index]![1]);
    });
  }
});

test("absolute-distance and segment-relative attachments retain editing semantics", () => {
  const normalized = { kind: "normalized-arc-length" as const };
  const attachedProfiles: WidthProfile[] = [
    { kind: "knots", interpolation: "linear", knots: [
      { u: 0, width: 2, attachment: normalized },
      { u: 0.5, width: 20, attachment: { kind: "absolute-distance", distance: 10 } },
      { u: 1, width: 4, attachment: normalized },
    ] },
    { kind: "knots", interpolation: "linear", knots: [
      { u: 0, width: 2, attachment: normalized },
      { u: 0.5, width: 20, attachment: { kind: "segment-relative", segmentIndex: 1, t: 0 } },
      { u: 1, width: 4, attachment: normalized },
    ] },
  ];
  for (const profile of attachedProfiles) {
    const result = renderProfile(model(profile), { cap: "butt" });
    approximately(result.samples[1]!.leftExtent, 10);
    approximately(result.samples[1]!.rightExtent, 10);
  }
});

test("runtime profiles bake deterministically to serializable knots with provenance", () => {
  const runtime: Extract<WidthProfile, { kind: "runtime" }> = {
    kind: "runtime",
    id: "pressure.runtime",
    version: "2.1.0",
    parameters: { exponent: 2 },
    evaluate: ({ u }) => 2 + u * u * 8,
  };
  const first = bakeRuntimeProfile(runtime, 20, { knotCount: 5 });
  const second = bakeRuntimeProfile(runtime, 20, { knotCount: 5 });
  assert.deepEqual(first, second);
  assert.equal(first.kind, "knots");
  assert.equal(first.provenance.processorId, "profile.runtime.bake-knots");
  assert.equal(first.provenance.options.knotCount, 5);
});

test("butt, square, and round caps have explicit deterministic bounds", () => {
  const oneLine: SegmentedCenterline = { start: { x: 0, y: 0 }, segments: [{ kind: "line", to: { x: 10, y: 0 } }], closed: false };
  const stroke = model({ kind: "constant", width: 10 }, oneLine, "caps");
  const butt = bounds(renderProfile(stroke, { cap: "butt" }).outerContours[0]!.points);
  const square = bounds(renderProfile(stroke, { cap: "square" }).outerContours[0]!.points);
  const round = bounds(renderProfile(stroke, { cap: "round", roundSegments: 8 }).outerContours[0]!.points);
  assert.deepEqual(butt, { minX: 0, minY: -5, maxX: 10, maxY: 5 });
  assert.deepEqual(square, { minX: -5, minY: -5, maxX: 15, maxY: 5 });
  approximately(round.minX, -5);
  approximately(round.maxX, 15);
  approximately(round.minY, -5);
  approximately(round.maxY, 5);
});

test("miter joins clip against the explicit limit and return diagnostics", () => {
  const sharp: SegmentedCenterline = {
    start: { x: 0, y: 0 },
    segments: [
      { kind: "line", to: { x: 10, y: 0 } },
      { kind: "line", to: { x: 9, y: 0.1 } },
    ],
    closed: false,
  };
  const result = renderProfile(model({ kind: "constant", width: 4 }, sharp), { cap: "butt", join: "miter", miterLimit: 1.5 });
  assert.ok(result.diagnostics.some(({ code }) => code === "geometry.clipped-miter"));
});

test("adaptive curve sampling converges and reports exhausted tolerance", () => {
  const curve: SegmentedCenterline = {
    start: { x: 0, y: 0 },
    segments: [{ kind: "cubic", control1: { x: 0, y: 50 }, control2: { x: 50, y: -50 }, to: { x: 50, y: 0 } }],
    closed: false,
  };
  const stroke = model({ kind: "constant", width: 3 }, curve, "adaptive");
  const coarse = renderProfile(stroke, { tolerance: 4, maxDepth: 12 });
  const fine = renderProfile(stroke, { tolerance: 0.05, maxDepth: 12 });
  assert.ok(fine.samples.length > coarse.samples.length);
  assert.equal(fine.diagnostics.some(({ code }) => code === "approximation.tolerance-not-met"), false);
  const exhausted = renderProfile(stroke, { tolerance: 1e-6, maxDepth: 1 });
  assert.ok(exhausted.diagnostics.some(({ code }) => code === "approximation.tolerance-not-met"));
});

test("transform behavior distinguishes scaling from non-scaling profiles", () => {
  const oneLine: SegmentedCenterline = { start: { x: 0, y: 0 }, segments: [{ kind: "line", to: { x: 10, y: 0 } }], closed: false };
  const stroke = model({ kind: "constant", width: 10 }, oneLine, "transform");
  const transform = [2, 0, 0, 3, 4, -2] as const;
  const scaling = bounds(renderProfile(stroke, { cap: "butt", transform, transformBehavior: "scale-profile" }).outerContours[0]!.points);
  const nonScaling = bounds(renderProfile(stroke, { cap: "butt", transform, transformBehavior: "non-scaling-profile" }).outerContours[0]!.points);
  assert.deepEqual(scaling, { minX: 4, minY: -17, maxX: 24, maxY: 13 });
  assert.deepEqual(nonScaling, { minX: 4, minY: -7, maxX: 24, maxY: 3 });
});

test("closed profile paths return an outer contour and an oppositely wound hole", () => {
  const square: SegmentedCenterline = {
    start: { x: 0, y: 0 },
    segments: [
      { kind: "line", to: { x: 20, y: 0 } },
      { kind: "line", to: { x: 20, y: 20 } },
      { kind: "line", to: { x: 0, y: 20 } },
      { kind: "line", to: { x: 0, y: 0 } },
    ],
    closed: true,
  };
  const result = renderProfile(model({ kind: "constant", width: 2 }, square, "closed-profile"), { join: "miter" });
  assert.equal(result.outerContours.length, 1);
  assert.equal(result.holes.length, 1);
  assert.equal(result.holes[0]!.outerContourId, result.outerContours[0]!.id);
  assert.notEqual(result.holes[0]!.winding, result.outerContours[0]!.winding);
});

test("model creation copies serializable authoring input and records sources", () => {
  const path: SegmentedCenterline = { start: { x: 0, y: 0 }, segments: [{ kind: "line", to: { x: 10, y: 0 } }], closed: false };
  const profile = { kind: "constant", width: 4 } as const;
  const created = model(profile, path, "immutable-profile");
  (path.start as { x: number }).x = 99;
  (path.segments[0]!.to as { x: number }).x = 99;
  assert.deepEqual(created.centerline, { start: { x: 0, y: 0 }, segments: [{ kind: "line", to: { x: 10, y: 0 } }], closed: false });
  assert.deepEqual(created.provenance.sourceIds, ["authored-centerline", "authored-profile"]);
});

test("Canvas adaptation is deterministic, DOM-free presentation output", () => {
  const contours = renderProfile(model({ kind: "constant", width: 4 }), { cap: "butt" });
  const first = adaptContoursToCanvas(contours);
  const second = adaptContoursToCanvas(contours);
  assert.deepEqual(first, second);
  assert.equal(first.kind, "canvas-presentation");
  assert.equal(first.paths[0]!.commands[0]!.kind, "move-to");
  assert.equal(first.paths[0]!.commands.at(-1)!.kind, "close-path");
  assert.equal(first.provenance.processorId, "adapter.canvas.contours");
  assert.deepEqual(first.provenance.sourceIds, [contours.id]);
});
