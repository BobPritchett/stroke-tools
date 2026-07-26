import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { labCaseSchema, recordingSchema } from "../src/data/schemas.js";
import { serializeCanonicalJson } from "../src/data/serialization.js";

const outputDirectory = resolve(import.meta.dirname, "../dist/schemas");
await mkdir(outputDirectory, { recursive: true });
await Promise.all([
  writeFile(
    resolve(outputDirectory, "recording.schema.json"),
    serializeCanonicalJson(recordingSchema),
    "utf8",
  ),
  writeFile(
    resolve(outputDirectory, "lab-case.schema.json"),
    serializeCanonicalJson(labCaseSchema),
    "utf8",
  ),
]);
