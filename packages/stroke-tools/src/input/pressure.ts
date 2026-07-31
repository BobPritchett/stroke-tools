import { SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID } from "../data/derivation-schemas.js";
import type { Derivation, StrokeRecording } from "../data/types.js";
import type {
  NormalizedRecording,
  ResolvePressureOptions,
  ResolvedPressureResult,
} from "./types.js";

export const PRESSURE_RESOLUTION_PROCESSOR_ID = "pressure.hardware" as const;
export const PRESSURE_RESOLUTION_PROCESSOR_VERSION = "0.1.0" as const;
export const MOBISIG_NORMALIZED_PRESSURE_PROCESSOR_ID = "signals.pressure.normalize-mobisig" as const;

const DEFAULT_OPTIONS: ResolvePressureOptions = {
  fallbackPressure: 0.5,
  normalizedProcessorId: MOBISIG_NORMALIZED_PRESSURE_PROCESSOR_ID,
};

function derivedValues(
  derivation: Derivation | undefined,
  strokeId: string,
): readonly unknown[] | undefined {
  if (!derivation || derivation.resultSchema !== SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID) return undefined;
  const result = derivation.result;
  if (typeof result !== "object" || result === null || Array.isArray(result)) return undefined;
  if (!("valuesByStroke" in result)) return undefined;
  const byStroke = result.valuesByStroke;
  if (typeof byStroke !== "object" || byStroke === null || Array.isArray(byStroke)) return undefined;
  const values = (byStroke as Record<string, unknown>)[strokeId];
  return Array.isArray(values) ? values : undefined;
}

export function resolvePressure(
  recording: StrokeRecording,
  normalized: NormalizedRecording,
  options: Partial<ResolvePressureOptions> = {},
): ResolvedPressureResult {
  const resolvedOptions: ResolvePressureOptions = {
    fallbackPressure: options.fallbackPressure ?? DEFAULT_OPTIONS.fallbackPressure,
    normalizedProcessorId: options.normalizedProcessorId ?? DEFAULT_OPTIONS.normalizedProcessorId,
  };
  if (!(resolvedOptions.fallbackPressure >= 0 && resolvedOptions.fallbackPressure <= 1)) {
    throw new RangeError("fallbackPressure must be in the inclusive range [0, 1]");
  }
  const normalizedDerivation = recording.derivations?.find(
    (candidate) => candidate.processorId === resolvedOptions.normalizedProcessorId,
  );
  const sourceIds = [normalized.id];
  if (normalizedDerivation) sourceIds.push(normalizedDerivation.id);

  return {
    kind: "resolved-pressure",
    id: `${recording.id}:pressure:${PRESSURE_RESOLUTION_PROCESSOR_VERSION}`,
    strokes: normalized.strokes.map((normalizedStroke) => {
      const rawStroke = recording.strokes.find((stroke) => stroke.id === normalizedStroke.sourceStrokeId);
      if (!rawStroke) throw new Error(`Normalized stroke source is missing: ${normalizedStroke.sourceStrokeId}`);
      const values = derivedValues(normalizedDerivation, rawStroke.id);
      return {
        id: `${rawStroke.id}:pressure:${PRESSURE_RESOLUTION_PROCESSOR_VERSION}`,
        sourceStrokeId: rawStroke.id,
        samples: normalizedStroke.samples.map((sample, index) => {
          const raw = rawStroke.samples[index];
          if (!raw || raw.sequence !== sample.sequence) {
            throw new Error(`Normalized samples do not align with raw stroke ${rawStroke.id}`);
          }
          if (raw.pressure !== undefined) {
            return {
              sourceSampleId: sample.sourceId,
              sourceStrokeId: rawStroke.id,
              sequence: sample.sequence,
              value: raw.pressure,
              source: "hardware" as const,
              rawPressure: raw.pressure,
            };
          }
          const derived = values?.[index];
          if (typeof derived === "number" && Number.isFinite(derived)) {
            return {
              sourceSampleId: sample.sourceId,
              sourceStrokeId: rawStroke.id,
              sequence: sample.sequence,
              value: derived,
              source: "normalized-derivation" as const,
              sourceDerivationId: normalizedDerivation!.id,
            };
          }
          return {
            sourceSampleId: sample.sourceId,
            sourceStrokeId: rawStroke.id,
            sequence: sample.sequence,
            value: resolvedOptions.fallbackPressure,
            source: "browser-default" as const,
          };
        }),
      };
    }),
    provenance: {
      processorId: PRESSURE_RESOLUTION_PROCESSOR_ID,
      processorVersion: PRESSURE_RESOLUTION_PROCESSOR_VERSION,
      options: resolvedOptions,
      sourceIds,
    },
  };
}
