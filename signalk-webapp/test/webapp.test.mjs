// Tests for the SignalK webapp package: its metadata, and the built site in public/ that the
// SignalK server serves offline under /@rhizomatics/signalk-boat-tech-directory-plugin/.
//
// Run after a build: `npm run build:webapp && npm test`. Without one, only the metadata is tested, as in the SignalK
// plugin registry, which has no network to build with. Uses node:test only, so there's nothing to install.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = resolve(packageDir, "public");
const pkg = JSON.parse(readFileSync(resolve(packageDir, "package.json"), "utf8"));
const BASE = `/${pkg.name}/`;

const read = (path) => readFileSync(resolve(packageDir, path), "utf8");
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );

describe("package.json", () => {
  test("is a SignalK webapp", () => {
    assert.equal(pkg.name, "@rhizomatics/signalk-boat-tech-directory-plugin");
    assert.ok(pkg.keywords.includes("signalk-webapp"), "the signalk-webapp keyword lists it in the Appstore");
    assert.ok(
      pkg.keywords.some((k) => k.startsWith("signalk-category-")),
      "a signalk-category-* keyword puts it in an Appstore category",
    );
    assert.equal(pkg.signalk?.displayName, "Boat Tech Directory");
  });

  test("version is in step with package-lock.json and CHANGELOG.md", () => {
    const lock = JSON.parse(read("package-lock.json"));
    assert.equal(lock.version, pkg.version);
    assert.equal(lock.packages[""].version, pkg.version);
    // The release's notes come from this section (.github/workflows/github-release.yml)
    const heading = new RegExp(`^##? \\[?v?${pkg.version.replaceAll(".", "\\.")}\\]?(\\s|$)`, "m");
    assert.match(read("CHANGELOG.md"), heading, `CHANGELOG.md has no section for ${pkg.version}`);
  });

  test("screenshots it names exist", () => {
    for (const path of pkg.signalk.screenshots) assert.ok(existsSync(resolve(packageDir, path)), path);
  });
});

describe(
  "built site",
  { skip: !existsSync(publicDir) && "public/ not built: run `npm run build:webapp` first" },
  () => {
    const htmlFiles = existsSync(publicDir) ? walk(publicDir).filter((f) => f.endsWith(".html")) : [];
    const page = (path) => readFileSync(resolve(publicDir, path), "utf8");
    const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

    test("has the home page, search index and app icon", () => {
      assert.ok(existsSync(resolve(publicDir, "index.html")));
      assert.ok(existsSync(resolve(publicDir, "pagefind/pagefind.js")), "search works offline from the Pagefind index");
      // The server serves the icon from the webapp's mount, so it's relative to public/
      assert.ok(existsSync(resolve(publicDir, pkg.signalk.appIcon)), `appIcon ${pkg.signalk.appIcon}`);
      assert.ok(htmlFiles.length > 20, `only ${htmlFiles.length} pages built`);
    });

    test("home page has the plugin's build note and not the public site's plugin hero", () => {
      const home = text(page("index.html"));
      assert.match(home, /This offline copy was built on \d{1,2} \w+ \d{4}/);
      assert.match(home, /released every month/);
      assert.doesNotMatch(home, /Take the whole directory to sea/, "SignalkHero is for the public site only");
    });

    test("What's New was built from git history, not the placeholder", () => {
      // build-whats-new.mjs writes the placeholder, rather than failing, without full history
      assert.doesNotMatch(text(page("whats-new/index.html")), /be worked out when this copy of the site was built/);
    });

    test("SignalK plugin pages were fetched", () => {
      assert.ok(existsSync(resolve(publicDir, "signalk-plugins/index.html")));
      assert.ok(
        readdirSync(resolve(publicDir, "signalk-plugins")).length > 5,
        "only the placeholder index: the npm fetch failed during the build",
      );
    });

    // The server mounts the webapp under its package name, so a root-absolute URL outside that
    // path 404s, and a link that leaves public/ isn't there offline.
    const LINK = /\s(?:href|src)="([^"]*)"/g;
    const internalLinks = (file) =>
      [...readFileSync(file, "utf8").matchAll(LINK)]
        .map((m) => m[1].replaceAll("&amp;", "&"))
        .filter((url) => url && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url));

    test("root-absolute URLs are under the webapp's mount path", () => {
      const outside = htmlFiles.flatMap((file) =>
        internalLinks(file)
          .filter((url) => url.startsWith("/") && !url.startsWith(BASE))
          .map((url) => `${relative(publicDir, file)}: ${url}`),
      );
      assert.deepEqual(outside, []);
    });

    test("internal links resolve to files in public/", () => {
      const exists = (path) =>
        existsSync(path) && (!statSync(path).isDirectory() || existsSync(join(path, "index.html")));
      const broken = htmlFiles.flatMap((file) =>
        internalLinks(file)
          .map((url) => decodeURIComponent(url.replace(/[?#].*$/, "")))
          .filter(Boolean)
          .filter((path) => {
            const target = path.startsWith(BASE)
              ? resolve(publicDir, path.slice(BASE.length))
              : resolve(dirname(file), path);
            return !(target === publicDir || target.startsWith(publicDir + sep)) || !exists(target);
          })
          .map((path) => `${relative(publicDir, file)}: ${path}`),
      );
      assert.deepEqual([...new Set(broken)], []);
    });

    test("pages load no scripts, styles, fonts or images from the internet", () => {
      const remote =
        /<(?:script|img|iframe|source)\b[^>]*\ssrc="(?:https?:)?\/\/[^"]*"|<link\b(?=[^>]*\srel="(?:stylesheet|preload|modulepreload|icon)")[^>]*\shref="(?:https?:)?\/\/[^"]*"/gi;
      // The contributing page shows the badge from its live URL, as other sites are to copy it
      const allowed = ["https://boat-tech-directory.rhizomatics.org.uk/images/badge.svg"];
      const found = htmlFiles.flatMap((file) =>
        [...readFileSync(file, "utf8").matchAll(remote)]
          .filter((m) => !allowed.some((url) => m[0].includes(`"${url}"`)))
          .map((m) => `${relative(publicDir, file)}: ${m[0]}`),
      );
      assert.deepEqual(found, []);
    });

    test("npm package holds the built site and nothing unexpected", () => {
      const packed = JSON.parse(
        execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: packageDir, encoding: "utf8" }),
      );
      // An array of packages, or (npm 11) an object keyed by package name
      const { files } = Array.isArray(packed) ? packed[0] : Object.values(packed)[0];
      const paths = files.map((f) => f.path);
      for (const path of ["package.json", "README.md", "public/index.html", pkg.signalk.screenshots[0]]) {
        assert.ok(paths.includes(path), `${path} missing from the package`);
      }
      const allowed = /^(?:public\/|assets\/|package\.json$|README\.md$|CHANGELOG\.md$|LICENSE$)/;
      assert.deepEqual(
        paths.filter((p) => !allowed.test(p)),
        [],
      );
    });
  },
);
