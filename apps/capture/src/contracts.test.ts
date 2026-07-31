import { describe, expect, test } from "vitest";

import {
  RECORDING_SCHEMA_ID,
  RECORDING_SCHEMA_VERSION,
  type StrokeRecording,
} from "stroke-tools/data";

import { PRESSURE_RAMP_TASK, PRESSURE_RAMP_TASK_INPUT, TASK_COLLECTION_DISCLOSURE } from "./catalog";
import {
  PLAYGROUND_DATA_POLICY,
  assessTaskCollectionReadiness,
  createTaskSubmissionPayload,
  sealCaptureTaskDefinition,
  verifyCaptureTaskDefinition,
} from "./contracts";

function recording(origin: "public-capture" | "local-playground"): StrokeRecording {
  return {
    schema: RECORDING_SCHEMA_ID,
    schemaVersion: RECORDING_SCHEMA_VERSION,
    kind: "stroke-recording",
    id: `${origin}-recording`,
    application: { id: "stroke-tools-capture", version: "0.1.0" },
    timing: { clock: "event-time-stamp", unit: "milliseconds", origin: "recording-start" },
    ...(origin === "public-capture" ? {
      task: { id: PRESSURE_RAMP_TASK.id, revision: PRESSURE_RAMP_TASK.revision, contentHash: PRESSURE_RAMP_TASK.contentHash },
      dataUse: {
        collectionMode: "task" as const,
        disclosureVersion: TASK_COLLECTION_DISCLOSURE.version,
        trainingAllowed: true,
        testingAllowed: true,
        personalInformation: "prohibited" as const,
        playgroundExcluded: true as const,
      },
    } : {}),
    surface: { logicalWidth: 640, logicalHeight: 320, clientToLogical: [1, 0, 0, 1, 0, 0] },
    environment: { pointerEvents: true, coalescedEvents: false, predictedEvents: false, pointerRawUpdate: false },
    preview: { rendererId: "capture.round-preview", rendererVersion: "0.1.0", quality: "interactive", options: {} },
    provenance: { origin },
    strokes: [{
      id: `${origin}-stroke`, pointerId: 1, endReason: "up",
      captureToolState: { toolId: "pointer", colorSelection: { kind: "default" }, nominalWidth: 7, opacity: 1, blendMode: "source-over", nib: { kind: "round" }, settings: {} },
      samples: [
        { sequence: 0, time: 0, phase: "down", source: "dispatched", clientX: 10, clientY: 10, buttons: 1, pointerType: "pen", isPrimary: true },
        { sequence: 1, time: 10, phase: "up", source: "dispatched", clientX: 20, clientY: 10, buttons: 0, pointerType: "pen", isPrimary: true },
      ],
    }],
  };
}

describe("task collection and playground isolation", () => {
  test("task sealing is deterministic, pinned, immutable, and content-sensitive", async () => {
    const input = structuredClone(PRESSURE_RAMP_TASK_INPUT);
    const first = await sealCaptureTaskDefinition(input);
    const second = await sealCaptureTaskDefinition(structuredClone(input));
    expect(first.contentHash).toBe("sha256:a99999c018b4527c7a61eedecbe7952b0592b0fa79515d776789344a8e70ea5c");
    expect(second.contentHash).toBe(first.contentHash);
    expect(await verifyCaptureTaskDefinition(PRESSURE_RAMP_TASK)).toBe(true);
    (input.instructions as string[])[0] = "Changed instruction";
    expect((await sealCaptureTaskDefinition(input)).contentHash).not.toBe(first.contentHash);
    expect(Object.isFrozen(first.instructions)).toBe(true);
  });

  test("the active task and disclosure form a ready no-cookie contract", () => {
    const result = assessTaskCollectionReadiness([PRESSURE_RAMP_TASK], TASK_COLLECTION_DISCLOSURE);
    expect(result.ready).toBe(true);
    expect(result.diagnostics).toEqual([]);
    expect(result.provenance).toEqual({
      processorId: "gate.task-collection-readiness",
      processorVersion: "0.2.0",
      options: { requireAcknowledgement: false, excludePlayground: true, cookies: "none", participantIdentity: "not-collected" },
      sourceIds: [`${PRESSURE_RAMP_TASK.id}@${PRESSURE_RAMP_TASK.revision}:${PRESSURE_RAMP_TASK.contentHash}`, `${TASK_COLLECTION_DISCLOSURE.id}@${TASK_COLLECTION_DISCLOSURE.version}`],
    });
  });

  test("a presented disclosure is sufficient for matching task recordings", () => {
    const source = recording("public-capture");
    const before = JSON.stringify(source);
    const payload = createTaskSubmissionPayload(source, PRESSURE_RAMP_TASK, TASK_COLLECTION_DISCLOSURE);
    expect(payload.kind).toBe("task-training-testing-submission");
    expect(payload.disclosure.presented).toBe(true);
    expect(payload.provenance.options).toEqual({ trainingAllowed: true, testingAllowed: true, playgroundExcluded: true, cookies: "none", participantIdentity: "not-collected" });
    expect(JSON.stringify(source)).toBe(before);
    expect(Object.isFrozen(payload.recording)).toBe(true);
  });

  test("playground recordings have no submission path", () => {
    const source = recording("local-playground");
    expect(PLAYGROUND_DATA_POLICY).toEqual({ mode: "playground", storage: "memory-only", upload: "prohibited", trainingAllowed: false, testingAllowed: false });
    expect(() => createTaskSubmissionPayload(source, PRESSURE_RAMP_TASK, TASK_COLLECTION_DISCLOSURE)).toThrow("Only task-based public-capture recordings");
    expect(source.task).toBeUndefined();
    expect(source.dataUse).toBeUndefined();
  });
});
