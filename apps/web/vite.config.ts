import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { build as esbuild } from "esbuild";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** Every file under a folder, as paths relative to it with forward slashes. */
function filesIn(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(dir, p).split("\\").join("/"));
    }
  };
  try {
    walk(dir);
  } catch {
    /* no public folder */
  }
  return out;
}

/**
 * Builds src/offline/sw.ts into dist/sw.js with the list of files to precache (the whole build plus
 * public/), and a version that changes whenever any of them does, so phones pick up new releases.
 */
function serviceWorker(): Plugin {
  let publicDir = "";
  return {
    name: "bb-service-worker",
    apply: "build",
    configResolved(config) {
      publicDir = config.publicDir;
    },
    async generateBundle(_options, bundle) {
      const hash = createHash("sha256");
      const files: string[] = [];
      for (const [name, item] of Object.entries(bundle)) {
        if (name.endsWith(".map")) continue;
        files.push(name);
        hash.update(name);
        hash.update(item.type === "chunk" ? item.code : item.source);
      }
      for (const name of filesIn(publicDir)) {
        files.push(name);
        hash.update(name);
        hash.update(readFileSync(join(publicDir, name)));
      }
      const precache = ["/", ...files.filter((f) => f !== "index.html" && f !== "sw.js").map((f) => `/${f}`)];
      const out = await esbuild({
        entryPoints: [resolve(__dirname, "src/offline/sw.ts")],
        bundle: true,
        write: false,
        format: "iife",
        minify: true,
        target: "es2020",
        define: {
          __BB_PRECACHE__: JSON.stringify(precache),
          __BB_VERSION__: JSON.stringify(hash.digest("hex").slice(0, 12)),
        },
      });
      this.emitFile({ type: "asset", fileName: "sw.js", source: out.outputFiles[0]!.text });
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  server: { proxy: { "/api": "http://localhost:8080" } },
});
