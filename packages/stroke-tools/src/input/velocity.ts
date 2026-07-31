import type { NormalizedRecording, VelocityOptions, VelocityResult, VelocitySample } from "./types.js";

export const VELOCITY_PROCESSOR_ID = "signals.velocity.backward-difference" as const;
export const VELOCITY_PROCESSOR_VERSION = "0.1.0" as const;

const DEFAULT_OPTIONS: VelocityOptions = {
  method: "backward-finite-difference",
  timeUnit: "milliseconds",
  outputUnit: "logical-units-per-second",
  smoothingWindow: 3,
  zeroElapsedTimePolicy: "omit",
};

export function calculateVelocity(
  normalized: NormalizedRecording,
  options: Partial<VelocityOptions> = {},
): VelocityResult {
  const resolved: VelocityOptions = {
    method: options.method ?? DEFAULT_OPTIONS.method,
    timeUnit: options.timeUnit ?? DEFAULT_OPTIONS.timeUnit,
    outputUnit: options.outputUnit ?? DEFAULT_OPTIONS.outputUnit,
    smoothingWindow: options.smoothingWindow ?? DEFAULT_OPTIONS.smoothingWindow,
    zeroElapsedTimePolicy: options.zeroElapsedTimePolicy ?? DEFAULT_OPTIONS.zeroElapsedTimePolicy,
  };
  if (!Number.isInteger(resolved.smoothingWindow) || resolved.smoothingWindow < 1) {
    throw new RangeError("smoothingWindow must be a positive integer");
  }

  return {
    kind: "velocity-signal",
    id: `${normalized.id}:velocity:${VELOCITY_PROCESSOR_VERSION}`,
    coordinateSpaceId: normalized.coordinateSpace.id,
    strokes: normalized.strokes.map((stroke) => {
      const instantaneous: ({ readonly x: number; readonly y: number } | undefined)[] = stroke.samples.map((sample, index) => {
        const previous = stroke.samples[index - 1];
        if (!previous) return undefined;
        const elapsed = sample.time - previous.time;
        if (elapsed <= 0) return undefined;
        const seconds = elapsed / 1000;
        return {
          x: (sample.point.x - previous.point.x) / seconds,
          y: (sample.point.y - previous.point.y) / seconds,
        };
      });
      const samples: VelocitySample[] = [];
      let previousResolved: { readonly speed: number; readonly time: number } | undefined;
      for (const [index, sample] of stroke.samples.entries()) {
        const window = instantaneous
          .slice(Math.max(0, index - resolved.smoothingWindow + 1), index + 1)
          .filter((value): value is { readonly x: number; readonly y: number } => value !== undefined);
        const velocity = window.length === 0 ? undefined : {
          x: window.reduce((sum, value) => sum + value.x, 0) / window.length,
          y: window.reduce((sum, value) => sum + value.y, 0) / window.length,
        };
        const speed = velocity === undefined ? undefined : Math.hypot(velocity.x, velocity.y);
        const elapsedSincePrevious = previousResolved === undefined ? 0 : sample.time - previousResolved.time;
        const acceleration = speed === undefined || previousResolved === undefined || elapsedSincePrevious <= 0
          ? undefined
          : (speed - previousResolved.speed) / (elapsedSincePrevious / 1000);
        samples.push({
          sourceSampleId: sample.sourceId,
          sourceStrokeId: stroke.sourceStrokeId,
          sequence: sample.sequence,
          time: sample.time,
          ...(velocity === undefined ? {} : { velocity, speed: speed! }),
          ...(acceleration === undefined ? {} : { acceleration }),
        });
        if (speed !== undefined) previousResolved = { speed, time: sample.time };
      }
      return {
        id: `${stroke.id}:velocity:${VELOCITY_PROCESSOR_VERSION}`,
        sourceStrokeId: stroke.sourceStrokeId,
        samples,
      };
    }),
    provenance: {
      processorId: VELOCITY_PROCESSOR_ID,
      processorVersion: VELOCITY_PROCESSOR_VERSION,
      options: resolved,
      sourceIds: [normalized.id, ...normalized.strokes.map((stroke) => stroke.sourceStrokeId)],
    },
  };
}
