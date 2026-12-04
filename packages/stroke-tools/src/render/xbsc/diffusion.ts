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
  readonly controlCount: number;
  readonly degree: number;
  readonly knots: Float64Array;
  readonly end: number;
  readonly values: Float64Array;
  readonly left: Float64Array;
  readonly right: Float64Array;
}

function prepareBasis(controlCount: number, degree: number): PreparedBasis {
  const n = controlCount - 1;
  const knots = new Float64Array(n + degree + 2);
  for (let index = 0; index <= n + degree + 1; index += 1) {
    knots[index] = index < degree + 1 ? 0 : index > n ? n - degree + 1 : index - degree;
  }
  return {
    controlCount,
    degree,
    knots,
    end: n - degree + 1,
    values: new Float64Array(degree + 1),
    left: new Float64Array(degree + 1),
    right: new Float64Array(degree + 1),
  };
}

function evaluateSideColorsPrepared(
  prepared: PreparedBasis,
  colorModel: XbscDiffusionColorModel,
  normalizedU: number,
): XbscSideColorControl {
  const { controlCount, degree, knots, end, values, left, right } = prepared;
  if (normalizedU >= 1) {
    const last = colorModel.controls[controlCount - 1]!;
    return { left: copyColor(last.left), right: copyColor(last.right) };
  }
  const u = Math.max(0, normalizedU) * end;
  let span = degree;
  while (span < controlCount - 1 && u >= knots[span + 1]!) span += 1;
  values[0] = 1;
  for (let column = 1; column <= degree; column += 1) {
    left[column] = u - knots[span + 1 - column]!;
    right[column] = knots[span + column]! - u;
    let saved = 0;
    for (let row = 0; row < column; row += 1) {
      const denominator = right[row + 1]! + left[column - row]!;
      const temporary = denominator === 0 ? 0 : values[row]! / denominator;
      values[row] = saved + right[row + 1]! * temporary;
      saved = left[column - row]! * temporary;
    }
    values[column] = saved;
  }
  let lr = 0;
  let lg = 0;
  let lb = 0;
  let la = 0;
  let rr = 0;
  let rg = 0;
  let rb = 0;
  let ra = 0;
  for (let offset = 0; offset <= degree; offset += 1) {
    const weight = values[offset]!;
    const control = colorModel.controls[span - degree + offset]!;
    lr += control.left.components[0] * weight;
    lg += control.left.components[1] * weight;
    lb += control.left.components[2] * weight;
    la += control.left.alpha * weight;
    rr += control.right.components[0] * weight;
    rg += control.right.components[1] * weight;
    rb += control.right.components[2] * weight;
    ra += control.right.alpha * weight;
  }
  return {
    left: { colorSpace: "srgb", components: [lr, lg, lb], alpha: la },
    right: { colorSpace: "srgb", components: [rr, rg, rb], alpha: ra },
  };
}

function mixColor(a: SrgbaColor, b: SrgbaColor, t: number): SrgbaColor {
  return {
    colorSpace: "srgb",
    components: [
      a.components[0] + (b.components[0] - a.components[0]) * t,
      a.components[1] + (b.components[1] - a.components[1]) * t,
      a.components[2] + (b.components[2] - a.components[2]) * t,
    ],
    alpha: a.alpha + (b.alpha - a.alpha) * t,
  };
}

export function evaluateXbscSideColors(
  geometry: XbscGeometryModel,
  colorModel: XbscDiffusionColorModel,
  u: number,
): XbscSideColorControl {
  const prepared = prepareBasis(geometry.controlPoints.length, geometry.degree);
  return evaluateSideColorsPrepared(prepared, colorModel, u);
}

function transitionValue(value: number, transition: XbscColorTransition): number {
  const t = Math.max(0, Math.min(1, value));
  return transition === "radial" ? (1 - Math.cos(Math.PI * t)) / 2 : t;
}

function pointInPolygonEvenOdd(px: number, py: number, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let current = 0, previous = polygon.length - 1; current < polygon.length; previous = current, current += 1) {
    const a = polygon[current]!;
    const b = polygon[previous]!;
    if ((a.y > py) !== (b.y > py) && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function pointInPolygonNonZero(px: number, py: number, polygon: readonly Point[]): boolean {
  let winding = 0;
  for (let current = 0, previous = polygon.length - 1; current < polygon.length; previous = current, current += 1) {
    const a = polygon[previous]!;
    const b = polygon[current]!;
    if (a.y <= py) {
      if (b.y > py && (b.x - a.x) * (py - a.y) - (px - a.x) * (b.y - a.y) > 0) winding += 1;
    } else if (b.y <= py && (b.x - a.x) * (py - a.y) - (px - a.x) * (b.y - a.y) < 0) {
      winding -= 1;
    }
  }
  return winding !== 0;
}

function pointInPolygon(px: number, py: number, polygon: readonly Point[], fillRule: "nonzero" | "evenodd"): boolean {
  return fillRule === "evenodd"
    ? pointInPolygonEvenOdd(px, py, polygon)
    : pointInPolygonNonZero(px, py, polygon);
}

interface ColoredBoundarySegment {
  readonly kind: Exclude<XbscBoundaryKind, "none">;
  readonly ax: number;
  readonly ay: number;
  readonly dx: number;
  readonly dy: number;
  readonly lenSq: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly startColor: SrgbaColor;
  readonly endColor: SrgbaColor;
}

function cumulativeArcParameters(points: readonly Point[]): number[] {
  const distances = new Array<number>(points.length).fill(0);
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]!;
    const current = points[index]!;
    total += Math.hypot(current.x - previous.x, current.y - previous.y);
    distances[index] = total;
  }
  if (total <= 1e-12) {
    const denom = Math.max(1, points.length - 1);
    return points.map((_, index) => index / denom);
  }
  return distances.map((distance) => distance / total);
}

function boundarySegments(
  prepared: PreparedBasis,
  contours: XbscGeometryContourResult,
  colorModel: XbscDiffusionColorModel,
): { readonly segments: ColoredBoundarySegment[]; readonly sampleColors: readonly XbscSideColorControl[] } {
  const lastU = contours.samples.at(-1)?.u || 1;
  const sampleColors = contours.samples.map((sample) => evaluateSideColorsPrepared(prepared, colorModel, sample.u / lastU));
  const segments: ColoredBoundarySegment[] = [];
  const add = (kind: ColoredBoundarySegment["kind"], points: readonly Point[], values: readonly SrgbaColor[]) => {
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index]!;
      const b = points[index + 1]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      segments.push({
        kind,
        ax: a.x,
        ay: a.y,
        dx,
        dy,
        lenSq: dx * dx + dy * dy,
        minX: a.x < b.x ? a.x : b.x,
        maxX: a.x > b.x ? a.x : b.x,
        minY: a.y < b.y ? a.y : b.y,
        maxY: a.y > b.y ? a.y : b.y,
        startColor: values[index]!,
        endColor: values[index + 1]!,
      });
    }
  };
  const leftSection = contours.boundarySections.find(({ kind }) => kind === "left-side")!;
  const rightSection = contours.boundarySections.find(({ kind }) => kind === "right-side")!;
  add("left-side", leftSection.points, sampleColors.map(({ left }) => left));
  add("right-side", rightSection.points, [...sampleColors].reverse().map(({ right }) => right));
  const cap = (kind: "start-cap" | "end-cap", from: SrgbaColor, to: SrgbaColor) => {
    const section = contours.boundarySections.find((candidate) => candidate.kind === kind)!;
    const params = cumulativeArcParameters(section.points);
    const values = params.map((param) => mixColor(from, to, transitionValue(param, colorModel.transition)));
    add(kind, section.points, values);
  };
  cap("end-cap", sampleColors.at(-1)!.left, sampleColors.at(-1)!.right);
  cap("start-cap", sampleColors[0]!.right, sampleColors[0]!.left);
  return { segments, sampleColors };
}

function nearestBoundary(
  px: number,
  py: number,
  segments: readonly ColoredBoundarySegment[],
): { readonly distance: number; readonly kind: XbscBoundaryKind; readonly color: SrgbaColor } {
  let bestDistSq = Number.POSITIVE_INFINITY;
  let bestT = 0;
  let bestSegment: ColoredBoundarySegment | undefined;
  for (let index = 0; index < segments.length; index += 1) {
    const seg = segments[index]!;
    const cx = px < seg.minX ? seg.minX - px : px > seg.maxX ? px - seg.maxX : 0;
    const cy = py < seg.minY ? seg.minY - py : py > seg.maxY ? py - seg.maxY : 0;
    if (cx * cx + cy * cy >= bestDistSq) continue;
    const t = seg.lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - seg.ax) * seg.dx + (py - seg.ay) * seg.dy) / seg.lenSq));
    const ex = px - (seg.ax + seg.dx * t);
    const ey = py - (seg.ay + seg.dy * t);
    const distSq = ex * ex + ey * ey;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestT = t;
      bestSegment = seg;
    }
  }
  if (!bestSegment) {
    return { distance: Number.POSITIVE_INFINITY, kind: "none", color: { colorSpace: "srgb", components: [0, 0, 0], alpha: 0 } };
  }
  return {
    distance: Math.sqrt(bestDistSq),
    kind: bestSegment.kind,
    color: mixColor(bestSegment.startColor, bestSegment.endColor, bestT),
  };
}

function initialColor(
  px: number,
  py: number,
  prepared: PreparedBasis,
  contours: XbscGeometryContourResult,
  colorModel: XbscDiffusionColorModel,
): SrgbaColor {
  const samples = contours.samples;
  let bestDistSq = Number.POSITIVE_INFINITY;
  let bestIndex = 0;
  let bestT = 0;
  let bestProjX = samples[0]!.center.x;
  let bestProjY = samples[0]!.center.y;
  for (let index = 0; index < samples.length - 1; index += 1) {
    const a = samples[index]!.center;
    const b = samples[index + 1]!.center;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / lenSq));
    const projX = a.x + dx * t;
    const projY = a.y + dy * t;
    const ex = px - projX;
    const ey = py - projY;
    const distSq = ex * ex + ey * ey;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestIndex = index;
      bestT = t;
      bestProjX = projX;
      bestProjY = projY;
    }
  }
  const a = samples[bestIndex]!;
  const b = samples[Math.min(bestIndex + 1, samples.length - 1)]!;
  const u = a.u + (b.u - a.u) * bestT;
  const lastU = samples.at(-1)?.u || 1;
  const sideColors = evaluateSideColorsPrepared(prepared, colorModel, u / lastU);
  const dx = b.center.x - a.center.x;
  const dy = b.center.y - a.center.y;
  const length = Math.hypot(dx, dy) || 1;
  const signed = (px - bestProjX) * (-dy / length) + (py - bestProjY) * (dx / length);
  const leftRadius = a.leftRadius + (b.leftRadius - a.leftRadius) * bestT;
  const rightRadius = a.rightRadius + (b.rightRadius - a.rightRadius) * bestT;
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
  const insideMask = new Uint8Array(size);
  const boundary = new Array<XbscBoundaryKind>(size).fill("none");
  const rgbaBuf = new Float64Array(size * 4);
  const polygon = contours.outerContours[0]?.points ?? [];
  const prepared = prepareBasis(geometry.controlPoints.length, geometry.degree);
  const segments = polygon.length > 2 ? boundarySegments(prepared, contours, colorModel).segments : [];
  const boundaryDistance = resolved.cellSize * resolved.boundaryBandCells;
  let insideCount = 0;

  // Rasterize inside mask within polygon bounding box only.
  let minRow = height;
  let maxRow = -1;
  let minCol = width;
  let maxCol = -1;
  if (polygon.length > 2) {
    let pMinX = Infinity;
    let pMaxX = -Infinity;
    let pMinY = Infinity;
    let pMaxY = -Infinity;
    for (let i = 0; i < polygon.length; i += 1) {
      const pt = polygon[i]!;
      if (pt.x < pMinX) pMinX = pt.x;
      if (pt.x > pMaxX) pMaxX = pt.x;
      if (pt.y < pMinY) pMinY = pt.y;
      if (pt.y > pMaxY) pMaxY = pt.y;
    }
    minCol = Math.max(0, Math.floor(pMinX / resolved.cellSize));
    maxCol = Math.min(width - 1, Math.floor(pMaxX / resolved.cellSize));
    minRow = Math.max(0, Math.floor(pMinY / resolved.cellSize));
    maxRow = Math.min(height - 1, Math.floor(pMaxY / resolved.cellSize));

    for (let row = minRow; row <= maxRow; row += 1) {
      const py = (row + 0.5) * resolved.cellSize;
      const rowOffset = row * width;
      for (let column = minCol; column <= maxCol; column += 1) {
        const px = (column + 0.5) * resolved.cellSize;
        if (!pointInPolygon(px, py, polygon, contours.fillRule)) continue;
        insideMask[rowOffset + column] = 1;
        insideCount += 1;
      }
    }
  }

  // Classify Dirichlet boundary cells (band distance OR exposed 4-neighbor to prevent Neumann leaks)
  // and initialize interior cells with the smooth cross-stroke initialColor.
  const redIndices: number[] = [];
  const blackIndices: number[] = [];
  if (insideCount > 0) {
    for (let row = minRow; row <= maxRow; row += 1) {
      const py = (row + 0.5) * resolved.cellSize;
      const rowOffset = row * width;
      for (let column = minCol; column <= maxCol; column += 1) {
        const index = rowOffset + column;
        if (insideMask[index] === 0) continue;
        const px = (column + 0.5) * resolved.cellSize;
        const hasOutsideNeighbor =
          column === 0 || insideMask[index - 1] === 0 ||
          column === width - 1 || insideMask[index + 1] === 0 ||
          row === 0 || insideMask[index - width] === 0 ||
          row === height - 1 || insideMask[index + width] === 0;
        const nearest = nearestBoundary(px, py, segments);
        let color: SrgbaColor;
        if (nearest.distance <= boundaryDistance || hasOutsideNeighbor) {
          boundary[index] = nearest.kind;
          color = nearest.color;
        } else {
          color = initialColor(px, py, prepared, contours, colorModel);
          if (((row + column) & 1) === 0) redIndices.push(index);
          else blackIndices.push(index);
        }
        const offset = index * 4;
        rgbaBuf[offset] = color.components[0];
        rgbaBuf[offset + 1] = color.components[1];
        rgbaBuf[offset + 2] = color.components[2];
        rgbaBuf[offset + 3] = color.alpha;
      }
    }
  }

  const diagnostics: RenderDiagnostic<XbscDiffusionDiagnosticCode>[] = contours.diagnostics.length > 0
    ? [{ code: "diffusion.geometry-diagnostic", severity: "info", details: { geometryDiagnosticCodes: contours.diagnostics.map(({ code }) => code) } }]
    : [];
  if (insideCount === 0) diagnostics.push({ code: "diffusion.empty-region", severity: "error" });

  const redCells = Int32Array.from(redIndices);
  const blackCells = Int32Array.from(blackIndices);
  const interiorCount = redCells.length + blackCells.length;
  const omega = resolved.relaxation;
  let iterations = 0;
  let maximumDelta = 0;
  let converged = insideCount === 0 || interiorCount === 0;

  if (!converged) {
    const parityLists = [redCells, blackCells] as const;
    for (let iteration = 1; iteration <= resolved.maxIterations; iteration += 1) {
      maximumDelta = 0;
      for (let parity = 0; parity < 2; parity += 1) {
        const cells = parityLists[parity]!;
        for (let i = 0; i < cells.length; i += 1) {
          const index = cells[i]!;
          // Strictly interior cells are guaranteed to have all 4 neighbors inside.
          const leftOff = (index - 1) * 4;
          const rightOff = (index + 1) * 4;
          const upOff = (index - width) * 4;
          const downOff = (index + width) * 4;
          const off = index * 4;

          const p0 = rgbaBuf[off]!;
          const v0 = p0 + omega * (0.25 * (rgbaBuf[leftOff]! + rgbaBuf[rightOff]! + rgbaBuf[upOff]! + rgbaBuf[downOff]!) - p0);
          const d0 = Math.abs(v0 - p0);
          if (d0 > maximumDelta) maximumDelta = d0;
          rgbaBuf[off] = v0;

          const p1 = rgbaBuf[off + 1]!;
          const v1 = p1 + omega * (0.25 * (rgbaBuf[leftOff + 1]! + rgbaBuf[rightOff + 1]! + rgbaBuf[upOff + 1]! + rgbaBuf[downOff + 1]!) - p1);
          const d1 = Math.abs(v1 - p1);
          if (d1 > maximumDelta) maximumDelta = d1;
          rgbaBuf[off + 1] = v1;

          const p2 = rgbaBuf[off + 2]!;
          const v2 = p2 + omega * (0.25 * (rgbaBuf[leftOff + 2]! + rgbaBuf[rightOff + 2]! + rgbaBuf[upOff + 2]! + rgbaBuf[downOff + 2]!) - p2);
          const d2 = Math.abs(v2 - p2);
          if (d2 > maximumDelta) maximumDelta = d2;
          rgbaBuf[off + 2] = v2;

          const p3 = rgbaBuf[off + 3]!;
          const v3 = p3 + omega * (0.25 * (rgbaBuf[leftOff + 3]! + rgbaBuf[rightOff + 3]! + rgbaBuf[upOff + 3]! + rgbaBuf[downOff + 3]!) - p3);
          const d3 = Math.abs(v3 - p3);
          if (d3 > maximumDelta) maximumDelta = d3;
          rgbaBuf[off + 3] = v3;
        }
      }
      iterations = iteration;
      if (maximumDelta <= resolved.convergenceTolerance) {
        converged = true;
        break;
      }
    }
  }

  if (!converged && insideCount > 0) {
    diagnostics.push({
      code: "diffusion.iteration-limit",
      severity: "warning",
      details: { iterations, maximumDelta, convergenceTolerance: resolved.convergenceTolerance },
    });
  }

  const inside = Array.from(insideMask, (value) => value === 1);
  const rgba = Array.from(rgbaBuf);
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
