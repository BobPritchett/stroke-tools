import type { JsonObject, LabCase, Point, SrgbaColor } from "../../data/types.js";
import { adaptContoursToCanvas } from "../profile/canvas.js";
import { adaptContoursToSvg } from "../profile/svg.js";
import { createXbscDiffusionColorModel, renderXbscDiffusionField } from "./diffusion.js";
import { adaptXbscDiffusionToRgba } from "./diffusion-raster.js";
import { adaptXbscDiffusionToSvg } from "./diffusion-svg.js";
import { createXbscGeometryModel } from "./model.js";
import { renderXbscGeometry } from "./renderer.js";
import type {
  XbscCapFunction,
  XbscControlPoint,
  XbscDiffusionFieldOptions,
  XbscDiffusionPipelineResult,
  XbscGeometryPipelineResult,
  XbscGeometryRenderOptions,
  XbscPipelineResult,
  XbscSideColorControl,
} from "./types.js";

export const XBSC_GEOMETRY_PIPELINE_ID = "pipeline.xbsc.geometry" as const;
export const XBSC_GEOMETRY_PIPELINE_VERSION = "0.1.0" as const;
export const XBSC_DIFFUSION_PIPELINE_ID = "pipeline.xbsc.diffusion-color" as const;
export const XBSC_DIFFUSION_PIPELINE_VERSION = "0.1.0" as const;

function object(value: unknown, name: string): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${name} must be an object`);
  return value as JsonObject;
}

function finite(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError(`${name} must be finite`);
  return value;
}

function point(value: unknown, name: string): Point {
  const item = object(value, name);
  return { x: finite(item.x, `${name}.x`), y: finite(item.y, `${name}.y`) };
}

function parseControls(value: unknown): XbscControlPoint[] {
  if (!Array.isArray(value)) throw new TypeError("XBSC model options.controlPoints must be an array");
  return value.map((entry, index) => {
    const item = object(entry, `controlPoints[${index}]`);
    return {
      position: point(item.position, `controlPoints[${index}].position`),
      leftRadius: finite(item.leftRadius, `controlPoints[${index}].leftRadius`),
      rightRadius: finite(item.rightRadius, `controlPoints[${index}].rightRadius`),
    };
  });
}

function parseCap(value: unknown, name: string): XbscCapFunction | undefined {
  if (value === undefined) return undefined;
  const item = object(value, name);
  if (item.kind === "flat" || item.kind === "circular") return { kind: item.kind };
  if (item.kind === "pointed") return { kind: "pointed", length: finite(item.length, `${name}.length`) };
  if (item.kind === "general") {
    if (!Array.isArray(item.controls)) throw new TypeError(`${name}.controls must be an array`);
    return {
      kind: "general",
      degree: finite(item.degree, `${name}.degree`),
      controls: item.controls.map((entry, index) => {
        const control = object(entry, `${name}.controls[${index}]`);
        return { outward: finite(control.outward, `${name}.controls[${index}].outward`), side: finite(control.side, `${name}.controls[${index}].side`) };
      }),
    };
  }
  throw new TypeError(`${name}.kind is unsupported`);
}

function numberOption(options: JsonObject, key: string): number | undefined {
  return typeof options[key] === "number" ? options[key] : undefined;
}

function parseColor(value: unknown, name: string): SrgbaColor {
  const item = object(value, name);
  if (item.colorSpace !== "srgb" || !Array.isArray(item.components) || item.components.length !== 3) {
    throw new TypeError(`${name} must be an sRGB color`);
  }
  return {
    colorSpace: "srgb",
    components: [finite(item.components[0], `${name}.components[0]`), finite(item.components[1], `${name}.components[1]`), finite(item.components[2], `${name}.components[2]`)],
    alpha: finite(item.alpha, `${name}.alpha`),
  };
}

function parseSideColors(value: unknown): XbscSideColorControl[] {
  if (!Array.isArray(value)) throw new TypeError("XBSC diffusion model options.sideColors must be an array");
  return value.map((entry, index) => {
    const item = object(entry, `sideColors[${index}]`);
    return { left: parseColor(item.left, `sideColors[${index}].left`), right: parseColor(item.right, `sideColors[${index}].right`) };
  });
}

function buildGeometryArtifacts(labCase: LabCase) {
  const modelOptions = labCase.pipeline.model.options;
  const startCap = parseCap(modelOptions.startCap, "startCap");
  const endCap = parseCap(modelOptions.endCap, "endCap");
  const model = createXbscGeometryModel(parseControls(modelOptions.controlPoints), {
    id: `${labCase.id}:xbsc-model`,
    degree: numberOption(modelOptions, "degree") ?? 3,
    ...(startCap ? { startCap } : {}),
    ...(endCap ? { endCap } : {}),
    sourceIds: [labCase.id, labCase.recording.id],
  });
  const rendererOptions = labCase.pipeline.renderer.options;
  const numericKeys = ["tolerance", "maxDepth", "baseSamples", "maxSamples", "capSegments", "admissibilityMargin"] as const;
  const numerical = Object.fromEntries(numericKeys.flatMap((key) => {
    const value = numberOption(rendererOptions, key);
    return value === undefined ? [] : [[key, value]];
  })) as Partial<XbscGeometryRenderOptions>;
  const contours = renderXbscGeometry(model, {
    ...numerical,
    ...(rendererOptions.fillRule === "evenodd" ? { fillRule: "evenodd" as const } : {}),
  });
  const svg = adaptContoursToSvg(contours, {
    width: labCase.recording.surface.logicalWidth,
    height: labCase.recording.surface.logicalHeight,
    precision: 6,
    fill: typeof rendererOptions.fill === "string" ? rendererOptions.fill : "#6b4cc2",
  });
  return { model, contours, svg, canvas: adaptContoursToCanvas(contours) };
}

export function runXbscGeometryPipeline(labCase: LabCase): XbscGeometryPipelineResult {
  if (labCase.pipeline.model.kind !== "xbsc-geometry") throw new Error(`XBSC geometry pipeline does not support model kind ${labCase.pipeline.model.kind}`);
  if (labCase.pipeline.renderer.id !== "render.xbsc.geometry" || labCase.pipeline.renderer.version !== "0.1.0") {
    throw new Error("The XBSC geometry pipeline requires render.xbsc.geometry v0.1.0");
  }
  const { model, contours, svg, canvas } = buildGeometryArtifacts(labCase);
  return {
    kind: "xbsc-geometry-pipeline", capability: "xbsc.geometry.v1",
    id: `${labCase.id}:xbsc-geometry-pipeline:${XBSC_GEOMETRY_PIPELINE_VERSION}`,
    model, contours, svg, canvas,
    provenance: {
      processorId: XBSC_GEOMETRY_PIPELINE_ID,
      processorVersion: XBSC_GEOMETRY_PIPELINE_VERSION,
      options: { caseId: labCase.id, capability: "xbsc.geometry.v1" },
      sourceIds: [labCase.id, labCase.recording.id, model.id, contours.id, svg.id, canvas.id],
    },
  };
}

export function runXbscDiffusionPipeline(labCase: LabCase): XbscDiffusionPipelineResult {
  if (labCase.pipeline.model.kind !== "xbsc-diffusion") throw new Error(`XBSC diffusion pipeline does not support model kind ${labCase.pipeline.model.kind}`);
  if (labCase.pipeline.renderer.id !== "render.xbsc.diffusion-grid" || labCase.pipeline.renderer.version !== "0.1.0") {
    throw new Error("The XBSC diffusion pipeline requires render.xbsc.diffusion-grid v0.1.0");
  }
  const { model, contours, svg, canvas } = buildGeometryArtifacts(labCase);
  const modelOptions = labCase.pipeline.model.options;
  const transition = modelOptions.transition === "radial" ? "radial" : "linear";
  const colorModel = createXbscDiffusionColorModel(model, parseSideColors(modelOptions.sideColors), {
    id: `${labCase.id}:xbsc-colors`, transition, sourceIds: [labCase.id, labCase.recording.id],
  });
  const rendererOptions = labCase.pipeline.renderer.options;
  const diffusionNumericKeys = ["cellSize", "boundaryBandCells", "maxIterations", "convergenceTolerance", "relaxation"] as const;
  const diffusionOptions = Object.fromEntries(diffusionNumericKeys.flatMap((key) => {
    const value = numberOption(rendererOptions, key);
    return value === undefined ? [] : [[key, value]];
  })) as Partial<XbscDiffusionFieldOptions>;
  const diffusion = renderXbscDiffusionField(model, contours, colorModel, {
    ...diffusionOptions,
    width: labCase.recording.surface.logicalWidth,
    height: labCase.recording.surface.logicalHeight,
  });
  const diffusionSvg = adaptXbscDiffusionToSvg(diffusion);
  const rgba = adaptXbscDiffusionToRgba(diffusion);
  return {
    kind: "xbsc-diffusion-pipeline", capability: "xbsc.diffusion-color.v1",
    id: `${labCase.id}:xbsc-diffusion-pipeline:${XBSC_DIFFUSION_PIPELINE_VERSION}`,
    model, contours, svg, canvas, colorModel, diffusion, diffusionSvg, rgba,
    provenance: {
      processorId: XBSC_DIFFUSION_PIPELINE_ID,
      processorVersion: XBSC_DIFFUSION_PIPELINE_VERSION,
      options: { caseId: labCase.id, capability: "xbsc.diffusion-color.v1" },
      sourceIds: [labCase.id, labCase.recording.id, model.id, contours.id, colorModel.id, diffusion.id, diffusionSvg.id, rgba.id],
    },
  };
}

export function runXbscPipeline(labCase: LabCase): XbscPipelineResult {
  return labCase.pipeline.model.kind === "xbsc-diffusion"
    ? runXbscDiffusionPipeline(labCase)
    : runXbscGeometryPipeline(labCase);
}
