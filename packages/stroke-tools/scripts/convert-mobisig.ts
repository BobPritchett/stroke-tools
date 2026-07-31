import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {
  RECORDING_SCHEMA_ID,
  RECORDING_SCHEMA_VERSION,
  SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID,
  SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_ID,
  serializeStrokeRecording,
  type JsonObject,
  type StrokeRecording,
} from "../src/data/index.js";

export const MOBISIG_COLUMNS = [
  "x",
  "y",
  "timestamp",
  "pressure",
  "fingerarea",
  "velocityx",
  "velocityy",
  "accelx",
  "accely",
  "accelz",
  "gyrox",
  "gyroy",
  "gyroz",
] as const;

export type MobisigColumn = (typeof MOBISIG_COLUMNS)[number];
export type MobisigRow = Readonly<Record<MobisigColumn, number>>;

function parseNumber(value: string | undefined, line: number, column: string): number {
  const parsed = Number(value);
  if (value === undefined || value.trim() === "" || !Number.isFinite(parsed)) {
    throw new SyntaxError(`MOBISIG line ${line}, ${column}: expected a finite number.`);
  }
  return parsed;
}

export function parseMobisigCsv(text: string): readonly MobisigRow[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim() !== "");
  const header = lines.shift()?.split(",").map((value) => value.trim().toLowerCase());
  if (header === undefined || header.length !== MOBISIG_COLUMNS.length ||
      header.some((column, index) => column !== MOBISIG_COLUMNS[index])) {
    throw new SyntaxError(`MOBISIG header must be: ${MOBISIG_COLUMNS.join(",")}`);
  }

  const rows = lines.map((line, rowIndex) => {
    const values = line.split(",");
    if (values.length !== MOBISIG_COLUMNS.length) {
      throw new SyntaxError(
        `MOBISIG line ${rowIndex + 2}: expected ${MOBISIG_COLUMNS.length} columns, received ${values.length}.`,
      );
    }
    return Object.fromEntries(
      MOBISIG_COLUMNS.map((column, columnIndex) => [
        column,
        parseNumber(values[columnIndex], rowIndex + 2, column),
      ]),
    ) as unknown as MobisigRow;
  });

  if (rows.length === 0) {
    throw new SyntaxError("MOBISIG CSV must contain at least one sample row.");
  }
  for (let index = 1; index < rows.length; index += 1) {
    if (rows[index]!.timestamp < rows[index - 1]!.timestamp) {
      throw new SyntaxError(`MOBISIG line ${index + 2}: timestamps must be monotonic.`);
    }
  }
  return rows;
}

export function convertMobisigCsv(text: string, checksum: string): StrokeRecording {
  const rows = parseMobisigCsv(text);
  const firstTimestamp = rows[0]!.timestamp;
  const id = `mobisig-local-${checksum.slice(0, 12)}`;
  const channelRows = rows.map((row) => MOBISIG_COLUMNS.map((column) => row[column]));
  const normalizedPressure = rows.map((row) => Math.min(1, Math.max(0, row.pressure)));
  const importOptions: JsonObject = {
    coordinateMapping: "source x/y copied to client coordinates",
    phaseInference: "first sample down, last sample up, intervening samples move",
    pointerPressureMapping: "raw field omitted; versioned normalized signal emitted separately",
    sourceChannels: "preserved verbatim in derivation result",
  };

  return {
    schema: RECORDING_SCHEMA_ID,
    schemaVersion: RECORDING_SCHEMA_VERSION,
    kind: "stroke-recording",
    id,
    application: { id: "mobisig.android", version: "2016" },
    timing: {
      clock: "source-relative",
      unit: "milliseconds",
      origin: "recording-start",
    },
    surface: {
      logicalWidth: Math.max(1, Math.ceil(Math.max(...rows.map((row) => row.x)))),
      logicalHeight: Math.max(1, Math.ceil(Math.max(...rows.map((row) => row.y)))),
    },
    environment: {
      pointerEvents: false,
      coalescedEvents: false,
      predictedEvents: false,
      pointerRawUpdate: false,
      pointerTypes: ["touch"],
      platformClass: "Android 6.0",
    },
    preview: {
      rendererId: "mobisig.capture-preview",
      rendererVersion: "unknown",
      quality: "capture",
      options: { behavior: "not documented by source dataset" },
    },
    provenance: {
      origin: "converted-third-party",
      generator: { id: "stroke-tools.import.mobisig", version: "0.1.0" },
      source: {
        description: "MOBISIG on-line signature database; local-only conversion with source identity omitted",
        checksum: `sha256:${checksum}`,
      },
    },
    strokes: [
      {
        id: "stroke-1",
        captureToolState: {
          toolId: "finger",
          colorSelection: { kind: "default" },
          nominalWidth: 1,
          opacity: 1,
          blendMode: "source-over",
          nib: { kind: "round" },
          settings: { captureToolState: "not provided by MOBISIG" },
        },
        endReason: rows.length === 1 ? "lost-pointer-capture" : "up",
        samples: rows.map((row, index) => ({
          sequence: index,
          time: row.timestamp - firstTimestamp,
          phase: index === 0 ? "down" : index === rows.length - 1 ? "up" : "move",
          source: "dispatched",
          clientX: row.x,
          clientY: row.y,
          buttons: rows.length === 1 ? 1 : index === rows.length - 1 ? 0 : 1,
          pointerType: "touch",
          isPrimary: true,
        })),
      },
    ],
    derivations: [
      {
        id: "mobisig-source-channels",
        sourceIds: ["stroke-1"],
        processorId: "import.mobisig.csv",
        processorVersion: "0.1.0",
        options: importOptions,
        resultSchema: SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_ID,
        result: {
          columns: MOBISIG_COLUMNS,
          rows: channelRows,
          warnings: [
            "MOBISIG pressure is retained here and intentionally omitted from RawPointerSample.pressure.",
            "Finger area, velocity, accelerometer, and gyroscope channels have no raw Pointer Events contract fields.",
            "Pointer phases and button state are inferred because the CSV does not encode contact boundaries.",
          ],
        },
      },
      {
        id: "mobisig-normalized-pressure",
        sourceIds: ["stroke-1", "mobisig-source-channels"],
        processorId: "signals.pressure.normalize-mobisig",
        processorVersion: "0.1.0",
        options: {
          mapping: "clamp",
          inputNominalRange: [0, 1],
          outputRange: [0, 1],
          sourceChannel: "pressure",
          sourceDerivationId: "mobisig-source-channels",
        },
        resultSchema: SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID,
        result: {
          valuesByStroke: {
            "stroke-1": normalizedPressure,
          },
        },
      },
    ],
  };
}

async function main(): Promise<void> {
  const inputs = process.argv.slice(2);
  if (inputs.length === 0) {
    throw new Error("Usage: pnpm mobisig:convert <signature.csv> [more-signatures.csv ...]");
  }
  const outputDirectory = resolve(import.meta.dirname, "../../../examples/local");
  await mkdir(outputDirectory, { recursive: true });

  for (const input of inputs) {
    const source = await readFile(resolve(input));
    const checksum = createHash("sha256").update(source).digest("hex");
    const recording = convertMobisigCsv(source.toString("utf8"), checksum);
    const output = resolve(outputDirectory, `${recording.id}.stroke.json`);
    await writeFile(output, serializeStrokeRecording(recording), "utf8");
    console.log(`Converted ${basename(input)} -> ${output}`);
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  await main();
}
