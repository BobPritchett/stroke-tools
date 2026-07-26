import Ajv2020, {
  type ErrorObject,
  type ValidateFunction,
} from "ajv/dist/2020.js";

import { labCaseSchema, recordingSchema } from "./schemas.js";
import type {
  CaptureNib,
  LabCase,
  RawStroke,
  StrokeDocument,
  StrokeRecording,
} from "./types.js";
import { LAB_CASE_SCHEMA_ID, RECORDING_SCHEMA_ID } from "./types.js";

export interface ValidationIssue {
  readonly instancePath: string;
  readonly schemaPath: string;
  readonly keyword: string;
  readonly message: string;
  readonly params: Readonly<Record<string, unknown>>;
}

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T; readonly issues: readonly [] }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

export class StrokeValidationError extends Error {
  readonly issues: readonly ValidationIssue[];

  constructor(label: string, issues: readonly ValidationIssue[]) {
    super(`${label} is invalid:\n${formatValidationIssues(issues)}`);
    this.name = "StrokeValidationError";
    this.issues = issues;
  }
}

let recordingValidator: ValidateFunction<StrokeRecording> | undefined;
let labCaseValidator: ValidateFunction<LabCase> | undefined;

function createAjv(): Ajv2020 {
  const ajv = new Ajv2020({
    allErrors: true,
    strict: true,
    validateFormats: false,
  });
  ajv.addSchema(recordingSchema);
  ajv.addSchema(labCaseSchema);
  return ajv;
}

function getRecordingValidator(): ValidateFunction<StrokeRecording> {
  if (recordingValidator === undefined) {
    const ajv = createAjv();
    recordingValidator = ajv.getSchema<StrokeRecording>(RECORDING_SCHEMA_ID);
    if (recordingValidator === undefined) {
      throw new Error("Recording schema did not compile.");
    }
  }
  return recordingValidator;
}

function getLabCaseValidator(): ValidateFunction<LabCase> {
  if (labCaseValidator === undefined) {
    const ajv = createAjv();
    labCaseValidator = ajv.getSchema<LabCase>(LAB_CASE_SCHEMA_ID);
    if (labCaseValidator === undefined) {
      throw new Error("Lab-case schema did not compile.");
    }
  }
  return labCaseValidator;
}

function fromAjvError(error: ErrorObject): ValidationIssue {
  return {
    instancePath: error.instancePath,
    schemaPath: error.schemaPath,
    keyword: error.keyword,
    message: error.message ?? "failed validation",
    params: error.params,
  };
}

function semanticIssue(instancePath: string, message: string): ValidationIssue {
  return {
    instancePath,
    schemaPath: "#/$semantic",
    keyword: "semantic",
    message,
    params: {},
  };
}

function validateConvexNib(
  nib: CaptureNib,
  instancePath: string,
): ValidationIssue[] {
  if (nib.kind !== "convex-polygon") {
    return [];
  }

  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const [index, point] of nib.points.entries()) {
    const key = `${point.x},${point.y}`;
    if (seen.has(key)) {
      issues.push(
        semanticIssue(
          `${instancePath}/points/${index}`,
          "convex nib vertices must be distinct",
        ),
      );
    }
    seen.add(key);
  }

  let winding = 0;
  for (let index = 0; index < nib.points.length; index += 1) {
    const a = nib.points[index];
    const b = nib.points[(index + 1) % nib.points.length];
    const c = nib.points[(index + 2) % nib.points.length];
    if (a === undefined || b === undefined || c === undefined) {
      continue;
    }
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross === 0) {
      continue;
    }
    const sign = Math.sign(cross);
    if (winding === 0) {
      winding = sign;
    } else if (sign !== winding) {
      issues.push(
        semanticIssue(instancePath, "convex nib vertices must form a convex polygon"),
      );
      break;
    }
  }

  if (winding === 0) {
    issues.push(
      semanticIssue(instancePath, "convex nib vertices must enclose nonzero area"),
    );
  }

  return issues;
}

function validateStroke(stroke: RawStroke, strokeIndex: number): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const base = `/strokes/${strokeIndex}`;
  const first = stroke.samples[0];
  const last = stroke.samples[stroke.samples.length - 1];

  if (first?.phase !== "down") {
    issues.push(semanticIssue(`${base}/samples/0/phase`, "first sample must be down"));
  }
  if (stroke.endReason === "up" && last?.phase !== "up") {
    issues.push(
      semanticIssue(`${base}/samples/${stroke.samples.length - 1}/phase`, "up-ended stroke must end with an up sample"),
    );
  }
  if (stroke.endReason === "cancel" && last?.phase !== "cancel") {
    issues.push(
      semanticIssue(`${base}/samples/${stroke.samples.length - 1}/phase`, "cancelled stroke must end with a cancel sample"),
    );
  }

  let previousSequence = -1;
  let previousTime = -1;
  for (const [sampleIndex, sample] of stroke.samples.entries()) {
    if (sample.sequence <= previousSequence) {
      issues.push(
        semanticIssue(
          `${base}/samples/${sampleIndex}/sequence`,
          "sample sequence numbers must be strictly increasing",
        ),
      );
    }
    if (sample.time < previousTime) {
      issues.push(
        semanticIssue(
          `${base}/samples/${sampleIndex}/time`,
          "sample times must be monotonic",
        ),
      );
    }
    if (sampleIndex < stroke.samples.length - 1 && (sample.phase === "up" || sample.phase === "cancel")) {
      issues.push(
        semanticIssue(
          `${base}/samples/${sampleIndex}/phase`,
          "terminal pointer phases may occur only on the final sample",
        ),
      );
    }
    previousSequence = sample.sequence;
    previousTime = sample.time;
  }

  issues.push(...validateConvexNib(stroke.captureToolState.nib, `${base}/captureToolState/nib`));
  return issues;
}

function validateRecordingSemantics(recording: StrokeRecording): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const ids = new Set<string>();
  for (const [strokeIndex, stroke] of recording.strokes.entries()) {
    if (ids.has(stroke.id)) {
      issues.push(
        semanticIssue(`/strokes/${strokeIndex}/id`, `duplicate object id ${stroke.id}`),
      );
    }
    ids.add(stroke.id);
    issues.push(...validateStroke(stroke, strokeIndex));
  }

  for (const [derivationIndex, derivation] of (recording.derivations ?? []).entries()) {
    if (ids.has(derivation.id)) {
      issues.push(
        semanticIssue(
          `/derivations/${derivationIndex}/id`,
          `duplicate object id ${derivation.id}`,
        ),
      );
    }
    ids.add(derivation.id);
  }
  return issues;
}

function validateWith<T>(
  value: unknown,
  validator: ValidateFunction<T>,
  semantics: (validValue: T) => ValidationIssue[],
): ValidationResult<T> {
  if (!validator(value)) {
    return {
      ok: false,
      issues: (validator.errors ?? []).map(fromAjvError),
    };
  }
  const issues = semantics(value);
  return issues.length === 0
    ? { ok: true, value, issues: [] }
    : { ok: false, issues };
}

export function validateStrokeRecording(value: unknown): ValidationResult<StrokeRecording> {
  return validateWith(value, getRecordingValidator(), validateRecordingSemantics);
}

export function validateLabCase(value: unknown): ValidationResult<LabCase> {
  return validateWith(value, getLabCaseValidator(), (labCase) =>
    validateRecordingSemantics(labCase.recording),
  );
}

export function validateStrokeDocument(value: unknown): ValidationResult<StrokeDocument> {
  if (typeof value === "object" && value !== null && "kind" in value) {
    const kind = Reflect.get(value, "kind");
    if (kind === "stroke-recording") {
      return validateStrokeRecording(value);
    }
    if (kind === "stroke-lab-case") {
      return validateLabCase(value);
    }
  }
  return {
    ok: false,
    issues: [semanticIssue("/kind", "expected stroke-recording or stroke-lab-case")],
  };
}

export function assertStrokeRecording(value: unknown): StrokeRecording {
  const result = validateStrokeRecording(value);
  if (!result.ok) {
    throw new StrokeValidationError("Stroke recording", result.issues);
  }
  return result.value;
}

export function assertLabCase(value: unknown): LabCase {
  const result = validateLabCase(value);
  if (!result.ok) {
    throw new StrokeValidationError("Lab case", result.issues);
  }
  return result.value;
}

export function assertStrokeDocument(value: unknown): StrokeDocument {
  const result = validateStrokeDocument(value);
  if (!result.ok) {
    throw new StrokeValidationError("Stroke document", result.issues);
  }
  return result.value;
}

export function formatValidationIssues(issues: readonly ValidationIssue[]): string {
  return issues
    .map((issue) => `- ${issue.instancePath || "/"}: ${issue.message}`)
    .join("\n");
}
