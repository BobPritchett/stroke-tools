import type { CaptureToolState } from "../../data/types.js";
import type { NormalizedStroke, ResolvedPressureStroke } from "../../input/types.js";
import type { SampledCenterlineProfileModel, SampleProfileOptions } from "./types.js";

export const SAMPLED_PROFILE_PROCESSOR_ID = "fit.sampled-profile" as const;
export const SAMPLED_PROFILE_PROCESSOR_VERSION = "0.1.0" as const;

export function sampleCenterlineProfile(
  normalizedStroke: NormalizedStroke,
  pressureStroke: ResolvedPressureStroke,
  tool: CaptureToolState,
  options: Partial<SampleProfileOptions> = {},
): SampledCenterlineProfileModel {
  const widthScale = options.widthScale ?? tool.nominalWidth;
  if (!(widthScale >= 0) || !Number.isFinite(widthScale)) {
    throw new RangeError("widthScale must be a finite non-negative total diameter");
  }
  if (normalizedStroke.samples.length !== pressureStroke.samples.length) {
    throw new Error("Normalized and pressure sample counts must match");
  }
  const distances: number[] = [];
  let length = 0;
  normalizedStroke.samples.forEach((sample, index) => {
    const previous = normalizedStroke.samples[index - 1];
    if (previous) length += Math.hypot(sample.point.x - previous.point.x, sample.point.y - previous.point.y);
    distances.push(length);
  });
  const centerline = normalizedStroke.samples.map((sample, index) => ({
    sourceSampleId: sample.sourceId,
    point: sample.point,
    distance: distances[index]!,
    u: length === 0 ? 0 : distances[index]! / length,
  }));
  const profile = pressureStroke.samples.map((sample, index) => {
    const centerlinePoint = centerline[index];
    if (!centerlinePoint || centerlinePoint.sourceSampleId !== sample.sourceSampleId) {
      throw new Error("Normalized and pressure samples must align by source ID");
    }
    return {
      sourceSampleId: sample.sourceSampleId,
      u: centerlinePoint.u,
      width: widthScale * sample.value,
      pressure: sample.value,
      pressureSource: sample.source,
    };
  });
  return {
    kind: "centerline-profile",
    id: `${normalizedStroke.sourceStrokeId}:profile:${SAMPLED_PROFILE_PROCESSOR_VERSION}`,
    coordinateSpaceId: normalizedStroke.samples[0]?.coordinateSpaceId ?? "logical:unknown",
    centerline,
    profile,
    nib: tool.nib,
    provenance: {
      processorId: SAMPLED_PROFILE_PROCESSOR_ID,
      processorVersion: SAMPLED_PROFILE_PROCESSOR_VERSION,
      options: { widthScale, widthMeaning: "total-diameter", attachment: "normalized-arc-length" },
      sourceIds: [normalizedStroke.id, pressureStroke.id],
    },
  };
}
