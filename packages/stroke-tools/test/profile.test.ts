import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

import {
  SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID,
  parseStrokeDocumentJson,
  serializeCanonicalJson,
  type LabCase,
  type StrokeRecording,
} from "../src/data/index.js";
import { normalizeClientToLogical, resolvePressure } from "../src/input/index.js";
import {
  adaptContoursToSvg,
  renderBaselineProfile,
  runBaselineProfilePipeline,
  sampleCenterlineProfile,
  type SampledCenterlineProfileModel,
} from "../src/render/profile/index.js";

const examplesRoot = resolve(import.meta.dirname, "../../../examples");

async function loadCase(name: string): Promise<LabCase> {
  const document = parseStrokeDocumentJson(await readFile(resolve(examplesRoot, `cases/${name}`), "utf8"));
  assert.equal(document.kind, "stroke-lab-case");
  return document as LabCase;
}

test("client-to-logical normalization applies the exact affine transform without changing raw samples", async () => {
  const labCase = await loadCase("profile-pressure-ramp.case.json");
  const recording: StrokeRecording = {
    ...labCase.recording,
    surface: { ...labCase.recording.surface, clientToLogical: [2, 0.5, -0.25, 3, 7, -4] },
  };
  const rawBefore = serializeCanonicalJson(recording);
  const normalized = normalizeClientToLogical(recording);
  const raw = recording.strokes[0]!.samples[0]!;
  const point = normalized.strokes[0]!.samples[0]!.point;
  assert.equal(point.x, 2 * raw.clientX - 0.25 * raw.clientY + 7);
  assert.equal(point.y, 0.5 * raw.clientX + 3 * raw.clientY - 4);
  assert.equal(normalized.coordinateSpace.id, `${recording.id}:logical`);
  assert.deepEqual(normalized.provenance.options.matrix, recording.surface.clientToLogical);
  assert.equal(serializeCanonicalJson(recording), rawBefore);
});

test("pressure provenance distinguishes raw zero, missing pressure, and normalized MOBISIG pressure", async () => {
  const labCase = await loadCase("profile-pressure-ramp.case.json");
  const stroke = labCase.recording.strokes[0]!;
  const samples = stroke.samples.map((sample, index) => {
    const { pressure: _pressure, ...withoutPressure } = sample;
    return index === 0 ? { ...withoutPressure, pressure: 0 } : withoutPressure;
  });
  const recording: StrokeRecording = {
    ...labCase.recording,
    strokes: [{ ...stroke, samples }],
    derivations: [{
      id: "mobisig-pressure-normalized",
      sourceIds: [stroke.id],
      processorId: "signals.pressure.normalize-mobisig",
      processorVersion: "0.1.0",
      options: { sourceRange: [0, 1024] },
      resultSchema: SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID,
      result: { valuesByStroke: { [stroke.id]: [0.25, 0.5, 0.75] } },
    }],
  };
  const result = resolvePressure(recording, normalizeClientToLogical(recording));
  assert.deepEqual(result.strokes[0]!.samples[0], {
    sourceSampleId: "ramp:sample:0",
    sourceStrokeId: "ramp",
    sequence: 0,
    value: 0,
    source: "hardware",
    rawPressure: 0,
  });
  assert.equal(result.strokes[0]!.samples[1]!.source, "normalized-derivation");
  assert.equal(result.strokes[0]!.samples[1]!.value, 0.5);
  assert.equal("rawPressure" in result.strokes[0]!.samples[1]!, false);
  assert.deepEqual(result.provenance.sourceIds, [
    `${recording.id}:normalized:0.1.0`,
    "mobisig-pressure-normalized",
  ]);
});

test("straight pressure ramp produces expected total-width offsets within 1e-9", async () => {
  const result = runBaselineProfilePipeline(await loadCase("profile-pressure-ramp.case.json"));
  const stroke = result.strokes[0]!;
  assert.deepEqual(stroke.model.profile.map(({ width }) => width), [2.4, 8, 14.4]);
  const contour = stroke.contours.outerContours[0]!;
  assert.ok(Math.abs(contour.points[0]!.x - 40) <= 1e-9);
  assert.ok(Math.abs(contour.points[0]!.y - 101.2) <= 1e-9);
  assert.ok(Math.abs(contour.points[1]!.y - 104) <= 1e-9);
  assert.ok(Math.abs(contour.points[2]!.y - 107.2) <= 1e-9);
  assert.equal(stroke.contours.fillRule, "nonzero");
  assert.equal(stroke.contours.topology, "unresolved");
});

test("zero-length centerline renders an oriented nib-shaped mark", async () => {
  const labCase = await loadCase("zero-length-nib-mark.case.json");
  const normalized = normalizeClientToLogical(labCase.recording);
  const pressure = resolvePressure(labCase.recording, normalized);
  const model = sampleCenterlineProfile(
    normalized.strokes[0]!,
    pressure.strokes[0]!,
    labCase.recording.strokes[0]!.captureToolState,
  );
  const result = renderBaselineProfile(model);
  assert.equal(result.outerContours.length, 1);
  assert.equal(result.outerContours[0]!.points.length, 32);
  assert.ok(result.outerContours[0]!.points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)));
  assert.ok(result.diagnostics.some(({ code }) => code === "geometry.degenerate-trajectory"));
});

test("unresolved self-intersection is returned with a structured diagnostic", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
    { x: 10, y: 0 },
  ];
  const model: SampledCenterlineProfileModel = {
    kind: "centerline-profile",
    id: "crossing-profile",
    coordinateSpaceId: "test:logical",
    centerline: points.map((point, index) => ({ sourceSampleId: `sample:${index}`, point, distance: index, u: index / 3 })),
    profile: points.map((_, index) => ({ sourceSampleId: `sample:${index}`, u: index / 3, width: 2, pressure: 1, pressureSource: "hardware" })),
    nib: { kind: "round" },
    provenance: { processorId: "test.model", processorVersion: "1", options: {}, sourceIds: ["test"] },
  };
  const result = renderBaselineProfile(model);
  const diagnostic = result.diagnostics.find(({ code }) => code === "geometry.self-intersection");
  assert.ok(diagnostic);
  assert.equal(diagnostic.severity, "warning");
  assert.deepEqual(diagnostic.points, [{ x: 5, y: 5 }]);
  assert.equal(result.topology, "unresolved");
});

test("SVG adaptation is deterministic and retains adapter provenance", async () => {
  const pipeline = runBaselineProfilePipeline(await loadCase("profile-pressure-ramp.case.json"));
  const contours = pipeline.strokes[0]!.contours;
  const options = { width: 320, height: 200, fill: "#123456", precision: 4 } as const;
  const first = adaptContoursToSvg(contours, options);
  const second = adaptContoursToSvg(contours, options);
  assert.equal(first.svg, second.svg);
  assert.match(first.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(first.svg, /fill-rule="nonzero"/);
  assert.equal(first.provenance.processorId, "adapter.svg.contours");
  assert.deepEqual(first.provenance.sourceIds, [contours.id]);
});

test("tracked lab case executes end to end without mutating its embedded recording", async () => {
  const labCase = await loadCase("profile-pressure-ramp.case.json");
  const before = serializeCanonicalJson(labCase.recording);
  const sourceSamples = labCase.recording.strokes[0]!.samples;
  const result = runBaselineProfilePipeline(labCase);
  assert.equal(result.normalized.strokes[0]!.samples.length, 3);
  assert.equal(result.pressure.strokes[0]!.samples.length, 3);
  assert.equal(result.strokes[0]!.model.centerline.length, 3);
  assert.equal(result.strokes[0]!.contours.outerContours.length, 1);
  assert.match(result.strokes[0]!.svg.svg, /<path /);
  assert.equal(serializeCanonicalJson(labCase.recording), before);
  assert.equal(labCase.recording.strokes[0]!.samples, sourceSamples);
});
