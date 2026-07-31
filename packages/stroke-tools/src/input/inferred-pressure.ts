import type {
  InferPressureOptions,
  InferredPressureResult,
  VelocityResult,
} from "./types.js";

export const VELOCITY_PRESSURE_PROCESSOR_ID = "pressure.velocity-inferred" as const;
export const VELOCITY_PRESSURE_PROCESSOR_VERSION = "0.1.0" as const;

const DEFAULT_OPTIONS: InferPressureOptions = {
  minimumPressure: 0.08,
  maximumPressure: 0.9,
  missingVelocityPressure: 0.5,
  referenceSpeed: 1000,
  speedExponent: 1,
  referenceAcceleration: 5000,
  accelerationInfluence: 0.08,
  startTaperDuration: 30,
  endTaperDuration: 45,
  taperMinimum: 0.15,
};

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

export function inferPressureFromVelocity(
  velocity: VelocityResult,
  options: Partial<InferPressureOptions> = {},
): InferredPressureResult {
  const resolved: InferPressureOptions = {
    minimumPressure: options.minimumPressure ?? DEFAULT_OPTIONS.minimumPressure,
    maximumPressure: options.maximumPressure ?? DEFAULT_OPTIONS.maximumPressure,
    missingVelocityPressure: options.missingVelocityPressure ?? DEFAULT_OPTIONS.missingVelocityPressure,
    referenceSpeed: options.referenceSpeed ?? DEFAULT_OPTIONS.referenceSpeed,
    speedExponent: options.speedExponent ?? DEFAULT_OPTIONS.speedExponent,
    referenceAcceleration: options.referenceAcceleration ?? DEFAULT_OPTIONS.referenceAcceleration,
    accelerationInfluence: options.accelerationInfluence ?? DEFAULT_OPTIONS.accelerationInfluence,
    startTaperDuration: options.startTaperDuration ?? DEFAULT_OPTIONS.startTaperDuration,
    endTaperDuration: options.endTaperDuration ?? DEFAULT_OPTIONS.endTaperDuration,
    taperMinimum: options.taperMinimum ?? DEFAULT_OPTIONS.taperMinimum,
  };
  if (!(resolved.minimumPressure >= 0 && resolved.minimumPressure <= resolved.maximumPressure && resolved.maximumPressure <= 1)) {
    throw new RangeError("pressure range must satisfy 0 <= minimumPressure <= maximumPressure <= 1");
  }
  if (!(resolved.missingVelocityPressure >= 0 && resolved.missingVelocityPressure <= 1)) {
    throw new RangeError("missingVelocityPressure must be in [0, 1]");
  }
  if (!(resolved.referenceSpeed > 0) || !(resolved.referenceAcceleration > 0) || !(resolved.speedExponent > 0)) {
    throw new RangeError("referenceSpeed, referenceAcceleration, and speedExponent must be positive");
  }
  if (!(resolved.accelerationInfluence >= 0 && resolved.accelerationInfluence <= 1)) {
    throw new RangeError("accelerationInfluence must be in [0, 1]");
  }
  if (resolved.startTaperDuration < 0 || resolved.endTaperDuration < 0 || resolved.taperMinimum < 0 || resolved.taperMinimum > 1) {
    throw new RangeError("taper durations must be nonnegative and taperMinimum must be in [0, 1]");
  }

  const pressureRange = resolved.maximumPressure - resolved.minimumPressure;
  return {
    kind: "inferred-pressure",
    id: `${velocity.id}:pressure:${VELOCITY_PRESSURE_PROCESSOR_VERSION}`,
    strokes: velocity.strokes.map((stroke) => {
      const start = stroke.samples[0]?.time ?? 0;
      const end = stroke.samples.at(-1)?.time ?? start;
      return {
        id: `${stroke.id}:pressure:${VELOCITY_PRESSURE_PROCESSOR_VERSION}`,
        sourceStrokeId: stroke.sourceStrokeId,
        samples: stroke.samples.map((sample) => {
          const startFactor = resolved.startTaperDuration === 0
            ? 1
            : clamp((sample.time - start) / resolved.startTaperDuration, resolved.taperMinimum, 1);
          const endFactor = resolved.endTaperDuration === 0
            ? 1
            : clamp((end - sample.time) / resolved.endTaperDuration, resolved.taperMinimum, 1);
          const phaseFactor = Math.min(startFactor, endFactor);
          let base = resolved.missingVelocityPressure;
          if (sample.speed !== undefined) {
            const speedResponse = Math.pow(clamp(sample.speed / resolved.referenceSpeed, 0, 1), resolved.speedExponent);
            base = resolved.maximumPressure - pressureRange * speedResponse;
          }
          if (sample.acceleration !== undefined) {
            const normalizedAcceleration = clamp(sample.acceleration / resolved.referenceAcceleration, -1, 1);
            base -= normalizedAcceleration * pressureRange * resolved.accelerationInfluence;
          }
          base = clamp(base, resolved.minimumPressure, resolved.maximumPressure);
          const value = clamp(
            resolved.minimumPressure + (base - resolved.minimumPressure) * phaseFactor,
            resolved.minimumPressure,
            resolved.maximumPressure,
          );
          return {
            sourceSampleId: sample.sourceSampleId,
            sourceStrokeId: sample.sourceStrokeId,
            sequence: sample.sequence,
            value,
            source: "velocity-inferred" as const,
            ...(sample.speed === undefined ? {} : { speed: sample.speed }),
            ...(sample.acceleration === undefined ? {} : { acceleration: sample.acceleration }),
            phaseFactor,
          };
        }),
      };
    }),
    provenance: {
      processorId: VELOCITY_PRESSURE_PROCESSOR_ID,
      processorVersion: VELOCITY_PRESSURE_PROCESSOR_VERSION,
      options: resolved,
      sourceIds: [velocity.id, ...velocity.strokes.map((stroke) => stroke.sourceStrokeId)],
    },
  };
}
