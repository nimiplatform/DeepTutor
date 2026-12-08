import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import {
  parseAppManifestV2,
  projectShellBootstrapFromManifest,
} from "@nimiplatform/app-tools/vite";

const webRoot = path.dirname(fileURLToPath(import.meta.url));
const deepTutorShellBootstrap = projectShellBootstrapFromManifest(
  parseAppManifestV2(
    readFileSync(path.resolve(webRoot, "..", "nimi.app.yaml"), "utf8"),
  ),
  { carrier: "native" },
);

export default defineConfig({
  define: {
    __NIMI_APP_SHELL_BOOTSTRAP__: JSON.stringify(deepTutorShellBootstrap),
  },
  resolve: {
    alias: {
      "@": webRoot,
    },
  },
  test: {
    environment: "jsdom",
    environmentOptions: {
      jsdom: { url: "http://localhost/" },
    },
    setupFiles: ["./tests/setup/rendered.ts"],
    include: ["tests/**/*.spec.ts", "tests/**/*.spec.tsx"],
    clearMocks: true,
    restoreMocks: true,
  },
});
