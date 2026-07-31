import type { JsonValue, LabCase, StrokeDocument, StrokeRecording } from "./types.js";
import {
  assertLabCase,
  assertStrokeDocument,
  assertStrokeRecording,
} from "./validation.js";
import type { StrokeValidationOptions } from "./validation.js";

export class JsonSerializationError extends TypeError {
  readonly path: string;

  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = "JsonSerializationError";
    this.path = path;
  }
}

function canonicalize(
  value: unknown,
  path: string,
  ancestors: Set<object>,
): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new JsonSerializationError(path, "numbers must be finite");
    }
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value !== "object") {
    throw new JsonSerializationError(path, `cannot serialize ${typeof value}`);
  }
  if (ancestors.has(value)) {
    throw new JsonSerializationError(path, "cannot serialize a cyclic value");
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const result: JsonValue[] = [];
      for (let index = 0; index < value.length; index += 1) {
        if (!(index in value)) {
          throw new JsonSerializationError(`${path}/${index}`, "sparse arrays are not allowed");
        }
        result.push(canonicalize(value[index], `${path}/${index}`, ancestors));
      }
      return result;
    }

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new JsonSerializationError(path, "only plain JSON objects are allowed");
    }

    const result: Record<string, JsonValue> = {};
    for (const key of Object.keys(value).sort()) {
      result[key] = canonicalize(
        Reflect.get(value, key),
        `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`,
        ancestors,
      );
    }
    return result;
  } finally {
    ancestors.delete(value);
  }
}

export function toCanonicalJsonValue(value: unknown): JsonValue {
  return canonicalize(value, "$", new Set());
}

export function serializeCanonicalJson(value: unknown, space = 2): string {
  return `${JSON.stringify(toCanonicalJsonValue(value), null, space)}\n`;
}

export function serializeStrokeRecording(
  recording: StrokeRecording,
  space = 2,
  validationOptions: StrokeValidationOptions = {},
): string {
  return serializeCanonicalJson(assertStrokeRecording(recording, validationOptions), space);
}

export function serializeLabCase(
  labCase: LabCase,
  space = 2,
  validationOptions: StrokeValidationOptions = {},
): string {
  return serializeCanonicalJson(assertLabCase(labCase, validationOptions), space);
}

function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new SyntaxError(`${label} is not valid JSON: ${detail}`);
  }
}

export function parseStrokeRecordingJson(
  text: string,
  validationOptions: StrokeValidationOptions = {},
): StrokeRecording {
  return assertStrokeRecording(parseJson(text, "Stroke recording"), validationOptions);
}

export function parseLabCaseJson(
  text: string,
  validationOptions: StrokeValidationOptions = {},
): LabCase {
  return assertLabCase(parseJson(text, "Lab case"), validationOptions);
}

export function parseStrokeDocumentJson(
  text: string,
  validationOptions: StrokeValidationOptions = {},
): StrokeDocument {
  return assertStrokeDocument(parseJson(text, "Stroke document"), validationOptions);
}
