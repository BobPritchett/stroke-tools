import type {
  Derivation,
  JsonObject,
  RawPointerSample,
  StrokeRecording,
} from "stroke-tools/data";
import {
  SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID,
  SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_ID,
} from "stroke-tools/data";

export type SignalKind = "pressure" | "velocity";
export type SignalSourceKind = "raw" | "derivation" | "preview-derivation";

export interface SignalPoint {
  readonly strokeId: string;
  readonly sequence: number;
  readonly time: number;
  readonly value: number;
}

export interface SignalProvenance {
  readonly kind: SignalSourceKind;
  readonly processorId?: string;
  readonly processorVersion?: string;
  readonly derivationId?: string;
  readonly sourceIds: readonly string[];
  readonly options: JsonObject;
}

export interface SignalSeries {
  readonly id: string;
  readonly kind: SignalKind;
  readonly label: string;
  readonly unit: string;
  readonly points: readonly SignalPoint[];
  readonly provenance: SignalProvenance;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pointFor(
  strokeId: string,
  sample: RawPointerSample,
  value: unknown,
): SignalPoint | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? { strokeId, sequence: sample.sequence, time: sample.time, value }
    : undefined;
}

function valuesByStroke(derivation: Derivation): Record<string, unknown> | undefined {
  if (derivation.resultSchema !== SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID) return undefined;
  if (!isObject(derivation.result)) return undefined;
  const candidate = derivation.result.valuesByStroke;
  return isObject(candidate) ? candidate : undefined;
}

function seriesFromValuesByStroke(
  recording: StrokeRecording,
  derivation: Derivation,
): SignalSeries | undefined {
  const values = valuesByStroke(derivation);
  if (!values) return undefined;
  const points = recording.strokes.flatMap((stroke) => {
    const strokeValues = values[stroke.id];
    if (!Array.isArray(strokeValues)) return [];
    return stroke.samples.flatMap((sample, sampleIndex) => {
      const point = pointFor(stroke.id, sample, strokeValues[sampleIndex]);
      return point ? [point] : [];
    });
  });
  if (points.length === 0) return undefined;
  return {
    id: derivation.id,
    kind: "pressure",
    label: derivation.processorId === "signals.pressure.normalize-mobisig"
      ? "Normalized pressure"
      : derivation.processorId.split(".").at(-1)?.replaceAll("-", " ") ?? "Derived pressure",
    unit: "ratio",
    points,
    provenance: {
      kind: "derivation",
      processorId: derivation.processorId,
      processorVersion: derivation.processorVersion,
      derivationId: derivation.id,
      sourceIds: derivation.sourceIds,
      options: derivation.options,
    },
  };
}

interface SourceChannelTable {
  readonly columns: readonly unknown[];
  readonly rows: readonly unknown[];
}

function sourceChannelTable(derivation: Derivation): SourceChannelTable | undefined {
  if (derivation.resultSchema !== SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_ID) return undefined;
  if (!isObject(derivation.result)) return undefined;
  const { columns, rows } = derivation.result;
  return Array.isArray(columns) && Array.isArray(rows) ? { columns, rows } : undefined;
}

function sourceChannelSeries(
  recording: StrokeRecording,
  derivation: Derivation,
  channel: string,
  label: string,
): SignalSeries | undefined {
  const table = sourceChannelTable(derivation);
  const columnIndex = table?.columns.indexOf(channel);
  const stroke = recording.strokes.find((candidate) => derivation.sourceIds.includes(candidate.id));
  if (!table || columnIndex === undefined || columnIndex < 0 || !stroke) return undefined;
  const points = stroke.samples.flatMap((sample, sampleIndex) => {
    const row = table.rows[sampleIndex];
    const point = pointFor(stroke.id, sample, Array.isArray(row) ? row[columnIndex] : undefined);
    return point ? [point] : [];
  });
  if (points.length === 0) return undefined;
  return {
    id: `${derivation.id}:${channel}`,
    kind: "pressure",
    label,
    unit: "source value",
    points,
    provenance: {
      kind: "derivation",
      processorId: derivation.processorId,
      processorVersion: derivation.processorVersion,
      derivationId: derivation.id,
      sourceIds: derivation.sourceIds,
      options: { ...derivation.options, selectedSourceChannel: channel },
    },
  };
}

export function getPressureSignalSeries(recording: StrokeRecording): SignalSeries[] {
  const rawPoints = recording.strokes.flatMap((stroke) =>
    stroke.samples.flatMap((sample) => {
      const point = pointFor(stroke.id, sample, sample.pressure);
      return point ? [point] : [];
    }),
  );
  const raw = rawPoints.length > 0 ? [{
    id: "raw-pointer-pressure",
    kind: "pressure" as const,
    label: "Raw pointer pressure",
    unit: "ratio",
    points: rawPoints,
    provenance: {
      kind: "raw" as const,
      sourceIds: recording.strokes.map((stroke) => stroke.id),
      options: { field: "RawPointerSample.pressure" },
    },
  }] : [];

  const derived = (recording.derivations ?? []).flatMap((derivation) => {
    if (!derivation.processorId.includes("pressure")) return [];
    const series = seriesFromValuesByStroke(recording, derivation);
    return series ? [series] : [];
  });
  const sourceChannels = (recording.derivations ?? []).flatMap((derivation) => {
    const series = sourceChannelSeries(
      recording,
      derivation,
      "pressure",
      derivation.processorId === "import.mobisig.csv" ? "MOBISIG source pressure" : "Source pressure",
    );
    return series ? [series] : [];
  });

  return [...raw, ...derived, ...sourceChannels];
}

function logicalCoordinates(sample: RawPointerSample, recording: StrokeRecording): readonly [number, number] {
  const matrix = recording.surface.clientToLogical;
  if (!matrix) return [sample.clientX, sample.clientY];
  const [a, b, c, d, e, f] = matrix;
  return [
    a * sample.clientX + c * sample.clientY + e,
    b * sample.clientX + d * sample.clientY + f,
  ];
}

function computedVelocitySeries(recording: StrokeRecording): SignalSeries | undefined {
  const points = recording.strokes.flatMap((stroke) =>
    stroke.samples.flatMap((sample, sampleIndex) => {
      const previous = stroke.samples[sampleIndex - 1];
      if (!previous) return [];
      const elapsed = sample.time - previous.time;
      if (elapsed <= 0) return [];
      const [x, y] = logicalCoordinates(sample, recording);
      const [previousX, previousY] = logicalCoordinates(previous, recording);
      return [{
        strokeId: stroke.id,
        sequence: sample.sequence,
        time: sample.time,
        value: Math.hypot(x - previousX, y - previousY) * 1000 / elapsed,
      }];
    }),
  );
  if (points.length === 0) return undefined;
  return {
    id: "lab-preview-segment-velocity",
    kind: "velocity",
    label: "Logical segment velocity",
    unit: "logical units/s",
    points,
    provenance: {
      kind: "preview-derivation",
      processorId: "lab.signals.segment-velocity",
      processorVersion: "0.1.0",
      sourceIds: recording.strokes.map((stroke) => stroke.id),
      options: {
        coordinateSpace: "logical",
        method: "backward finite difference",
        timeUnit: "milliseconds",
        zeroElapsedTime: "omit",
      },
    },
  };
}

function sourceVelocityMagnitudeSeries(
  recording: StrokeRecording,
  derivation: Derivation,
): SignalSeries | undefined {
  const table = sourceChannelTable(derivation);
  const xIndex = table?.columns.indexOf("velocityx");
  const yIndex = table?.columns.indexOf("velocityy");
  const stroke = recording.strokes.find((candidate) => derivation.sourceIds.includes(candidate.id));
  if (!table || xIndex === undefined || yIndex === undefined || xIndex < 0 || yIndex < 0 || !stroke) {
    return undefined;
  }
  const points = stroke.samples.flatMap((sample, sampleIndex) => {
    const row = table.rows[sampleIndex];
    if (!Array.isArray(row)) return [];
    const x = row[xIndex];
    const y = row[yIndex];
    const point = typeof x === "number" && typeof y === "number"
      ? pointFor(stroke.id, sample, Math.hypot(x, y))
      : undefined;
    return point ? [point] : [];
  });
  if (points.length === 0) return undefined;
  return {
    id: `${derivation.id}:velocity-magnitude`,
    kind: "velocity",
    label: "MOBISIG velocity magnitude",
    unit: "source units",
    points,
    provenance: {
      kind: "preview-derivation",
      processorId: "lab.signals.vector-magnitude",
      processorVersion: "0.1.0",
      sourceIds: [derivation.id],
      options: {
        xChannel: "velocityx",
        yChannel: "velocityy",
        sourceProcessorId: derivation.processorId,
        sourceProcessorVersion: derivation.processorVersion,
      },
    },
  };
}

export function getVelocitySignalSeries(recording: StrokeRecording): SignalSeries[] {
  const sourceSeries = (recording.derivations ?? []).flatMap((derivation) => {
    const series = sourceVelocityMagnitudeSeries(recording, derivation);
    return series ? [series] : [];
  });
  const computed = computedVelocitySeries(recording);
  return [...sourceSeries, ...(computed ? [computed] : [])];
}

export function getSignalValue(
  series: SignalSeries,
  strokeId: string,
  sequence: number,
): number | undefined {
  return series.points.find(
    (point) => point.strokeId === strokeId && point.sequence === sequence,
  )?.value;
}
