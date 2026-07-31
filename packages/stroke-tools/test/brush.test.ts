import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

import { parseStrokeDocumentJson, serializeCanonicalJson, type LabCase, type StrokeRecording } from "../src/data/index.js";
import { normalizeClientToLogical } from "../src/input/index.js";
import {
  adaptBrushCoverageToRgba,
  adaptBrushStampsToSvg,
  buildStampedBrushModel,
  createTraditionalHighlighterToolState,
  renderStampedBrush,
  runStampedBrushPipeline,
} from "../src/render/brush/index.js";

const examplesRoot = resolve(import.meta.dirname, "../../../examples");

async function loadHighlighterCase(): Promise<LabCase> {
  const document = parseStrokeDocumentJson(await readFile(resolve(examplesRoot, "cases/highlighter-coverage.case.json"), "utf8"));
  assert.equal(document.kind, "stroke-lab-case");
  return document as LabCase;
}

test("arc-length deposition is deterministic, includes endpoints, and preserves source identity", async () => {
  const labCase = await loadHighlighterCase();
  const result = runStampedBrushPipeline(labCase);
  const stroke = result.strokes[0]!;
  assert.equal(stroke.stamps[0]!.arcLength, 0);
  assert.equal(stroke.stamps.at(-1)!.arcLength, stroke.model.trajectory.at(-1)!.distance);
  assert.equal(stroke.stamps[1]!.arcLength, 4);
  assert.deepEqual(stroke.stamps[1]!.sourceSampleIds, ["diagonal-a:sample:0", "diagonal-a:sample:1"]);
  assert.equal(stroke.provenance.processorId, "render.stamps");
  assert.equal(stroke.provenance.options.spacingBasis, "arc-length");
  assert.deepEqual(stroke.provenance.sourceIds, [stroke.model.id]);
  assert.deepEqual(runStampedBrushPipeline(labCase), result);
});

test("traditional highlighter preset resolves translucent yellow source-over material", () => {
  const preset = createTraditionalHighlighterToolState();
  assert.equal(preset.presetId, "preset.highlighter.traditional");
  assert.equal(preset.nominalWidth, 28);
  assert.equal(preset.opacity, 0.35);
  assert.equal(preset.blendMode, "source-over");
  assert.deepEqual(preset.colorSelection, {
    kind: "explicit",
    paletteId: "traditional-highlighter-yellow",
    color: { colorSpace: "srgb", components: [1, 0.85, 0], alpha: 1 },
  });
  assert.deepEqual(preset.nib, { kind: "ellipse", aspectRatio: 0.35, angle: 0 });
  assert.deepEqual(preset.settings, {
    presetVersion: "0.1.0",
    depositionModel: "coverage-aware-source-over",
  });
});

test("missing pressure stays absent while explicit pressure drives optional stamp size", async () => {
  const labCase = await loadHighlighterCase();
  const stroke = labCase.recording.strokes[0]!;
  const recording: StrokeRecording = {
    ...labCase.recording,
    strokes: [{
      ...stroke,
      samples: stroke.samples.map((sample, index) => ({ ...sample, pressure: index === 0 ? 0 : 1 })),
    }],
  };
  const normalized = normalizeClientToLogical(recording);
  const model = buildStampedBrushModel(normalized.strokes[0]!, recording.strokes[0]!, normalized.coordinateSpace.id);
  const result = renderStampedBrush(model, { width: 320, height: 200 }, {
    spacing: model.trajectory.at(-1)!.distance,
    pressureSizeInfluence: 0.5,
  });
  const firstStamp = result.stamps[0]!;
  const lastStamp = result.stamps.at(-1)!;
  assert.equal(firstStamp.pressure, 0);
  assert.equal(firstStamp.shape.kind, "ellipse");
  assert.equal(lastStamp.pressure, 1);
  assert.equal(lastStamp.shape.kind, "ellipse");
  if (firstStamp.shape.kind !== "ellipse" || lastStamp.shape.kind !== "ellipse") return;
  assert.equal(firstStamp.shape.width, 14);
  assert.equal(lastStamp.shape.width, 42);

  const missingModel = buildStampedBrushModel(
    normalizeClientToLogical(labCase.recording).strokes[0]!,
    labCase.recording.strokes[0]!,
    `${labCase.recording.id}:logical`,
  );
  assert.equal("pressure" in missingModel.trajectory[0]!, false);
  assert.equal("pressureSource" in missingModel.trajectory[0]!, false);
});

test("velocity can explicitly modulate spread, deposition, spacing, and trajectory orientation", async () => {
  const pipeline = runStampedBrushPipeline(await loadHighlighterCase());
  const model = pipeline.strokes[0]!.model;
  const baseline = renderStampedBrush(model, { width: 320, height: 200 }, { spacing: 4 });
  const dynamic = renderStampedBrush(model, { width: 320, height: 200 }, {
    spacing: 4,
    orientation: "trajectory",
    velocitySpacingInfluence: 0.1,
    velocitySpreadInfluence: 0.1,
    velocityDepositionInfluence: 0.1,
    referenceSpeed: 1_000,
  });
  assert.ok(dynamic.stamps.length < baseline.stamps.length);
  assert.equal(dynamic.stamps[1]!.shape.kind, "ellipse");
  assert.equal(baseline.stamps[1]!.shape.kind, "ellipse");
  if (dynamic.stamps[1]!.shape.kind !== "ellipse" || baseline.stamps[1]!.shape.kind !== "ellipse") return;
  assert.ok(dynamic.stamps[1]!.shape.height > baseline.stamps[1]!.shape.height);
  assert.ok(dynamic.stamps[1]!.deposition < baseline.stamps[1]!.deposition);
  assert.ok(Math.abs(dynamic.stamps[0]!.rotation - Math.atan2(80, 220)) < 1e-12);
  assert.equal(dynamic.provenance.options.velocitySpreadInfluence, 0.1);
});

test("a zero-length trajectory produces one nib-shaped mark", async () => {
  const labCase = await loadHighlighterCase();
  const rawStroke = labCase.recording.strokes[0]!;
  const recording: StrokeRecording = {
    ...labCase.recording,
    strokes: [{ ...rawStroke, samples: [rawStroke.samples[0]!] }],
  };
  const normalized = normalizeClientToLogical(recording);
  const model = buildStampedBrushModel(normalized.strokes[0]!, recording.strokes[0]!, normalized.coordinateSpace.id);
  const result = renderStampedBrush(model, { width: 320, height: 200 });
  assert.equal(result.stamps.length, 1);
  assert.equal(result.stamps[0]!.arcLength, 0);
  assert.deepEqual(result.stamps[0]!.center, normalized.strokes[0]!.samples[0]!.point);
  assert.equal(result.stamps[0]!.shape.kind, "ellipse");
  if (result.stamps[0]!.shape.kind !== "ellipse") return;
  assert.equal(result.stamps[0]!.shape.width, 28);
  assert.ok(Math.abs(result.stamps[0]!.shape.height - 9.8) < 1e-12);
});

test("highlighter overlap accumulates numerical source-over coverage", async () => {
  const result = runStampedBrushPipeline(await loadHighlighterCase());
  const column = Math.floor(160 / result.coverage.cellSize);
  const row = Math.floor(100 / result.coverage.cellSize);
  const index = row * result.coverage.width + column;
  const layers = result.coverage.layers[index]!;
  assert.ok(layers >= 2, `expected at least two layers at center, received ${layers}`);
  assert.ok(Math.abs(result.coverage.alpha[index]! - (1 - 0.65 ** layers)) < 1e-12);
  assert.ok(result.coverage.maximumLayers >= layers);
  assert.equal(result.coverage.provenance.processorId, "accumulate.coverage.source-over");
});

test("seeded jitter and SVG stamp output are deterministic", async () => {
  const labCase = await loadHighlighterCase();
  const normalized = normalizeClientToLogical(labCase.recording);
  const rawStroke = labCase.recording.strokes[0]!;
  const model = buildStampedBrushModel(normalized.strokes[0]!, rawStroke, normalized.coordinateSpace.id);
  const first = renderStampedBrush(model, { width: 320, height: 200 }, { seed: 41, positionJitter: 2, rotationJitter: 0.1 });
  const second = renderStampedBrush(model, { width: 320, height: 200 }, { seed: 41, positionJitter: 2, rotationJitter: 0.1 });
  const other = renderStampedBrush(model, { width: 320, height: 200 }, { seed: 42, positionJitter: 2, rotationJitter: 0.1 });
  assert.deepEqual(first.stamps, second.stamps);
  assert.notDeepEqual(first.stamps[0]!.center, other.stamps[0]!.center);
  const svgA = adaptBrushStampsToSvg([first], { width: 320, height: 200, precision: 3 });
  const svgB = adaptBrushStampsToSvg([second], { width: 320, height: 200, precision: 3 });
  assert.equal(svgA.svg, svgB.svg);
  assert.match(svgA.svg, /^<svg[^>]+><ellipse/u);
  assert.equal(svgA.elements.length, first.stamps.length);
});

test("tracked highlighter case runs end-to-end without mutating canonical source", async () => {
  const labCase = await loadHighlighterCase();
  const before = serializeCanonicalJson(labCase.recording);
  const result = runStampedBrushPipeline(labCase);
  assert.equal(result.kind, "stamped-brush-pipeline");
  assert.equal(result.normalized.provenance.processorId, "normalize.client-to-logical");
  assert.equal(result.velocity?.provenance.processorId, "signals.velocity.backward-difference");
  assert.equal(result.strokes.length, 2);
  assert.ok(result.svg.svg.includes("fill-opacity=\"0.35\""));
  assert.equal(serializeCanonicalJson(labCase.recording), before);

  const raster = adaptBrushCoverageToRgba(result.coverage, result.strokes[0]!.model.material.color);
  assert.equal(raster.width, 160);
  assert.equal(raster.height, 100);
  assert.equal(raster.data.length, 160 * 100 * 4);
  const centerOffset = (50 * 160 + 80) * 4;
  assert.deepEqual(Array.from(raster.data.slice(centerOffset, centerOffset + 3)), [255, 217, 0]);
  assert.ok(raster.data[centerOffset + 3]! > Math.round(0.35 * 255));
});
