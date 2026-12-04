import { fileURLToPath, URL } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "stroke-tools/render/profile": fileURLToPath(
        new URL("../../packages/stroke-tools/src/render-profile.ts", import.meta.url),
      ),
      "stroke-tools/render/dbsc": fileURLToPath(
        new URL("../../packages/stroke-tools/src/render-dbsc.ts", import.meta.url),
      ),
      "stroke-tools/render": fileURLToPath(
        new URL("../../packages/stroke-tools/src/render.ts", import.meta.url),
      ),
      "stroke-tools/data": fileURLToPath(
        new URL("../../packages/stroke-tools/src/data.ts", import.meta.url),
      ),
      "stroke-tools/input": fileURLToPath(
        new URL("../../packages/stroke-tools/src/input.ts", import.meta.url),
      ),
      "stroke-tools/fit": fileURLToPath(
        new URL("../../packages/stroke-tools/src/fit.ts", import.meta.url),
      ),
      "stroke-tools/react": fileURLToPath(
        new URL("../../packages/stroke-tools/src/react.ts", import.meta.url),
      ),
    },
  },
  server: {
    fs: { allow: [fileURLToPath(new URL("../..", import.meta.url))] },
  },
});
