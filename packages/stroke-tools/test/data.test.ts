import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

import {
  LAB_CASE_SCHEMA_VERSION,
  RECORDING_SCHEMA_VERSION,
  SchemaMigrationError,
  migrateStrokeRecording,
  parseStrokeDocumentJson,
  serializeCanonicalJson,
  validateLabCase,
  validateStrokeRecording,
} from "../src/data/index.js";
import { discoverExampleFiles } from "../scripts/example-files.js";

const examplesRoot = resolve(import.meta.dirname, "../../../examples");

test("all discovered examples validate", async () => {
  const files = await discoverExampleFiles(examplesRoot);
  assert.ok(files.length >= 8, "expected a useful baseline example set");

  for (const file of files) {
    const text = await readFile(file.absolutePath, "utf8");
    const parsed = JSON.parse(text) as unknown;
    const result =
      file.kind === "recording"
        ? validateStrokeRecording(parsed)
        : validateLabCase(parsed);
    assert.equal(result.ok, true, file.relativePath);
    assert.equal(parseStrokeDocumentJson(text).kind, result.ok ? result.value.kind : "");
  }
});

test("canonical serialization sorts keys and normalizes negative zero", () => {
  assert.equal(
    serializeCanonicalJson({ z: -0, a: { d: 2, c: 1 } }),
    '{\n  "a": {\n    "c": 1,\n    "d": 2\n  },\n  "z": 0\n}\n',
  );
});

test("predicted events are rejected from canonical recordings", async () => {
  const file = resolve(examplesRoot, "recordings/straight-pressure-ramp.stroke.json");
  const recording = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  const strokes = recording.strokes as Array<Record<string, unknown>>;
  const samples = strokes[0]?.samples as Array<Record<string, unknown>>;
  assert.ok(samples[0]);
  samples[0].source = "predicted";
  assert.equal(validateStrokeRecording(recording).ok, false);
});

test("non-monotonic sample sequences fail semantic validation", async () => {
  const file = resolve(examplesRoot, "recordings/straight-pressure-ramp.stroke.json");
  const recording = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  const strokes = recording.strokes as Array<Record<string, unknown>>;
  const samples = strokes[0]?.samples as Array<Record<string, unknown>>;
  assert.ok(samples[1]);
  samples[1].sequence = 0;
  const result = validateStrokeRecording(recording);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.ok(result.issues.some((issue) => issue.keyword === "semantic"));
  }
});

test("migration hooks must reach the declared next version", () => {
  const old = { schemaVersion: "0.0.0", marker: true };
  assert.throws(
    () =>
      migrateStrokeRecording(old, [
        {
          fromVersion: "0.0.0",
          toVersion: RECORDING_SCHEMA_VERSION,
          migrate: () => ({ schemaVersion: "still-wrong" }),
        },
      ]),
    SchemaMigrationError,
  );
});

test("a registered migration reaches and validates the current version", async () => {
  const file = resolve(examplesRoot, "recordings/zero-length-tap.stroke.json");
  const old = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  old.schema = "https://stroke.tools/schemas/recording/0.0.0";
  old.schemaVersion = "0.0.0";

  const migrated = migrateStrokeRecording(old, [
    {
      fromVersion: "0.0.0",
      toVersion: RECORDING_SCHEMA_VERSION,
      migrate: (value) => ({
        ...(value as Record<string, unknown>),
        schema: "https://stroke.tools/schemas/recording/0.1.0",
        schemaVersion: RECORDING_SCHEMA_VERSION,
      }),
    },
  ]);
  assert.equal(migrated.id, "synthetic-zero-length-tap");
});

test("concave polygons are rejected as convex capture nibs", async () => {
  const file = resolve(examplesRoot, "recordings/oriented-convex-nib.stroke.json");
  const recording = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  const strokes = recording.strokes as Array<Record<string, unknown>>;
  const tool = strokes[0]?.captureToolState as Record<string, unknown>;
  const nib = tool.nib as Record<string, unknown>;
  const points = nib.points as Array<Record<string, number>>;
  points[2] = { x: -0.25, y: 0 };
  assert.equal(validateStrokeRecording(recording).ok, false);
});

test("schema versions are explicit prerelease contracts", () => {
  assert.equal(RECORDING_SCHEMA_VERSION, "0.1.0");
  assert.equal(LAB_CASE_SCHEMA_VERSION, "0.1.0");
});
