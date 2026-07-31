import type { StrokeDocument } from "stroke-tools/data";

import { examplesFromModules } from "./App";

const modules = import.meta.glob("../../../examples/local/*.{stroke,case}.json", {
  eager: true,
  import: "default",
}) as Record<string, StrokeDocument>;

export const localExamples = examplesFromModules(modules);
