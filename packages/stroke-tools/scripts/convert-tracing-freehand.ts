import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {
  RECORDING_SCHEMA_ID,
  RECORDING_SCHEMA_VERSION,
  SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID,
  serializeStrokeRecording,
  type JsonObject,
  type RawStroke,
  type SrgbaColor,
  type StrokeRecording,
} from "../src/data/index.js";

interface SourceStroke {
  readonly path: string;
  readonly pressure: string;
  readonly color: string;
  readonly width: number;
  readonly opacity: number;
}

type SourceDataset = Readonly<Record<string, Readonly<Record<string, readonly SourceStroke[]>>>>;

export interface DrawingSelection {
  readonly prompt: string;
  readonly participant: string;
  readonly strokes: readonly SourceStroke[];
  readonly pointCount: number;
}

interface ParsedPoint {
  readonly timestamp: number;
  readonly x: number;
  readonly y: number;
  readonly pressure: number;
}

function finite(value: string | number, label: string): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) throw new SyntaxError(`${label} must be a finite number.`);
  return parsed;
}

function parseStroke(stroke: SourceStroke, label: string): readonly ParsedPoint[] {
  const path = stroke.path.split(",").map((value) => finite(value, `${label} path`));
  const pressure = stroke.pressure.split(",").map((value) => finite(value, `${label} pressure`));
  if (path.length === 0 || path.length % 3 !== 0) {
    throw new SyntaxError(`${label} path must contain timestamp, x, y triples.`);
  }
  if (pressure.length !== path.length / 3) {
    throw new SyntaxError(`${label} has ${path.length / 3} points but ${pressure.length} pressure values.`);
  }
  return pressure.map((value, index) => {
    if (value < 0 || value > 1) throw new RangeError(`${label} pressure ${index} is outside [0, 1].`);
    return {
      timestamp: path[index * 3]!,
      x: path[index * 3 + 1]!,
      y: path[index * 3 + 2]!,
      pressure: value,
    };
  });
}

function assertStroke(value: unknown, label: string): asserts value is SourceStroke {
  if (typeof value !== "object" || value === null ||
      typeof Reflect.get(value, "path") !== "string" ||
      typeof Reflect.get(value, "pressure") !== "string" ||
      typeof Reflect.get(value, "color") !== "string" ||
      typeof Reflect.get(value, "width") !== "number" ||
      typeof Reflect.get(value, "opacity") !== "number") {
    throw new SyntaxError(`${label} is not a tracing-vs-freehand stroke.`);
  }
}

export function parseDrawingDataset(text: string): SourceDataset {
  const parsed = JSON.parse(text) as unknown;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new SyntaxError("Drawing dataset must be an object keyed by prompt filename.");
  }
  for (const [prompt, participants] of Object.entries(parsed)) {
    if (typeof participants !== "object" || participants === null || Array.isArray(participants)) {
      throw new SyntaxError(`${prompt} must contain participant drawings.`);
    }
    for (const [participant, strokes] of Object.entries(participants)) {
      if (!Array.isArray(strokes) || strokes.length === 0) {
        throw new SyntaxError(`${prompt}/${participant} must contain strokes.`);
      }
      strokes.forEach((stroke, index) => assertStroke(stroke, `${prompt}/${participant}/${index}`));
    }
  }
  return parsed as SourceDataset;
}

function countPoints(strokes: readonly SourceStroke[]): number {
  return strokes.reduce((count, stroke) => count + stroke.path.split(",").length / 3, 0);
}

export function selectRepresentativeDrawings(
  dataset: SourceDataset,
  count = 5,
): readonly DrawingSelection[] {
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError("Selection count must be a positive integer.");
  const drawings = Object.entries(dataset).flatMap(([prompt, participants]) =>
    Object.entries(participants).map(([participant, strokes]) => ({
      prompt,
      participant,
      strokes,
      pointCount: countPoints(strokes),
    })),
  ).sort((a, b) => a.pointCount - b.pointCount || a.prompt.localeCompare(b.prompt) || a.participant.localeCompare(b.participant));
  if (drawings.length === 0) throw new Error("Drawing dataset is empty.");

  const targetCount = Math.min(count, drawings.length);
  const selected: DrawingSelection[] = [];
  const usedPrompts = new Set<string>();
  for (let index = 0; index < targetCount; index += 1) {
    const fraction = (index + 1) / (targetCount + 1);
    const target = Math.round(fraction * (drawings.length - 1));
    const candidates = drawings
      .map((drawing, drawingIndex) => ({ drawing, distance: Math.abs(drawingIndex - target) }))
      .sort((a, b) => a.distance - b.distance || a.drawing.prompt.localeCompare(b.drawing.prompt));
    const choice = candidates.find(({ drawing }) => !usedPrompts.has(drawing.prompt) && !selected.includes(drawing))
      ?? candidates.find(({ drawing }) => !selected.includes(drawing));
    if (choice) {
      selected.push(choice.drawing);
      usedPrompts.add(choice.drawing.prompt);
    }
  }
  return selected;
}

function parseColor(value: string): SrgbaColor {
  const match = /^#([0-9a-f]{6})$/i.exec(value);
  if (!match) throw new SyntaxError(`Unsupported drawing color ${value}.`);
  const hex = match[1]!;
  return {
    colorSpace: "srgb",
    components: [
      Number.parseInt(hex.slice(0, 2), 16) / 255,
      Number.parseInt(hex.slice(2, 4), 16) / 255,
      Number.parseInt(hex.slice(4, 6), 16) / 255,
    ],
    alpha: 1,
  };
}

function promptSlug(prompt: string): string {
  return prompt
    .replace(/\.(png|jpg|jpeg)$/i, "")
    .replace(/^(DIY_Gantry|REN_(Rendered|Artec3D|SketchFab))_/, "")
    .replace(/_(RGB|RGBND)$/i, "")
    .replace(/_\d+$/, "")
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
}

function selectionHash(selection: DrawingSelection): string {
  return createHash("sha256").update(`${selection.prompt}\0${selection.participant}`).digest("hex");
}

export function convertDrawing(
  selection: DrawingSelection,
  sourceChecksum: string,
): StrokeRecording {
  const parsedStrokes = selection.strokes.map((stroke, index) => parseStroke(stroke, `stroke ${index}`));
  const timestamps = parsedStrokes.flatMap((points) => points.map((point) => point.timestamp));
  const recordingStart = Math.min(...timestamps);
  const selectorHash = selectionHash(selection);
  const slug = promptSlug(selection.prompt) || "drawing";
  const recordingId = `tracing-freehand-${slug}-${selectorHash.slice(0, 8)}`;
  const rawStrokes: RawStroke[] = parsedStrokes.map((points, strokeIndex) => {
    const source = selection.strokes[strokeIndex]!;
    return {
      id: `stroke-${strokeIndex + 1}`,
      captureToolState: {
        toolId: "stylus",
        colorSelection: {
          kind: "explicit",
          paletteId: `hex-${source.color.slice(1).toLowerCase()}`,
          color: parseColor(source.color),
        },
        nominalWidth: finite(source.width, `stroke ${strokeIndex} width`),
        opacity: finite(source.opacity, `stroke ${strokeIndex} opacity`),
        blendMode: "source-over",
        nib: { kind: "round" },
      },
      endReason: points.length === 1 ? "lost-pointer-capture" : "up",
      samples: points.map((point, pointIndex) => ({
        sequence: pointIndex,
        time: point.timestamp - recordingStart,
        phase: pointIndex === 0 ? "down" : pointIndex === points.length - 1 ? "up" : "move",
        source: "dispatched",
        clientX: point.x,
        clientY: point.y,
        pressure: point.pressure,
        buttons: pointIndex === points.length - 1 && points.length > 1 ? 0 : 1,
        pointerType: "pen",
        isPrimary: true,
      })),
    };
  });
  const importOptions: JsonObject = {
    participantIdentity: "omitted",
    phaseInference: "first point down, last point up; singleton strokes end by lost pointer capture",
    selectionKeyHash: `sha256:${selectorHash}`,
    selectionStrategy: "complexity-stratified",
    sourcePrompt: selection.prompt,
  };

  return {
    schema: RECORDING_SCHEMA_ID,
    schemaVersion: RECORDING_SCHEMA_VERSION,
    kind: "stroke-recording",
    id: recordingId,
    createdAt: new Date(recordingStart).toISOString(),
    application: { id: "tracing-vs-freehand.collector", version: "SIGGRAPH-2021" },
    timing: {
      clock: "source-relative",
      unit: "milliseconds",
      origin: "recording-start",
    },
    task: {
      id: `freehand.${slug}`,
      revision: 1,
      contentHash: `sha256:${createHash("sha256").update(selection.prompt).digest("hex")}`,
    },
    surface: { logicalWidth: 800, logicalHeight: 800 },
    environment: {
      pointerEvents: false,
      coalescedEvents: false,
      predictedEvents: false,
      pointerRawUpdate: false,
      pointerTypes: ["pen"],
      platformClass: "source dataset did not specify",
    },
    preview: {
      rendererId: "tracing-vs-freehand.collector-preview",
      rendererVersion: "unknown",
      quality: "capture",
      options: { behavior: "not documented by source dataset" },
    },
    provenance: {
      origin: "converted-third-party",
      generator: { id: "stroke-tools.import.tracing-vs-freehand", version: "0.1.0" },
      source: {
        description: `Tracing Versus Freehand drawing for prompt ${selection.prompt}; participant identity omitted`,
        checksum: `sha256:${sourceChecksum}`,
        license: "CC BY-NC-SA 4.0; academic research use only",
      },
    },
    strokes: rawStrokes,
    derivations: [
      {
        id: "source-timestamps",
        sourceIds: rawStrokes.map((stroke) => stroke.id),
        processorId: "import.tracing-vs-freehand",
        processorVersion: "0.1.0",
        options: importOptions,
        resultSchema: SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID,
        result: {
          valuesByStroke: Object.fromEntries(
            rawStrokes.map((stroke, index) => [
              stroke.id,
              parsedStrokes[index]!.map((point) => point.timestamp),
            ]),
          ),
        },
      },
    ],
  };
}

async function main(): Promise<void> {
  const input = process.argv[2];
  const requestedCount = process.argv[3] === undefined ? 5 : Number(process.argv[3]);
  if (!input) throw new Error("Usage: pnpm tracing-freehand:convert <drawings.json> [count]");
  const source = await readFile(resolve(input));
  const checksum = createHash("sha256").update(source).digest("hex");
  const dataset = parseDrawingDataset(source.toString("utf8"));
  const selections = selectRepresentativeDrawings(dataset, requestedCount);
  const outputDirectory = resolve(import.meta.dirname, "../../../examples/local");
  await mkdir(outputDirectory, { recursive: true });

  for (const selection of selections) {
    const recording = convertDrawing(selection, checksum);
    const output = resolve(outputDirectory, `${recording.id}.stroke.json`);
    await writeFile(output, serializeStrokeRecording(recording), "utf8");
    console.log(`Selected ${selection.pointCount} points -> ${basename(output)}`);
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  await main();
}
