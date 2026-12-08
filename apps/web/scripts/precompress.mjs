#!/usr/bin/env node
/**
 * Writes .br and .gz copies of the web build's text files (JS, CSS, SVG, JSON) next to them, so
 * the server can send them compressed without spending CPU per request (@fastify/static
 * preCompressed). The main bundle goes from about 500 KB to about 140 KB over the wire.
 *
 * Run by the Docker build after `pnpm --filter @bookbandit/web build`. Not part of the normal web
 * build, so the Android and desktop apps don't carry the extra copies.
 *
 *   node apps/web/scripts/precompress.mjs [distDir]
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const dist = resolve(process.argv[2] ?? new URL("../dist", import.meta.url).pathname);
const TEXT = /\.(js|mjs|css|svg|json|webmanifest)$/i;

let files = 0;
let before = 0;
let after = 0;
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      walk(path);
      continue;
    }
    if (!TEXT.test(name)) continue;
    const data = readFileSync(path);
    if (data.length < 1024) continue;
    const br = brotliCompressSync(data, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length },
    });
    const gz = gzipSync(data, { level: 9 });
    // Only keep a copy that is worth sending.
    if (br.length < data.length * 0.9) writeFileSync(`${path}.br`, br);
    if (gz.length < data.length * 0.9) writeFileSync(`${path}.gz`, gz);
    files++;
    before += data.length;
    after += Math.min(br.length, data.length);
  }
};
walk(dist);
console.log(`precompressed ${files} files: ${(before / 1024).toFixed(0)} KB -> ${(after / 1024).toFixed(0)} KB (brotli)`);
