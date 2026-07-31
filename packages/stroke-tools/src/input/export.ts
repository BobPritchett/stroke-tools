import { serializeCanonicalJson } from "../data/serialization.js";
import { assertStrokeRecording } from "../data/validation.js";
import type { StrokeRecording } from "../data/types.js";

export const LOCAL_RECORDING_EXPORT_PROCESSOR_ID = "export.recording.canonical-json" as const;
export const LOCAL_RECORDING_EXPORT_PROCESSOR_VERSION = "0.1.0" as const;

export interface LocalRecordingExport {
  readonly filename: string;
  readonly mediaType: "application/json";
  readonly text: string;
  readonly recordingId: string;
  readonly processorId: typeof LOCAL_RECORDING_EXPORT_PROCESSOR_ID;
  readonly processorVersion: typeof LOCAL_RECORDING_EXPORT_PROCESSOR_VERSION;
  readonly options: { readonly canonical: true; readonly trailingNewline: true };
  readonly sourceIds: readonly [string];
}

export function exportRecordingLocally(recording: StrokeRecording): LocalRecordingExport {
  assertStrokeRecording(recording);
  return {
    filename: `${recording.id}.stroke.json`,
    mediaType: "application/json",
    text: serializeCanonicalJson(recording),
    recordingId: recording.id,
    processorId: LOCAL_RECORDING_EXPORT_PROCESSOR_ID,
    processorVersion: LOCAL_RECORDING_EXPORT_PROCESSOR_VERSION,
    options: { canonical: true, trailingNewline: true },
    sourceIds: [recording.id],
  };
}
