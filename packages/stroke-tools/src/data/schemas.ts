import {
  LAB_CASE_SCHEMA_ID,
  LAB_CASE_SCHEMA_VERSION,
  RECORDING_SCHEMA_ID,
  RECORDING_SCHEMA_VERSION,
} from "./types.js";

const identifier = {
  type: "string",
  minLength: 1,
  maxLength: 160,
  pattern: "^[A-Za-z0-9][A-Za-z0-9._:/-]*$",
} as const;

const finiteNumber = { type: "number" } as const;
const unitNumber = { type: "number", minimum: 0, maximum: 1 } as const;
const point = {
  type: "object",
  additionalProperties: false,
  required: ["x", "y"],
  properties: { x: finiteNumber, y: finiteNumber },
} as const;

export const recordingSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: RECORDING_SCHEMA_ID,
  title: "Stroke Tools recording",
  type: "object",
  additionalProperties: false,
  required: [
    "schema",
    "schemaVersion",
    "kind",
    "id",
    "application",
    "surface",
    "environment",
    "preview",
    "provenance",
    "strokes",
  ],
  properties: {
    schema: { const: RECORDING_SCHEMA_ID },
    schemaVersion: { const: RECORDING_SCHEMA_VERSION },
    kind: { const: "stroke-recording" },
    id: identifier,
    createdAt: { type: "string", minLength: 1, maxLength: 80 },
    application: { $ref: "#/$defs/application" },
    task: { $ref: "#/$defs/task" },
    surface: { $ref: "#/$defs/surface" },
    environment: { $ref: "#/$defs/environment" },
    preview: { $ref: "#/$defs/preview" },
    provenance: { $ref: "#/$defs/provenance" },
    consent: { $ref: "#/$defs/consent" },
    strokes: {
      type: "array",
      minItems: 1,
      items: { $ref: "#/$defs/rawStroke" },
    },
    derivations: {
      type: "array",
      items: { $ref: "#/$defs/derivation" },
    },
  },
  $defs: {
    identifier,
    point,
    jsonValue: {
      anyOf: [
        { type: "null" },
        { type: "boolean" },
        { type: "number" },
        { type: "string" },
        {
          type: "array",
          items: { $ref: "#/$defs/jsonValue" },
        },
        { $ref: "#/$defs/jsonObject" },
      ],
    },
    jsonObject: {
      type: "object",
      additionalProperties: { $ref: "#/$defs/jsonValue" },
    },
    application: {
      type: "object",
      additionalProperties: false,
      required: ["id", "version"],
      properties: {
        id: identifier,
        version: { type: "string", minLength: 1, maxLength: 80 },
      },
    },
    task: {
      type: "object",
      additionalProperties: false,
      required: ["id", "revision"],
      properties: {
        id: identifier,
        revision: { type: "integer", minimum: 0 },
        contentHash: { type: "string", minLength: 1, maxLength: 200 },
      },
    },
    surface: {
      type: "object",
      additionalProperties: false,
      required: ["logicalWidth", "logicalHeight"],
      properties: {
        logicalWidth: { type: "number", exclusiveMinimum: 0 },
        logicalHeight: { type: "number", exclusiveMinimum: 0 },
        clientRect: {
          type: "object",
          additionalProperties: false,
          required: ["x", "y", "width", "height"],
          properties: {
            x: finiteNumber,
            y: finiteNumber,
            width: { type: "number", exclusiveMinimum: 0 },
            height: { type: "number", exclusiveMinimum: 0 },
          },
        },
        clientToLogical: {
          type: "array",
          minItems: 6,
          maxItems: 6,
          items: finiteNumber,
        },
        devicePixelRatio: { type: "number", exclusiveMinimum: 0 },
        viewportWidth: { type: "number", exclusiveMinimum: 0 },
        viewportHeight: { type: "number", exclusiveMinimum: 0 },
      },
    },
    environment: {
      type: "object",
      additionalProperties: false,
      required: [
        "pointerEvents",
        "coalescedEvents",
        "predictedEvents",
        "pointerRawUpdate",
      ],
      properties: {
        pointerEvents: { type: "boolean" },
        coalescedEvents: { type: "boolean" },
        predictedEvents: { type: "boolean" },
        pointerRawUpdate: { type: "boolean" },
        pointerTypes: {
          type: "array",
          uniqueItems: true,
          items: { type: "string", minLength: 1, maxLength: 40 },
        },
        platformClass: { type: "string", minLength: 1, maxLength: 80 },
        browserClass: { type: "string", minLength: 1, maxLength: 80 },
      },
    },
    preview: {
      type: "object",
      additionalProperties: false,
      required: ["rendererId", "rendererVersion", "quality", "options"],
      properties: {
        rendererId: identifier,
        rendererVersion: { type: "string", minLength: 1, maxLength: 80 },
        presetId: identifier,
        quality: { type: "string", minLength: 1, maxLength: 80 },
        options: { $ref: "#/$defs/jsonObject" },
      },
    },
    provenance: {
      type: "object",
      additionalProperties: false,
      required: ["origin"],
      properties: {
        origin: {
          enum: [
            "public-capture",
            "maintainer-created",
            "imported-legacy",
            "synthetic",
            "converted-third-party",
          ],
        },
        generator: {
          type: "object",
          additionalProperties: false,
          required: ["id", "version"],
          properties: {
            id: identifier,
            version: { type: "string", minLength: 1, maxLength: 80 },
          },
        },
        source: {
          type: "object",
          additionalProperties: false,
          required: ["description"],
          properties: {
            description: { type: "string", minLength: 1, maxLength: 1000 },
            checksum: { type: "string", minLength: 1, maxLength: 200 },
            license: { type: "string", minLength: 1, maxLength: 200 },
          },
        },
      },
    },
    consent: {
      type: "object",
      additionalProperties: false,
      required: ["consentVersion", "redistributionAllowed"],
      properties: {
        consentVersion: { type: "string", minLength: 1, maxLength: 80 },
        redistributionAllowed: { type: "boolean" },
      },
    },
    color: {
      type: "object",
      additionalProperties: false,
      required: ["colorSpace", "components", "alpha"],
      properties: {
        colorSpace: { const: "srgb" },
        components: {
          type: "array",
          minItems: 3,
          maxItems: 3,
          prefixItems: [unitNumber, unitNumber, unitNumber],
          items: false,
        },
        alpha: unitNumber,
      },
    },
    colorSelection: {
      oneOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["kind"],
          properties: { kind: { const: "default" } },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "paletteId", "color"],
          properties: {
            kind: { const: "explicit" },
            paletteId: identifier,
            color: { $ref: "#/$defs/color" },
          },
        },
      ],
    },
    nib: {
      oneOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["kind"],
          properties: { kind: { const: "round" } },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "aspectRatio", "angle"],
          properties: {
            kind: { const: "ellipse" },
            aspectRatio: { type: "number", exclusiveMinimum: 0, maximum: 1 },
            angle: finiteNumber,
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "points", "origin"],
          properties: {
            kind: { const: "convex-polygon" },
            points: {
              type: "array",
              minItems: 3,
              items: { $ref: "#/$defs/point" },
            },
            origin: { $ref: "#/$defs/point" },
          },
        },
        {
          type: "object",
          additionalProperties: false,
          required: ["kind", "id"],
          properties: { kind: { const: "preset" }, id: identifier },
        },
      ],
    },
    captureToolState: {
      type: "object",
      additionalProperties: false,
      required: [
        "toolId",
        "colorSelection",
        "nominalWidth",
        "opacity",
        "blendMode",
        "nib",
      ],
      properties: {
        toolId: identifier,
        presetId: identifier,
        colorSelection: { $ref: "#/$defs/colorSelection" },
        nominalWidth: { type: "number", exclusiveMinimum: 0 },
        opacity: unitNumber,
        blendMode: { type: "string", minLength: 1, maxLength: 80 },
        nib: { $ref: "#/$defs/nib" },
        settings: { $ref: "#/$defs/jsonObject" },
      },
    },
    rawPointerSample: {
      type: "object",
      additionalProperties: false,
      required: [
        "sequence",
        "time",
        "phase",
        "source",
        "clientX",
        "clientY",
        "buttons",
        "pointerType",
        "isPrimary",
      ],
      properties: {
        sequence: { type: "integer", minimum: 0 },
        time: { type: "number", minimum: 0 },
        phase: { enum: ["down", "move", "up", "cancel"] },
        source: { enum: ["dispatched", "coalesced"] },
        clientX: finiteNumber,
        clientY: finiteNumber,
        pressure: unitNumber,
        tangentialPressure: { type: "number", minimum: -1, maximum: 1 },
        tiltX: { type: "number", minimum: -90, maximum: 90 },
        tiltY: { type: "number", minimum: -90, maximum: 90 },
        altitudeAngle: {
          type: "number",
          minimum: 0,
          maximum: 1.5707963267948966,
        },
        azimuthAngle: {
          type: "number",
          minimum: 0,
          maximum: 6.283185307179586,
        },
        twist: { type: "number", minimum: 0, maximum: 359 },
        contactWidth: { type: "number", minimum: 0 },
        contactHeight: { type: "number", minimum: 0 },
        buttons: { type: "integer", minimum: 0 },
        pointerType: { type: "string", minLength: 1, maxLength: 40 },
        isPrimary: { type: "boolean" },
      },
    },
    rawStroke: {
      type: "object",
      additionalProperties: false,
      required: ["id", "captureToolState", "endReason", "samples"],
      properties: {
        id: identifier,
        pointerId: { type: "integer", minimum: 0 },
        captureToolState: { $ref: "#/$defs/captureToolState" },
        endReason: { enum: ["up", "cancel", "lost-pointer-capture"] },
        samples: {
          type: "array",
          minItems: 1,
          items: { $ref: "#/$defs/rawPointerSample" },
        },
      },
    },
    derivation: {
      type: "object",
      additionalProperties: false,
      required: [
        "id",
        "sourceIds",
        "processorId",
        "processorVersion",
        "options",
        "result",
      ],
      properties: {
        id: identifier,
        sourceIds: {
          type: "array",
          minItems: 1,
          uniqueItems: true,
          items: identifier,
        },
        processorId: identifier,
        processorVersion: { type: "string", minLength: 1, maxLength: 80 },
        options: { $ref: "#/$defs/jsonObject" },
        createdAt: { type: "string", minLength: 1, maxLength: 80 },
        result: { $ref: "#/$defs/jsonValue" },
      },
    },
  },
} as const;

export const labCaseSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: LAB_CASE_SCHEMA_ID,
  title: "Stroke Tools lab case",
  type: "object",
  additionalProperties: false,
  required: [
    "schema",
    "schemaVersion",
    "kind",
    "id",
    "title",
    "tags",
    "recording",
    "pipeline",
  ],
  properties: {
    schema: { const: LAB_CASE_SCHEMA_ID },
    schemaVersion: { const: LAB_CASE_SCHEMA_VERSION },
    kind: { const: "stroke-lab-case" },
    id: identifier,
    title: { type: "string", minLength: 1, maxLength: 200 },
    description: { type: "string", minLength: 1, maxLength: 2000 },
    tags: {
      type: "array",
      uniqueItems: true,
      items: identifier,
    },
    recording: { $ref: RECORDING_SCHEMA_ID },
    pipeline: {
      type: "object",
      additionalProperties: false,
      required: ["processors", "model", "renderer"],
      properties: {
        processors: {
          type: "array",
          items: { $ref: "#/$defs/processor" },
        },
        model: { $ref: "#/$defs/model" },
        renderer: { $ref: "#/$defs/renderer" },
      },
    },
    view: { $ref: "#/$defs/view" },
    expectations: {
      type: "array",
      items: { $ref: "#/$defs/expectation" },
    },
  },
  $defs: {
    processor: {
      type: "object",
      additionalProperties: false,
      required: ["id", "version", "enabled", "options"],
      properties: {
        id: identifier,
        version: { type: "string", minLength: 1, maxLength: 80 },
        enabled: { type: "boolean" },
        options: { $ref: `${RECORDING_SCHEMA_ID}#/$defs/jsonObject` },
      },
    },
    model: {
      type: "object",
      additionalProperties: false,
      required: ["kind", "options"],
      properties: {
        kind: identifier,
        fitterId: identifier,
        fitterVersion: { type: "string", minLength: 1, maxLength: 80 },
        options: { $ref: `${RECORDING_SCHEMA_ID}#/$defs/jsonObject` },
      },
    },
    renderer: {
      type: "object",
      additionalProperties: false,
      required: ["id", "version", "options"],
      properties: {
        id: identifier,
        version: { type: "string", minLength: 1, maxLength: 80 },
        options: { $ref: `${RECORDING_SCHEMA_ID}#/$defs/jsonObject` },
      },
    },
    view: {
      type: "object",
      additionalProperties: false,
      required: ["overlays", "quality"],
      properties: {
        overlays: {
          type: "array",
          uniqueItems: true,
          items: identifier,
        },
        quality: { type: "string", minLength: 1, maxLength: 80 },
        compareWith: {
          type: "object",
          additionalProperties: false,
          required: ["pipeline", "mode"],
          properties: {
            pipeline: { enum: ["a", "b"] },
            mode: { enum: ["overlay", "split"] },
          },
        },
      },
    },
    expectation: {
      type: "object",
      additionalProperties: false,
      required: ["id", "kind", "value"],
      properties: {
        id: identifier,
        kind: { enum: ["diagnostic", "numeric", "topology"] },
        value: { $ref: `${RECORDING_SCHEMA_ID}#/$defs/jsonValue` },
        absoluteTolerance: { type: "number", minimum: 0 },
        relativeTolerance: { type: "number", minimum: 0 },
      },
    },
  },
} as const;
