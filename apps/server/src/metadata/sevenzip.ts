/**
 * RAR, 7z and tar archives (CBR, CB7, CBT comics) through 7-Zip compiled to WebAssembly
 * (the `7z-wasm` package), so the Docker image needs no native unrar/7z binaries.
 *
 * Each call runs 7-Zip in a short-lived child Node process: extraction is synchronous inside the
 * WASM module, and a big comic would otherwise stall the server's event loop. Read-only: 7-Zip
 * can't create RAR files, and nothing here writes inside /books.
 */
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, parse, relative, resolve, sep } from "node:path";

const require = createRequire(import.meta.url);
const MODULE_PATH = require.resolve("7z-wasm");

/**
 * Runs inside the child: mounts the host file system root at /host, runs 7-Zip with the given
 * arguments and writes its stdout bytes. Mirrors the package's own cli.js.
 */
const RUNNER = `
const SevenZip = require(process.argv[1]);
const out = [];
SevenZip({
  stdout: (c) => { if (c !== null) out.push(c & 255); },
  stderr: () => {},
  stdin: () => null,
  quit: (code) => { process.exitCode = code; },
}).then((z) => {
  const chmod = z.FS.chmod;
  z.FS.chmod = (p, m, d) => { if (m) chmod(p, m, d); };
  z.FS.mkdir("/host");
  z.FS.mount(z.NODEFS, { root: process.argv[2] }, "/host");
  const code = z.callMain(process.argv.slice(3));
  process.stdout.write(Buffer.from(out));
  if (typeof code === "number" && code) process.exitCode = code;
}).catch((e) => { console.error(String(e)); process.exitCode = 99; });
`;

/** 7-Zip never prompts: an encrypted archive fails instead of waiting for a password on stdin. */
const NO_PASSWORD = "-pbookbandit-no-password";

export interface ArchiveEntry {
  /** Path inside the archive, with "/" separators. */
  name: string;
  size: number;
}

/** Host path → the same path under the child's /host mount. */
function hostPath(abs: string): string {
  const full = resolve(abs);
  const root = parse(full).root;
  return "/host/" + relative(root, full).split(sep).join("/");
}

function run(args: string[], timeoutMs: number): Promise<Buffer> {
  return new Promise((resolvePromise, reject) => {
    execFile(
      process.execPath,
      ["-e", RUNNER, MODULE_PATH, parse(resolve("/")).root, ...args],
      { encoding: "buffer", maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, windowsHide: true },
      (err, stdout) => {
        if (err) reject(new Error(`7-Zip couldn't read the archive (${(err as { code?: unknown }).code ?? err.message})`));
        else resolvePromise(stdout);
      },
    );
  });
}

/** Parses `7z l -slt` output into files (folders left out). */
export function parseSltListing(text: string): ArchiveEntry[] {
  const out: ArchiveEntry[] = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    const fields = new Map<string, string>();
    for (const line of block.split(/\r?\n/)) {
      const i = line.indexOf(" = ");
      if (i > 0) fields.set(line.slice(0, i).trim(), line.slice(i + 3));
    }
    const name = fields.get("Path");
    if (!name) continue;
    if (fields.get("Folder") === "+" || (fields.get("Attributes") ?? "").startsWith("D")) continue;
    out.push({ name: name.replace(/\\/g, "/"), size: Number(fields.get("Size")) || 0 });
  }
  return out;
}

/** Lists the files in a RAR/7z/tar archive. */
export async function listArchive(absPath: string): Promise<ArchiveEntry[]> {
  const stdout = await run(["l", "-slt", "-ba", "-bsp0", "-sccUTF-8", NO_PASSWORD, hostPath(absPath)], 60_000);
  return parseSltListing(stdout.toString("utf8"));
}

/**
 * Extracts the whole archive into `outDir` (which must exist), keeping folders. 7-Zip strips
 * "../" and absolute paths, so nothing lands outside `outDir`.
 */
export async function extractArchive(absPath: string, outDir: string, timeoutMs = 10 * 60_000): Promise<void> {
  await run(["x", "-y", "-bsp0", "-bso0", "-sccUTF-8", NO_PASSWORD, `-o${hostPath(outDir)}`, hostPath(absPath)], timeoutMs);
}

/** Reads a few named entries (ComicInfo.xml, the cover) without unpacking the rest to disk. */
export async function readArchiveEntries(absPath: string, names: string[], maxBytes = 25 * 1024 * 1024): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  if (!names.length) return out;
  const dir = await mkdtemp(join(tmpdir(), "bb-7z-"));
  try {
    // -spd: names are literal, so "[1].jpg" or "*" in a file name aren't wildcards.
    await run(["x", "-y", "-bsp0", "-bso0", "-spd", "-sccUTF-8", NO_PASSWORD, `-o${hostPath(dir)}`, hostPath(absPath), ...names], 2 * 60_000);
    for (const name of names) {
      const target = resolve(dir, name);
      if (!target.startsWith(dir + sep)) continue;
      const data = await readFile(target).catch(() => undefined);
      if (data && data.length <= maxBytes) out.set(name, data);
    }
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
