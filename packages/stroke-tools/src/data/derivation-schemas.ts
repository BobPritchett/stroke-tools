export const SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_VERSION = "0.1.0" as const;
export const SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_ID =
  `https://stroke.tools/schemas/derivation/source-channel-table/${SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_VERSION}` as const;

export const SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_VERSION = "0.1.0" as const;
export const SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID =
  `https://stroke.tools/schemas/derivation/scalar-series-by-stroke/${SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_VERSION}` as const;

export const sourceChannelTableResultSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_ID,
  title: "Stroke Tools source-channel table derivation result",
  type: "object",
  additionalProperties: false,
  required: ["columns", "rows"],
  properties: {
    columns: {
      type: "array",
      minItems: 1,
      uniqueItems: true,
      items: { type: "string", minLength: 1, maxLength: 80 },
    },
    rows: {
      type: "array",
      minItems: 1,
      items: {
        type: "array",
        minItems: 1,
        items: { type: "number" },
      },
    },
    warnings: {
      type: "array",
      items: { type: "string", minLength: 1, maxLength: 1000 },
    },
  },
} as const;

export const scalarSeriesByStrokeResultSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID,
  title: "Stroke Tools scalar-series-by-stroke derivation result",
  type: "object",
  additionalProperties: false,
  required: ["valuesByStroke"],
  properties: {
    valuesByStroke: {
      type: "object",
      minProperties: 1,
      additionalProperties: {
        type: "array",
        minItems: 1,
        items: { type: "number" },
      },
    },
  },
} as const;

export const BUILT_IN_DERIVATION_RESULT_SCHEMAS = [
  sourceChannelTableResultSchema,
  scalarSeriesByStrokeResultSchema,
] as const;
