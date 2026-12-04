import {
  Activity,
  Boxes,
  Check,
  CircleHelp,
  Columns2,
  Copy,
  Download,
  FileCode2,
  FolderOpen,
  Gauge,
  Layers3,
  MousePointer2,
  PanelRight,
  Pause,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Upload,
  Waypoints,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  type ChangeEvent,
  type DragEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  parseStrokeDocumentJson,
  serializeCanonicalJson,
  type LabCase,
  type RawPointerSample,
  type RawStroke,
  type StrokeDocument,
  type StrokeRecording,
} from "stroke-tools/data";
import type {
  BaselineProfilePipelineResult,
  SampledCenterlineProfileModel,
} from "stroke-tools/render/profile";
import type { BrushStamp, StampedBrushPipelineResult, XbscPipelineResult } from "stroke-tools/render";

import {
  getPressureSignalSeries,
  getSignalValue,
  getVelocitySignalSeries,
  type SignalKind,
  type SignalSeries,
} from "./signal-inspection";
import { executeProfileLabCase } from "./profile-pipeline";
import { executeBrushLabCase } from "./brush-pipeline";
import { executeXbscLabCase } from "./xbsc-pipeline";
import {
  benchmarkFixturePipeline,
  reviewPipelineRasterDifference,
  type BenchmarkReport,
} from "./comparison-review";
import {
  comparisonProfilePipelineControls,
  executeProfilePipelineState,
  initialProfilePipelineControls,
  type ComparisonPipelineId,
  type ProfilePipelineControls,
  type ProfilePipelineState,
} from "./profile-pipeline";
import { CaptureWorkspace } from "./CaptureWorkspace";
import {
  DEFAULT_CAPTURE_CURVE_OPTIONS,
  DEFAULT_WIDTH_VARIATION,
  createCaptureStrokeCache,
  renderCaptureRecording,
  type CaptureCurveOptions,
  type CapturePreviewResult,
  type WidthPatternId,
} from "stroke-tools/fit";
import {
  LabCaptureReviewViewport,
  LabReviewPanels,
  LabReviewToolbar,
  collectLabReviewDiagnostics,
  initialLabReviewMode,
  type LabReviewMode,
} from "./LabCaptureReview";

type ViewMode = "svg" | "canvas" | "json";
type InspectorTab = "pipeline" | "signals" | "review" | "document";
type ComparisonMode = "overlay" | "split";

export interface ExampleItem {
  id: string;
  name: string;
  path: string;
  document: StrokeDocument;
}

interface PointSample extends RawPointerSample {
  x: number;
  y: number;
}

export interface SampleSelection {
  strokeId: string;
  sequence: number;
}

interface TimelineSample extends SampleSelection {
  strokeIndex: number;
  sample: RawPointerSample;
}

export interface PressureResolution {
  readonly value: number;
  readonly source: "raw" | "normalized" | "fallback";
}

export interface ProfileNormalGuide {
  readonly id: string;
  readonly center: { readonly x: number; readonly y: number };
  readonly start: { readonly x: number; readonly y: number };
  readonly end: { readonly x: number; readonly y: number };
}

const GUIDE_OVERLAYS = ["raw-samples", "normalized-samples", "reduced-controls", "centerline", "normals", "diagnostics", "stamp-centers", "coverage", "diffusion-boundary"] as const;

export function artworkOpacityFor(overlays: ReadonlySet<string>): number {
  return GUIDE_OVERLAYS.some((overlay) => overlays.has(overlay)) ? 0.25 : 1;
}

export function profileNormalGuides(model: SampledCenterlineProfileModel): ProfileNormalGuide[] {
  const guides: ProfileNormalGuide[] = [];
  for (let index = 0; index < model.centerline.length; index += 1) {
    const current = model.centerline[index]!;
    const previous = model.centerline[Math.max(0, index - 1)]!;
    const next = model.centerline[Math.min(model.centerline.length - 1, index + 1)]!;
    const dx = next.point.x - previous.point.x;
    const dy = next.point.y - previous.point.y;
    const length = Math.hypot(dx, dy);
    const profile = model.profile[index];
    if (length <= 1e-12 || !profile) continue;
    const normal = { x: -dy / length, y: dx / length };
    const radius = profile.width / 2;
    guides.push({
      id: current.sourceSampleId,
      center: current.point,
      start: { x: current.point.x - normal.x * radius, y: current.point.y - normal.y * radius },
      end: { x: current.point.x + normal.x * radius, y: current.point.y + normal.y * radius },
    });
  }
  return guides;
}

interface DiagnosticGuideMarker {
  readonly id: string;
  readonly point: { readonly x: number; readonly y: number };
  readonly code: string;
}

function pipelineDiagnosticMarkers(result: BaselineProfilePipelineResult | null): DiagnosticGuideMarker[] {
  return result?.strokes.flatMap((strokeResult) => {
    const direct = strokeResult.contours.diagnostics.flatMap((diagnostic, diagnosticIndex) =>
      (diagnostic.points ?? []).map((point, pointIndex) => ({
        id: `${strokeResult.contours.id}:${diagnostic.code}:${diagnosticIndex}:point:${pointIndex}`,
        point,
        code: diagnostic.code,
      })),
    );
    const ranges = strokeResult.contours.diagnostics.flatMap((diagnostic, diagnosticIndex) =>
      (diagnostic.parameterRanges ?? []).flatMap((range, rangeIndex) =>
        [range.start, range.end].map((u, endpointIndex) => {
          const nearest = strokeResult.model.centerline.reduce((best, candidate) =>
            Math.abs(candidate.u - u) < Math.abs(best.u - u) ? candidate : best,
          strokeResult.model.centerline[0]!);
          return {
            id: `${strokeResult.contours.id}:${diagnostic.code}:${diagnosticIndex}:range:${rangeIndex}:${endpointIndex}`,
            point: nearest.point,
            code: diagnostic.code,
          };
        }),
      ),
    );
    return [...direct, ...ranges];
  }) ?? [];
}

function xbscDiagnosticMarkers(result: XbscPipelineResult | null): DiagnosticGuideMarker[] {
  return result?.contours.diagnostics.flatMap((diagnostic, diagnosticIndex) =>
    (diagnostic.points ?? []).map((point, pointIndex) => ({
      id: `${result.contours.id}:${diagnostic.code}:${diagnosticIndex}:point:${pointIndex}`,
      point,
      code: diagnostic.code,
    })),
  ) ?? [];
}

function xbscRadiusGuides(result: XbscPipelineResult): ProfileNormalGuide[] {
  const stride = Math.max(1, Math.ceil(result.contours.samples.length / 12));
  return result.contours.samples.flatMap((sample, index) => index % stride === 0 || index === result.contours.samples.length - 1 ? [{
    id: `${result.contours.id}:radius:${index}`,
    center: sample.center,
    start: sample.envelope.right,
    end: sample.envelope.left,
  }] : []);
}

const builtInExampleModules = import.meta.glob([
  "../../../examples/**/*.{stroke,case}.json",
  "!../../../examples/local/**",
], {
  eager: true,
  import: "default",
}) as Record<string, StrokeDocument>;

export function examplesFromModules(modules: Record<string, StrokeDocument>): ExampleItem[] {
  return Object.entries(modules)
  .map(([path, document]) => {
    const name = path.split("/").at(-1) ?? document.id;
    return { id: document.id, name, path, document };
  })
  .sort((a, b) => {
    if (a.document.kind !== b.document.kind) {
      return a.document.kind === "stroke-lab-case" ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });
}

export const examples: ExampleItem[] = examplesFromModules(builtInExampleModules);

const initialExample =
  examples.find((example) => example.id === "case-profile-pressure-ramp") ?? examples[0];

export function initialOverlaysFor(document: StrokeDocument): Set<string> {
  const configured = document.kind === "stroke-lab-case" ? document.view?.overlays : undefined;
  return new Set([
    ...(configured ?? ["raw-samples", "centerline"]),
    "normalized-samples",
    "rendered",
    ...(document.kind === "stroke-lab-case" ? ["diagnostics"] : []),
  ]);
}

export function getRecording(document: StrokeDocument): StrokeRecording {
  return document.kind === "stroke-lab-case" ? document.recording : document;
}

function titleFor(document: StrokeDocument): string {
  if (document.kind === "stroke-lab-case") return document.title;
  return document.id
    .replace(/^synthetic-/, "")
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function fileLabel(document: StrokeDocument): string {
  return document.kind === "stroke-lab-case" ? "CASE" : "REC";
}

export function transformSamples(
  stroke: RawStroke,
  recording: StrokeRecording,
): PointSample[] {
  const matrix = recording.surface.clientToLogical;
  return stroke.samples.map((sample) => {
    if (!matrix) return { ...sample, x: sample.clientX, y: sample.clientY };
    const [a, b, c, d, e, f] = matrix;
    return {
      ...sample,
      x: a * sample.clientX + c * sample.clientY + e,
      y: b * sample.clientX + d * sample.clientY + f,
    };
  });
}

export function getTimelineSamples(recording: StrokeRecording): TimelineSample[] {
  return recording.strokes
    .flatMap((stroke, strokeIndex) =>
      stroke.samples.map((sample) => ({
        strokeId: stroke.id,
        strokeIndex,
        sequence: sample.sequence,
        sample,
      })),
    )
    .sort((a, b) => a.sample.time - b.sample.time || a.strokeIndex - b.strokeIndex || a.sequence - b.sequence);
}

export function getTimelineBounds(recording: StrokeRecording): readonly [number, number] {
  const samples = getTimelineSamples(recording);
  if (samples.length === 0) return [0, 0];
  return [samples[0]!.sample.time, samples.at(-1)!.sample.time];
}

export function resolveSamplePressure(
  recording: StrokeRecording,
  strokeId: string,
  sequence: number,
): PressureResolution {
  const stroke = recording.strokes.find((candidate) => candidate.id === strokeId);
  const sample = stroke?.samples.find((candidate) => candidate.sequence === sequence);
  if (sample?.pressure !== undefined) {
    return { value: sample.pressure, source: "raw" };
  }

  const normalized = getPressureSignalSeries(recording).find(
    (series) => series.provenance.processorId === "signals.pressure.normalize-mobisig",
  );
  const value = normalized ? getSignalValue(normalized, strokeId, sequence) : undefined;
  if (value !== undefined) return { value, source: "normalized" };
  return { value: 0.5, source: "fallback" };
}

function strokeColor(stroke: RawStroke): string {
  const selection = stroke.captureToolState.colorSelection;
  if (selection.kind === "default") return "#182b4a";
  const [r, g, b] = selection.color.components.map((value) =>
    Math.round(value * 255),
  );
  return `rgb(${r} ${g} ${b})`;
}

function pathFor(samples: readonly PointSample[]): string {
  return samples
    .map((sample, index) => `${index === 0 ? "M" : "L"}${sample.x} ${sample.y}`)
    .join(" ");
}

function totalSamples(recording: StrokeRecording): number {
  return recording.strokes.reduce((count, stroke) => count + stroke.samples.length, 0);
}

function duration(recording: StrokeRecording): number {
  const samples = recording.strokes.flatMap((stroke) => stroke.samples);
  if (samples.length === 0) return 0;
  return Math.max(...samples.map((sample) => sample.time)) - Math.min(...samples.map((sample) => sample.time));
}

function CanvasViewport({
  recording,
  pipelineResult,
  brushResult,
  xbscResult,
  overlays,
  playhead,
  selection,
  artworkColor,
  includeSource = true,
  label = "Canvas preview",
}: {
  recording: StrokeRecording;
  pipelineResult: BaselineProfilePipelineResult | null;
  brushResult: StampedBrushPipelineResult | null;
  xbscResult: XbscPipelineResult | null;
  overlays: ReadonlySet<string>;
  playhead: number;
  selection: SampleSelection | null;
  artworkColor?: string;
  includeSource?: boolean;
  label?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { logicalWidth: width, logicalHeight: height } = recording.surface;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ratio = 2;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.save();
    context.scale(ratio, ratio);

    const showRendered = (pipelineResult !== null || brushResult !== null || xbscResult !== null) && overlays.has("rendered");
    const artworkOpacity = artworkOpacityFor(overlays);
    if (brushResult && overlays.has("coverage")) {
      const { coverage } = brushResult;
      context.fillStyle = "#7c58c7";
      for (let index = 0; index < coverage.alpha.length; index += 1) {
        const alpha = coverage.alpha[index]!;
        if (alpha <= 0) continue;
        const column = index % coverage.width;
        const row = Math.floor(index / coverage.width);
        context.globalAlpha = Math.min(0.18, alpha * 0.18);
        context.fillRect(column * coverage.cellSize, row * coverage.cellSize, coverage.cellSize, coverage.cellSize);
      }
      context.globalAlpha = 1;
    }
    if (brushResult && showRendered) {
      for (const strokeResult of brushResult.strokes) {
        for (const stamp of strokeResult.stamps) {
          context.save();
          context.translate(stamp.center.x, stamp.center.y);
          context.rotate(stamp.rotation);
          context.fillStyle = artworkColor ?? `rgb(${stamp.color.components.map((component) => Math.round(component * 255)).join(" ")})`;
          context.globalAlpha = stamp.color.alpha * stamp.opacity * stamp.deposition * artworkOpacity;
          context.beginPath();
          const shape = stamp.shape;
          if (shape.kind === "ellipse") {
            context.ellipse(0, 0, shape.width / 2, shape.height / 2, 0, 0, Math.PI * 2);
          } else {
            shape.points.forEach((point, index) => {
              const x = point.x * shape.scale;
              const y = point.y * shape.scale;
              if (index === 0) context.moveTo(x, y);
              else context.lineTo(x, y);
            });
            context.closePath();
          }
          context.fill();
          context.restore();
        }
      }
    }
    if (showRendered && pipelineResult) {
      pipelineResult.strokes.forEach((strokeResult, strokeIndex) => {
        context.globalAlpha = artworkOpacity;
        context.fillStyle = artworkColor ?? strokeColor(recording.strokes[strokeIndex] ?? recording.strokes[0]!);
        for (const path of strokeResult.canvas.paths) {
          context.beginPath();
          for (const command of path.commands) {
            if (command.kind === "move-to") context.moveTo(command.point.x, command.point.y);
            else if (command.kind === "line-to") context.lineTo(command.point.x, command.point.y);
            else context.closePath();
          }
          context.fill(path.fillRule);
        }
      });
      context.globalAlpha = 1;
    }
    if (showRendered && xbscResult?.kind === "xbsc-diffusion-pipeline") {
      const { diffusion, rgba } = xbscResult;
      const offscreen = window.document.createElement("canvas");
      offscreen.width = rgba.width;
      offscreen.height = rgba.height;
      const offContext = offscreen.getContext("2d");
      if (offContext) {
        const pixels = new Uint8ClampedArray(rgba.data);
        offContext.putImageData(new ImageData(pixels, rgba.width, rgba.height), 0, 0);
        context.save();
        context.globalAlpha = artworkOpacity;
        context.imageSmoothingEnabled = false;
        context.drawImage(offscreen, 0, 0, diffusion.width * diffusion.cellSize, diffusion.height * diffusion.cellSize);
        context.restore();
      }
      context.globalAlpha = 1;
    } else if (showRendered && xbscResult) {
      context.globalAlpha = artworkOpacity;
      context.fillStyle = artworkColor ?? "#6b4cc2";
      for (const path of xbscResult.canvas.paths) {
        context.beginPath();
        for (const command of path.commands) {
          if (command.kind === "move-to") context.moveTo(command.point.x, command.point.y);
          else if (command.kind === "line-to") context.lineTo(command.point.x, command.point.y);
          else context.closePath();
        }
        context.fill(path.fillRule);
      }
      context.globalAlpha = 1;
    }
    if (xbscResult?.kind === "xbsc-diffusion-pipeline" && overlays.has("diffusion-boundary")) {
      const { diffusion } = xbscResult;
      context.strokeStyle = "rgb(31 41 55 / 55%)";
      context.lineWidth = 0.4;
      for (let index = 0; index < diffusion.boundary.length; index += 1) {
        if (diffusion.boundary[index] === "none") continue;
        context.strokeRect((index % diffusion.width) * diffusion.cellSize, Math.floor(index / diffusion.width) * diffusion.cellSize, diffusion.cellSize, diffusion.cellSize);
      }
    }

    if (includeSource) for (const stroke of recording.strokes) {
      const points = transformSamples(stroke, recording).filter((sample) => sample.time <= playhead);
      const color = strokeColor(stroke);
      context.globalAlpha = stroke.captureToolState.opacity * artworkOpacity;
      context.strokeStyle = color;
      context.fillStyle = color;
      context.lineCap = stroke.captureToolState.nib.kind === "round" ? "round" : "square";
      context.lineJoin = "round";
      context.lineWidth = stroke.captureToolState.nominalWidth;
      if (!showRendered && points.length === 1) {
        const point = points[0]!;
        context.beginPath();
        context.arc(point.x, point.y, stroke.captureToolState.nominalWidth / 2, 0, Math.PI * 2);
        context.fill();
      } else if (!showRendered && points.length > 1) {
        context.beginPath();
        points.forEach((point, index) => {
          if (index === 0) context.moveTo(point.x, point.y);
          else context.lineTo(point.x, point.y);
        });
        context.stroke();
      }

      context.globalAlpha = 1;
      if (overlays.has("centerline") && points.length > 1) {
        context.strokeStyle = "#657287";
        context.lineWidth = 0.75;
        context.setLineDash([3, 3]);
        context.beginPath();
        points.forEach((point, index) => {
          if (index === 0) context.moveTo(point.x, point.y);
          else context.lineTo(point.x, point.y);
        });
        context.stroke();
        context.setLineDash([]);
      }

      if (overlays.has("raw-samples")) {
        context.strokeStyle = "#f3704f";
        context.lineWidth = 1;
        points.forEach((sample) => {
          context.strokeRect(sample.x - 2.5, sample.y - 2.5, 5, 5);
        });
      }
      if (overlays.has("normalized-samples")) {
        context.fillStyle = "#00a6a6";
        points.forEach((point) => {
          context.beginPath();
          context.arc(point.x, point.y, 2.2, 0, Math.PI * 2);
          context.fill();
        });
      }

      if (overlays.has("normals")) {
        const strokeResult = pipelineResult?.strokes.find(({ model }) => model.centerline.some(({ sourceSampleId }) => sourceSampleId.startsWith(`${stroke.id}:sample:`)));
        if (strokeResult) {
          context.strokeStyle = "#3166a8";
          context.fillStyle = "#3166a8";
          context.lineWidth = 0.8;
          for (const guide of profileNormalGuides(strokeResult.model)) {
            context.beginPath();
            context.moveTo(guide.start.x, guide.start.y);
            context.lineTo(guide.end.x, guide.end.y);
            context.stroke();
            context.beginPath();
            context.arc(guide.center.x, guide.center.y, 1.3, 0, Math.PI * 2);
            context.fill();
          }
        }
        if (xbscResult) {
          context.strokeStyle = "#3166a8";
          context.fillStyle = "#3166a8";
          context.lineWidth = 0.8;
          for (const guide of xbscRadiusGuides(xbscResult)) {
            context.beginPath();
            context.moveTo(guide.start.x, guide.start.y);
            context.lineTo(guide.end.x, guide.end.y);
            context.stroke();
            context.beginPath();
            context.arc(guide.center.x, guide.center.y, 1.3, 0, Math.PI * 2);
            context.fill();
          }
        }
      }

      if (selection?.strokeId === stroke.id) {
        const selected = points.find((point) => point.sequence === selection.sequence);
        if (selected) {
          context.strokeStyle = "#4263eb";
          context.lineWidth = 1.5;
          context.setLineDash([2, 2]);
          context.beginPath();
          context.arc(selected.x, selected.y, 6, 0, Math.PI * 2);
          context.stroke();
          context.setLineDash([]);
        }
      }
    }
    if (overlays.has("diagnostics")) {
      context.strokeStyle = "#b43b4b";
      context.fillStyle = "rgb(180 59 75 / 18%)";
      context.lineWidth = 1.2;
      for (const marker of [...pipelineDiagnosticMarkers(pipelineResult), ...xbscDiagnosticMarkers(xbscResult)]) {
        context.beginPath();
        context.arc(marker.point.x, marker.point.y, 5, 0, Math.PI * 2);
        context.fill();
        context.stroke();
        context.beginPath();
        context.moveTo(marker.point.x - 3, marker.point.y - 3);
        context.lineTo(marker.point.x + 3, marker.point.y + 3);
        context.moveTo(marker.point.x + 3, marker.point.y - 3);
        context.lineTo(marker.point.x - 3, marker.point.y + 3);
        context.stroke();
      }
    }
    if (brushResult && overlays.has("stamp-centers")) {
      context.fillStyle = "#6954c6";
      context.globalAlpha = 0.65;
      for (const stamp of brushResult.strokes.flatMap(({ stamps }) => stamps)) {
        context.beginPath();
        context.arc(stamp.center.x, stamp.center.y, 1.25, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
    }
    context.restore();
  }, [recording, pipelineResult, brushResult, xbscResult, overlays, playhead, selection, width, height, artworkColor, includeSource]);

  return (
    <canvas
      ref={ref}
      className="render-surface"
      width={width * 2}
      height={height * 2}
      aria-label={`${label} of ${recording.id}`}
    />
  );
}

function BrushStampElement({
  stamp,
  opacityScale,
  colorOverride,
}: {
  stamp: BrushStamp;
  opacityScale: number;
  colorOverride?: string;
}) {
  const color = colorOverride ?? `rgb(${stamp.color.components.map((component) => Math.round(component * 255)).join(" ")})`;
  const opacity = stamp.color.alpha * stamp.opacity * stamp.deposition * opacityScale;
  const transform = `translate(${stamp.center.x} ${stamp.center.y}) rotate(${stamp.rotation * 180 / Math.PI})`;
  const shape = stamp.shape;
  return shape.kind === "ellipse" ? (
    <ellipse
      cx="0"
      cy="0"
      rx={shape.width / 2}
      ry={shape.height / 2}
      fill={color}
      opacity={opacity}
      transform={transform}
      className="rendered-artwork"
      data-testid="pipeline-brush-stamp"
    />
  ) : (
    <polygon
      points={shape.points.map((point) => `${point.x * shape.scale},${point.y * shape.scale}`).join(" ")}
      fill={color}
      opacity={opacity}
      transform={transform}
      className="rendered-artwork"
      data-testid="pipeline-brush-stamp"
    />
  );
}

function SvgViewport({
  recording,
  pipelineResult,
  brushResult,
  xbscResult,
  overlays,
  playhead,
  selection,
  onSelect,
  artworkColor,
  includeSource = true,
  label = "SVG preview",
}: {
  recording: StrokeRecording;
  pipelineResult: BaselineProfilePipelineResult | null;
  brushResult: StampedBrushPipelineResult | null;
  xbscResult: XbscPipelineResult | null;
  overlays: ReadonlySet<string>;
  playhead: number;
  selection: SampleSelection | null;
  onSelect: (selection: SampleSelection) => void;
  artworkColor?: string;
  includeSource?: boolean;
  label?: string;
}) {
  const { logicalWidth: width, logicalHeight: height } = recording.surface;
  const showRendered = (pipelineResult !== null || brushResult !== null || xbscResult !== null) && overlays.has("rendered");
  const artworkOpacity = artworkOpacityFor(overlays);
  const diagnosticMarkers = [...pipelineDiagnosticMarkers(pipelineResult), ...xbscDiagnosticMarkers(xbscResult)];
  return (
    <svg
      className="render-surface"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${label} of ${recording.id}`}
    >
      {brushResult && overlays.has("coverage") ? brushResult.coverage.alpha.map((alpha, index) => alpha <= 0 ? null : (
        <rect
          key={`coverage-${index}`}
          x={(index % brushResult.coverage.width) * brushResult.coverage.cellSize}
          y={Math.floor(index / brushResult.coverage.width) * brushResult.coverage.cellSize}
          width={brushResult.coverage.cellSize}
          height={brushResult.coverage.cellSize}
          fill="#7c58c7"
          opacity={Math.min(0.18, alpha * 0.18)}
          pointerEvents="none"
        />
      )) : null}
      {showRendered && brushResult ? brushResult.strokes.flatMap(({ stamps }) => stamps).map((stamp) => (
        <BrushStampElement key={stamp.id} stamp={stamp} opacityScale={artworkOpacity} {...(artworkColor ? { colorOverride: artworkColor } : {})} />
      )) : null}
      {showRendered && pipelineResult ? pipelineResult.strokes.map((result) =>
        result.svg.paths.map((path, index) => (
          <path
            key={`${result.svg.id}:${index}`}
            d={path.d}
            fill={artworkColor ?? strokeColor(recording.strokes.find((stroke) => stroke.id === result.model.centerline[0]?.sourceSampleId.split(":sample:")[0]) ?? recording.strokes[0]!)}
            fillRule={path.fillRule}
            opacity={artworkOpacity}
            className="rendered-artwork"
            data-testid="pipeline-svg-path"
          />
        )),
      ) : null}
      {showRendered && xbscResult?.kind === "xbsc-diffusion-pipeline" ? xbscResult.diffusionSvg.runs.map((run, index) => (
        <rect
          key={`${xbscResult.diffusionSvg.id}:${index}`}
          x={run.x}
          y={run.y}
          width={run.width}
          height={run.height}
          fill={run.fill}
          opacity={run.opacity * artworkOpacity}
          shapeRendering="crispEdges"
          className="rendered-artwork"
          data-testid="pipeline-xbsc-diffusion-run"
        />
      )) : showRendered && xbscResult ? xbscResult.svg.paths.map((path, index) => (
        <path
          key={`${xbscResult.svg.id}:${index}`}
          d={path.d}
          fill={artworkColor ?? "#6b4cc2"}
          fillRule={path.fillRule}
          opacity={artworkOpacity}
          className="rendered-artwork"
          data-testid="pipeline-xbsc-path"
        />
      )) : null}
      {xbscResult?.kind === "xbsc-diffusion-pipeline" && overlays.has("diffusion-boundary") ? xbscResult.diffusion.boundary.map((kind, index) => kind === "none" ? null : (
        <rect
          key={`xbsc-boundary-${index}`}
          x={(index % xbscResult.diffusion.width) * xbscResult.diffusion.cellSize}
          y={Math.floor(index / xbscResult.diffusion.width) * xbscResult.diffusion.cellSize}
          width={xbscResult.diffusion.cellSize}
          height={xbscResult.diffusion.cellSize}
          fill="none"
          stroke="#1f2937"
          strokeOpacity="0.55"
          strokeWidth="0.4"
          data-testid="xbsc-diffusion-boundary"
        />
      )) : null}
      {brushResult && overlays.has("stamp-centers") ? brushResult.strokes.flatMap(({ stamps }) => stamps).map((stamp) => (
        <circle key={`center-${stamp.id}`} cx={stamp.center.x} cy={stamp.center.y} r="1.25" fill="#6954c6" opacity="0.65" data-testid="brush-stamp-center" />
      )) : null}
      {includeSource && overlays.has("normals") ? pipelineResult?.strokes.flatMap(({ model }) =>
        profileNormalGuides(model).map((guide) => (
          <g key={`normal-${model.id}-${guide.id}`} className="profile-normal" data-testid="profile-normal">
            <line x1={guide.start.x} y1={guide.start.y} x2={guide.end.x} y2={guide.end.y} />
            <circle cx={guide.center.x} cy={guide.center.y} r="1.3" />
          </g>
        ))) : null}
      {includeSource && overlays.has("normals") && xbscResult ? xbscRadiusGuides(xbscResult).map((guide) => (
        <g key={guide.id} className="profile-normal" data-testid="xbsc-radius-guide">
          <line x1={guide.start.x} y1={guide.start.y} x2={guide.end.x} y2={guide.end.y} />
          <circle cx={guide.center.x} cy={guide.center.y} r="1.3" />
        </g>
      )) : null}
      {includeSource && overlays.has("diagnostics") ? diagnosticMarkers.map((marker) => (
        <g key={marker.id} className="diagnostic-marker" data-testid="diagnostic-marker">
          <circle cx={marker.point.x} cy={marker.point.y} r="5" />
          <path d={`M ${marker.point.x - 3} ${marker.point.y - 3} L ${marker.point.x + 3} ${marker.point.y + 3} M ${marker.point.x + 3} ${marker.point.y - 3} L ${marker.point.x - 3} ${marker.point.y + 3}`} />
          <title>{marker.code}</title>
        </g>
      )) : null}
      {includeSource ? recording.strokes.map((stroke) => {
        const points = transformSamples(stroke, recording).filter((sample) => sample.time <= playhead);
        const color = strokeColor(stroke);
        const nib = stroke.captureToolState.nib;
        const first = points[0];
        return (
          <g key={stroke.id}>
            {!showRendered && points.length === 1 && first ? (
              <ellipse
                cx={first.x}
                cy={first.y}
                rx={stroke.captureToolState.nominalWidth / 2}
                ry={
                  nib.kind === "ellipse"
                    ? (stroke.captureToolState.nominalWidth * nib.aspectRatio) / 2
                    : stroke.captureToolState.nominalWidth / 2
                }
                fill={color}
                opacity={stroke.captureToolState.opacity * artworkOpacity}
                transform={
                  nib.kind === "ellipse"
                    ? `rotate(${(nib.angle * 180) / Math.PI} ${first.x} ${first.y})`
                    : undefined
                }
              />
            ) : !showRendered ? (
              <path
                d={pathFor(points)}
                fill="none"
                stroke={color}
                strokeWidth={stroke.captureToolState.nominalWidth}
                strokeLinecap={nib.kind === "round" ? "round" : "square"}
                strokeLinejoin="round"
                opacity={stroke.captureToolState.opacity * artworkOpacity}
                style={{ mixBlendMode: stroke.captureToolState.blendMode === "source-over" ? "normal" : "multiply" }}
              />
            ) : null}
            {overlays.has("centerline") && points.length > 1 ? (
              <path
                d={pathFor(points)}
                fill="none"
                stroke="#657287"
                strokeWidth="0.75"
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            {overlays.has("raw-samples")
              ? points.map((sample) => (
                  <rect
                    key={`raw-${stroke.id}-${sample.sequence}`}
                    x={sample.x - 2.5}
                    y={sample.y - 2.5}
                    width="5"
                    height="5"
                    fill="#fff"
                    stroke="#f3704f"
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                    className="selectable-sample"
                    role="button"
                    tabIndex={0}
                    aria-label={`Select ${stroke.id} sample ${sample.sequence}`}
                    onClick={() => onSelect({ strokeId: stroke.id, sequence: sample.sequence })}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelect({ strokeId: stroke.id, sequence: sample.sequence });
                      }
                    }}
                  />
                ))
              : null}
            {overlays.has("normalized-samples")
              ? points.map((point) => (
                  <circle
                    key={`normalized-${stroke.id}-${point.sequence}`}
                    cx={point.x}
                    cy={point.y}
                    r="2.2"
                    fill="#00a6a6"
                    stroke="#fff"
                    strokeWidth="0.75"
                    vectorEffect="non-scaling-stroke"
                    className="selectable-sample"
                    role="button"
                    tabIndex={0}
                    aria-label={`Select normalized ${stroke.id} sample ${point.sequence}`}
                    onClick={() => onSelect({ strokeId: stroke.id, sequence: point.sequence })}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelect({ strokeId: stroke.id, sequence: point.sequence });
                      }
                    }}
                  />
                ))
              : null}
            {selection?.strokeId === stroke.id ? (() => {
              const selected = points.find((point) => point.sequence === selection.sequence);
              return selected ? (
                <circle
                  cx={selected.x}
                  cy={selected.y}
                  r="6"
                  fill="none"
                  stroke="#4263eb"
                  strokeWidth="1.5"
                  strokeDasharray="2 2"
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              ) : null;
            })() : null}
          </g>
        );
      }) : null}
    </svg>
  );
}

const RENDERED_ONLY_OVERLAYS = new Set<string>(["rendered"]);

function PipelineViewport({
  viewMode,
  recording,
  pipelineA,
  pipelineB,
  brushResult,
  xbscResult,
  comparisonEnabled,
  comparisonMode,
  overlays,
  playhead,
  selection,
  onSelect,
  zoom,
}: {
  viewMode: Exclude<ViewMode, "json">;
  recording: StrokeRecording;
  pipelineA: BaselineProfilePipelineResult | null;
  pipelineB: BaselineProfilePipelineResult | null;
  brushResult: StampedBrushPipelineResult | null;
  xbscResult: XbscPipelineResult | null;
  comparisonEnabled: boolean;
  comparisonMode: ComparisonMode;
  overlays: ReadonlySet<string>;
  playhead: number;
  selection: SampleSelection | null;
  onSelect: (selection: SampleSelection) => void;
  zoom: number;
}) {
  const render = (
    pipeline: BaselineProfilePipelineResult | null,
    pipelineId: ComparisonPipelineId,
    includeSource: boolean,
  ) => viewMode === "svg" ? (
    <SvgViewport
      recording={recording}
      pipelineResult={pipeline}
      brushResult={pipelineId === "a" ? brushResult : null}
      xbscResult={pipelineId === "a" ? xbscResult : null}
      overlays={includeSource ? overlays : RENDERED_ONLY_OVERLAYS}
      playhead={playhead}
      selection={selection}
      onSelect={onSelect}
      {...(comparisonEnabled ? { artworkColor: pipelineId === "a" ? "#285fd0" : "#d34d82" } : {})}
      includeSource={includeSource}
      label={`Pipeline ${pipelineId.toUpperCase()} SVG preview`}
    />
  ) : (
    <CanvasViewport
      recording={recording}
      pipelineResult={pipeline}
      brushResult={pipelineId === "a" ? brushResult : null}
      xbscResult={pipelineId === "a" ? xbscResult : null}
      overlays={includeSource ? overlays : RENDERED_ONLY_OVERLAYS}
      playhead={playhead}
      selection={selection}
      {...(comparisonEnabled ? { artworkColor: pipelineId === "a" ? "#285fd0" : "#d34d82" } : {})}
      includeSource={includeSource}
      label={`Pipeline ${pipelineId.toUpperCase()} Canvas preview`}
    />
  );

  if (!comparisonEnabled || pipelineB === null) {
    return (
      <div className="canvas-wrap" style={{ transform: `scale(${zoom})` }}>
        <span className="axis-label axis-x">{recording.surface.logicalWidth} units</span>
        <span className="axis-label axis-y">{recording.surface.logicalHeight}</span>
        {render(pipelineA, "a", true)}
      </div>
    );
  }
  if (comparisonMode === "split") {
    return (
      <div className="comparison-split" style={{ transform: `scale(${zoom})` }}>
        <div className="comparison-pane"><span className="pipeline-label pipeline-a">A · reference</span><div className="canvas-wrap">{render(pipelineA, "a", true)}</div></div>
        <div className="comparison-pane"><span className="pipeline-label pipeline-b">B · candidate</span><div className="canvas-wrap">{render(pipelineB, "b", true)}</div></div>
      </div>
    );
  }
  return (
    <div className="canvas-wrap comparison-overlay" style={{ transform: `scale(${zoom})` }}>
      <span className="axis-label axis-x">{recording.surface.logicalWidth} units</span>
      <span className="axis-label axis-y">{recording.surface.logicalHeight}</span>
      <span className="pipeline-label pipeline-a">A</span><span className="pipeline-label pipeline-b">B</span>
      {render(pipelineA, "a", true)}
      <div className="comparison-layer-b">{render(pipelineB, "b", false)}</div>
    </div>
  );
}

function SegmentControl({
  value,
  options,
  onChange,
}: {
  value: string;
  options: readonly { value: string; label: string; icon?: ReactNode }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="segment-control">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={value === option.value ? "is-active" : undefined}
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}

function PressureSparkline({ recording }: { recording: StrokeRecording }) {
  const values = getPressureSignalSeries(recording)[0]?.points.map((point) => point.value) ?? [];
  const points = values
    .map((value, index) => {
      const x = values.length < 2 ? 50 : (index / (values.length - 1)) * 100;
      const y = 28 - value * 24;
      return `${x},${y}`;
    })
    .join(" ");
  return (
    <svg className="sparkline" viewBox="0 0 100 32" preserveAspectRatio="none" aria-label="Pressure signal">
      <path d="M0 28H100" stroke="#d8dee8" strokeWidth="0.7" />
      <polyline points={points} fill="none" stroke="#4263eb" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function formatSignalValue(value: number, unit: string): string {
  const absolute = Math.abs(value);
  const formatted = absolute >= 100 ? value.toFixed(0) : absolute >= 10 ? value.toFixed(1) : value.toFixed(3);
  return `${formatted} ${unit}`;
}

function SignalChart({
  recording,
  series,
  playhead,
  selection,
  onSelect,
}: {
  recording: StrokeRecording;
  series: SignalSeries;
  playhead: number;
  selection: SampleSelection | null;
  onSelect: (selection: SampleSelection) => void;
}) {
  const [start, end] = getTimelineBounds(recording);
  const timeSpan = Math.max(1, end - start);
  const values = series.points.map((point) => point.value);
  const minimum = series.kind === "pressure" ? Math.min(0, ...values) : Math.min(0, ...values);
  const maximum = series.kind === "pressure" ? Math.max(1, ...values) : Math.max(1, ...values);
  const valueSpan = Math.max(Number.EPSILON, maximum - minimum);
  const xFor = (time: number) => 28 + ((time - start) / timeSpan) * 202;
  const yFor = (value: number) => 10 + (1 - (value - minimum) / valueSpan) * 70;
  const strokes = new Map<string, SignalSeries["points"]>();
  for (const point of series.points) {
    strokes.set(point.strokeId, [...(strokes.get(point.strokeId) ?? []), point]);
  }
  const playheadX = xFor(Math.min(end, Math.max(start, playhead)));

  return (
    <svg className="signal-chart" viewBox="0 0 240 96" role="img" aria-label={`${series.label} over capture time`}>
      <path d="M28 10V80H230" className="signal-axis" />
      <path d="M28 45H230" className="signal-gridline" />
      <text x="24" y="13" textAnchor="end">{maximum.toFixed(maximum < 10 ? 2 : 0)}</text>
      <text x="24" y="82" textAnchor="end">{minimum.toFixed(minimum > -10 ? 2 : 0)}</text>
      <text x="28" y="92">{start} ms</text>
      <text x="230" y="92" textAnchor="end">{end} ms</text>
      {[...strokes.entries()].map(([strokeId, points]) => (
        <polyline
          key={strokeId}
          points={points.map((point) => `${xFor(point.time)},${yFor(point.value)}`).join(" ")}
          className="signal-line"
        />
      ))}
      <path d={`M${playheadX} 8V82`} className="signal-playhead" />
      {series.points.map((point) => {
        const selected = selection?.strokeId === point.strokeId && selection.sequence === point.sequence;
        return (
          <circle
            key={`${point.strokeId}-${point.sequence}`}
            cx={xFor(point.time)}
            cy={yFor(point.value)}
            r={selected ? 3.8 : 2.4}
            className={selected ? "signal-point is-selected" : "signal-point"}
            role="button"
            tabIndex={0}
            aria-label={`Select ${point.strokeId} sample ${point.sequence}, ${formatSignalValue(point.value, series.unit)}`}
            onClick={() => onSelect({ strokeId: point.strokeId, sequence: point.sequence })}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onSelect({ strokeId: point.strokeId, sequence: point.sequence });
              }
            }}
          />
        );
      })}
    </svg>
  );
}

function SignalsInspector({
  recording,
  playhead,
  selection,
  onSelect,
}: {
  recording: StrokeRecording;
  playhead: number;
  selection: SampleSelection | null;
  onSelect: (selection: SampleSelection) => void;
}) {
  const [kind, setKind] = useState<SignalKind>("pressure");
  const [seriesId, setSeriesId] = useState<string | null>(null);
  const series = useMemo(
    () => kind === "pressure" ? getPressureSignalSeries(recording) : getVelocitySignalSeries(recording),
    [kind, recording],
  );
  const activeSeries = series.find((candidate) => candidate.id === seriesId) ?? series[0];

  useEffect(() => {
    if (activeSeries && activeSeries.id !== seriesId) setSeriesId(activeSeries.id);
  }, [activeSeries, seriesId]);

  const selectedValue = activeSeries && selection
    ? getSignalValue(activeSeries, selection.strokeId, selection.sequence)
    : undefined;
  const values = activeSeries?.points.map((point) => point.value) ?? [];
  const mean = values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined;

  return (
    <div className="inspector-content">
      <section className="inspector-section signal-section">
        <div className="section-heading"><span>Signal</span><span>{series.length} series</span></div>
        <SegmentControl
          value={kind}
          onChange={(value) => { setKind(value as SignalKind); setSeriesId(null); }}
          options={[
            { value: "pressure", label: "Pressure" },
            { value: "velocity", label: "Velocity" },
          ]}
        />
        {series.length > 0 ? (
          <div className="signal-series-choices" aria-label={`${kind} series`}>
            {series.map((candidate, index) => (
              <button
                type="button"
                key={candidate.id}
                className={candidate.id === activeSeries?.id ? "is-active" : undefined}
                onClick={() => setSeriesId(candidate.id)}
              >
                <i style={{ background: index === 0 ? "#4263eb" : index === 1 ? "#00a6a6" : "#f3704f" }} />
                <span>{candidate.label}</span>
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {activeSeries ? (
        <>
          <section className="inspector-section signal-chart-section">
            <SignalChart recording={recording} series={activeSeries} playhead={playhead} selection={selection} onSelect={onSelect} />
            <dl className="signal-summary">
              <div><dt>Samples</dt><dd>{values.length}</dd></div>
              <div><dt>Minimum</dt><dd>{formatSignalValue(Math.min(...values), activeSeries.unit)}</dd></div>
              <div><dt>Mean</dt><dd>{mean === undefined ? "—" : formatSignalValue(mean, activeSeries.unit)}</dd></div>
              <div><dt>Maximum</dt><dd>{formatSignalValue(Math.max(...values), activeSeries.unit)}</dd></div>
              <div className="selected-signal-value"><dt>Selected</dt><dd>{selectedValue === undefined ? "Select a plotted sample" : formatSignalValue(selectedValue, activeSeries.unit)}</dd></div>
            </dl>
          </section>

          <section className="inspector-section">
            <div className="section-heading"><span>Provenance</span><span className={`source-kind ${activeSeries.provenance.kind}`}>{activeSeries.provenance.kind.replaceAll("-", " ")}</span></div>
            {activeSeries.provenance.processorId ? (
              <div className="signal-processor">
                <Activity size={16} />
                <div><strong>{activeSeries.provenance.processorId}</strong><small>v{activeSeries.provenance.processorVersion}</small></div>
              </div>
            ) : (
              <p className="signal-raw-note">Exact immutable <code>RawPointerSample.pressure</code> values; no processor was applied.</p>
            )}
            {activeSeries.provenance.derivationId ? <p className="derivation-id">Derivation <strong>{activeSeries.provenance.derivationId}</strong></p> : null}
            <dl className="document-list provenance-list">
              <div><dt>Sources</dt><dd>{activeSeries.provenance.sourceIds.join(", ")}</dd></div>
              {Object.entries(activeSeries.provenance.options).map(([key, value]) => (
                <div key={key}><dt>{key}</dt><dd>{typeof value === "string" ? value : JSON.stringify(value)}</dd></div>
              ))}
            </dl>
          </section>
        </>
      ) : (
        <section className="inspector-section"><p className="empty-note">No {kind} samples are available for this recording.</p></section>
      )}
    </div>
  );
}

function SampleTimeline({
  recording,
  playhead,
  playing,
  selection,
  onPlayToggle,
  onScrub,
  onSelect,
}: {
  recording: StrokeRecording;
  playhead: number;
  playing: boolean;
  selection: SampleSelection | null;
  onPlayToggle: () => void;
  onScrub: (time: number) => void;
  onSelect: (selection: SampleSelection) => void;
}) {
  const [start, end] = getTimelineBounds(recording);
  const span = Math.max(1, end - start);
  const progress = ((playhead - start) / span) * 100;

  return (
    <section className="timeline-panel" aria-label="Raw sample timeline">
      <div className="timeline-heading">
        <div>
          <strong>Sample timeline</strong>
          <span>Monotonic capture time · {recording.strokes.length} {recording.strokes.length === 1 ? "lane" : "lanes"}</span>
        </div>
        <div className="timeline-legend">
          <span><i className="phase-dot down" /> down</span>
          <span><i className="phase-dot move" /> move</span>
          <span><i className="phase-dot up" /> up</span>
        </div>
      </div>
      <div className="timeline-body">
        <div className="playback-column">
          <button type="button" className="playback-button" onClick={onPlayToggle} aria-label={playing ? "Pause capture playback" : "Play capture"}>
            {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
          </button>
          <strong>{Math.round(playhead - start)}<small> ms</small></strong>
        </div>
        <div className="timeline-tracks">
          <input
            className="timeline-range"
            type="range"
            min={start}
            max={end || 1}
            step="1"
            value={playhead}
            onChange={(event) => onScrub(Number(event.target.value))}
            aria-label="Capture playhead"
          />
          <div
            className="playhead-line"
            style={{ left: `calc(58px + (100% - 58px) * ${Math.min(1, Math.max(0, progress / 100))})` }}
          />
          {recording.strokes.map((stroke, strokeIndex) => (
            <div className="timeline-lane" key={stroke.id}>
              <span className="lane-label" title={stroke.id}>S{strokeIndex + 1}</span>
              <div className="lane-rail">
                {stroke.samples.map((sample) => {
                  const left = ((sample.time - start) / span) * 100;
                  const selected = selection?.strokeId === stroke.id && selection.sequence === sample.sequence;
                  return (
                    <button
                      type="button"
                      key={sample.sequence}
                      className={`sample-marker ${sample.phase} ${sample.source} ${selected ? "is-selected" : ""}`}
                      style={{ left: `${left}%` }}
                      onClick={() => onSelect({ strokeId: stroke.id, sequence: sample.sequence })}
                      aria-label={`${stroke.id}, ${sample.phase} sample ${sample.sequence} at ${sample.time} milliseconds`}
                      title={`${sample.phase} · ${sample.time} ms · ${sample.source}`}
                    />
                  );
                })}
              </div>
            </div>
          ))}
          <div className="timeline-scale"><span>{start} ms</span><span>{Math.round(start + span / 2)} ms</span><span>{end} ms</span></div>
        </div>
      </div>
    </section>
  );
}

function ArtifactPreview({ label, value, open = true }: { label: string; value: unknown; open?: boolean }) {
  const [expanded, setExpanded] = useState(open);
  const formatted = useMemo(() => expanded ? JSON.stringify(value, null, 2) : "", [expanded, value]);
  return (
    <details
      className="artifact-preview"
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>{label}</summary>
      {expanded ? <pre>{formatted}</pre> : null}
    </details>
  );
}

function ReviewPipelineInspector({
  mode,
  preview,
  pattern,
  widthScale,
  widthVariation,
  curve,
}: {
  mode: Exclude<LabReviewMode, "pipeline">;
  preview: CapturePreviewResult;
  pattern: WidthPatternId;
  widthScale: number;
  widthVariation: number;
  curve: CaptureCurveOptions;
}) {
  const totalControls = preview.strokes.reduce((sum, stroke) => sum + stroke.controls.length, 0);
  const diagnostics = preview.strokes.flatMap((stroke) => stroke.diagnostics);
  return (
    <div className="inspector-content">
      <section className="inspector-section">
        <div className="section-heading"><span>Review derivation</span><span className="success-count">active in viewport</span></div>
        <dl className="option-list">
          <div><dt>Line model</dt><dd>{mode === "centerline-profile" ? "Centerline + profile" : mode.toUpperCase()}</dd></div>
          {mode === "centerline-profile" ? <div><dt>Width pattern</dt><dd>{pattern}</dd></div> : <div><dt>Spline degree</dt><dd>{curve.degree}</dd></div>}
          <div><dt>Width scale</dt><dd>{Math.round(widthScale * 100)}%</dd></div>
          <div><dt>Variation</dt><dd>{Math.round(widthVariation * 100)}%</dd></div>
          <div><dt>Reduced controls</dt><dd>{totalControls}</dd></div>
          <div><dt>Diagnostics</dt><dd>{diagnostics.length}</dd></div>
        </dl>
      </section>
      <section className="inspector-section pipeline-results" data-testid="review-pipeline-results">
        <div className="section-heading"><span>Derived artifacts</span><span className="success-count">complete</span></div>
        <ArtifactPreview label="Reduced controls" value={preview.strokes.map(({ sourceStrokeId, controls }) => ({ sourceStrokeId, controls }))} open={false} />
        <ArtifactPreview label="Width profiles" value={preview.strokes.map(({ sourceStrokeId, widthProfile }) => ({ sourceStrokeId, widthProfile }))} open={false} />
        <ArtifactPreview label="Diagnostics" value={diagnostics} />
        <ArtifactPreview label="SVG paths" value={preview.strokes.map(({ sourceStrokeId, paths }) => ({ sourceStrokeId, paths }))} open={false} />
        <ArtifactPreview label="Provenance" value={preview.provenance} open={false} />
      </section>
    </div>
  );
}

function BrushPipelineInspector({
  document,
  result,
}: {
  document: StrokeDocument;
  result: StampedBrushPipelineResult;
}) {
  const pipeline = document.kind === "stroke-lab-case" ? document.pipeline : undefined;
  const diagnostics = result.strokes.flatMap(({ diagnostics: strokeDiagnostics }) => strokeDiagnostics);
  return (
    <div className="inspector-content">
      <section className="inspector-section">
        <div className="section-heading"><span>Processors</span><span className="success-count">automatic</span></div>
        <div className="pipeline-stack">
          {pipeline?.processors.map((processor, index) => (
            <div className="pipeline-row" key={`${processor.id}-${index}`}>
              <span className={processor.enabled ? "pipeline-status enabled" : "pipeline-status"}>{processor.enabled ? <Check size={12} /> : null}</span>
              <div><strong>{processor.id.split(".").at(-1)}</strong><small>{processor.id} · v{processor.version}</small></div>
            </div>
          ))}
        </div>
      </section>
      <section className="inspector-section pipeline-results" data-testid="brush-pipeline-results">
        <div className="section-heading"><span>Executed results</span><span className="success-count">complete</span></div>
        <ArtifactPreview label="Normalized samples" value={result.normalized} />
        <ArtifactPreview label="Derived velocity" value={result.velocity ?? { status: "not configured" }} />
        <ArtifactPreview label="Sampled brush models" value={result.strokes.map(({ model }) => model)} />
        <ArtifactPreview label="Numerical stamp instances" value={result.strokes.map(({ stamps }) => stamps)} open={false} />
        <ArtifactPreview label="Numerical coverage grid" value={result.coverage} open={false} />
        <ArtifactPreview label="Diagnostics" value={diagnostics} />
        <ArtifactPreview label="Final SVG" value={result.svg.svg} open={false} />
      </section>
      <section className="inspector-section">
        <div className="section-heading"><span>Material and deposition</span></div>
        <dl className="option-list">
          <div><dt>Model</dt><dd>{pipeline?.model.kind}</dd></div>
          <div><dt>Renderer</dt><dd>{pipeline?.renderer.id} v{pipeline?.renderer.version}</dd></div>
          <div><dt>Stamps</dt><dd>{result.strokes.reduce((total, stroke) => total + stroke.stamps.length, 0)}</dd></div>
          <div><dt>Maximum layers</dt><dd>{result.coverage.maximumLayers}</dd></div>
          <div><dt>Grid</dt><dd>{result.coverage.width} × {result.coverage.height} @ {result.coverage.cellSize}</dd></div>
          <div><dt>Composite</dt><dd>source-over</dd></div>
        </dl>
      </section>
      <section className="inspector-section">
        <div className="section-heading"><span>Renderer options</span></div>
        <ArtifactPreview label="Resolved options and provenance" value={result.strokes.map(({ provenance }) => provenance)} />
      </section>
    </div>
  );
}

function XbscPipelineInspector({
  document,
  result,
}: {
  document: StrokeDocument;
  result: XbscPipelineResult;
}) {
  const pipeline = document.kind === "stroke-lab-case" ? document.pipeline : undefined;
  const diffusion = result.kind === "xbsc-diffusion-pipeline" ? result.diffusion : undefined;
  return (
    <div className="inspector-content">
      <section className="inspector-section">
        <div className="section-heading"><span>XBSC stage</span><span className="success-count">{diffusion ? "diffusion color" : "geometry only"}</span></div>
        <dl className="option-list">
          <div><dt>Capability</dt><dd>{result.capability}</dd></div>
          <div><dt>Model</dt><dd>{result.model.kind}</dd></div>
          <div><dt>Renderer</dt><dd>{pipeline?.renderer.id} v{pipeline?.renderer.version}</dd></div>
          <div><dt>Degree</dt><dd>{result.model.degree}</dd></div>
          <div><dt>Controls</dt><dd>{result.model.controlPoints.length}</dd></div>
          <div><dt>Samples</dt><dd>{result.contours.samples.length}</dd></div>
          <div><dt>Caps</dt><dd>{result.model.startCap.kind} → {result.model.endCap.kind}</dd></div>
          {result.kind === "xbsc-diffusion-pipeline" ? <><div><dt>Transition</dt><dd>{result.colorModel.transition}</dd></div><div><dt>Solver</dt><dd>{result.diffusion.converged ? `converged · ${result.diffusion.iterations}` : `iteration limit · ${result.diffusion.iterations}`}</dd></div></> : null}
        </dl>
      </section>
      <section className="inspector-section pipeline-results" data-testid="xbsc-pipeline-results">
        <div className="section-heading"><span>Executed results</span><span className="success-count">complete</span></div>
        <ArtifactPreview label="Tagged XBSC geometry model" value={result.model} />
        {result.kind === "xbsc-diffusion-pipeline" ? <ArtifactPreview label="Independent side-color model" value={result.colorModel} /> : null}
        <ArtifactPreview label="Sampled centerline and independent side radii" value={result.contours.samples} open={false} />
        <ArtifactPreview label="Unresolved numerical contours" value={result.contours.outerContours} open={false} />
        <ArtifactPreview label="Structured diagnostics" value={result.contours.diagnostics} />
        {result.kind === "xbsc-diffusion-pipeline" ? <>
          <ArtifactPreview label="Numerical diffusion field" value={result.diffusion} open={false} />
          <ArtifactPreview label="Diffusion diagnostics" value={result.diffusion.diagnostics} />
          <ArtifactPreview label="SVG diffusion grid" value={result.diffusionSvg} open={false} />
          <ArtifactPreview label="RGBA diffusion pixels" value={{ ...result.rgba, data: Array.from(result.rgba.data) }} open={false} />
        </> : <>
          <ArtifactPreview label="SVG presentation" value={result.svg} open={false} />
          <ArtifactPreview label="Canvas commands" value={result.canvas} open={false} />
        </>}
      </section>
      <section className="inspector-section">
        <div className="section-heading"><span>Resolved provenance</span></div>
        <ArtifactPreview label="Model processor" value={result.model.provenance} />
        <ArtifactPreview label="Geometry renderer" value={result.contours.provenance} />
        {result.kind === "xbsc-diffusion-pipeline" ? <ArtifactPreview label="Diffusion renderer" value={result.diffusion.provenance} /> : null}
        <ArtifactPreview label="Pipeline" value={result.provenance} open={false} />
      </section>
      {result.kind === "xbsc-geometry-pipeline" ? <section className="inspector-section">
        <ArtifactUnavailable label="Side colors and diffusion" reason="Deferred until the reviewed geometry stage; not claimed by xbsc.geometry.v1." />
      </section> : null}
    </div>
  );
}

function ArtifactUnavailable({ label, reason }: { label: string; reason: string }) {
  return <div className="artifact-unavailable"><strong>{label}</strong><span>{reason}</span></div>;
}

function PipelineControlEditor({
  controls,
  baseline,
  onChange,
}: {
  controls: ProfilePipelineControls;
  baseline: ProfilePipelineControls;
  onChange: (controls: ProfilePipelineControls) => void;
}) {
  const update = <Key extends keyof ProfilePipelineControls>(key: Key, value: ProfilePipelineControls[Key]) =>
    onChange({ ...controls, [key]: value });
  return (
    <section className="inspector-section pipeline-controls">
      <div className="section-heading"><span>Effective controls</span><button type="button" className="control-reset" onClick={() => onChange(baseline)}><RotateCcw size={11} /> Reset</button></div>
      <label className="control-check"><input type="checkbox" checked={controls.normalizationEnabled} onChange={(event) => update("normalizationEnabled", event.target.checked)} /> client-to-logical</label>
      <label className="control-check"><input type="checkbox" checked={controls.pressureEnabled} onChange={(event) => update("pressureEnabled", event.target.checked)} /> pressure resolver</label>
      <label className="control-field"><span>Fallback pressure <b>{controls.fallbackPressure.toFixed(2)}</b></span><input aria-label="Fallback pressure" type="range" min="0" max="1" step="0.05" value={controls.fallbackPressure} onChange={(event) => update("fallbackPressure", Number(event.target.value))} /></label>
      <label className="control-field"><span>Total width scale <b>{controls.widthScale.toFixed(1)}</b></span><input aria-label="Total width scale" type="range" min="0" max="48" step="0.5" value={controls.widthScale} onChange={(event) => update("widthScale", Number(event.target.value))} /></label>
      <label className="control-field"><span>Round segments <b>{controls.roundSegments}</b></span><input aria-label="Round segments" type="range" min="4" max="48" step="1" value={controls.roundSegments} onChange={(event) => update("roundSegments", Number(event.target.value))} /></label>
      <label className="control-field compact"><span>Tolerance</span><input aria-label="Geometry tolerance" type="number" min="0.000000001" step="0.000001" value={controls.tolerance} onChange={(event) => update("tolerance", Number(event.target.value))} /></label>
      <label className="control-field compact"><span>Fill rule</span><select aria-label="Fill rule" value={controls.fillRule} onChange={(event) => update("fillRule", event.target.value as ProfilePipelineControls["fillRule"])}><option value="nonzero">nonzero</option><option value="evenodd">evenodd</option></select></label>
    </section>
  );
}

function PipelineInspector({
  document,
  state,
  baselineControls,
  onControlsChange,
}: {
  document: StrokeDocument;
  state: ProfilePipelineState;
  baselineControls: ProfilePipelineControls;
  onControlsChange: (controls: ProfilePipelineControls) => void;
}) {
  const result = state.result;
  const recording = getRecording(document);
  const pipeline = document.kind === "stroke-lab-case" ? document.pipeline : undefined;
  const processorRows = pipeline?.processors ?? [];
  const effectiveRendererOptions = pipeline ? {
    ...pipeline.renderer.options,
    tolerance: state.controls.tolerance,
    roundSegments: state.controls.roundSegments,
    fillRule: state.controls.fillRule,
  } : recording.preview.options;
  return (
    <div className="inspector-content">
      <section className="inspector-section">
        <div className="section-heading">
          <span>Processors</span>
        </div>
        {processorRows.length > 0 ? (
          <div className="pipeline-stack">
            {processorRows.map((processor, index) => (
              <div className="pipeline-row" key={`${processor.id}-${index}`}>
                <span className={(processor.id === "normalize.client-to-logical" ? state.controls.normalizationEnabled : processor.id === "pressure.hardware" ? state.controls.pressureEnabled : processor.enabled) ? "pipeline-status enabled" : "pipeline-status"}>
                  {(processor.id === "normalize.client-to-logical" ? state.controls.normalizationEnabled : processor.id === "pressure.hardware" ? state.controls.pressureEnabled : processor.enabled) ? <Check size={12} /> : null}
                </span>
                <div>
                  <strong>{processor.id.split(".").at(-1)}</strong>
                  <small>{processor.id} · v{processor.version}</small>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="empty-note">No processors are stored in this recording.</p>
        )}
      </section>

      <PipelineControlEditor controls={state.controls} baseline={baselineControls} onChange={onControlsChange} />

      {state.error ? <section className="inspector-section"><p className="pipeline-error">{state.error}</p></section> : null}

      {result ? (
        <section className="inspector-section pipeline-results" data-testid="pipeline-results">
          <div className="section-heading"><span>Executed results</span><span className="success-count">complete</span></div>
          <ArtifactPreview label="Normalized samples" value={result.normalized} />
          <ArtifactPreview label="Resolved pressure" value={result.pressure} />
          <ArtifactPreview label="Editable models" value={result.strokes.map(({ model }) => model)} />
          <ArtifactPreview label="Numerical contours" value={result.strokes.map(({ contours }) => contours)} />
          <ArtifactUnavailable label="Meshes" reason="The active contour renderer does not publish a mesh contract." />
          <ArtifactPreview label="Diagnostics" value={result.strokes.flatMap(({ contours }) => contours.diagnostics)} />
          <ArtifactPreview label="Final SVG" value={result.strokes.map(({ svg }) => svg.svg)} />
          <ArtifactPreview label="Canvas commands" value={result.strokes.map(({ canvas }) => canvas)} />
        </section>
      ) : (
        <section className="inspector-section">
          <p className="empty-note">This document has no compatible automatic rendering pipeline.</p>
        </section>
      )}

      <section className="inspector-section">
        <div className="section-heading"><span>Model</span></div>
        <div className="choice-card">
          <Waypoints size={18} />
          <div>
            <strong>{pipeline?.model.kind ?? "raw-recording"}</strong>
            <small>{pipeline?.model.fitterId ?? "No fitted model"}</small>
          </div>
        </div>
      </section>

      <section className="inspector-section">
        <div className="section-heading"><span>Renderer</span></div>
        <div className="choice-card accented">
          <Sparkles size={18} />
          <div>
            <strong>{pipeline?.renderer.id ?? recording.preview.rendererId}</strong>
            <small>v{pipeline?.renderer.version ?? recording.preview.rendererVersion}</small>
          </div>
        </div>
        <dl className="option-list">
          {Object.entries(effectiveRendererOptions).slice(0, 6).map(([key, value]) => (
            <div key={key}><dt>{key}</dt><dd>{String(value)}</dd></div>
          ))}
        </dl>
      </section>

      {document.kind === "stroke-lab-case" && document.expectations?.length ? (
        <section className="inspector-section">
          <div className="section-heading"><span>Expectations</span><span className="success-count">{document.expectations.length} declared</span></div>
          {document.expectations.map((expectation) => (
            <div className="expectation" key={expectation.id}>
              <Check size={13} />
              <span>{expectation.id.replaceAll("-", " ")}</span>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}

function ReviewInspector({
  document,
  recording,
  reference,
  candidate,
}: {
  document: StrokeDocument;
  recording: StrokeRecording;
  reference: ProfilePipelineState;
  candidate: ProfilePipelineState;
}) {
  const [benchmark, setBenchmark] = useState<BenchmarkReport | null>(null);
  const visual = useMemo(() => reference.result && candidate.result
    ? reviewPipelineRasterDifference(reference.result, candidate.result, recording)
    : null, [reference.result, candidate.result, recording]);
  const runBenchmark = () => {
    if (!candidate.result) return;
    setBenchmark(benchmarkFixturePipeline(
      () => executeProfileLabCase(document, candidate.controls),
      {
        fixtureId: document.id,
        strokeCount: recording.strokes.length,
        sampleCount: totalSamples(recording),
        warmupRuns: 5,
        sampleRuns: 30,
        quality: document.kind === "stroke-lab-case" ? document.view?.quality ?? "interactive" : "interactive",
        frameBudgetMs: 8,
        runtime: typeof navigator === "undefined" ? "unknown" : navigator.userAgent,
      },
    ));
  };
  return (
    <div className="inspector-content">
      <section className="inspector-section review-summary">
        <div className="section-heading"><span>Raster regression</span><span className={visual?.status === "pass" ? "review-status pass" : "review-status review"}>{visual?.status ?? "unavailable"}</span></div>
        {visual ? (
          <dl className="review-metrics">
            <div><dt>Changed pixels</dt><dd>{visual.changedPixels}</dd></div>
            <div><dt>Changed ratio</dt><dd>{(visual.changedPixelRatio * 100).toFixed(3)}%</dd></div>
            <div><dt>Maximum delta</dt><dd>{visual.maximumChannelDelta}</dd></div>
            <div><dt>AA tolerance</dt><dd>{String(visual.provenance.options.channelTolerance)}</dd></div>
          </dl>
        ) : <p className="empty-note">Both pipelines must execute before raster comparison is available.</p>}
        {visual ? <ArtifactPreview label="Regression report" value={visual} /> : null}
      </section>
      <section className="inspector-section review-summary">
        <div className="section-heading"><span>Fixture benchmark</span><button type="button" className="run-benchmark" disabled={!candidate.result} onClick={runBenchmark}><Gauge size={12} /> Run 30 samples</button></div>
        <p className="benchmark-note">Exploratory local measurement; not an acceptance gate.</p>
        {benchmark ? (
          <>
            <dl className="review-metrics">
              <div><dt>Median</dt><dd>{benchmark.medianMs.toFixed(3)} ms</dd></div>
              <div><dt>p95</dt><dd>{benchmark.p95Ms.toFixed(3)} ms</dd></div>
              <div><dt>Maximum</dt><dd>{benchmark.maximumMs.toFixed(3)} ms</dd></div>
              <div><dt>Budget left</dt><dd>{benchmark.remainingFrameBudgetMs.toFixed(3)} ms</dd></div>
            </dl>
            <ArtifactPreview label="Benchmark manifest and report" value={benchmark} />
          </>
        ) : null}
      </section>
    </div>
  );
}

function DocumentInspector({
  document,
  selection,
}: {
  document: StrokeDocument;
  selection: SampleSelection | null;
}) {
  const recording = getRecording(document);
  const selectedStroke = selection
    ? recording.strokes.find((stroke) => stroke.id === selection.strokeId)
    : undefined;
  const selectedSample = selectedStroke?.samples.find((sample) => sample.sequence === selection?.sequence);
  const selectedPressure = selectedSample && selectedStroke
    ? resolveSamplePressure(recording, selectedStroke.id, selectedSample.sequence)
    : undefined;
  const fields = [
    ["Kind", document.kind],
    ["Schema", document.schemaVersion],
    ["Recording", recording.id],
    ["Origin", recording.provenance.origin],
    ["Application", `${recording.application.id} · ${recording.application.version}`],
    ["Surface", `${recording.surface.logicalWidth} × ${recording.surface.logicalHeight}`],
    ["Pointer types", recording.environment.pointerTypes?.join(", ") ?? recording.strokes[0]?.samples[0]?.pointerType ?? "unknown"],
  ];
  return (
    <div className="inspector-content">
      {selectedSample && selectedStroke ? (
        <section className="inspector-section selected-sample-section">
          <div className="section-heading"><span>Selected sample</span><span className={`sample-phase ${selectedSample.phase}`}>{selectedSample.phase}</span></div>
          <div className="sample-identity"><MousePointer2 size={16} /><div><strong>{selectedStroke.id}</strong><small>sequence {selectedSample.sequence} · {selectedSample.source}</small></div></div>
          <dl className="sample-measurements">
            <div><dt>Time</dt><dd>{selectedSample.time} ms</dd></div>
            <div><dt>Client X</dt><dd>{selectedSample.clientX}</dd></div>
            <div><dt>Client Y</dt><dd>{selectedSample.clientY}</dd></div>
            <div><dt>Pressure</dt><dd>{selectedPressure ? `${selectedPressure.value.toFixed(3)}${selectedPressure.source === "raw" ? "" : ` ${selectedPressure.source}`}` : "—"}</dd></div>
            <div><dt>Tilt</dt><dd>{selectedSample.tiltX !== undefined || selectedSample.tiltY !== undefined ? `${selectedSample.tiltX ?? 0}°, ${selectedSample.tiltY ?? 0}°` : "—"}</dd></div>
            <div><dt>Buttons</dt><dd>{selectedSample.buttons}</dd></div>
          </dl>
        </section>
      ) : null}
      <section className="inspector-section">
        <div className="section-heading"><span>Identity</span></div>
        <dl className="document-list">
          {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </section>
      <section className="inspector-section">
        <div className="section-heading"><span>Capture capabilities</span></div>
        {["pointerEvents", "coalescedEvents", "predictedEvents", "pointerRawUpdate"].map((key) => {
          const enabled = recording.environment[key as keyof typeof recording.environment] === true;
          return <div className="capability" key={key}><span className={enabled ? "cap-dot on" : "cap-dot"} />{key.replace(/[A-Z]/g, (char) => ` ${char.toLowerCase()}`)}<strong>{enabled ? "Yes" : "No"}</strong></div>;
        })}
      </section>
    </div>
  );
}

export function App() {
  if (!initialExample) {
    return <main className="fatal-error">No stroke examples were discovered.</main>;
  }

  const [document, setDocument] = useState<StrokeDocument>(initialExample.document);
  const [availableExamples, setAvailableExamples] = useState<ExampleItem[]>(examples);
  const [sourceName, setSourceName] = useState(initialExample.name);
  const [query, setQuery] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("svg");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("pipeline");
  const [zoom, setZoom] = useState(1);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playhead, setPlayhead] = useState(() => getTimelineBounds(getRecording(initialExample.document))[1]);
  const [selection, setSelection] = useState<SampleSelection | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [reviewMode, setReviewMode] = useState<LabReviewMode>(() => initialLabReviewMode(initialExample.document));
  const [reviewPattern, setReviewPattern] = useState<WidthPatternId>("pressure");
  const [reviewLeftPattern, setReviewLeftPattern] = useState<WidthPatternId>("pressure");
  const [reviewRightPattern, setReviewRightPattern] = useState<WidthPatternId>("pressure");
  const [reviewWidthScale, setReviewWidthScale] = useState(1);
  const [reviewWidthVariation, setReviewWidthVariation] = useState(DEFAULT_WIDTH_VARIATION);
  const [reviewCurve, setReviewCurve] = useState<CaptureCurveOptions>(DEFAULT_CAPTURE_CURVE_OPTIONS);
  const [reviewControlsOpen, setReviewControlsOpen] = useState(false);
  const [reviewDiagnosticsOpen, setReviewDiagnosticsOpen] = useState(false);
  const initialControls = initialProfilePipelineControls(initialExample.document)!;
  const [pipelineAControls, setPipelineAControls] = useState<ProfilePipelineControls>(initialControls);
  const [pipelineBControls, setPipelineBControls] = useState<ProfilePipelineControls>(() => comparisonProfilePipelineControls(initialControls));
  const [comparisonEnabled, setComparisonEnabled] = useState(false);
  const [comparisonMode, setComparisonMode] = useState<ComparisonMode>("overlay");
  const [activePipeline, setActivePipeline] = useState<ComparisonPipelineId>("a");
  const baselineControls = useMemo(() => initialProfilePipelineControls(document), [document]);
  const pipelineAState = useMemo(() => executeProfilePipelineState(document, "a", baselineControls ? pipelineAControls : null), [document, baselineControls, pipelineAControls]);
  const pipelineBState = useMemo(() => executeProfilePipelineState(document, "b", baselineControls ? pipelineBControls : null), [document, baselineControls, pipelineBControls]);
  const pipelineResult = pipelineAState.result;
  const brushResult = useMemo(() => executeBrushLabCase(document), [document]);
  const xbscResult = useMemo(() => executeXbscLabCase(document), [document]);
  const trackedPipelineAvailable = pipelineResult !== null || brushResult !== null || xbscResult !== null;
  const [overlays, setOverlays] = useState<Set<string>>(() => initialOverlaysFor(initialExample.document));
  const fileInput = useRef<HTMLInputElement>(null);
  const reviewCacheRef = useRef(createCaptureStrokeCache());
  const recording = getRecording(document);
  const reviewPreview = useMemo<CapturePreviewResult | null>(() => reviewMode === "pipeline" ? null : renderCaptureRecording(recording, {
    renderer: reviewMode,
    widthPattern: reviewPattern,
    nominalWidth: 24,
    widthVariation: reviewWidthVariation,
    widthVariationOverride: reviewWidthVariation,
    widthScale: reviewWidthScale,
    color: "default",
    curve: reviewCurve,
    ...(reviewMode === "centerline-profile"
      ? {
          widthPatternOverride: reviewPattern,
          leftWidthPatternOverride: reviewLeftPattern,
          rightWidthPatternOverride: reviewRightPattern,
        }
      : {}),
  }, reviewCacheRef.current), [recording, reviewMode, reviewPattern, reviewLeftPattern, reviewRightPattern, reviewWidthScale, reviewWidthVariation, reviewCurve]);
  const automaticPipelineAvailable = trackedPipelineAvailable || reviewPreview !== null;
  const reviewDiagnostics = useMemo(() => collectLabReviewDiagnostics(
    reviewPreview,
    reviewMode === "pipeline" ? pipelineResult : null,
    reviewMode === "pipeline" ? brushResult : null,
    reviewMode === "pipeline" ? xbscResult : null,
  ), [reviewPreview, reviewMode, pipelineResult, brushResult, xbscResult]);
  const [timelineStart, timelineEnd] = getTimelineBounds(recording);

  useEffect(() => {
    if (!baselineControls) {
      setComparisonEnabled(false);
      return;
    }
    setPipelineAControls(baselineControls);
    setPipelineBControls(comparisonProfilePipelineControls(baselineControls));
    setActivePipeline("a");
  }, [baselineControls]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let active = true;
    void import("./local-examples.dev").then(({ localExamples }) => {
      if (active && localExamples.length > 0) {
        setAvailableExamples(examplesFromModules(Object.fromEntries(
          [...examples, ...localExamples].map((example) => [example.path, example.document]),
        )));
      }
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!playing) return;
    const startedAt = performance.now();
    const initialPlayhead = playhead >= timelineEnd ? timelineStart : playhead;
    if (playhead >= timelineEnd) setPlayhead(timelineStart);
    let animationFrame = 0;
    const advance = (now: number) => {
      const next = initialPlayhead + (now - startedAt);
      if (next >= timelineEnd) {
        setPlayhead(timelineEnd);
        setPlaying(false);
        return;
      }
      setPlayhead(next);
      animationFrame = requestAnimationFrame(advance);
    };
    animationFrame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(animationFrame);
  }, [playing, timelineEnd, timelineStart]);

  const filteredExamples = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) return availableExamples;
    return availableExamples.filter((example) => {
      const tags = example.document.kind === "stroke-lab-case" ? example.document.tags.join(" ") : "";
      return `${example.name} ${titleFor(example.document)} ${tags}`.toLowerCase().includes(normalizedQuery);
    });
  }, [availableExamples, query]);

  const selectDocument = (next: StrokeDocument, name: string) => {
    setDocument(next);
    setSourceName(name);
    setError(null);
    setZoom(1);
    setPlaying(false);
    setPlayhead(getTimelineBounds(getRecording(next))[1]);
    setSelection(null);
    setOverlays(initialOverlaysFor(next));
    setReviewMode(initialLabReviewMode(next));
    setReviewPattern("pressure");
    setReviewLeftPattern("pressure");
    setReviewRightPattern("pressure");
    setReviewWidthScale(1);
    setReviewWidthVariation(DEFAULT_WIDTH_VARIATION);
    setReviewCurve(DEFAULT_CAPTURE_CURVE_OPTIONS);
    setReviewControlsOpen(false);
    setReviewDiagnosticsOpen(false);
  };

  const useCapturedRecording = (captured: StrokeRecording, filename: string) => {
    const item: ExampleItem = {
      id: captured.id,
      name: filename,
      path: `capture/${filename}`,
      document: captured,
    };
    setAvailableExamples((current) => [item, ...current.filter(({ id }) => id !== captured.id)]);
    selectDocument(captured, filename);
    setToast("Validated capture loaded");
    window.setTimeout(() => setToast(null), 2200);
  };

  const loadFile = async (file: File) => {
    try {
      const parsed = parseStrokeDocumentJson(await file.text());
      selectDocument(parsed, file.name);
      setToast("Validated file loaded");
      window.setTimeout(() => setToast(null), 2200);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The selected document is invalid.");
    }
  };

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void loadFile(file);
    event.target.value = "";
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) void loadFile(file);
  };

  const exportDocument = () => {
    const blob = new Blob([serializeCanonicalJson(document)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = sourceName.endsWith(".json") ? sourceName : `${document.id}.${document.kind === "stroke-lab-case" ? "case" : "stroke"}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const copyDocument = async () => {
    await navigator.clipboard.writeText(serializeCanonicalJson(document));
    setToast("Canonical JSON copied");
    window.setTimeout(() => setToast(null), 2200);
  };

  const toggleOverlay = (overlay: string) => {
    setOverlays((current) => {
      const next = new Set(current);
      if (next.has(overlay)) next.delete(overlay);
      else next.add(overlay);
      return next;
    });
  };

  const changeReviewMode = (next: LabReviewMode) => {
    setReviewMode(next);
    if (next !== "pipeline") setComparisonEnabled(false);
    else setReviewControlsOpen(false);
  };

  const updateReviewCurve = (key: keyof CaptureCurveOptions, value: number) => {
    setReviewCurve((current) => ({ ...current, [key]: value }) as CaptureCurveOptions);
  };

  const toggleComparison = () => {
    const next = !comparisonEnabled;
    setComparisonEnabled(next);
    if (!next && inspectorTab === "review") setInspectorTab("pipeline");
  };

  const selectSample = (nextSelection: SampleSelection, showData = true) => {
    const stroke = recording.strokes.find((candidate) => candidate.id === nextSelection.strokeId);
    const sample = stroke?.samples.find((candidate) => candidate.sequence === nextSelection.sequence);
    setSelection(nextSelection);
    if (sample && sample.time > playhead) setPlayhead(sample.time);
    setInspectorOpen(true);
    if (showData) setInspectorTab("document");
  };

  const pointerTypes = [...new Set(recording.strokes.flatMap((stroke) => stroke.samples.map((sample) => sample.pointerType)))];
  const activeExample = availableExamples.find((example) => example.document.id === document.id);

  return (
    <div
      className={`app-shell ${inspectorOpen ? "" : "inspector-collapsed"}`}
      onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => { if (event.currentTarget === event.target) setDragging(false); }}
      onDrop={onDrop}
    >
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><span /><span /><span /></span>
          <span>Stroke Tools</span>
          <b>LAB</b>
        </div>
        <div className="topbar-actions">
          <span className="validation-pill"><Check size={13} /> Schema {document.schemaVersion}</span>
          <button type="button" className="top-button" onClick={() => setCaptureOpen(true)}><MousePointer2 size={15} /> Capture</button>
          <button type="button" className="top-button" onClick={() => fileInput.current?.click()}><Upload size={15} /> Import</button>
          <button type="button" className="top-button" onClick={exportDocument}><Download size={15} /> Export</button>
          <button type="button" className="icon-button help" aria-label="About Stroke Tools Lab" aria-expanded={helpOpen} onClick={() => setHelpOpen((value) => !value)}><CircleHelp size={18} /></button>
        </div>
        <input ref={fileInput} type="file" accept=".json,.stroke.json,.case.json,application/json" hidden onChange={onFileChange} />
      </header>

      <aside className="library-panel">
        <div className="panel-title"><span>Examples</span><b>{availableExamples.length}</b></div>
        <label className="search-field">
          <Search size={15} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter fixtures…" />
          {query ? <button type="button" onClick={() => setQuery("")} aria-label="Clear filter"><X size={13} /></button> : null}
        </label>
        <div className="example-list">
          {filteredExamples.map((example) => {
            const exampleRecording = getRecording(example.document);
            const active = activeExample?.path === example.path;
            return (
              <button
                type="button"
                key={example.path}
                className={`example-item ${active ? "is-active" : ""}`}
                onClick={() => selectDocument(example.document, example.name)}
              >
                <span className={`file-kind ${example.document.kind === "stroke-lab-case" ? "case" : "recording"}`}>{fileLabel(example.document)}</span>
                <span className="example-copy">
                  <strong>{titleFor(example.document)}</strong>
                  <small>{exampleRecording.strokes.length} {exampleRecording.strokes.length === 1 ? "stroke" : "strokes"} · {totalSamples(exampleRecording)} samples</small>
                </span>
                {active ? <span className="active-chevron">›</span> : null}
              </button>
            );
          })}
          {filteredExamples.length === 0 ? <p className="empty-results">No matching fixtures</p> : null}
        </div>
        <button type="button" className="open-file" onClick={() => fileInput.current?.click()}><FolderOpen size={16} /> Open local document</button>
      </aside>

      <main className="workbench">
        <section className="document-heading">
          <div className="document-title-row">
            <h1>{titleFor(document)}</h1>
            <span className={`file-kind ${document.kind === "stroke-lab-case" ? "case" : "recording"}`}>{fileLabel(document)}</span>
          </div>
          <span className={automaticPipelineAvailable ? "pipeline-auto-status is-ready" : "pipeline-auto-status"}>
            <Sparkles size={14} /> {comparisonEnabled && pipelineBState.result ? "A/B Compare" : reviewPreview ? `${reviewMode === "centerline-profile" ? "Centerline" : reviewMode.toUpperCase()} review` : automaticPipelineAvailable ? "Tracked pipeline" : "Raw preview"}
          </span>
        </section>

        <section className="workspace-card">
          <div className="workspace-toolbar">
            <SegmentControl
              value={viewMode}
              onChange={(value) => setViewMode(value as ViewMode)}
              options={[
                { value: "svg", label: "SVG" },
                { value: "canvas", label: "Canvas" },
                { value: "json", label: "JSON", icon: <FileCode2 size={13} /> },
              ]}
            />
            <div className="toolbar-divider" />
            <LabReviewToolbar
              mode={reviewMode}
              pipelineAvailable={trackedPipelineAvailable}
              pattern={reviewPattern}
              leftPattern={reviewLeftPattern}
              rightPattern={reviewRightPattern}
              widthScale={reviewWidthScale}
              widthVariation={reviewWidthVariation}
              controlsOpen={reviewControlsOpen}
              diagnosticsOpen={reviewDiagnosticsOpen}
              onModeChange={changeReviewMode}
              onPatternChange={setReviewPattern}
              onSidePatternsChange={(left, right) => {
                setReviewLeftPattern(left);
                setReviewRightPattern(right);
              }}
              onWidthScaleChange={setReviewWidthScale}
              onWidthVariationChange={setReviewWidthVariation}
              onControlsToggle={() => setReviewControlsOpen((value) => !value)}
              onDiagnosticsToggle={() => setReviewDiagnosticsOpen((value) => !value)}
            />
            <div className="toolbar-divider" />
            <button type="button" className={`compare-toggle ${comparisonEnabled ? "is-active" : ""}`} disabled={!baselineControls || reviewMode !== "pipeline"} aria-pressed={comparisonEnabled} onClick={toggleComparison}><Columns2 size={13} /> Compare</button>
            {comparisonEnabled ? <SegmentControl value={comparisonMode} onChange={(value) => setComparisonMode(value as ComparisonMode)} options={[{ value: "overlay", label: "Overlay" }, { value: "split", label: "Split" }]} /> : null}
            <div className="toolbar-spacer" />
            <button type="button" className="tool-icon" aria-label="Reset view" onClick={() => setZoom(1)}><RotateCcw size={14} /></button>
            <button type="button" className="tool-icon" aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(0.6, value - 0.1))}><ZoomOut size={15} /></button>
            <span className="zoom-value">{Math.round(zoom * 100)}%</span>
            <button type="button" className="tool-icon" aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(2, value + 0.1))}><ZoomIn size={15} /></button>
            <button type="button" className={`tool-icon inspector-toggle ${inspectorOpen ? "is-active" : ""}`} aria-label="Toggle inspector" onClick={() => setInspectorOpen((value) => !value)}><PanelRight size={15} /></button>
          </div>

          <div className={`viewport ${dragging ? "is-dragging" : ""}`}>
            {viewMode === "json" ? (
              <div className="json-view">
                <div className="json-actions"><span>Canonical document</span><button type="button" onClick={() => void copyDocument()}><Copy size={13} /> Copy</button></div>
                <pre>{serializeCanonicalJson(document)}</pre>
              </div>
            ) : reviewPreview ? (
              <LabCaptureReviewViewport
                viewMode={viewMode}
                recording={recording}
                preview={reviewPreview}
                renderer={reviewMode as Exclude<LabReviewMode, "pipeline">}
                overlays={overlays}
                playhead={playhead}
                selection={selection}
                onSelect={selectSample}
                zoom={zoom}
              />
            ) : (
              <PipelineViewport
                viewMode={viewMode}
                recording={recording}
                pipelineA={pipelineAState.result}
                pipelineB={pipelineBState.result}
                brushResult={brushResult}
                xbscResult={xbscResult}
                comparisonEnabled={comparisonEnabled}
                comparisonMode={comparisonMode}
                overlays={overlays}
                playhead={playhead}
                selection={selection}
                onSelect={selectSample}
                zoom={zoom}
              />
            )}
            {viewMode !== "json" ? <LabReviewPanels
              mode={reviewMode}
              curve={reviewCurve}
              overlays={overlays}
              diagnostics={reviewDiagnostics}
              controlsOpen={reviewControlsOpen}
              diagnosticsOpen={reviewDiagnosticsOpen}
              brushAvailable={reviewMode === "pipeline" && brushResult !== null}
              diffusionAvailable={reviewMode === "pipeline" && xbscResult?.kind === "xbsc-diffusion-pipeline"}
              onCurveChange={updateReviewCurve}
              onCurveReset={() => setReviewCurve(DEFAULT_CAPTURE_CURVE_OPTIONS)}
              onOverlayToggle={toggleOverlay}
              onControlsClose={() => setReviewControlsOpen(false)}
              onDiagnosticsClose={() => setReviewDiagnosticsOpen(false)}
            /> : null}
            {dragging ? <div className="drop-target"><Upload size={28} /><strong>Drop a stroke document</strong><span>It will be validated before loading</span></div> : null}
          </div>

          <div className="metrics-strip">
            <div className="metric"><span>Strokes</span><strong>{recording.strokes.length}</strong></div>
            <div className="metric"><span>Samples</span><strong>{totalSamples(recording)}</strong></div>
            <div className="metric"><span>Duration</span><strong>{duration(recording)} <small>ms</small></strong></div>
            <div className="metric"><span>Input</span><strong>{pointerTypes.join(" + ") || "unknown"}</strong></div>
            <div className="signal-metric"><span>Pressure</span><PressureSparkline recording={recording} /></div>
            <div className="quality-metric"><Gauge size={14} /><span>Interactive</span><strong>&lt; 8 ms target</strong></div>
          </div>
          <SampleTimeline
            recording={recording}
            playhead={playhead}
            playing={playing}
            selection={selection}
            onPlayToggle={() => setPlaying((value) => !value)}
            onScrub={(time) => { setPlaying(false); setPlayhead(time); }}
            onSelect={selectSample}
          />
        </section>
      </main>

      <aside className="inspector-panel">
        <div className="inspector-tabs">
          <button type="button" className={inspectorTab === "pipeline" ? "is-active" : ""} onClick={() => setInspectorTab("pipeline")}><Layers3 size={14} /> Pipeline</button>
          <button type="button" className={inspectorTab === "signals" ? "is-active" : ""} onClick={() => setInspectorTab("signals")}><Activity size={14} /> Signals</button>
          <button type="button" disabled={!comparisonEnabled || !pipelineAState.result || !pipelineBState.result} className={inspectorTab === "review" ? "is-active" : ""} onClick={() => setInspectorTab("review")}><Gauge size={14} /> Review</button>
          <button type="button" className={inspectorTab === "document" ? "is-active" : ""} onClick={() => setInspectorTab("document")}><Boxes size={14} /> Data</button>
        </div>
        {inspectorTab === "pipeline" ? (
          reviewMode !== "pipeline" && reviewPreview ? (
            <ReviewPipelineInspector
              mode={reviewMode}
              preview={reviewPreview}
              pattern={reviewPattern}
              widthScale={reviewWidthScale}
              widthVariation={reviewWidthVariation}
              curve={reviewCurve}
            />
          ) : (
            <>
              {comparisonEnabled ? <div className="pipeline-picker"><SegmentControl value={activePipeline} onChange={(value) => setActivePipeline(value as ComparisonPipelineId)} options={[{ value: "a", label: "Pipeline A" }, { value: "b", label: "Pipeline B" }]} /></div> : null}
              {brushResult ? <BrushPipelineInspector document={document} result={brushResult} /> : xbscResult ? <XbscPipelineInspector document={document} result={xbscResult} /> : (
                <PipelineInspector
                  document={document}
                  state={comparisonEnabled && activePipeline === "b" ? pipelineBState : pipelineAState}
                  baselineControls={baselineControls ?? pipelineAState.controls}
                  onControlsChange={comparisonEnabled && activePipeline === "b" ? setPipelineBControls : setPipelineAControls}
                />
              )}
            </>
          )
        ) : inspectorTab === "signals" ? (
          <SignalsInspector recording={recording} playhead={playhead} selection={selection} onSelect={(next) => selectSample(next, false)} />
        ) : inspectorTab === "review" ? (
          <ReviewInspector document={document} recording={recording} reference={pipelineAState} candidate={pipelineBState} />
        ) : (
          <DocumentInspector document={document} selection={selection} />
        )}
      </aside>

      {error ? <div className="error-banner" role="alert"><div><strong>Could not load document</strong><span>{error}</span></div><button type="button" onClick={() => setError(null)} aria-label="Dismiss error"><X size={17} /></button></div> : null}
      {toast ? <div className="toast" role="status"><Check size={15} />{toast}</div> : null}
      {helpOpen ? (
        <div className="lab-capture-overlay" role="dialog" aria-modal="true" aria-label="About Stroke Tools Lab" onClick={() => setHelpOpen(false)}>
          <section className="lab-capture-dialog" style={{ maxWidth: "520px", height: "auto" }} onClick={(event) => event.stopPropagation()}>
            <header className="lab-capture-header">
              <div><h2>Stroke Tools Lab</h2><p>Inspection and comparison harness for immutable pointer recordings and versioned renderers.</p></div>
              <button type="button" onClick={() => setHelpOpen(false)} aria-label="Close help"><X size={18} /></button>
            </header>
            <div style={{ padding: "16px 20px", fontSize: "13px", lineHeight: 1.55 }}>
              <p><strong>Pipeline mode</strong> executes the exact processors declared by a tracked <code>.case.json</code> fixture and enables A/B comparison on profile cases.</p>
              <p><strong>Centerline / DBSC / XBSC modes</strong> refit any recording interactively using the shared <code>stroke-tools/fit</code> pipeline without modifying source samples.</p>
              <p><strong>Capture</strong> opens the embedded <code>stroke-tools/react</code> drawing pad so you can draw locally and inspect the validated recording immediately.</p>
            </div>
          </section>
        </div>
      ) : null}
      <CaptureWorkspace open={captureOpen} onClose={() => setCaptureOpen(false)} onUseRecording={useCapturedRecording} />
    </div>
  );
}
