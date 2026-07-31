import type { DbscControlDisk, DbscModel, CreateDbscModelOptions } from "./types.js";

export const DBSC_EXPLICIT_MODEL_PROCESSOR_ID = "model.dbsc.explicit" as const;
export const DBSC_EXPLICIT_MODEL_PROCESSOR_VERSION = "0.1.0" as const;

export function createDbscModel(
  controlDisks: readonly DbscControlDisk[],
  options: CreateDbscModelOptions,
): DbscModel {
  const degree = options.degree ?? 3;
  const closed = options.closed ?? false;
  if (!Number.isInteger(degree) || degree < 1) throw new RangeError("DBSC degree must be a positive integer");
  for (const [index, disk] of controlDisks.entries()) {
    if (![disk.center.x, disk.center.y, disk.radius].every(Number.isFinite)) {
      throw new RangeError(`DBSC control disk ${index} must contain finite coordinates and radius`);
    }
    if (disk.radius < 0) throw new RangeError(`DBSC control disk ${index} radius must be non-negative`);
  }
  return {
    kind: "dbsc",
    id: options.id,
    degree,
    closed,
    controlDisks: controlDisks.map((disk) => ({
      center: { x: disk.center.x, y: disk.center.y },
      radius: disk.radius,
    })),
    provenance: {
      processorId: DBSC_EXPLICIT_MODEL_PROCESSOR_ID,
      processorVersion: DBSC_EXPLICIT_MODEL_PROCESSOR_VERSION,
      options: { degree, closed, radiusMeaning: "mathematical-radius" },
      sourceIds: [...(options.sourceIds ?? [])],
    },
  };
}
