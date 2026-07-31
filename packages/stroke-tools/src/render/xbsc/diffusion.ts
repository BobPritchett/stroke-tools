import type { Point, ProcessorProvenance, SrgbaColor } from "../../data/types.js";
import type { RenderDiagnostic } from "../types.js";
import type {
  XbscBoundaryKind,
  XbscColorTransition,
  XbscDiffusionColorModel,
  XbscDiffusionDiagnosticCode,
  XbscDiffusionFieldOptions,
  XbscDiffusionFieldResult,
  XbscGeometryContourResult,
  XbscGeometryModel,
  XbscSideColorControl,
} from "./types.js";

export const XBSC_DIFFUSION_COLOR_MODEL_PROCESSOR_ID = "model.xbsc.diffusion-color" as const;
export const XBSC_DIFFUSION_COLOR_MODEL_PROCESSOR_VERSION = "0.1.0" as const;
export const XBSC_DIFFUSION_RENDERER_ID = "render.xbsc.diffusion-grid" as const;
export const XBSC_DIFFUSION_RENDERER_VERSION = "0.1.0" as const;

const DEFAULT_OPTIONS: XbscDiffusionFieldOptions = {
  width: 1,
  height: 1,
  cellSize: 2,
  boundaryBandCells: 0.75,
  maxIterations: 400,
  convergenceTolerance: 1e-4,
  relaxation: 1.6,
};

function copyColor(color: SrgbaColor): SrgbaColor {
  return { colorSpace: "srgb", components: [...color.components], alpha: color.alpha };
}

function validateColor(color: SrgbaColor, name: string): void {
  if (color.colorSpace !== "srgb" || ![...color.components, color.alpha].every((value) => Number.isFinite(value) && value >= 0 && value <= 1)) {
    throw new RangeError(`${name} must be normalized sRGB with alpha in [0, 1]`);
  }
}

export function createXbscDiffusionColorModel(
  geometry: XbscGeometryModel,
  controls: readonly XbscSideColorControl[],
  options: { readonly id: string; readonly transition?: XbscColorTransition; readonly sourceIds?: readonly string[] },
): XbscDiffusionColorModel {
  if (controls.length !== geometry.controlPoints.length) {
    throw new RangeError("XBSC side-color controls must align one-for-one with geometry controls");
  }
  controls.forEach((control, index) => {
    validateColor(control.left, `color control ${index}.left`);
    validateColor(control.right, `color control ${index}.right`);
  });
  const transition = options.transition ?? "linear";
  return {
    kind: "xbsc-diffusion-color",
    capability: "xbsc.diffusion-color.v1",
    id: options.id,
    geometryModelId: geometry.id,
    controls: controls.map(({ left, right }) => ({ left: copyColor(left), right: copyColor(right) })),
    transition,
    provenance: {
      processorId: XBSC_DIFFUSION_COLOR_MODEL_PROCESSOR_ID,
      processorVersion: XBSC_DIFFUSION_COLOR_MODEL_PROCESSOR_VERSION,
      options: { transition, interpolation: "shared-clamped-b-spline-basis", colorSpace: "srgb" },
      sourceIds: [geometry.id, ...(options.sourceIds ?? [])],
    },
  };
}

interface PreparedBasis {
  readonly knots: readonly number[];
  readonly end: number;
}

function prepareBasis(controlCount: number, degree: number): PreparedBasis {
  const n = controlCount - 1;
  const knots = Array.from({ length: n + degree + 2 }, (_, index) =>
    index < degree + 1 ? 0 : index > n ? n - degree + 1 : index - degree,
  );
  return { knots, end: n - degree + 1 };
}

function basisWeights(controlCount: number, degree: number, normalizedU: number): readonly { index: number; weight: number }[] {
  const prepared = prepareBasis(controlCount, degree);
  if (normalizedU >= 1) return [{ index: controlCount - 1, weight: 1 }];
  const u = Math.max(0, normalizedU) * prepared.end;
  let span = degree;
  while (span < controlCount - 1 && u >= prepared.knots[span + 1]!) span += 1;
  const values = new Array<number>(degree + 1).fill(0);
  const left = new Array<number>(degree + 1).fill(0);
  const right = new Array<number>(degree + 1).fill(0);
  values[0] = 1;
  for (let column = 1; column <= degree; column += 1) {
    left[column] = u - prepared.knots[span + 1 - column]!;
    right[column] = prepared.knots[span + column]! - u;
    let saved = 0;
    for (let row = 0; row < column; row += 1) {
      const denominator = right[row + 1]! + left[column - row]!;
      const temporary = denominator === 0 ? 0 : values[row]! / denominator;
      values[row] = saved + right[row + 1]! * temporary;
      saved = left[column - row]! * temporary;
    }
    values[column] = saved;
  }
  return values.map((weight, offset) => ({ index: span - degree + offset, weight }));
}

function mixColor(a: SrgbaColor, b: SrgbaColor, t: number): SrgbaColor {
  const mix = (x: number, y: number) => x + (y - x) * t;
  return {
    colorSpace: "srgb",
    components: [mix(a.components[0], b.components[0]), mix(a.components[1], b.components[1]), mix(a.components[2], b.components[2])],
    alpha: mix(a.alpha, b.alpha),
  };
}

export function evaluateXbscSideColors(
  geometry: XbscGeometryModel,
  colorModel: XbscDiffusionColorModel,
  u: number,
): XbscSideColorControl {
  const weights = basisWeights(geometry.controlPoints.length, geometry.degree, u);
  const side = (key: "left" | "right"): SrgbaColor => {
    const channels = [0, 0, 0, 0];
    for (const { index, weight } of weights) {
      const color = colorModel.controls[index]![key];
      channels[0]! += color.components[0] * weight;
      channels[1]! += color.components[1] * weight;
      channels[2]! += color.components[2] * weight;
      channels[3]! += color.alpha * weight;
    }
    return { colorSpace: "srgb", components: [channels[0]!, channels[1]!, channels[2]!], alpha: channels[3]! };
  };
  return { left: side("left"), right: side("right") };
}

function transitionValue(value: number, transition: XbscColorTransition): number {
  const t = Math.max(0, Math.min(1, value));
  return transition === "radial" ? (1 - Math.cos(Math.PI * t)) / 2 : t;
}

function pointInPolygon(point: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let current = 0, previous = polygon.length - 1; current < polygon.length; previous = current, current += 1) {
    const a = polygon[current]!;
    const b = polygon[previous]!;
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function projectToSegment(point: Point, start: Point, end: Point): { distance: number; t: number; point: Point } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const denominator = dx * dx + dy * dy;
  const t = denominator === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / denominator));
  const projected = { x: start.x + dx * t, y: start.y + dy * t };
  return { distance: Math.hypot(point.x - projected.x, point.y - projected.y), t, point: projected };
}

interface ColoredBoundarySegment {
  readonly kind: Exclude<XbscBoundaryKind, "none">;
  readonly start: Point;
  readonly end: Point;
  readonly startColor: SrgbaColor;
  readonly endColor: SrgbaColor;
}

function boundarySegments(
  geometry: XbscGeometryModel,
  contours: XbscGeometryContourResult,
  colorModel: XbscDiffusionColorModel,
): ColoredBoundarySegment[] {
  const colors = contours.samples.map((sample) => evaluateXbscSideColors(geometry, colorModel, sample.u / (contours.samples.at(-1)?.u || 1)));
  const segments: ColoredBoundarySegment[] = [];
  const add = (kind: ColoredBoundarySegment["kind"], points: readonly Point[], values: readonly SrgbaColor[]) => {
    for (let index = 0; index < points.length - 1; index += 1) {
      segments.push({ kind, start: points[index]!, end: points[index + 1]!, startColor: values[index]!, endColor: values[index + 1]! });
    }
  };
  const leftSection = contours.boundarySections.find(({ kind }) => kind === "left-side")!;
  const rightSection = contours.boundarySections.find(({ kind }) => kind === "right-side")!;
  add("left-side", leftSection.points, colors.map(({ left }) => left));
  add("right-side", rightSection.points, [...colors].reverse().map(({ right }) => right));
  const cap = (kind: "start-cap" | "end-cap", from: SrgbaColor, to: SrgbaColor) => {
    const section = contours.boundarySections.find((candidate) => candidate.kind === kind)!;
    const values = section.points.map((_, index) => mixColor(from, to, transitionValue(index / (section.points.length - 1), colorModel.transition)));
    add(kind, section.points, values);
  };
  cap("end-cap", colors.at(-1)!.left, colors.at(-1)!.right);
  cap("start-cap", colors[0]!.right, colors[0]!.left);
  return segments;
}

function initialColor(
  point: Point,
  geometry: XbscGeometryModel,
  contours: XbscGeometryContourResult,
  colorModel: XbscDiffusionColorModel,
): SrgbaColor {
  let nearest = { distance: Number.POSITIVE_INFINITY, index: 0, t: 0, projected: contours.samples[0]!.center };
  for (let index = 0; index < contours.samples.length - 1; index += 1) {
    const projected = projectToSegment(point, contours.samples[index]!.center, contours.samples[index + 1]!.center);
    if (projected.distance < nearest.distance) nearest = { distance: projected.distance, index, t: projected.t, projected: projected.point };
  }
  const a = contours.samples[nearest.index]!;
  const b = contours.samples[Math.min(nearest.index + 1, contours.samples.length - 1)]!;
  const u = a.u + (b.u - a.u) * nearest.t;
  const lastU = contours.samples.at(-1)?.u || 1;
  const sideColors = evaluateXbscSideColors(geometry, colorModel, u / lastU);
  const dx = b.center.x - a.center.x;
  const dy = b.center.y - a.center.y;
  const length = Math.hypot(dx, dy) || 1;
  const signed = (point.x - nearest.projected.x) * (-dy / length) + (point.y - nearest.projected.y) * (dx / length);
  const leftRadius = a.leftRadius + (b.leftRadius - a.leftRadius) * nearest.t;
  const rightRadius = a.rightRadius + (b.rightRadius - a.rightRadius) * nearest.t;
  const cross = (signed + rightRadius) / Math.max(1e-12, leftRadius + rightRadius);
  return mixColor(sideColors.right, sideColors.left, transitionValue(cross, colorModel.transition));
}

function resolveOptions(options: Partial<XbscDiffusionFieldOptions> & Pick<XbscDiffusionFieldOptions, "width" | "height">): XbscDiffusionFieldOptions {
  const resolved: XbscDiffusionFieldOptions = {
    width: options.width,
    height: options.height,
    cellSize: options.cellSize ?? DEFAULT_OPTIONS.cellSize,
    boundaryBandCells: options.boundaryBandCells ?? DEFAULT_OPTIONS.boundaryBandCells,
    maxIterations: options.maxIterations ?? DEFAULT_OPTIONS.maxIterations,
    convergenceTolerance: options.convergenceTolerance ?? DEFAULT_OPTIONS.convergenceTolerance,
    relaxation: options.relaxation ?? DEFAULT_OPTIONS.relaxation,
  };
  if (!(resolved.width > 0 && resolved.height > 0 && resolved.cellSize > 0) || ![resolved.width, resolved.height, resolved.cellSize].every(Number.isFinite)) throw new RangeError("XBSC diffusion dimensions and cellSize must be positive and finite");
  if (!(resolved.boundaryBandCells > 0) || !Number.isFinite(resolved.boundaryBandCells)) throw new RangeError("boundaryBandCells must be positive and finite");
  if (!Number.isInteger(resolved.maxIterations) || resolved.maxIterations < 1) throw new RangeError("maxIterations must be a positive integer");
  if (!(resolved.convergenceTolerance > 0) || !Number.isFinite(resolved.convergenceTolerance)) throw new RangeError("convergenceTolerance must be positive and finite");
  if (!(resolved.relaxation > 0 && resolved.relaxation < 2) || !Number.isFinite(resolved.relaxation)) throw new RangeError("relaxation must be finite and in (0, 2)");
  return resolved;
}

export function renderXbscDiffusionField(
  geometry: XbscGeometryModel,
  contours: XbscGeometryContourResult,
  colorModel: XbscDiffusionColorModel,
  options: Partial<XbscDiffusionFieldOptions> & Pick<XbscDiffusionFieldOptions, "width" | "height">,
): XbscDiffusionFieldResult {
  const resolved = resolveOptions(options);
  const width = Math.ceil(resolved.width / resolved.cellSize);
  const height = Math.ceil(resolved.height / resolved.cellSize);
  const size = width * height;
  const inside = new Array<boolean>(size).fill(false);
  const boundary = new Array<XbscBoundaryKind>(size).fill("none");
  let rgba = new Array<number>(size * 4).fill(0);
  const polygon = contours.outerContours[0]?.points ?? [];
  const segments = polygon.length > 2 ? boundarySegments(geometry, contours, colorModel) : [];
  const boundaryDistance = resolved.cellSize * resolved.boundaryBandCells;
  let insideCount = 0;
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const index = row * width + column;
      const point = { x: (column + 0.5) * resolved.cellSize, y: (row + 0.5) * resolved.cellSize };
      if (!pointInPolygon(point, polygon)) continue;
      inside[index] = true;
      insideCount += 1;
      let color = initialColor(point, geometry, contours, colorModel);
      let nearestDistance = Number.POSITIVE_INFINITY;
      let nearestKind: XbscBoundaryKind = "none";
      for (const segment of segments) {
        const projected = projectToSegment(point, segment.start, segment.end);
        if (projected.distance < nearestDistance) {
          nearestDistance = projected.distance;
          nearestKind = segment.kind;
          color = mixColor(segment.startColor, segment.endColor, projected.t);
        }
      }
      if (nearestDistance <= boundaryDistance) boundary[index] = nearestKind;
      const offset = index * 4;
      rgba[offset] = color.components[0];
      rgba[offset + 1] = color.components[1];
      rgba[offset + 2] = color.components[2];
      rgba[offset + 3] = color.alpha;
    }
  }
  const diagnostics: RenderDiagnostic<XbscDiffusionDiagnosticCode>[] = contours.diagnostics.length > 0
    ? [{ code: "diffusion.geometry-diagnostic", severity: "info", details: { geometryDiagnosticCodes: contours.diagnostics.map(({ code }) => code) } }]
    : [];
  if (insideCount === 0) diagnostics.push({ code: "diffusion.empty-region", severity: "error" });
  let iterations = 0;
  let maximumDelta = 0;
  let converged = insideCount === 0;
  const neighbors = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;
  for (let iteration = 1; iteration <= resolved.maxIterations && insideCount > 0; iteration += 1) {
    maximumDelta = 0;
    for (let parity = 0; parity < 2; parity += 1) {
      for (let row = 0; row < height; row += 1) {
        for (let column = 0; column < width; column += 1) {
          if ((row + column) % 2 !== parity) continue;
          const index = row * width + column;
          if (!inside[index] || boundary[index] !== "none") continue;
          const totals = [0, 0, 0, 0];
          let count = 0;
          for (const [dx, dy] of neighbors) {
            const x = column + dx;
            const y = row + dy;
            if (x < 0 || x >= width || y < 0 || y >= height) continue;
            const neighbor = y * width + x;
            if (!inside[neighbor]) continue;
            const neighborOffset = neighbor * 4;
            for (let channel = 0; channel < 4; channel += 1) totals[channel]! += rgba[neighborOffset + channel]!;
            count += 1;
          }
          if (count === 0) continue;
          const offset = index * 4;
          for (let channel = 0; channel < 4; channel += 1) {
            const previous = rgba[offset + channel]!;
            const average = totals[channel]! / count;
            const value = previous + resolved.relaxation * (average - previous);
            maximumDelta = Math.max(maximumDelta, Math.abs(value - previous));
            rgba[offset + channel] = value;
          }
        }
      }
    }
    iterations = iteration;
    if (maximumDelta <= resolved.convergenceTolerance) {
      converged = true;
      break;
    }
  }
  if (!converged && insideCount > 0) diagnostics.push({ code: "diffusion.iteration-limit", severity: "warning", details: { iterations, maximumDelta, convergenceTolerance: resolved.convergenceTolerance } });
  const provenance: ProcessorProvenance = {
    processorId: XBSC_DIFFUSION_RENDERER_ID,
    processorVersion: XBSC_DIFFUSION_RENDERER_VERSION,
    options: { ...resolved, equation: "laplace-dirichlet", iteration: "red-black-sor", channels: "srgb-alpha-independent", topologyInput: "unresolved-contour" },
    sourceIds: [geometry.id, contours.id, colorModel.id],
  };
  return {
    kind: "xbsc-diffusion-field", capability: "xbsc.diffusion-color.v1", id: `${colorModel.id}:field:${XBSC_DIFFUSION_RENDERER_VERSION}`,
    origin: { x: 0, y: 0 }, cellSize: resolved.cellSize, width, height, inside, boundary, rgba,
    iterations, converged, maximumDelta, diagnostics, provenance,
  };
}
