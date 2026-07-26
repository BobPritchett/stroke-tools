import { readdir } from "node:fs/promises";
import { extname, join } from "node:path";

export type ExampleFileKind = "lab-case" | "recording";

export interface ExampleFile {
  readonly absolutePath: string;
  readonly relativePath: string;
  readonly kind: ExampleFileKind;
}

function kindFor(path: string): ExampleFileKind | undefined {
  if (path.endsWith(".stroke.json")) {
    return "recording";
  }
  if (path.endsWith(".case.json")) {
    return "lab-case";
  }
  return undefined;
}

async function walk(root: string, directory: string): Promise<ExampleFile[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: ExampleFile[] = [];

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const absolutePath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(root, absolutePath)));
      continue;
    }
    if (!entry.isFile() || extname(entry.name) !== ".json") {
      continue;
    }
    const kind = kindFor(entry.name);
    if (kind !== undefined) {
      files.push({
        absolutePath,
        relativePath: absolutePath.slice(root.length + 1).replaceAll("\\", "/"),
        kind,
      });
    }
  }

  return files;
}

export async function discoverExampleFiles(root: string): Promise<readonly ExampleFile[]> {
  return (await walk(root, root)).sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath),
  );
}
