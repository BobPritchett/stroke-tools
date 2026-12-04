import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

import type { LabCase } from "../src/data/types.js";
import { adaptContoursToCanvas } from "../src/render/profile/canvas.js";
import { adaptContoursToSvg } from "../src/render/profile/svg.js";
import {
  XbscEvaluator,
  adaptXbscDiffusionToRgba,
  adaptXbscDiffusionToSvg,
  createXbscGeometryModel,
  createXbscDiffusionColorModel,
  evaluateXbscSideColors,
  renderXbscDiffusionField,
  renderXbscGeometry,
  runXbscDiffusionPipeline,
  runXbscGeometryPipeline,
  type XbscCapFunction,
  type XbscControlPoint,
} from "../src/render/xbsc/index.js";

function approximately(actual: number, expected: number, tolerance = 1e-12): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected} by more than ${tolerance}`);
}

const LINEAR_CONTROLS: readonly XbscControlPoint[] = [
  { position: { x: 0, y: 0 }, leftRadius: 2, rightRadius: 4 },
  { position: { x: 10, y: 0 }, leftRadius: 4, rightRadius: 2 },
];

test("XBSC evaluates independent side radii with the shared B-spline basis", () => {
  const model = createXbscGeometryModel(LINEAR_CONTROLS, { id: "linear-xbsc", degree: 1 });
  const evaluator = new XbscEvaluator(model);
  const middle = evaluator.evaluate(0.5);
  assert.deepEqual(middle, { u: 0.5, center: { x: 5, y: 0 }, leftRadius: 3, rightRadius: 3 });
  assert.deepEqual(evaluator.derivative(0.5), { x: 10, y: 0, leftRadiusRate: 2, rightRadiusRate: -2 });
  const envelope = evaluator.envelope(0.5);
  approximately(envelope.left.x, 4.4);
  approximately(envelope.left.y, 3 * Math.sqrt(0.96));
  approximately(envelope.right.x, 5.6);
  approximately(envelope.right.y, -3 * Math.sqrt(0.96));
  assert.equal(envelope.leftAdmissible, true);
  assert.equal(envelope.rightAdmissible, true);
});

test("XBSC is a distinct immutable tagged model with complete provenance", () => {
  const controls = LINEAR_CONTROLS.map((control) => ({ ...control, position: { ...control.position } }));
  const before = JSON.stringify(controls);
  const model = createXbscGeometryModel(controls, {
    id: "tagged-xbsc",
    degree: 1,
    startCap: { kind: "flat" },
    endCap: { kind: "pointed", length: 5 },
    sourceIds: ["authored-xbsc-controls"],
  });
  assert.equal(JSON.stringify(controls), before);
  controls[0]!.position.x = 99;
  assert.equal(model.kind, "xbsc-geometry");
  assert.equal(model.capability, "xbsc.geometry.v1");
  assert.equal(model.controlPoints[0]!.position.x, 0);
  assert.equal("controlDisks" in model, false);
  assert.deepEqual(model.provenance, {
    processorId: "model.xbsc.geometry",
    processorVersion: "0.1.0",
    options: {
      degree: 1,
      radiusTransition: "shared-clamped-b-spline-basis",
      startCap: { kind: "flat" },
      endCap: { kind: "pointed", length: 5 },
      capability: "xbsc.geometry.v1",
    },
    sourceIds: ["authored-xbsc-controls"],
  });
});

test("flat, pointed, circular, and general cap functions produce deterministic geometry", () => {
  const caps: readonly XbscCapFunction[] = [
    { kind: "flat" },
    { kind: "pointed", length: 5 },
    { kind: "circular" },
    { kind: "general", degree: 2, controls: [{ outward: 6, side: 0 }] },
  ];
  const expectedAddedPoints = [0, 2, 14, 14];
  caps.forEach((cap, index) => {
    const result = renderXbscGeometry(createXbscGeometryModel(LINEAR_CONTROLS, {
      id: `cap-${cap.kind}`,
      degree: 1,
      startCap: cap,
      endCap: cap,
    }), { baseSamples: 2, capSegments: 8, tolerance: 100 });
    assert.equal(result.outerContours[0]!.points.length, 4 + expectedAddedPoints[index]!);
    assert.equal(result.provenance.options.capSegments, 8);
  });
});

test("XBSC returns unresolved numerical geometry with side-specific cusp diagnostics", () => {
  const result = renderXbscGeometry(createXbscGeometryModel([
    { position: { x: 0, y: 0 }, leftRadius: 1, rightRadius: 1 },
    { position: { x: 10, y: 0 }, leftRadius: 31, rightRadius: 2 },
  ], { id: "xbsc-cusp", degree: 1 }), { tolerance: 0.01 });
  assert.equal(result.topology, "unresolved");
  assert.ok(result.outerContours.length > 0);
  assert.ok(result.diagnostics.some(({ code }) => code === "geometry.cusp"));
  assert.ok(result.diagnostics.some(({ code }) => code === "solver.admissibility-failure"));
});

test("XBSC reports centerline self-intersections without cleaning the contour", () => {
  const result = renderXbscGeometry(createXbscGeometryModel([
    { position: { x: 0, y: 0 }, leftRadius: 1, rightRadius: 2 },
    { position: { x: 10, y: 10 }, leftRadius: 1, rightRadius: 2 },
    { position: { x: 0, y: 10 }, leftRadius: 1, rightRadius: 2 },
    { position: { x: 10, y: 0 }, leftRadius: 1, rightRadius: 2 },
  ], { id: "xbsc-crossing", degree: 1 }), { baseSamples: 7, tolerance: 0.01 });
  const diagnostic = result.diagnostics.find(({ code }) => code === "geometry.self-intersection");
  assert.ok(diagnostic);
  approximately(diagnostic.points![0]!.x, 5, 1e-9);
  approximately(diagnostic.points![0]!.y, 5, 1e-9);
  assert.equal(result.outerContours.length, 1);
});

test("XBSC SVG and Canvas adapters are deterministic presentation over one numerical result", () => {
  const result = renderXbscGeometry(createXbscGeometryModel(LINEAR_CONTROLS, { id: "adapter-xbsc", degree: 1 }), { baseSamples: 2, capSegments: 4, tolerance: 100 });
  const first = adaptContoursToSvg(result, { width: 20, height: 20, fill: "#6549b8", precision: 3 });
  const second = adaptContoursToSvg(result, { width: 20, height: 20, fill: "#6549b8", precision: 3 });
  assert.equal(first.svg, second.svg);
  assert.equal(first.provenance.sourceIds[0], result.id);
  const canvas = adaptContoursToCanvas(result);
  assert.equal(canvas.provenance.sourceIds[0], result.id);
  assert.equal(canvas.paths[0]!.commands.at(-1)!.kind, "close-path");
});

const examplesRoot = resolve(import.meta.dirname, "../../../examples");

test("the tracked XBSC lab case runs end to end without mutating its recording", async () => {
  const source = await readFile(resolve(examplesRoot, "cases/xbsc-asymmetric-caps.case.json"), "utf8");
  const labCase = JSON.parse(source) as LabCase;
  const before = JSON.stringify(labCase.recording);
  const result = runXbscGeometryPipeline(labCase);
  assert.equal(JSON.stringify(labCase.recording), before);
  assert.equal(result.capability, "xbsc.geometry.v1");
  assert.equal(result.model.controlPoints.length, 4);
  assert.ok(result.contours.samples.length >= 16);
  assert.equal(result.contours.outerContours.length, 1);
  assert.match(result.svg.svg, /^<svg /);
  assert.ok(result.canvas.paths[0]!.commands.length > 0);
  assert.deepEqual(result.provenance.sourceIds.slice(0, 2), [labCase.id, labCase.recording.id]);
});

const RED = { colorSpace: "srgb", components: [1, 0, 0] as const, alpha: 1 } as const;
const BLUE = { colorSpace: "srgb", components: [0, 0, 1] as const, alpha: 1 } as const;
const GREEN = { colorSpace: "srgb", components: [0, 1, 0] as const, alpha: 1 } as const;

function diffusionFixture(transition: "linear" | "radial" = "linear", cap: "flat" | "circular" = "flat") {
  const geometry = createXbscGeometryModel([
    { position: { x: 3, y: 10 }, leftRadius: 4, rightRadius: 4 },
    { position: { x: 17, y: 10 }, leftRadius: 4, rightRadius: 4 },
  ], { id: `diffusion-geometry-${transition}-${cap}`, degree: 1, startCap: { kind: cap }, endCap: { kind: cap } });
  const contours = renderXbscGeometry(geometry, { baseSamples: 2, tolerance: 100 });
  const colorModel = createXbscDiffusionColorModel(geometry, [
    { left: RED, right: BLUE },
    { left: GREEN, right: BLUE },
  ], { id: `diffusion-colors-${transition}`, transition, sourceIds: ["authored-side-colors"] });
  return { geometry, contours, colorModel };
}

test("XBSC side colors are immutable independent B-spline fields with provenance", () => {
  const { geometry } = diffusionFixture();
  const controls = [{ left: { ...RED, components: [...RED.components] as [number, number, number] }, right: { ...BLUE, components: [...BLUE.components] as [number, number, number] } }, { left: GREEN, right: BLUE }];
  const before = JSON.stringify(controls);
  const model = createXbscDiffusionColorModel(geometry, controls, { id: "color-model", transition: "radial", sourceIds: ["colors"] });
  assert.equal(JSON.stringify(controls), before);
  (controls[0]!.left.components as unknown as number[])[0] = 0;
  assert.equal(model.controls[0]!.left.components[0], 1);
  assert.equal(model.capability, "xbsc.diffusion-color.v1");
  assert.deepEqual(model.provenance, {
    processorId: "model.xbsc.diffusion-color",
    processorVersion: "0.1.0",
    options: { transition: "radial", interpolation: "shared-clamped-b-spline-basis", colorSpace: "srgb" },
    sourceIds: [geometry.id, "colors"],
  });
  const middle = evaluateXbscSideColors(geometry, model, 0.5);
  assert.deepEqual(middle.left.components, [0.5, 0.5, 0]);
  assert.deepEqual(middle.right.components, [0, 0, 1]);
});

test("XBSC diffusion solves a deterministic bounded color field", () => {
  const { geometry, contours, colorModel } = diffusionFixture();
  const options = { width: 20, height: 20, cellSize: 1, boundaryBandCells: 0.75, maxIterations: 1000, convergenceTolerance: 1e-6 };
  const first = renderXbscDiffusionField(geometry, contours, colorModel, options);
  const second = renderXbscDiffusionField(geometry, contours, colorModel, options);
  assert.deepEqual(first.rgba, second.rgba);
  assert.deepEqual(first.boundary, second.boundary);
  assert.equal(first.converged, true);
  assert.ok(first.iterations > 0 && first.iterations < options.maxIterations);
  assert.equal(first.inside.filter(Boolean).length, 112);
  const center = (10 * first.width + 10) * 4;
  approximately(first.rgba[center]!, 0.25, 0.08);
  approximately(first.rgba[center + 1]!, 0.25, 0.08);
  approximately(first.rgba[center + 2]!, 0.5, 0.08);
  assert.equal(first.provenance.processorId, "render.xbsc.diffusion-grid");
  assert.deepEqual(first.provenance.sourceIds, [geometry.id, contours.id, colorModel.id]);
});

test("linear and radial cap transitions are explicit and produce distinct fields", () => {
  const linear = diffusionFixture("linear", "circular");
  const radial = diffusionFixture("radial", "circular");
  const options = { width: 20, height: 20, cellSize: 1, maxIterations: 300, convergenceTolerance: 1e-5 };
  const linearField = renderXbscDiffusionField(linear.geometry, linear.contours, linear.colorModel, options);
  const radialField = renderXbscDiffusionField(radial.geometry, radial.contours, radial.colorModel, options);
  assert.notDeepEqual(linearField.rgba, radialField.rgba);
  assert.equal(radialField.provenance.options.equation, "laplace-dirichlet");
});

test("XBSC diffusion SVG and RGBA adapters are deterministic and provenance-bearing", () => {
  const { geometry, contours, colorModel } = diffusionFixture();
  const field = renderXbscDiffusionField(geometry, contours, colorModel, { width: 20, height: 20, cellSize: 2 });
  const first = adaptXbscDiffusionToSvg(field);
  const second = adaptXbscDiffusionToSvg(field);
  assert.equal(first.svg, second.svg);
  assert.ok(first.runs.length > 0);
  assert.equal(first.provenance.sourceIds[0], field.id);
  const rgba = adaptXbscDiffusionToRgba(field);
  assert.equal(rgba.data.length, field.width * field.height * 4);
  assert.equal(rgba.provenance.sourceIds[0], field.id);
});

test("the tracked XBSC diffusion case runs end to end without mutating its source", async () => {
  const source = await readFile(resolve(examplesRoot, "cases/xbsc-diffusion.case.json"), "utf8");
  const labCase = JSON.parse(source) as LabCase;
  const before = JSON.stringify(labCase);
  const result = runXbscDiffusionPipeline(labCase);
  assert.equal(JSON.stringify(labCase), before);
  assert.equal(result.capability, "xbsc.diffusion-color.v1");
  assert.equal(result.colorModel.controls.length, result.model.controlPoints.length);
  assert.ok(result.diffusion.inside.some(Boolean));
  assert.equal(result.diffusion.converged, true);
  assert.equal(result.diffusion.iterations, 47);
  assert.equal(result.diffusion.inside.filter(Boolean).length, 2749);
  assert.equal(result.diffusion.boundary.filter((kind) => kind !== "none").length, 304);
  assert.ok(result.diffusionSvg.runs.length > 0);
  assert.equal(result.rgba.data.length, result.diffusion.width * result.diffusion.height * 4);
  assert.deepEqual(result.provenance.sourceIds.slice(0, 2), [labCase.id, labCase.recording.id]);
});

test("XBSC tapered circular caps advance smoothly from analytical envelope contact angles", () => {
  const result = renderXbscGeometry(createXbscGeometryModel([
    { position: { x: 0, y: 0 }, leftRadius: 30, rightRadius: 30 },
    { position: { x: 25, y: 0 }, leftRadius: 10, rightRadius: 10 },
  ], { id: "tapered-cap", degree: 1, startCap: { kind: "circular" }, endCap: { kind: "circular" } }), {
    baseSamples: 2,
    capSegments: 8,
    tolerance: 100,
  });
  const endCap = result.boundarySections.find(({ kind }) => kind === "end-cap")!;
  // At x=25, r=10, r'=-20/25=-0.8 => envelope endpoints are at x = 25 + 10*0.8 = 33.
  // Every interior cap point must sit strictly ahead of x=33 without backtracking.
  approximately(endCap.points[0]!.x, 33, 1e-9);
  for (const point of endCap.points.slice(1, -1)) {
    assert.ok(point.x > 33, `expected cap point x=${point.x} to stay ahead of envelope contact x=33`);
  }
});

test("XBSC asymmetric circular caps are G1 tangent-continuous with both left and right envelopes", () => {
  const result = renderXbscGeometry(createXbscGeometryModel([
    { position: { x: 0, y: 0 }, leftRadius: 24, rightRadius: 6 },
    { position: { x: 80, y: 0 }, leftRadius: 34, rightRadius: 12 },
  ], { id: "asymmetric-cap", degree: 1, startCap: { kind: "circular" }, endCap: { kind: "circular" } }), {
    baseSamples: 2,
    capSegments: 16,
    tolerance: 100,
  });
  const startCap = result.boundarySections.find(({ kind }) => kind === "start-cap")!;
  const endCap = result.boundarySections.find(({ kind }) => kind === "end-cap")!;
  assert.equal(startCap.points.length, 17);
  assert.equal(endCap.points.length, 17);
  // Check start cap leaves smoothly outward (x strictly decreasing from right contact, then curving around to left contact).
  const startFirstDir = {
    x: startCap.points[1]!.x - startCap.points[0]!.x,
    y: startCap.points[1]!.y - startCap.points[0]!.y,
  };
  const startLastDir = {
    x: startCap.points.at(-1)!.x - startCap.points.at(-2)!.x,
    y: startCap.points.at(-1)!.y - startCap.points.at(-2)!.y,
  };
  assert.ok(startFirstDir.x < 0, "start cap should depart outward (-x) from right envelope");
  assert.ok(startLastDir.x > 0, "start cap should arrive back (+x) smoothly onto left envelope");
  // Check end cap stays cleanly ahead of its endpoints and returns smoothly without a notch.
  const endMaxX = Math.max(...endCap.points.map(({ x }) => x));
  assert.ok(endMaxX > 80 + 18, `expected asymmetric end cap dome to extend smoothly beyond x=98, got ${endMaxX}`);
});

test("XBSC diffusion leaves no exposed inside cells unconstrained by Dirichlet boundary conditions", () => {
  const geometry = createXbscGeometryModel([
    { position: { x: 3, y: 10.3 }, leftRadius: 4, rightRadius: 4 },
    { position: { x: 17, y: 10.3 }, leftRadius: 4, rightRadius: 4 },
  ], { id: "boundary-seal", degree: 1, startCap: { kind: "flat" }, endCap: { kind: "flat" } });
  const contours = renderXbscGeometry(geometry, { baseSamples: 2, tolerance: 100 });
  const colorModel = createXbscDiffusionColorModel(geometry, [
    { left: RED, right: BLUE },
    { left: RED, right: BLUE },
  ], { id: "seal-colors" });
  const field = renderXbscDiffusionField(geometry, contours, colorModel, {
    width: 20,
    height: 20,
    cellSize: 1,
    boundaryBandCells: 0.75,
  });
  for (let row = 0; row < field.height; row += 1) {
    for (let col = 0; col < field.width; col += 1) {
      const idx = row * field.width + col;
      if (!field.inside[idx] || field.boundary[idx] !== "none") continue;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const nx = col + dx;
        const ny = row + dy;
        assert.ok(nx >= 0 && nx < field.width && ny >= 0 && ny < field.height && field.inside[ny * field.width + nx],
          `interior cell (${col}, ${row}) has an outside 4-neighbor without a Dirichlet constraint`);
      }
    }
  }
});
