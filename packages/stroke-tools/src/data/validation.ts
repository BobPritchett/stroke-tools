import Ajv2020, {
  type AnySchemaObject,
  type ErrorObject,
  type ValidateFunction,
} from "ajv/dist/2020.js";

import {
  BUILT_IN_DERIVATION_RESULT_SCHEMAS,
  SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID,
  SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_ID,
} from "./derivation-schemas.js";
import { labCaseSchema, recordingSchema } from "./schemas.js";
import type {
  CaptureNib,
  Derivation,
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

export interface DerivationResultSchema {
  readonly $id: string;
  readonly [key: string]: unknown;
}

export interface StrokeValidationOptions {
  /** Processor-owned result schemas to add to the built-in registry. */
  readonly additionalDerivationResultSchemas?: readonly DerivationResultSchema[];
  /** Preserve opaque future results instead of treating an unknown schema ID as invalid. */
  readonly allowUnknownDerivationResultSchemas?: boolean;
}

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
let builtInDerivationResultAjv: Ajv2020 | undefined;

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

function createDerivationResultAjv(
  additionalSchemas: readonly DerivationResultSchema[] = [],
): Ajv2020 {
  const ajv = new Ajv2020({
    allErrors: true,
    strict: true,
    validateFormats: false,
  });
  for (const schema of BUILT_IN_DERIVATION_RESULT_SCHEMAS) {
    ajv.addSchema(schema);
  }
  for (const schema of additionalSchemas) {
    ajv.addSchema(schema as AnySchemaObject);
  }
  return ajv;
}

function getDerivationResultAjv(options: StrokeValidationOptions): Ajv2020 {
  const additional = options.additionalDerivationResultSchemas ?? [];
  if (additional.length > 0) {
    return createDerivationResultAjv(additional);
  }
  builtInDerivationResultAjv ??= createDerivationResultAjv();
  return builtInDerivationResultAjv;
}

function fromAjvError(error: ErrorObject, instancePrefix = ""): ValidationIssue {
  return {
    instancePath: `${instancePrefix}${error.instancePath}`,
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

function validateStroke(
  stroke: RawStroke,
  strokeIndex: number,
  recordingPath: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const base = `${recordingPath}/strokes/${strokeIndex}`;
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

function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function validateBuiltInResultSemantics(
  recording: StrokeRecording,
  derivation: Derivation,
  derivationPath: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const result = asObject(derivation.result);
  if (result === undefined) {
    return issues;
  }
  const strokesById = new Map(recording.strokes.map((stroke) => [stroke.id, stroke]));

  if (derivation.resultSchema === SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID) {
    const valuesByStroke = asObject(result.valuesByStroke);
    for (const [strokeId, values] of Object.entries(valuesByStroke ?? {})) {
      const stroke = strokesById.get(strokeId);
      if (stroke === undefined) {
        issues.push(
          semanticIssue(
            `${derivationPath}/result/valuesByStroke/${strokeId}`,
            `scalar series refers to unknown stroke ${strokeId}`,
          ),
        );
      } else if (Array.isArray(values) && values.length !== stroke.samples.length) {
        issues.push(
          semanticIssue(
            `${derivationPath}/result/valuesByStroke/${strokeId}`,
            `scalar series has ${values.length} values for ${stroke.samples.length} samples`,
          ),
        );
      }
    }
  }

  if (derivation.resultSchema === SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_ID) {
    const sourceStrokes = derivation.sourceIds.flatMap((id) => {
      const stroke = strokesById.get(id);
      return stroke === undefined ? [] : [stroke];
    });
    const columns = result.columns;
    const rows = result.rows;
    if (sourceStrokes.length !== 1) {
      issues.push(
        semanticIssue(
          `${derivationPath}/sourceIds`,
          "source-channel tables must identify exactly one source stroke",
        ),
      );
    } else if (Array.isArray(rows) && rows.length !== sourceStrokes[0]!.samples.length) {
      issues.push(
        semanticIssue(
          `${derivationPath}/result/rows`,
          `source-channel table has ${rows.length} rows for ${sourceStrokes[0]!.samples.length} samples`,
        ),
      );
    }
    if (Array.isArray(columns) && Array.isArray(rows)) {
      for (const [rowIndex, row] of rows.entries()) {
        if (Array.isArray(row) && row.length !== columns.length) {
          issues.push(
            semanticIssue(
              `${derivationPath}/result/rows/${rowIndex}`,
              `source-channel row has ${row.length} values for ${columns.length} columns`,
            ),
          );
        }
      }
    }
  }

  return issues;
}

function validateDerivationResults(
  recording: StrokeRecording,
  options: StrokeValidationOptions,
  recordingPath: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const ajv = getDerivationResultAjv(options);
  for (const [index, derivation] of (recording.derivations ?? []).entries()) {
    const derivationPath = `${recordingPath}/derivations/${index}`;
    const validator = ajv.getSchema(derivation.resultSchema);
    if (validator === undefined) {
      if (options.allowUnknownDerivationResultSchemas !== true) {
        issues.push(
          semanticIssue(
            `${derivationPath}/resultSchema`,
            `unrecognized derivation result schema ${derivation.resultSchema}`,
          ),
        );
      }
      continue;
    }
    if (!validator(derivation.result)) {
      issues.push(
        ...(validator.errors ?? []).map((error) =>
          fromAjvError(error, `${derivationPath}/result`),
        ),
      );
      continue;
    }
    issues.push(...validateBuiltInResultSemantics(recording, derivation, derivationPath));
  }
  return issues;
}

function validateRecordingSemantics(
  recording: StrokeRecording,
  options: StrokeValidationOptions,
  recordingPath = "",
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (recording.provenance.origin === "public-capture") {
    if (recording.task === undefined) {
      issues.push(semanticIssue(`${recordingPath}/task`, "public capture requires an exact task reference"));
    }
    if (recording.dataUse === undefined) {
      issues.push(semanticIssue(`${recordingPath}/dataUse`, "public capture requires explicit data-use disclosure metadata"));
    }
  }
  const ids = new Set<string>();
  for (const [strokeIndex, stroke] of recording.strokes.entries()) {
    if (ids.has(stroke.id)) {
      issues.push(
        semanticIssue(`${recordingPath}/strokes/${strokeIndex}/id`, `duplicate object id ${stroke.id}`),
      );
    }
    ids.add(stroke.id);
    issues.push(...validateStroke(stroke, strokeIndex, recordingPath));
  }

  for (const [derivationIndex, derivation] of (recording.derivations ?? []).entries()) {
    if (ids.has(derivation.id)) {
      issues.push(
        semanticIssue(
          `${recordingPath}/derivations/${derivationIndex}/id`,
          `duplicate object id ${derivation.id}`,
        ),
      );
    }
    ids.add(derivation.id);
  }
  for (const [derivationIndex, derivation] of (recording.derivations ?? []).entries()) {
    for (const [sourceIndex, sourceId] of derivation.sourceIds.entries()) {
      if (!ids.has(sourceId)) {
        issues.push(
          semanticIssue(
            `${recordingPath}/derivations/${derivationIndex}/sourceIds/${sourceIndex}`,
            `unknown derivation source ${sourceId}`,
          ),
        );
      }
    }
  }
  issues.push(...validateDerivationResults(recording, options, recordingPath));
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
      issues: (validator.errors ?? []).map((error) => fromAjvError(error)),
    };
  }
  const issues = semantics(value);
  return issues.length === 0
    ? { ok: true, value, issues: [] }
    : { ok: false, issues };
}

export function validateStrokeRecording(
  value: unknown,
  options: StrokeValidationOptions = {},
): ValidationResult<StrokeRecording> {
  return validateWith(value, getRecordingValidator(), (recording) =>
    validateRecordingSemantics(recording, options),
  );
}

export function validateLabCase(
  value: unknown,
  options: StrokeValidationOptions = {},
): ValidationResult<LabCase> {
  return validateWith(value, getLabCaseValidator(), (labCase) =>
    validateRecordingSemantics(labCase.recording, options, "/recording"),
  );
}

export function validateStrokeDocument(
  value: unknown,
  options: StrokeValidationOptions = {},
): ValidationResult<StrokeDocument> {
  if (typeof value === "object" && value !== null && "kind" in value) {
    const kind = Reflect.get(value, "kind");
    if (kind === "stroke-recording") {
      return validateStrokeRecording(value, options);
    }
    if (kind === "stroke-lab-case") {
      return validateLabCase(value, options);
    }
  }
  return {
    ok: false,
    issues: [semanticIssue("/kind", "expected stroke-recording or stroke-lab-case")],
  };
}

export function assertStrokeRecording(
  value: unknown,
  options: StrokeValidationOptions = {},
): StrokeRecording {
  const result = validateStrokeRecording(value, options);
  if (!result.ok) {
    throw new StrokeValidationError("Stroke recording", result.issues);
  }
  return result.value;
}

export function assertLabCase(
  value: unknown,
  options: StrokeValidationOptions = {},
): LabCase {
  const result = validateLabCase(value, options);
  if (!result.ok) {
    throw new StrokeValidationError("Lab case", result.issues);
  }
  return result.value;
}

export function assertStrokeDocument(
  value: unknown,
  options: StrokeValidationOptions = {},
): StrokeDocument {
  const result = validateStrokeDocument(value, options);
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
