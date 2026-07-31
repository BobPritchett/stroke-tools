import type { JsonObject, ProcessorProvenance, StrokeRecording } from "stroke-tools/data";
import type { BaselineProfilePipelineResult } from "stroke-tools/render/profile";

export const VISUAL_REGRESSION_PROCESSOR_ID = "lab.review.raster-difference" as const;
export const VISUAL_REGRESSION_PROCESSOR_VERSION = "0.1.0" as const;
export const BENCHMARK_PROCESSOR_ID = "lab.review.fixture-benchmark" as const;
export const BENCHMARK_PROCESSOR_VERSION = "0.1.0" as const;

export interface VisualRegressionOptions extends JsonObject {
  readonly channelTolerance: number;
  readonly maximumChangedPixelRatio: number;
}

export interface VisualRegressionReport {
  readonly kind: "visual-regression-report";
  readonly status: "pass" | "review";
  readonly width: number;
  readonly height: number;
  readonly changedPixels: number;
  readonly changedPixelRatio: number;
  readonly maximumChannelDelta: number;
  readonly provenance: ProcessorProvenance;
}

export interface BenchmarkManifest extends JsonObject {
  readonly fixtureId: string;
  readonly strokeCount: number;
  readonly sampleCount: number;
  readonly warmupRuns: number;
  readonly sampleRuns: number;
  readonly quality: string;
  readonly frameBudgetMs: number;
  readonly runtime: string;
}

export interface BenchmarkReport {
  readonly kind: "fixture-benchmark-report";
  readonly minimumMs: number;
  readonly medianMs: number;
  readonly p95Ms: number;
  readonly maximumMs: number;
  readonly remainingFrameBudgetMs: number;
  readonly acceptanceGate: false;
  readonly provenance: ProcessorProvenance;
}

export const DEFAULT_VISUAL_REGRESSION_OPTIONS: VisualRegressionOptions = {
  channelTolerance: 8,
  maximumChangedPixelRatio: 0.005,
};

function validatePixels(reference: Uint8ClampedArray, candidate: Uint8ClampedArray): void {
  if (reference.length !== candidate.length || reference.length % 4 !== 0) {
    throw new RangeError("RGBA buffers must have equal lengths divisible by four");
  }
}

export function compareRgbaBuffers(
  reference: Uint8ClampedArray,
  candidate: Uint8ClampedArray,
  width: number,
  height: number,
  sourceIds: readonly string[],
  options: Partial<VisualRegressionOptions> = {},
): VisualRegressionReport {
  validatePixels(reference, candidate);
  if (reference.length !== width * height * 4) throw new RangeError("RGBA buffer length does not match width and height");
  const resolved: VisualRegressionOptions = {
    channelTolerance: options.channelTolerance ?? DEFAULT_VISUAL_REGRESSION_OPTIONS.channelTolerance,
    maximumChangedPixelRatio: options.maximumChangedPixelRatio ?? DEFAULT_VISUAL_REGRESSION_OPTIONS.maximumChangedPixelRatio,
  };
  if (!(resolved.channelTolerance >= 0 && resolved.channelTolerance <= 255)) throw new RangeError("channelTolerance must be in [0, 255]");
  if (!(resolved.maximumChangedPixelRatio >= 0 && resolved.maximumChangedPixelRatio <= 1)) throw new RangeError("maximumChangedPixelRatio must be in [0, 1]");
  let changedPixels = 0;
  let maximumChannelDelta = 0;
  for (let offset = 0; offset < reference.length; offset += 4) {
    let changed = false;
    for (let channel = 0; channel < 4; channel += 1) {
      const delta = Math.abs(reference[offset + channel]! - candidate[offset + channel]!);
      maximumChannelDelta = Math.max(maximumChannelDelta, delta);
      if (delta > resolved.channelTolerance) changed = true;
    }
    if (changed) changedPixels += 1;
  }
  const changedPixelRatio = changedPixels / (width * height);
  return {
    kind: "visual-regression-report",
    status: changedPixelRatio <= resolved.maximumChangedPixelRatio ? "pass" : "review",
    width,
    height,
    changedPixels,
    changedPixelRatio,
    maximumChannelDelta,
    provenance: {
      processorId: VISUAL_REGRESSION_PROCESSOR_ID,
      processorVersion: VISUAL_REGRESSION_PROCESSOR_VERSION,
      options: resolved,
      sourceIds,
    },
  };
}

function drawResult(
  result: BaselineProfilePipelineResult,
  width: number,
  height: number,
): Uint8ClampedArray {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas 2D is unavailable for visual regression review");
  context.fillStyle = "#000";
  for (const stroke of result.strokes) {
    for (const path of stroke.canvas.paths) {
      context.beginPath();
      for (const command of path.commands) {
        if (command.kind === "move-to") context.moveTo(command.point.x, command.point.y);
        else if (command.kind === "line-to") context.lineTo(command.point.x, command.point.y);
        else context.closePath();
      }
      context.fill(path.fillRule);
    }
  }
  return context.getImageData(0, 0, width, height).data;
}

export function reviewPipelineRasterDifference(
  reference: BaselineProfilePipelineResult,
  candidate: BaselineProfilePipelineResult,
  recording: StrokeRecording,
  options: Partial<VisualRegressionOptions> = {},
): VisualRegressionReport {
  const width = Math.max(1, Math.ceil(recording.surface.logicalWidth));
  const height = Math.max(1, Math.ceil(recording.surface.logicalHeight));
  return compareRgbaBuffers(
    drawResult(reference, width, height),
    drawResult(candidate, width, height),
    width,
    height,
    [`${reference.id}:pipeline-a`, `${candidate.id}:pipeline-b`, recording.id],
    options,
  );
}

function percentile(sorted: readonly number[], fraction: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)]!;
}

export function benchmarkFixturePipeline(
  execute: () => unknown,
  manifest: BenchmarkManifest,
  now: () => number = () => performance.now(),
): BenchmarkReport {
  if (!Number.isInteger(manifest.warmupRuns) || manifest.warmupRuns < 0) throw new RangeError("warmupRuns must be a nonnegative integer");
  if (!Number.isInteger(manifest.sampleRuns) || manifest.sampleRuns < 1) throw new RangeError("sampleRuns must be a positive integer");
  for (let index = 0; index < manifest.warmupRuns; index += 1) execute();
  const durations = Array.from({ length: manifest.sampleRuns }, () => {
    const start = now();
    execute();
    return now() - start;
  }).sort((left, right) => left - right);
  const medianMs = percentile(durations, 0.5);
  return {
    kind: "fixture-benchmark-report",
    minimumMs: durations[0]!,
    medianMs,
    p95Ms: percentile(durations, 0.95),
    maximumMs: durations.at(-1)!,
    remainingFrameBudgetMs: manifest.frameBudgetMs - medianMs,
    acceptanceGate: false,
    provenance: {
      processorId: BENCHMARK_PROCESSOR_ID,
      processorVersion: BENCHMARK_PROCESSOR_VERSION,
      options: manifest,
      sourceIds: [manifest.fixtureId],
    },
  };
}
