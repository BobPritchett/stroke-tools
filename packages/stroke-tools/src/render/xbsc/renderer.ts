import type { Point } from "../../data/types.js";
import type { NumericalContour, RenderDiagnostic } from "../types.js";
import { XbscEvaluator } from "./evaluator.js";
import type {
  XbscCapFunction,
  XbscGeometryContourResult,
  XbscGeometryDiagnosticCode,
  XbscGeometryModel,
  XbscGeometryRenderOptions,
  XbscGeometrySample,
} from "./types.js";

export const XBSC_GEOMETRY_RENDERER_ID = "render.xbsc.geometry" as const;
export const XBSC_GEOMETRY_RENDERER_VERSION = "0.1.0" as const;

const DEFAULT_OPTIONS: XbscGeometryRenderOptions = {
  tolerance: 0.25,
  maxDepth: 12,
  baseSamples: 16,
  maxSamples: 4096,
  capSegments: 16,
  admissibilityMargin: 0,
  fillRule: "nonzero",
};

function resolveOptions(options: Partial<XbscGeometryRenderOptions>): XbscGeometryRenderOptions {
  const resolved: XbscGeometryRenderOptions = {
    tolerance: options.tolerance ?? DEFAULT_OPTIONS.tolerance,
    maxDepth: options.maxDepth ?? DEFAULT_OPTIONS.maxDepth,
    baseSamples: options.baseSamples ?? DEFAULT_OPTIONS.baseSamples,
    maxSamples: options.maxSamples ?? DEFAULT_OPTIONS.maxSamples,
    capSegments: options.capSegments ?? DEFAULT_OPTIONS.capSegments,
    admissibilityMargin: options.admissibilityMargin ?? DEFAULT_OPTIONS.admissibilityMargin,
    fillRule: options.fillRule ?? DEFAULT_OPTIONS.fillRule,
  };
  if (!(resolved.tolerance > 0) || !Number.isFinite(resolved.tolerance)) throw new RangeError("XBSC tolerance must be positive and finite");
  if (!Number.isInteger(resolved.maxDepth) || resolved.maxDepth < 1) throw new RangeError("XBSC maxDepth must be a positive integer");
  if (!Number.isInteger(resolved.baseSamples) || resolved.baseSamples < 2) throw new RangeError("XBSC baseSamples must be at least 2");
  if (!Number.isInteger(resolved.maxSamples) || resolved.maxSamples < resolved.baseSamples) throw new RangeError("XBSC maxSamples must be at least baseSamples");
  if (!Number.isInteger(resolved.capSegments) || resolved.capSegments < 2) throw new RangeError("XBSC capSegments must be at least 2");
  if (!(resolved.admissibilityMargin >= 0 && resolved.admissibilityMargin < 1)) throw new RangeError("XBSC admissibilityMargin must be in [0, 1)");
  return resolved;
}

function sampleAt(evaluator: XbscEvaluator, u: number): XbscGeometrySample {
  const value = evaluator.evaluate(u);
  return { ...value, derivative: evaluator.derivative(u), envelope: evaluator.envelope(u) };
}

function pointSegmentDistance(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const denominator = dx * dx + dy * dy;
  if (denominator === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / denominator));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

function adaptiveSamples(
  evaluator: XbscEvaluator,
  options: XbscGeometryRenderOptions,
  diagnostics: RenderDiagnostic<XbscGeometryDiagnosticCode>[],
): XbscGeometrySample[] {
  const [start, end] = evaluator.domain;
  const samples: XbscGeometrySample[] = [];
  let toleranceFailure = false;
  let complexityFailure = false;
  const subdivide = (a: XbscGeometrySample, b: XbscGeometrySample, depth: number): void => {
    const middle = sampleAt(evaluator, (a.u + b.u) / 2);
    const error = Math.max(
      pointSegmentDistance(middle.center, a.center, b.center),
      pointSegmentDistance(middle.envelope.left, a.envelope.left, b.envelope.left),
      pointSegmentDistance(middle.envelope.right, a.envelope.right, b.envelope.right),
    );
    if (error <= options.tolerance) {
      samples.push(b);
      return;
    }
    if (samples.length >= options.maxSamples - 1) {
      complexityFailure = true;
      samples.push(b);
      return;
    }
    if (depth >= options.maxDepth) {
      toleranceFailure = true;
      samples.push(b);
      return;
    }
    subdivide(a, middle, depth + 1);
    subdivide(middle, b, depth + 1);
  };
  const first = sampleAt(evaluator, start);
  samples.push(first);
  for (let index = 0; index < options.baseSamples - 1; index += 1) {
    const a = index === 0 ? first : sampleAt(evaluator, start + index / (options.baseSamples - 1) * (end - start));
    const b = sampleAt(evaluator, start + (index + 1) / (options.baseSamples - 1) * (end - start));
    if (index > 0 && samples.at(-1)!.u !== a.u) samples.push(a);
    subdivide(a, b, 0);
  }
  if (toleranceFailure) diagnostics.push({ code: "approximation.tolerance-not-met", severity: "warning", details: { tolerance: options.tolerance, maxDepth: options.maxDepth } });
  if (complexityFailure) diagnostics.push({ code: "runtime.complexity-limit", severity: "warning", details: { maxSamples: options.maxSamples } });
  return samples;
}

function tangentFor(sample: XbscGeometrySample, fallback: Point): Point {
  const length = Math.hypot(sample.derivative.x, sample.derivative.y);
  return length < 1e-12 ? fallback : { x: sample.derivative.x / length, y: sample.derivative.y / length };
}

function clampedBasisPoint(controls: readonly Point[], degree: number, u: number): Point {
  const n = controls.length - 1;
  const knots = Array.from({ length: n + degree + 2 }, (_, index) =>
    index < degree + 1 ? 0 : index > n ? n - degree + 1 : index - degree,
  );
  const end = n - degree + 1;
  if (u >= 1) return controls[n]!;
  const parameter = u * end;
  let span = degree;
  while (span < n && parameter >= knots[span + 1]!) span += 1;
  const values = new Array<number>(degree + 1).fill(0);
  const left = new Array<number>(degree + 1).fill(0);
  const right = new Array<number>(degree + 1).fill(0);
  values[0] = 1;
  for (let column = 1; column <= degree; column += 1) {
    left[column] = parameter - knots[span + 1 - column]!;
    right[column] = knots[span + column]! - parameter;
    let saved = 0;
    for (let row = 0; row < column; row += 1) {
      const denominator = right[row + 1]! + left[column - row]!;
      const temporary = denominator === 0 ? 0 : values[row]! / denominator;
      values[row] = saved + right[row + 1]! * temporary;
      saved = left[column - row]! * temporary;
    }
    values[column] = saved;
  }
  return values.reduce((point, weight, offset) => {
    const control = controls[span - degree + offset]!;
    return { x: point.x + control.x * weight, y: point.y + control.y * weight };
  }, { x: 0, y: 0 });
}

function capPoints(
  sample: XbscGeometrySample,
  tangent: Point,
  cap: XbscCapFunction,
  start: boolean,
  segments: number,
): Point[] {
  const outward = start ? { x: -tangent.x, y: -tangent.y } : tangent;
  const normal = { x: -tangent.y, y: tangent.x };
  const from = start ? sample.envelope.right : sample.envelope.left;
  const to = start ? sample.envelope.left : sample.envelope.right;
  if (cap.kind === "flat") return [];
  if (cap.kind === "pointed") return [{ x: sample.center.x + outward.x * cap.length, y: sample.center.y + outward.y * cap.length }];
  if (cap.kind === "general") {
    const worldControls = [
      from,
      ...cap.controls.map((control) => {
        const sideRadius = control.side >= 0 ? sample.leftRadius : sample.rightRadius;
        return {
          x: sample.center.x + outward.x * control.outward + normal.x * control.side * sideRadius,
          y: sample.center.y + outward.y * control.outward + normal.y * control.side * sideRadius,
        };
      }),
      to,
    ];
    return Array.from({ length: segments - 1 }, (_, index) => clampedBasisPoint(worldControls, cap.degree, (index + 1) / segments));
  }
  return Array.from({ length: segments - 1 }, (_, index) => {
    const s = (index + 1) / segments;
    const fromRadius = start ? sample.rightRadius : sample.leftRadius;
    const toRadius = start ? sample.leftRadius : sample.rightRadius;
    const radius = fromRadius + (toRadius - fromRadius) * s;
    const cross = start ? -Math.cos(Math.PI * s) : Math.cos(Math.PI * s);
    const along = Math.sin(Math.PI * s);
    return {
      x: sample.center.x + normal.x * cross * radius + outward.x * along * radius,
      y: sample.center.y + normal.y * cross * radius + outward.y * along * radius,
    };
  });
}

function signedArea(points: readonly Point[]): number {
  return points.reduce((area, point, index) => {
    const next = points[(index + 1) % points.length]!;
    return area + point.x * next.y - next.x * point.y;
  }, 0) / 2;
}

function segmentIntersection(a: Point, b: Point, c: Point, d: Point): Point | undefined {
  const denominator = (a.x - b.x) * (c.y - d.y) - (a.y - b.y) * (c.x - d.x);
  if (Math.abs(denominator) < 1e-12) return undefined;
  const first = a.x * b.y - a.y * b.x;
  const second = c.x * d.y - c.y * d.x;
  const point = {
    x: (first * (c.x - d.x) - (a.x - b.x) * second) / denominator,
    y: (first * (c.y - d.y) - (a.y - b.y) * second) / denominator,
  };
  const within = (value: number, x: number, y: number) => value >= Math.min(x, y) - 1e-9 && value <= Math.max(x, y) + 1e-9;
  return within(point.x, a.x, b.x) && within(point.y, a.y, b.y) && within(point.x, c.x, d.x) && within(point.y, c.y, d.y) ? point : undefined;
}

export function renderXbscGeometry(
  model: XbscGeometryModel,
  options: Partial<XbscGeometryRenderOptions> = {},
): XbscGeometryContourResult {
  const resolved = resolveOptions(options);
  const evaluator = new XbscEvaluator(model);
  const diagnostics: RenderDiagnostic<XbscGeometryDiagnosticCode>[] = [];
  if (!evaluator.valid) {
    diagnostics.push({ code: "xbsc.insufficient-control-points", severity: "error", details: { degree: model.degree, controlPointCount: model.controlPoints.length } });
    return {
      kind: "numerical-contours", capability: "xbsc.geometry.v1", id: `${model.id}:contours:${XBSC_GEOMETRY_RENDERER_VERSION}`,
      topology: "unresolved", fillRule: resolved.fillRule, outerContours: [], holes: [], samples: [], boundarySections: [], diagnostics,
      provenance: { processorId: XBSC_GEOMETRY_RENDERER_ID, processorVersion: XBSC_GEOMETRY_RENDERER_VERSION, options: resolved, sourceIds: [model.id] },
    };
  }
  const samples = adaptiveSamples(evaluator, resolved, diagnostics);
  const centerLength = samples.slice(1).reduce((length, sample, index) => length + Math.hypot(sample.center.x - samples[index]!.center.x, sample.center.y - samples[index]!.center.y), 0);
  if (centerLength < 1e-12) diagnostics.push({ code: "geometry.degenerate-trajectory", severity: "warning", points: [samples[0]!.center] });
  const inadmissible = samples.filter(({ derivative }) => {
    const speed = Math.hypot(derivative.x, derivative.y);
    const limit = speed * (1 - resolved.admissibilityMargin);
    return speed < 1e-12 || Math.abs(derivative.leftRadiusRate) >= limit || Math.abs(derivative.rightRadiusRate) >= limit;
  });
  if (inadmissible.length > 0) {
    diagnostics.push({ code: "geometry.cusp", severity: "warning", points: inadmissible.map(({ center }) => center), parameterRanges: inadmissible.map(({ u }) => ({ start: u, end: u })) });
    diagnostics.push({ code: "solver.admissibility-failure", severity: "warning", details: { sampleCount: inadmissible.length, margin: resolved.admissibilityMargin } });
  }
  for (let first = 0; first < samples.length - 1; first += 1) {
    for (let second = first + 2; second < samples.length - 1; second += 1) {
      const point = segmentIntersection(samples[first]!.center, samples[first + 1]!.center, samples[second]!.center, samples[second + 1]!.center);
      if (point) diagnostics.push({ code: "geometry.self-intersection", severity: "warning", points: [point], parameterRanges: [{ start: samples[first]!.u, end: samples[first + 1]!.u }, { start: samples[second]!.u, end: samples[second + 1]!.u }] });
    }
  }
  const fallback = samples.length > 1
    ? { x: samples.at(-1)!.center.x - samples[0]!.center.x, y: samples.at(-1)!.center.y - samples[0]!.center.y }
    : { x: 1, y: 0 };
  const fallbackLength = Math.hypot(fallback.x, fallback.y) || 1;
  const unitFallback = { x: fallback.x / fallbackLength, y: fallback.y / fallbackLength };
  const startSample = samples[0]!;
  const endSample = samples.at(-1)!;
  const leftPoints = samples.map(({ envelope }) => envelope.left);
  const rightPoints = [...samples].reverse().map(({ envelope }) => envelope.right);
  const endCapPoints = [
    leftPoints.at(-1)!,
    ...capPoints(endSample, tangentFor(endSample, unitFallback), model.endCap, false, resolved.capSegments),
    rightPoints[0]!,
  ];
  const startCapPoints = [
    rightPoints.at(-1)!,
    ...capPoints(startSample, tangentFor(startSample, unitFallback), model.startCap, true, resolved.capSegments),
    leftPoints[0]!,
  ];
  const boundarySections = [
    { kind: "left-side" as const, points: leftPoints },
    { kind: "end-cap" as const, points: endCapPoints },
    { kind: "right-side" as const, points: rightPoints },
    { kind: "start-cap" as const, points: startCapPoints },
  ];
  const points = [
    ...leftPoints,
    ...endCapPoints.slice(1, -1),
    ...rightPoints,
    ...startCapPoints.slice(1, -1),
  ];
  const contour: NumericalContour = {
    id: `${model.id}:outer:0`, points, closed: true,
    winding: signedArea(points) >= 0 ? "counterclockwise" : "clockwise",
  };
  return {
    kind: "numerical-contours", capability: "xbsc.geometry.v1", id: `${model.id}:contours:${XBSC_GEOMETRY_RENDERER_VERSION}`,
    topology: "unresolved", fillRule: resolved.fillRule, outerContours: [contour], holes: [], samples, boundarySections, diagnostics,
    provenance: { processorId: XBSC_GEOMETRY_RENDERER_ID, processorVersion: XBSC_GEOMETRY_RENDERER_VERSION, options: resolved, sourceIds: [model.id] },
  };
}
