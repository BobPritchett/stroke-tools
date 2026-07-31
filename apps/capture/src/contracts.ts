import type { StrokeRecording } from "stroke-tools/data";
import { assertStrokeRecording, serializeCanonicalJson, toCanonicalJsonValue } from "stroke-tools/data";

export const CAPTURE_TASK_SCHEMA = "https://stroke.tools/schemas/capture-task/v0.2.0" as const;
export const CAPTURE_TASK_SCHEMA_VERSION = "0.2.0" as const;
export const COLLECTION_DISCLOSURE_SCHEMA = "https://stroke.tools/schemas/collection-disclosure/v0.1.0" as const;
export const COLLECTION_DISCLOSURE_SCHEMA_VERSION = "0.1.0" as const;
export const TASK_COLLECTION_GATE_PROCESSOR_ID = "gate.task-collection-readiness" as const;
export const TASK_COLLECTION_GATE_PROCESSOR_VERSION = "0.2.0" as const;
export const TASK_SUBMISSION_PROCESSOR_ID = "submission.task-training-testing" as const;
export const TASK_SUBMISSION_PROCESSOR_VERSION = "0.1.0" as const;

export type CaptureMode = "task" | "playground";

export interface CaptureTaskAsset {
  readonly id: string;
  readonly kind: "image" | "text";
  readonly mediaType: string;
  readonly source: string;
  readonly contentHash: string;
}

export interface CaptureTaskPaletteColor {
  readonly id: string;
  readonly label: string;
  readonly srgb: readonly [number, number, number];
}

export interface CaptureTaskDefinition {
  readonly schema: typeof CAPTURE_TASK_SCHEMA;
  readonly schemaVersion: typeof CAPTURE_TASK_SCHEMA_VERSION;
  readonly kind: "capture-task";
  readonly id: string;
  readonly revision: number;
  readonly status: "draft" | "active" | "retired";
  readonly contentHash: string;
  readonly title: string;
  readonly instructions: readonly string[];
  readonly logicalSurface: { readonly width: number; readonly height: number };
  readonly prompt: { readonly kind: "text" | "none"; readonly text?: string };
  readonly assets: readonly CaptureTaskAsset[];
  readonly target: {
    readonly kind: "free-drawing" | "polyline" | "regions";
    readonly description: string;
  };
  readonly completion: {
    readonly minimumStrokes: number;
    readonly maximumStrokes: number;
    readonly maximumDurationMs: number;
  };
  readonly restrictions: {
    readonly realSignatures: "prohibited";
    readonly identifyingText: "prohibited";
  };
  readonly dataUse: {
    readonly disclosureVersion: string;
    readonly trainingAllowed: true;
    readonly testingAllowed: true;
    readonly playgroundExcluded: true;
  };
  readonly palette?: {
    readonly id: string;
    readonly defaultChoice: "uncolored";
    readonly colors: readonly CaptureTaskPaletteColor[];
  };
}

export type UnsignedCaptureTaskDefinition = Omit<CaptureTaskDefinition, "contentHash">;

export interface CollectionDisclosureDefinition {
  readonly schema: typeof COLLECTION_DISCLOSURE_SCHEMA;
  readonly schemaVersion: typeof COLLECTION_DISCLOSURE_SCHEMA_VERSION;
  readonly kind: "collection-disclosure";
  readonly id: string;
  readonly version: string;
  readonly status: "draft" | "active" | "retired";
  readonly title: string;
  readonly message: string;
  readonly acknowledgementLabel: string;
  readonly collectedData: readonly string[];
  readonly uses: readonly ["training", "testing"];
  readonly personalInformation: "not-requested-and-prohibited";
  readonly cookies: "none";
  readonly participantIdentity: "not-collected";
  readonly playground: {
    readonly storage: "memory-only";
    readonly upload: "prohibited";
    readonly trainingAllowed: false;
    readonly testingAllowed: false;
  };
}

export const PLAYGROUND_DATA_POLICY = Object.freeze({
  mode: "playground" as const,
  storage: "memory-only" as const,
  upload: "prohibited" as const,
  trainingAllowed: false as const,
  testingAllowed: false as const,
});

export type TaskCollectionDiagnosticCode =
  | "task-collection.no-active-task"
  | "task-collection.disclosure-inactive"
  | "task-collection.disclosure-mismatch"
  | "task-collection.personal-information-not-prohibited"
  | "task-collection.playground-not-excluded";

export interface TaskCollectionDiagnostic {
  readonly code: TaskCollectionDiagnosticCode;
  readonly severity: "blocker";
  readonly message: string;
}

export interface TaskCollectionReadinessResult {
  readonly kind: "task-collection-readiness";
  readonly ready: boolean;
  readonly diagnostics: readonly TaskCollectionDiagnostic[];
  readonly provenance: {
    readonly processorId: typeof TASK_COLLECTION_GATE_PROCESSOR_ID;
    readonly processorVersion: typeof TASK_COLLECTION_GATE_PROCESSOR_VERSION;
    readonly options: {
      readonly requireAcknowledgement: false;
      readonly excludePlayground: true;
      readonly cookies: "none";
      readonly participantIdentity: "not-collected";
    };
    readonly sourceIds: readonly string[];
  };
}

export interface TaskSubmissionPayload {
  readonly kind: "task-training-testing-submission";
  readonly recording: StrokeRecording;
  readonly task: {
    readonly id: string;
    readonly revision: number;
    readonly contentHash: string;
  };
  readonly disclosure: {
    readonly id: string;
    readonly version: string;
    readonly presented: true;
  };
  readonly provenance: {
    readonly processorId: typeof TASK_SUBMISSION_PROCESSOR_ID;
    readonly processorVersion: typeof TASK_SUBMISSION_PROCESSOR_VERSION;
    readonly options: {
      readonly trainingAllowed: true;
      readonly testingAllowed: true;
      readonly playgroundExcluded: true;
      readonly cookies: "none";
      readonly participantIdentity: "not-collected";
    };
    readonly sourceIds: readonly string[];
  };
}

function nonBlank(value: string): boolean {
  return value.trim().length > 0;
}

function taskHashPayload(task: UnsignedCaptureTaskDefinition | CaptureTaskDefinition): UnsignedCaptureTaskDefinition {
  const { contentHash: _contentHash, ...payload } = task as CaptureTaskDefinition;
  return payload;
}

async function sha256(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(serializeCanonicalJson(value, 0));
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  return `sha256:${[...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function cloneJson<T>(value: T): T {
  return toCanonicalJsonValue(value) as T;
}

function freezeJson<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) freezeJson(child);
  }
  return value;
}

export async function sealCaptureTaskDefinition(input: UnsignedCaptureTaskDefinition): Promise<CaptureTaskDefinition> {
  assertUnsignedCaptureTask(input);
  const immutableInput = cloneJson(input);
  const contentHash = await sha256(immutableInput);
  return freezeJson({ ...immutableInput, contentHash });
}

export function defineCaptureTaskDefinition(task: CaptureTaskDefinition): CaptureTaskDefinition {
  assertUnsignedCaptureTask(taskHashPayload(task));
  if (!/^sha256:[a-f0-9]{64}$/.test(task.contentHash)) throw new TypeError("Capture tasks need a SHA-256 content hash.");
  return freezeJson(cloneJson(task));
}

export async function verifyCaptureTaskDefinition(task: CaptureTaskDefinition): Promise<boolean> {
  assertUnsignedCaptureTask(taskHashPayload(task));
  return task.contentHash === await sha256(taskHashPayload(task));
}

export function assessTaskCollectionReadiness(
  tasks: readonly CaptureTaskDefinition[],
  disclosure: CollectionDisclosureDefinition,
): TaskCollectionReadinessResult {
  const diagnostics: TaskCollectionDiagnostic[] = [];
  const add = (code: TaskCollectionDiagnosticCode, message: string) => diagnostics.push({ code, severity: "blocker", message });
  const activeTasks = tasks.filter((task) => task.status === "active");

  if (activeTasks.length === 0) add("task-collection.no-active-task", "At least one versioned task must be active.");
  if (disclosure.status !== "active") add("task-collection.disclosure-inactive", "The task-collection disclosure must be active.");
  if (activeTasks.some((task) => task.dataUse.disclosureVersion !== disclosure.version)) add("task-collection.disclosure-mismatch", "Every active task must reference the active disclosure version.");
  if (activeTasks.some((task) => task.restrictions.realSignatures !== "prohibited" || task.restrictions.identifyingText !== "prohibited") || disclosure.personalInformation !== "not-requested-and-prohibited") add("task-collection.personal-information-not-prohibited", "Tasks must prohibit real signatures, identifying text, and personal information.");
  if (activeTasks.some((task) => !task.dataUse.playgroundExcluded) || disclosure.playground.upload !== "prohibited" || disclosure.playground.trainingAllowed || disclosure.playground.testingAllowed) add("task-collection.playground-not-excluded", "Playground data must remain memory-only and excluded from upload, training, and testing.");

  return freezeJson({
    kind: "task-collection-readiness",
    ready: diagnostics.length === 0,
    diagnostics,
    provenance: {
      processorId: TASK_COLLECTION_GATE_PROCESSOR_ID,
      processorVersion: TASK_COLLECTION_GATE_PROCESSOR_VERSION,
      options: { requireAcknowledgement: false, excludePlayground: true, cookies: "none", participantIdentity: "not-collected" },
      sourceIds: [...tasks.map((task) => `${task.id}@${task.revision}:${task.contentHash}`), `${disclosure.id}@${disclosure.version}`],
    },
  });
}

export function createTaskSubmissionPayload(
  recording: StrokeRecording,
  task: CaptureTaskDefinition,
  disclosure: CollectionDisclosureDefinition,
): TaskSubmissionPayload {
  assertStrokeRecording(recording);
  const readiness = assessTaskCollectionReadiness([task], disclosure);
  if (!readiness.ready) throw new Error(`Task collection is blocked: ${readiness.diagnostics.map(({ code }) => code).join(", ")}`);
  if (recording.provenance.origin !== "public-capture") throw new Error("Only task-based public-capture recordings can be submitted.");
  if (recording.task?.id !== task.id || recording.task.revision !== task.revision || recording.task.contentHash !== task.contentHash) throw new Error("The recording task reference does not match the active task.");
  if (recording.dataUse?.collectionMode !== "task" || recording.dataUse.disclosureVersion !== disclosure.version || !recording.dataUse.trainingAllowed || !recording.dataUse.testingAllowed || !recording.dataUse.playgroundExcluded) throw new Error("The recording does not carry the required task data-use metadata.");

  return freezeJson({
    kind: "task-training-testing-submission",
    recording: cloneJson(recording),
    task: { id: task.id, revision: task.revision, contentHash: task.contentHash },
    disclosure: { id: disclosure.id, version: disclosure.version, presented: true },
    provenance: {
      processorId: TASK_SUBMISSION_PROCESSOR_ID,
      processorVersion: TASK_SUBMISSION_PROCESSOR_VERSION,
      options: { trainingAllowed: true, testingAllowed: true, playgroundExcluded: true, cookies: "none", participantIdentity: "not-collected" },
      sourceIds: [recording.id, `${task.id}@${task.revision}:${task.contentHash}`, `${disclosure.id}@${disclosure.version}`],
    },
  });
}

function assertUnsignedCaptureTask(task: UnsignedCaptureTaskDefinition): void {
  if (task.schema !== CAPTURE_TASK_SCHEMA || task.schemaVersion !== CAPTURE_TASK_SCHEMA_VERSION || task.kind !== "capture-task") throw new TypeError("Unsupported capture-task contract.");
  if (!nonBlank(task.id) || !Number.isInteger(task.revision) || task.revision < 1) throw new TypeError("Capture tasks need a stable ID and positive revision.");
  if (!nonBlank(task.title) || task.instructions.length === 0 || task.instructions.some((instruction) => !nonBlank(instruction))) throw new TypeError("Capture tasks need a title and instructions.");
  if (!(task.logicalSurface.width > 0) || !(task.logicalSurface.height > 0)) throw new TypeError("Capture tasks need a positive logical surface.");
  if (!nonBlank(task.target.description)) throw new TypeError("Capture tasks need explicit target geometry semantics.");
  if (!Number.isInteger(task.completion.minimumStrokes) || !Number.isInteger(task.completion.maximumStrokes) || task.completion.minimumStrokes < 1 || task.completion.maximumStrokes < task.completion.minimumStrokes || !(task.completion.maximumDurationMs > 0)) throw new TypeError("Capture tasks need bounded completion rules.");
  if (task.restrictions.realSignatures !== "prohibited" || task.restrictions.identifyingText !== "prohibited") throw new TypeError("Collected tasks must prohibit real signatures and identifying text.");
  if (!nonBlank(task.dataUse.disclosureVersion) || !task.dataUse.trainingAllowed || !task.dataUse.testingAllowed || !task.dataUse.playgroundExcluded) throw new TypeError("Collected tasks must explicitly allow training/testing and exclude playground data.");
}
