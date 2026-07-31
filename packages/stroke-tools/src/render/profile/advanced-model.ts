import type { JsonObject, Point } from "../../data/types.js";
import type {
  AsymmetricProfileKnot,
  BakeRuntimeProfileOptions,
  CenterlineSegment,
  CreateSegmentedProfileModelOptions,
  ProfileKnotAttachment,
  RuntimeWidthProfile,
  SegmentedCenterline,
  SegmentedProfileModel,
  SerializableWidthProfile,
  SymmetricProfileKnot,
  WidthProfile,
} from "./advanced-types.js";

export const SEGMENTED_PROFILE_MODEL_PROCESSOR_ID = "model.profile.segmented" as const;
export const SEGMENTED_PROFILE_MODEL_PROCESSOR_VERSION = "0.1.0" as const;
export const RUNTIME_PROFILE_BAKER_ID = "profile.runtime.bake-knots" as const;
export const RUNTIME_PROFILE_BAKER_VERSION = "0.1.0" as const;

function finitePoint(point: Point, label: string): void {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new RangeError(`${label} must contain finite coordinates`);
}

function copyPoint(point: Point): Point {
  return { x: point.x, y: point.y };
}

function copySegment(segment: CenterlineSegment): CenterlineSegment {
  if (segment.kind === "line") return { kind: "line", to: copyPoint(segment.to) };
  if (segment.kind === "quadratic") return { kind: "quadratic", control: copyPoint(segment.control), to: copyPoint(segment.to) };
  return { kind: "cubic", control1: copyPoint(segment.control1), control2: copyPoint(segment.control2), to: copyPoint(segment.to) };
}

function copyAttachment(attachment: ProfileKnotAttachment): ProfileKnotAttachment {
  if (attachment.kind === "normalized-arc-length") return { kind: attachment.kind };
  if (attachment.kind === "absolute-distance") return { kind: attachment.kind, distance: attachment.distance };
  return { kind: attachment.kind, segmentIndex: attachment.segmentIndex, t: attachment.t };
}

function copyJson(value: import("../../data/types.js").JsonValue): import("../../data/types.js").JsonValue {
  if (Array.isArray(value)) return value.map(copyJson);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, copyJson(child)]));
  }
  return value;
}

function copyProfile(profile: WidthProfile): WidthProfile {
  if (profile.kind === "constant") return { kind: profile.kind, width: profile.width };
  if (profile.kind === "taper") return { kind: profile.kind, startWidth: profile.startWidth, endWidth: profile.endWidth, easing: profile.easing };
  if (profile.kind === "knots") return {
    kind: profile.kind,
    interpolation: profile.interpolation,
    knots: profile.knots.map((knot) => ({ ...knot, attachment: copyAttachment(knot.attachment) })),
  };
  if (profile.kind === "asymmetric-knots") return {
    kind: profile.kind,
    interpolation: profile.interpolation,
    knots: profile.knots.map((knot) => ({ ...knot, attachment: copyAttachment(knot.attachment) })),
  };
  return { ...profile, parameters: copyJson(profile.parameters) as JsonObject };
}

function validateAttachment(attachment: ProfileKnotAttachment, segmentCount: number): void {
  if (attachment.kind === "absolute-distance") {
    if (!(attachment.distance >= 0) || !Number.isFinite(attachment.distance)) throw new RangeError("Absolute knot distance must be finite and non-negative");
  } else if (attachment.kind === "segment-relative") {
    if (!Number.isInteger(attachment.segmentIndex) || attachment.segmentIndex < 0 || attachment.segmentIndex >= segmentCount) {
      throw new RangeError("Segment-relative knot index is outside the centerline");
    }
    if (!(attachment.t >= 0 && attachment.t <= 1) || !Number.isFinite(attachment.t)) throw new RangeError("Segment-relative knot t must be in [0, 1]");
  }
}

function validateSymmetricKnot(knot: SymmetricProfileKnot, segmentCount: number): void {
  if (!(knot.u >= 0 && knot.u <= 1) || !Number.isFinite(knot.u)) throw new RangeError("Profile knot u must be in [0, 1]");
  if (!(knot.width >= 0) || !Number.isFinite(knot.width)) throw new RangeError("Profile width must be finite and non-negative");
  validateAttachment(knot.attachment, segmentCount);
}

function validateAsymmetricKnot(knot: AsymmetricProfileKnot, segmentCount: number): void {
  if (!(knot.u >= 0 && knot.u <= 1) || !Number.isFinite(knot.u)) throw new RangeError("Profile knot u must be in [0, 1]");
  if (!(knot.leftExtent >= 0) || !Number.isFinite(knot.leftExtent) || !(knot.rightExtent >= 0) || !Number.isFinite(knot.rightExtent)) {
    throw new RangeError("Asymmetric extents must be finite and non-negative");
  }
  validateAttachment(knot.attachment, segmentCount);
}

function validateProfile(profile: WidthProfile, segmentCount: number): void {
  if (profile.kind === "constant") {
    if (!(profile.width >= 0) || !Number.isFinite(profile.width)) throw new RangeError("Constant width must be finite and non-negative");
  } else if (profile.kind === "knots") {
    if (profile.knots.length === 0) throw new RangeError("A knot profile requires at least one knot");
    profile.knots.forEach((knot) => validateSymmetricKnot(knot, segmentCount));
  } else if (profile.kind === "asymmetric-knots") {
    if (profile.knots.length === 0) throw new RangeError("An asymmetric profile requires at least one knot");
    profile.knots.forEach((knot) => validateAsymmetricKnot(knot, segmentCount));
  } else if (profile.kind === "taper") {
    if (![profile.startWidth, profile.endWidth].every((width) => width >= 0 && Number.isFinite(width))) {
      throw new RangeError("Taper widths must be finite and non-negative");
    }
  } else if (!profile.id || !profile.version || typeof profile.evaluate !== "function") {
    throw new TypeError("A runtime profile requires an ID, version, and evaluator");
  }
}

function profileOptions(profile: WidthProfile): JsonObject {
  if (profile.kind === "runtime") return {
    profileKind: profile.kind,
    runtimeId: profile.id,
    runtimeVersion: profile.version,
    parameters: copyJson(profile.parameters),
  };
  return { profileKind: profile.kind };
}

export function createSegmentedProfileModel(
  centerline: SegmentedCenterline,
  profile: WidthProfile,
  options: CreateSegmentedProfileModelOptions,
): SegmentedProfileModel {
  finitePoint(centerline.start, "Centerline start");
  for (const [index, segment] of centerline.segments.entries()) {
    finitePoint(segment.to, `Segment ${index} endpoint`);
    if (segment.kind === "quadratic") finitePoint(segment.control, `Segment ${index} control`);
    if (segment.kind === "cubic") {
      finitePoint(segment.control1, `Segment ${index} first control`);
      finitePoint(segment.control2, `Segment ${index} second control`);
    }
  }
  validateProfile(profile, centerline.segments.length);
  return {
    kind: "segmented-centerline-profile",
    id: options.id,
    coordinateSpaceId: options.coordinateSpaceId,
    centerline: {
      start: copyPoint(centerline.start),
      segments: centerline.segments.map(copySegment),
      closed: centerline.closed,
    },
    profile: copyProfile(profile),
    provenance: {
      processorId: SEGMENTED_PROFILE_MODEL_PROCESSOR_ID,
      processorVersion: SEGMENTED_PROFILE_MODEL_PROCESSOR_VERSION,
      options: { ...profileOptions(profile), widthMeaning: "total-diameter", parameterization: "normalized-arc-length" },
      sourceIds: [...(options.sourceIds ?? [])],
    },
  };
}

export function bakeRuntimeProfile(
  profile: RuntimeWidthProfile,
  totalLength: number,
  options: Partial<BakeRuntimeProfileOptions> = {},
): SerializableWidthProfile & { readonly provenance: import("../../data/types.js").ProcessorProvenance } {
  const knotCount = options.knotCount ?? 33;
  if (!Number.isInteger(knotCount) || knotCount < 2) throw new RangeError("Runtime profile knotCount must be at least 2");
  if (!(totalLength >= 0) || !Number.isFinite(totalLength)) throw new RangeError("Runtime profile totalLength must be finite and non-negative");
  const values = Array.from({ length: knotCount }, (_, index) => {
    const u = index / (knotCount - 1);
    const value = profile.evaluate({ u, distance: u * totalLength, totalLength, segmentIndex: 0, segmentT: u });
    const extents = typeof value === "number" ? { leftExtent: value / 2, rightExtent: value / 2 } : value;
    if (![extents.leftExtent, extents.rightExtent].every((extent) => extent >= 0 && Number.isFinite(extent))) {
      throw new RangeError(`Runtime profile returned invalid extents at u=${u}`);
    }
    return { u, ...extents, attachment: { kind: "normalized-arc-length" as const } };
  });
  const symmetric = values.every(({ leftExtent, rightExtent }) => leftExtent === rightExtent);
  const result: SerializableWidthProfile = symmetric
    ? { kind: "knots", interpolation: "linear", knots: values.map(({ u, leftExtent, attachment }) => ({ u, width: leftExtent * 2, attachment })) }
    : { kind: "asymmetric-knots", interpolation: "linear", knots: values };
  return Object.assign(result, {
    provenance: {
      processorId: RUNTIME_PROFILE_BAKER_ID,
      processorVersion: RUNTIME_PROFILE_BAKER_VERSION,
      options: { knotCount, runtimeId: profile.id, runtimeVersion: profile.version, parameters: profile.parameters },
      sourceIds: [profile.id],
    },
  });
}
