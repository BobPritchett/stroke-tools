import type { StrokeRecording } from "../data/types.js";
import type {
  NormalizeClientToLogicalOptions,
  NormalizedRecording,
} from "./types.js";

export const CLIENT_TO_LOGICAL_PROCESSOR_ID = "normalize.client-to-logical" as const;
export const CLIENT_TO_LOGICAL_PROCESSOR_VERSION = "0.1.0" as const;

const DEFAULT_OPTIONS: NormalizeClientToLogicalOptions = {
  missingTransform: "identity",
};

export function normalizeClientToLogical(
  recording: StrokeRecording,
  options: Partial<NormalizeClientToLogicalOptions> = {},
): NormalizedRecording {
  const resolvedOptions: NormalizeClientToLogicalOptions = {
    missingTransform: options.missingTransform ?? DEFAULT_OPTIONS.missingTransform,
  };
  const matrix = recording.surface.clientToLogical ?? [1, 0, 0, 1, 0, 0] as const;
  const clientSpaceId = `${recording.id}:client`;
  const logicalSpaceId = `${recording.id}:logical`;
  return {
    kind: "normalized-recording",
    id: `${recording.id}:normalized:${CLIENT_TO_LOGICAL_PROCESSOR_VERSION}`,
    coordinateSpace: {
      id: logicalSpaceId,
      kind: "logical",
      unit: "logical-unit",
      width: recording.surface.logicalWidth,
      height: recording.surface.logicalHeight,
    },
    transform: {
      kind: "affine-2d",
      matrix,
      sourceCoordinateSpaceId: clientSpaceId,
      targetCoordinateSpaceId: logicalSpaceId,
    },
    strokes: recording.strokes.map((stroke) => ({
      id: `${stroke.id}:normalized`,
      sourceStrokeId: stroke.id,
      samples: stroke.samples.map((sample) => ({
        sourceId: `${stroke.id}:sample:${sample.sequence}`,
        sourceStrokeId: stroke.id,
        sequence: sample.sequence,
        time: sample.time,
        phase: sample.phase,
        source: sample.source,
        point: {
          x: matrix[0] * sample.clientX + matrix[2] * sample.clientY + matrix[4],
          y: matrix[1] * sample.clientX + matrix[3] * sample.clientY + matrix[5],
        },
        coordinateSpaceId: logicalSpaceId,
      })),
    })),
    provenance: {
      processorId: CLIENT_TO_LOGICAL_PROCESSOR_ID,
      processorVersion: CLIENT_TO_LOGICAL_PROCESSOR_VERSION,
      options: {
        ...resolvedOptions,
        matrix,
        transformSource: recording.surface.clientToLogical ? "recording.surface.clientToLogical" : "identity",
      },
      sourceIds: [recording.id, ...recording.strokes.map((stroke) => stroke.id)],
    },
  };
}
