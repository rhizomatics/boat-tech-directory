// Which SignalK plugins have a critical vulnerability of their own, for the 🛑 badge
// (./score-badges.mjs). A yes or no: which vulnerability is for the plugin's author, and isn't
// published here.
//
// The SignalK Plugin Registry flags packages where `npm audit` finds anything critical, but
// many of those come from a dependency the SignalK server has as well, so every boat already
// has it, plugin or not. The registry doesn't say which vulnerability it found, so this runs
// `npm audit` again on the flagged packages and on the latest signalk-server, and leaves out
// any the server shares, unless the plugin depends on the vulnerable package directly.
//
// npm only works out the dependency tree (--package-lock-only): nothing is installed and no
// package's scripts run. A package that can't be checked keeps the registry's flag.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const SERVER = "signalk-server";
const TIMEOUT_MS = 180_000;
const CONCURRENCY = 6;
const MAX_BUFFER = 64 * 1024 * 1024;

// The critical advisories in an `npm audit --json` report: [{ id, package }].
export function criticals(report) {
  return Object.entries(report?.vulnerabilities ?? {}).flatMap(([name, { via }]) =>
    (Array.isArray(via) ? via : [])
      .filter((v) => typeof v === "object" && v?.severity === "critical")
      .map((v) => ({ id: String(v.url ?? v.source), package: name })),
  );
}

/**
 * @param {Array<{ id: string, package: string }>} found  the plugin's criticals
 * @param {Set<string>} direct  the packages the plugin itself depends on
 * @param {Set<string>} server  the ids of the server's criticals
 */
export const hasOwnCritical = (found, direct, server) => found.some((c) => direct.has(c.package) || !server.has(c.id));

async function audit(name, version) {
  const dir = await mkdtemp(join(tmpdir(), "signalk-audit-"));
  const npm = (...args) => run("npm", args, { cwd: dir, timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER });
  try {
    await writeFile(join(dir, "package.json"), JSON.stringify({ name: "audit", version: "1.0.0", private: true, dependencies: { [name]: version } }));
    // --allow-remote: a few packages list tarball URLs as dependencies, which npm 12 refuses by default.
    await npm("install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund", "--allow-remote=all");
    // It exits non-zero when it finds anything, with the report on stdout all the same.
    const { stdout } = await npm("audit", "--json").catch((error) => error);
    const report = JSON.parse(stdout);
    if (!report.vulnerabilities) throw new Error("no audit report");
    const own = JSON.parse(await readFile(join(dir, "package-lock.json"), "utf8")).packages[`node_modules/${name}`];
    return { found: criticals(report), direct: new Set(Object.keys({ ...own?.dependencies, ...own?.optionalDependencies })) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * @param {Array<{ name: string, version: string }>} flagged  packages the registry flags as critical
 * @returns {Promise<Set<string>>} the names of those with a critical that isn't just the server's
 */
export async function ownCriticals(flagged) {
  if (!flagged.length) return new Set();
  const results = new Map();
  const queue = [{ name: SERVER, version: "latest" }, ...flagged];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        try {
          results.set(p.name, await audit(p.name, p.version));
        } catch (error) {
          console.warn(`signalk-audit: couldn't audit ${p.name} (${error.message.split("\n")[0]})`);
        }
      }
    }),
  );
  // If the server couldn't be audited, nothing is left out.
  const server = new Set(results.get(SERVER)?.found.map((c) => c.id));
  return new Set(
    flagged
      .map((p) => p.name)
      .filter((name) => !results.has(name) || hasOwnCritical(results.get(name).found, results.get(name).direct, server)),
  );
}
