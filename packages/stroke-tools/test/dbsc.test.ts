import assert from "node:assert/strict";
import test from "node:test";

import {
  DBSC_METHOD_DBSC_SVG_HEAD_ANALYTICAL,
  DBSC_METHOD_DBSC_SVG_HEAD_SIMPLE,
  DBSC_METHOD_DBSC_SVG_HEAD_SKINNING,
  DBSC_METHOD_DBSC_SVG_V1_TO_SVG_PATH,
  DBSC_METHOD_STROKE_TOOLS_ANALYTICAL,
  DBSC_SVG_HEAD_COMMIT,
  DBSC_SVG_V1_COMMIT,
  DbscEvaluator,
  createDbscModel,
  renderDbsc,
  type DbscControlDisk,
} from "../src/render/dbsc/index.js";

const SOURCE_FIXTURE: readonly DbscControlDisk[] = [
  { center: { x: 0, y: 0 }, radius: 2 },
  { center: { x: 30, y: 40 }, radius: 5 },
  { center: { x: 70, y: -20 }, radius: 3 },
  { center: { x: 100, y: 0 }, radius: 8 },
  { center: { x: 130, y: 30 }, radius: 4 },
];

function sourceModel(closed = false) {
  return createDbscModel(SOURCE_FIXTURE, {
    id: closed ? "dbsc-source-closed" : "dbsc-source-open",
    degree: 3,
    closed,
    sourceIds: ["dbsc-svg-characterization-fixture"],
  });
}

function approximately(actual: number, expected: number, tolerance = 1e-12): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected} by more than ${tolerance}`);
}

test("DBSC evaluation, derivative, and analytical envelope match the pinned HEAD fixture", () => {
  const evaluator = new DbscEvaluator(sourceModel());
  assert.deepEqual(evaluator.domain, [0, 2]);

  const quarter = evaluator.evaluate(0.25);
  approximately(quarter.center.x, 20.7421875);
  approximately(quarter.center.y, 18.28125);
  approximately(quarter.radius, 3.58984375);

  const derivative = evaluator.derivative(0.5);
  approximately(derivative.x, 65.625);
  approximately(derivative.y, -22.5);
  approximately(derivative.radiusRate, 1.3125);

  const envelope = evaluator.envelope(0);
  approximately(envelope.left.x, -1.669117403323876);
  approximately(envelope.left.y, 1.1018380524929068);
  approximately(envelope.right.x, 1.525117403323876);
  approximately(envelope.right.y, -1.293838052492907);
  assert.equal(envelope.admissible, true);
});

test("closed DBSC evaluation matches the pinned periodic source fixture", () => {
  const evaluator = new DbscEvaluator(sourceModel(true));
  assert.deepEqual(evaluator.domain, [0, 5]);
  const expected = [
    [0, 31.666666666666664, 23.333333333333332, 4.166666666666666],
    [1, 68.33333333333333, -6.666666666666666, 4.166666666666666],
    [2, 100, 1.6666666666666665, 6.5],
    [3, 103.33333333333333, 20, 4.333333333333333],
    [4, 26.666666666666664, 11.666666666666666, 2.833333333333333],
    [5, 31.666666666666664, 23.333333333333332, 4.166666666666666],
  ] as const;
  for (const [u, x, y, radius] of expected) {
    const value = evaluator.evaluate(u);
    approximately(value.center.x, x);
    approximately(value.center.y, y);
    approximately(value.radius, radius);
  }
});

test("v1 compatibility preserves its exact method and source identity", () => {
  const result = renderDbsc(sourceModel(), {
    methodId: DBSC_METHOD_DBSC_SVG_V1_TO_SVG_PATH,
    baseSamples: 8,
    maxSamples: 16,
  });
  assert.equal(result.methodId, "dbsc-svg@v1.0.0.toSVGPath");
  assert.equal(result.compatibility?.sourceCommit, DBSC_SVG_V1_COMMIT);
  assert.equal(result.compatibility?.sourceMethod, "toSVGPath");
  assert.equal(result.samples.length, 101);
  assert.deepEqual(result.samples[0]!.derivative, { x: 0.6, y: 0.8, radiusRate: 0.06 });
  approximately(result.samples.at(-1)!.derivative.x, Math.SQRT1_2);
  approximately(result.samples.at(-1)!.derivative.y, Math.SQRT1_2);
  approximately(result.samples.at(-1)!.derivative.radiusRate, -4 / Math.hypot(30, 30));
  approximately(result.outerContours[0]!.points[0]!.x, -1.6);
  approximately(result.outerContours[0]!.points[0]!.y, 1.2);
  approximately(result.outerContours[0]!.points[100]!.x, 130 - 4 * Math.SQRT1_2);
  approximately(result.outerContours[0]!.points[100]!.y, 30 + 4 * Math.SQRT1_2);
  assert.equal("legacy" in result.provenance.options, false);
});

test("pinned HEAD compatibility methods retain source sample counts and identities", () => {
  const cases = [
    [DBSC_METHOD_DBSC_SVG_HEAD_SIMPLE, 243, "render.simple"],
    [DBSC_METHOD_DBSC_SVG_HEAD_ANALYTICAL, 243, "render.analytical"],
    [DBSC_METHOD_DBSC_SVG_HEAD_SKINNING, 125, "render.skinning"],
  ] as const;
  for (const [methodId, sampleCount, sourceMethod] of cases) {
    const result = renderDbsc(sourceModel(), { methodId });
    assert.equal(result.samples.length, sampleCount);
    assert.equal(result.compatibility?.sourceCommit, DBSC_SVG_HEAD_COMMIT);
    assert.equal(result.compatibility?.sourceMethod, sourceMethod);
  }
});

test("mathematical DBSC returns distinct outer and hole contours for a closed tube", () => {
  const controls: DbscControlDisk[] = [
    { center: { x: 0, y: 0 }, radius: 2 },
    { center: { x: 20, y: 0 }, radius: 2 },
    { center: { x: 25, y: 15 }, radius: 2 },
    { center: { x: 10, y: 25 }, radius: 2 },
    { center: { x: -5, y: 15 }, radius: 2 },
    { center: { x: -5, y: 5 }, radius: 2 },
  ];
  const result = renderDbsc(createDbscModel(controls, { id: "closed-tube", closed: true }), {
    methodId: DBSC_METHOD_STROKE_TOOLS_ANALYTICAL,
    tolerance: 0.05,
  });
  assert.equal(result.outerContours.length, 1);
  assert.equal(result.holes.length, 1);
  assert.equal(result.holes[0]!.outerContourId, result.outerContours[0]!.id);
  assert.notEqual(result.holes[0]!.winding, result.outerContours[0]!.winding);
  // Parameters must advance strictly monotonically around the loop with no false self-intersections.
  for (let index = 1; index < result.samples.length; index += 1) {
    assert.ok(result.samples[index]!.u > result.samples[index - 1]!.u, "closed DBSC sample parameters must be strictly increasing");
  }
  assert.equal(result.diagnostics.filter(({ code }) => code === "geometry.self-intersection").length, 0);
});

test("zero-length DBSC trajectories render as deterministic disk marks", () => {
  const controls = Array.from({ length: 4 }, () => ({ center: { x: 7, y: -3 }, radius: 2 }));
  const result = renderDbsc(createDbscModel(controls, { id: "dbsc-mark" }), { capSegments: 12 });
  assert.equal(result.outerContours.length, 1);
  assert.equal(result.outerContours[0]!.points.length, 24);
  assert.ok(result.diagnostics.some(({ code }) => code === "geometry.degenerate-trajectory"));
  assert.ok(result.outerContours[0]!.points.every(({ x, y }) => Math.abs(Math.hypot(x - 7, y + 3) - 2) <= 1e-12));
});

test("DBSC model creation copies control disks and records complete provenance", () => {
  const controls = SOURCE_FIXTURE.map((disk) => ({ center: { ...disk.center }, radius: disk.radius }));
  const before = JSON.stringify(controls);
  const model = createDbscModel(controls, { id: "copied-dbsc", sourceIds: ["authored-disks"] });
  assert.equal(JSON.stringify(controls), before);
  controls[0]!.center.x = 999;
  assert.equal(model.controlDisks[0]!.center.x, 0);
  assert.deepEqual(model.provenance, {
    processorId: "model.dbsc.explicit",
    processorVersion: "0.1.0",
    options: { degree: 3, closed: false, radiusMeaning: "mathematical-radius" },
    sourceIds: ["authored-disks"],
  });
});

test("inadmissible radius growth returns unresolved geometry with cusp diagnostics", () => {
  const result = renderDbsc(createDbscModel([
    { center: { x: 0, y: 0 }, radius: 1 },
    { center: { x: 10, y: 0 }, radius: 21 },
    { center: { x: 20, y: 0 }, radius: 41 },
  ], { id: "dbsc-cusp", degree: 1 }), { tolerance: 0.01 });
  assert.equal(result.topology, "unresolved");
  assert.ok(result.outerContours.length > 0);
  assert.ok(result.diagnostics.some(({ code }) => code === "geometry.cusp"));
});

test("self-crossing center curves return structured intersection diagnostics", () => {
  const result = renderDbsc(createDbscModel([
    { center: { x: 0, y: 0 }, radius: 1 },
    { center: { x: 10, y: 10 }, radius: 1 },
    { center: { x: 0, y: 10 }, radius: 1 },
    { center: { x: 10, y: 0 }, radius: 1 },
  ], { id: "dbsc-crossing", degree: 1 }), { tolerance: 0.01 });
  const diagnostic = result.diagnostics.find(({ code }) => code === "geometry.self-intersection");
  assert.ok(diagnostic);
  approximately(diagnostic.points![0]!.x, 5, 1e-9);
  approximately(diagnostic.points![0]!.y, 5, 1e-9);
});

test("adaptive mathematical sampling converges as tolerance tightens", () => {
  const coarse = renderDbsc(sourceModel(), { tolerance: 2, baseSamples: 4, maxDepth: 14 });
  const fine = renderDbsc(sourceModel(), { tolerance: 0.02, baseSamples: 4, maxDepth: 14 });
  assert.ok(fine.samples.length > coarse.samples.length);
  assert.equal(fine.diagnostics.some(({ code }) => code === "approximation.tolerance-not-met"), false);
  assert.equal(fine.provenance.options.tolerance, 0.02);
});

test("insufficient control disks and fully inadmissible skinning are reported without throwing", () => {
  const invalid = renderDbsc(createDbscModel([
    { center: { x: 0, y: 0 }, radius: 1 },
    { center: { x: 1, y: 0 }, radius: 1 },
  ], { id: "invalid-dbsc", degree: 3 }));
  assert.deepEqual(invalid.outerContours, []);
  assert.ok(invalid.diagnostics.some(({ code, severity }) => code === "dbsc.insufficient-control-disks" && severity === "error"));

  const inadmissible = renderDbsc(createDbscModel([
    { center: { x: 0, y: 0 }, radius: 1 },
    { center: { x: 1, y: 0 }, radius: 10 },
  ], { id: "skinning-cusp", degree: 1 }), { methodId: DBSC_METHOD_DBSC_SVG_HEAD_SKINNING });
  assert.equal(inadmissible.samples.length, 2);
  assert.ok(inadmissible.diagnostics.some(({ code }) => code === "solver.admissibility-failure"));
});
