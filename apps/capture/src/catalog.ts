import {
  CAPTURE_TASK_SCHEMA,
  CAPTURE_TASK_SCHEMA_VERSION,
  COLLECTION_DISCLOSURE_SCHEMA,
  COLLECTION_DISCLOSURE_SCHEMA_VERSION,
  defineCaptureTaskDefinition,
  type CollectionDisclosureDefinition,
  type UnsignedCaptureTaskDefinition,
} from "./contracts";

export const TASK_COLLECTION_DISCLOSURE: CollectionDisclosureDefinition = Object.freeze({
  schema: COLLECTION_DISCLOSURE_SCHEMA,
  schemaVersion: COLLECTION_DISCLOSURE_SCHEMA_VERSION,
  kind: "collection-disclosure",
  id: "task-training-testing-disclosure",
  version: "1.0.0",
  status: "active",
  title: "Task input is collected",
  message: "Input submitted for this task will be stored and used to train and test stroke-processing technology. Do not enter a real signature, name, contact information, or other personal information.",
  acknowledgementLabel: "I understand this task input will be stored and used for training and testing.",
  collectedData: ["Pointer coordinates and timestamps", "available pen, touch, or mouse measurements", "task and drawing-tool settings"],
  uses: ["training", "testing"] as const,
  personalInformation: "not-requested-and-prohibited",
  cookies: "none",
  participantIdentity: "not-collected",
  playground: {
    storage: "memory-only",
    upload: "prohibited",
    trainingAllowed: false,
    testingAllowed: false,
  } as const,
});

export const PRESSURE_RAMP_TASK_INPUT: UnsignedCaptureTaskDefinition = {
  schema: CAPTURE_TASK_SCHEMA,
  schemaVersion: CAPTURE_TASK_SCHEMA_VERSION,
  kind: "capture-task",
  id: "pressure-ramp-straight",
  revision: 2,
  status: "active",
  title: "Straight pressure ramp",
  instructions: [
    "Draw one straight line from left to right.",
    "Begin lightly and increase pressure gradually.",
    "Do not write a real signature, name, or other personal information.",
  ],
  logicalSurface: { width: 640, height: 320 },
  prompt: { kind: "text", text: "Light → heavy" },
  assets: [],
  target: {
    kind: "polyline",
    description: "One left-to-right stroke through the horizontal guide, with intended monotonically increasing pressure.",
  },
  completion: { minimumStrokes: 1, maximumStrokes: 3, maximumDurationMs: 30_000 },
  restrictions: { realSignatures: "prohibited", identifyingText: "prohibited" },
  dataUse: {
    disclosureVersion: TASK_COLLECTION_DISCLOSURE.version,
    trainingAllowed: true,
    testingAllowed: true,
    playgroundExcluded: true,
  },
};

// Pinned after canonical SHA-256 sealing. The focused test recomputes it.
export const PRESSURE_RAMP_TASK = defineCaptureTaskDefinition({
  ...PRESSURE_RAMP_TASK_INPUT,
  contentHash: "sha256:a99999c018b4527c7a61eedecbe7952b0592b0fa79515d776789344a8e70ea5c",
});
