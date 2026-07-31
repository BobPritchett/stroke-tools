import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { parseStrokeDocumentJson, serializeCanonicalJson } from "stroke-tools/data";

import { executeBrushLabCase } from "./brush-pipeline";

describe("tracked highlighter lab pipeline", () => {
  it("executes immutable source through stamps, coverage, and SVG presentation", async () => {
    const text = await readFile(resolve(import.meta.dirname, "../../../examples/cases/highlighter-coverage.case.json"), "utf8");
    const document = parseStrokeDocumentJson(text);
    const before = serializeCanonicalJson(document);
    const result = executeBrushLabCase(document);
    expect(result?.kind).toBe("stamped-brush-pipeline");
    expect(result?.strokes).toHaveLength(2);
    expect(result?.coverage.maximumLayers).toBeGreaterThanOrEqual(2);
    expect(result?.svg.elements.length).toBeGreaterThan(100);
    expect(result?.svg.svg).toContain("<ellipse");
    expect(serializeCanonicalJson(document)).toBe(before);
  });
});
