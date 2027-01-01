// Tests for the script that puts the built site in public/. They need no build.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyPublic } from "../scripts/copy-public.mjs";

const inTempDir = (fn) => () => {
  const dir = mkdtempSync(join(tmpdir(), "copy-public-"));
  try {
    fn(join(dir, "dist"), join(dir, "public"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test(
  "copies the build, and clears out pages from the last one",
  inTempDir((dist, pub) => {
    mkdirSync(join(dist, "charts"), { recursive: true });
    writeFileSync(join(dist, "charts/index.html"), "new");
    mkdirSync(pub);
    writeFileSync(join(pub, "removed.html"), "old");
    copyPublic(dist, pub);
    assert.equal(readFileSync(join(pub, "charts/index.html"), "utf8"), "new");
    assert.ok(!existsSync(join(pub, "removed.html")));
  }),
);

test(
  "without a build, fails and leaves public/ as it was",
  inTempDir((dist, pub) => {
    mkdirSync(pub);
    writeFileSync(join(pub, "index.html"), "old");
    assert.throws(() => copyPublic(dist, pub), /not found/);
    assert.ok(existsSync(join(pub, "index.html")));
  }),
);
