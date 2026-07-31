import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

import {
  LAB_CASE_SCHEMA_VERSION,
  RECORDING_SCHEMA_ID,
  RECORDING_SCHEMA_VERSION,
  SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID,
  SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_ID,
  SchemaMigrationError,
  migrateStrokeRecording,
  parseStrokeDocumentJson,
  serializeCanonicalJson,
  validateLabCase,
  validateStrokeRecording,
} from "../src/data/index.js";
import { discoverExampleFiles } from "../scripts/example-files.js";
import { convertMobisigCsv, parseMobisigCsv } from "../scripts/convert-mobisig.js";
import {
  convertDrawing,
  parseDrawingDataset,
  selectRepresentativeDrawings,
} from "../scripts/convert-tracing-freehand.js";

const examplesRoot = resolve(import.meta.dirname, "../../../examples");

test("public task capture requires exact task and data-use metadata", async () => {
  const file = resolve(examplesRoot, "recordings/straight-pressure-ramp.stroke.json");
  const recording = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  recording.provenance = { origin: "public-capture" };
  delete recording.task;
  delete recording.dataUse;
  const missing = validateStrokeRecording(recording);
  if (missing.ok) assert.fail("public capture without task/data-use metadata must fail");
  assert.ok(missing.issues.some((issue) => issue.instancePath === "/task"));
  assert.ok(missing.issues.some((issue) => issue.instancePath === "/dataUse"));

  recording.task = { id: "pressure-ramp-straight", revision: 2, contentHash: "sha256:fixture" };
  recording.dataUse = {
    collectionMode: "task",
    disclosureVersion: "1.0.0",
    trainingAllowed: true,
    testingAllowed: true,
    personalInformation: "prohibited",
    playgroundExcluded: true,
  };
  assert.equal(validateStrokeRecording(recording).ok, true);
});

test("all discovered examples validate", async () => {
  const files = (await discoverExampleFiles(examplesRoot)).filter(
    (file) => !file.relativePath.startsWith("local/"),
  );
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

test("MOBISIG conversion preserves source channels without inventing Pointer Events pressure", () => {
  const csv = [
    "x,y,timestamp,pressure,fingerarea,velocityx,velocityy,accelx,accely,accelz,gyrox,gyroy,gyroz",
    "10,20,9000,1.075,0.1,0,0,0.2,0.3,0.4,0.01,0.02,0.03",
    "14,26,9017,0.75,0.2,12,18,0.2,0.3,0.4,0.01,0.02,0.03",
  ].join("\n");
  const rows = parseMobisigCsv(csv);
  assert.equal(rows[0]?.pressure, 1.075);

  const recording = convertMobisigCsv(csv, "0123456789abcdef");
  assert.equal(recording.id, "mobisig-local-0123456789ab");
  assert.equal(recording.strokes[0]?.samples[0]?.time, 0);
  assert.equal(recording.strokes[0]?.samples[1]?.time, 17);
  assert.equal(recording.strokes[0]?.samples[0]?.pressure, undefined);
  assert.equal(recording.derivations?.[0]?.processorId, "import.mobisig.csv");
  assert.equal(
    recording.derivations?.[0]?.resultSchema,
    SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_ID,
  );
  const normalized = recording.derivations?.find(
    (derivation) => derivation.processorId === "signals.pressure.normalize-mobisig",
  );
  assert.deepEqual(normalized?.result, {
    valuesByStroke: { "stroke-1": [1, 0.75] },
  });
  assert.equal(normalized?.resultSchema, SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID);
  assert.equal(validateStrokeRecording(recording).ok, true);
});

test("Tracing Versus Freehand conversion aligns paths, pressure, and relative time", () => {
  const dataset = parseDrawingDataset(JSON.stringify({
    "prompt_a.png": {
      p1: [{ path: "1000,10,20,1017,12,24", pressure: "0.1,0.4", color: "#336699", width: 3, opacity: 0.75 }],
    },
    "prompt_b.png": {
      p2: [{ path: "2000,30,40", pressure: "0.2", color: "#000000", width: 5, opacity: 1 }],
    },
  }));
  const selections = selectRepresentativeDrawings(dataset, 2);
  assert.equal(selections.length, 2);
  const multiPoint = selections.find((selection) => selection.strokes[0]!.path.includes("1017"));
  assert.ok(multiPoint);
  const recording = convertDrawing(multiPoint, "abcdef0123456789");
  assert.equal(recording.surface.logicalWidth, 800);
  assert.equal(recording.strokes[0]?.samples[0]?.time, 0);
  assert.equal(recording.strokes[0]?.samples[1]?.time, 17);
  assert.equal(recording.strokes[0]?.samples[1]?.pressure, 0.4);
  assert.equal(recording.strokes[0]?.captureToolState.nominalWidth, 3);
  assert.equal(recording.provenance.source?.license, "CC BY-NC-SA 4.0; academic research use only");
  assert.equal(validateStrokeRecording(recording).ok, true);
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
        schema: RECORDING_SCHEMA_ID,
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
  assert.equal(RECORDING_SCHEMA_VERSION, "0.2.0");
  assert.equal(LAB_CASE_SCHEMA_VERSION, "0.2.0");
});

test("recordings require explicit timing provenance", async () => {
  const file = resolve(examplesRoot, "recordings/straight-pressure-ramp.stroke.json");
  const recording = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  delete recording.timing;
  assert.equal(validateStrokeRecording(recording).ok, false);
});

test("known derivation result schemas validate shape and sample alignment", () => {
  const recording = convertMobisigCsv([
    "x,y,timestamp,pressure,fingerarea,velocityx,velocityy,accelx,accely,accelz,gyrox,gyroy,gyroz",
    "10,20,9000,1,0.1,0,0,0,0,0,0,0,0",
    "14,26,9017,0.5,0.2,0,0,0,0,0,0,0,0",
  ].join("\n"), "0123456789abcdef");
  const mutated = structuredClone(recording) as unknown as Record<string, unknown>;
  const derivations = mutated.derivations as Array<Record<string, unknown>>;
  const result = derivations[1]!.result as Record<string, unknown>;
  result.valuesByStroke = { "stroke-1": [1] };

  const validation = validateStrokeRecording(mutated);
  assert.equal(validation.ok, false);
  if (!validation.ok) {
    assert.ok(validation.issues.some((issue) =>
      issue.message.includes("1 values for 2 samples"),
    ));
  }
});

test("unknown derivation schemas are strict by default and preservable explicitly", () => {
  const recording = convertMobisigCsv(
    "x,y,timestamp,pressure,fingerarea,velocityx,velocityy,accelx,accely,accelz,gyrox,gyroy,gyroz\n10,20,9000,1,0.1,0,0,0,0,0,0,0,0\n14,26,9017,0.5,0.2,0,0,0,0,0,0,0,0",
    "0123456789abcdef",
  );
  const mutated = structuredClone(recording) as unknown as Record<string, unknown>;
  const derivations = mutated.derivations as Array<Record<string, unknown>>;
  derivations[0]!.resultSchema = "https://example.test/schemas/future-result/1.0.0";

  assert.equal(validateStrokeRecording(mutated).ok, false);
  assert.equal(
    validateStrokeRecording(mutated, { allowUnknownDerivationResultSchemas: true }).ok,
    true,
  );
  derivations[0]!.result = { marker: true };
  assert.equal(
    validateStrokeRecording(mutated, {
      additionalDerivationResultSchemas: [{
        $id: "https://example.test/schemas/future-result/1.0.0",
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        additionalProperties: false,
        required: ["marker"],
        properties: { marker: { const: true } },
      }],
    }).ok,
    true,
  );
});
