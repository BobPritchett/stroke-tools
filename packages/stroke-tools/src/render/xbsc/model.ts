import type {
  CreateXbscGeometryModelOptions,
  XbscCapFunction,
  XbscControlPoint,
  XbscGeometryModel,
} from "./types.js";

export const XBSC_GEOMETRY_MODEL_PROCESSOR_ID = "model.xbsc.geometry" as const;
export const XBSC_GEOMETRY_MODEL_PROCESSOR_VERSION = "0.1.0" as const;

function copyCap(cap: XbscCapFunction): XbscCapFunction {
  if (cap.kind !== "general") return { ...cap };
  return {
    kind: "general",
    degree: cap.degree,
    controls: cap.controls.map((control) => ({ ...control })),
  };
}

function capOptions(cap: XbscCapFunction) {
  if (cap.kind === "flat" || cap.kind === "circular") return { kind: cap.kind };
  if (cap.kind === "pointed") return { kind: cap.kind, length: cap.length };
  return {
    kind: cap.kind,
    degree: cap.degree,
    controls: cap.controls.map(({ outward, side }) => ({ outward, side })),
  };
}

function validateCap(cap: XbscCapFunction, name: string): void {
  if (cap.kind === "pointed" && (!(cap.length >= 0) || !Number.isFinite(cap.length))) {
    throw new RangeError(`${name} pointed length must be finite and non-negative`);
  }
  if (cap.kind !== "general") return;
  if (!Number.isInteger(cap.degree) || cap.degree < 1) {
    throw new RangeError(`${name} general degree must be a positive integer`);
  }
  if (cap.controls.length + 2 < cap.degree + 1) {
    throw new RangeError(`${name} general cap requires at least degree + 1 total controls`);
  }
  for (const [index, control] of cap.controls.entries()) {
    if (!Number.isFinite(control.outward) || !Number.isFinite(control.side) || Math.abs(control.side) > 1) {
      throw new RangeError(`${name} general control ${index} must be finite with side in [-1, 1]`);
    }
  }
}

export function createXbscGeometryModel(
  controlPoints: readonly XbscControlPoint[],
  options: CreateXbscGeometryModelOptions,
): XbscGeometryModel {
  const degree = options.degree ?? 3;
  const startCap = options.startCap ?? { kind: "circular" };
  const endCap = options.endCap ?? { kind: "circular" };
  if (!Number.isInteger(degree) || degree < 1) {
    throw new RangeError("XBSC degree must be a positive integer");
  }
  for (const [index, control] of controlPoints.entries()) {
    if (![control.position.x, control.position.y, control.leftRadius, control.rightRadius].every(Number.isFinite)) {
      throw new RangeError(`XBSC control point ${index} must contain finite values`);
    }
    if (control.leftRadius < 0 || control.rightRadius < 0) {
      throw new RangeError(`XBSC control point ${index} radii must be non-negative`);
    }
  }
  validateCap(startCap, "startCap");
  validateCap(endCap, "endCap");
  return {
    kind: "xbsc-geometry",
    capability: "xbsc.geometry.v1",
    id: options.id,
    degree,
    controlPoints: controlPoints.map((control) => ({
      position: { ...control.position },
      leftRadius: control.leftRadius,
      rightRadius: control.rightRadius,
    })),
    startCap: copyCap(startCap),
    endCap: copyCap(endCap),
    provenance: {
      processorId: XBSC_GEOMETRY_MODEL_PROCESSOR_ID,
      processorVersion: XBSC_GEOMETRY_MODEL_PROCESSOR_VERSION,
      options: {
        degree,
        radiusTransition: "shared-clamped-b-spline-basis",
        startCap: capOptions(startCap),
        endCap: capOptions(endCap),
        capability: "xbsc.geometry.v1",
      },
      sourceIds: [...(options.sourceIds ?? [])],
    },
  };
}
