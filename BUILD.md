# Build

How the Boat Tech Directory web site and the SignalK webapp plugin are built and published.

## Overview

```text
README.md, contributing.md, docs/images/ ──sync-readme.mjs───────────┐
                                                                     ├─> site/src/content/docs/*.md ─> Astro Starlight ─┬─> site/dist/         ─> GitHub Pages
~/Documents/Boat/*.numbers ─sync_spreadsheets.py─> site/spreadsheets/*.xlsx ─build-spreadsheets.mjs─┘   (+ PDFs, downloads)   └─> site/dist-signalk/ ─> signalk-webapp/public/ ─> npm
   (maintainer's Mac only)        (committed)
```

- **`README.md`** is the source of truth for the directory. It's an [awesome list](https://github.com/sindresorhus/awesome), readable on GitHub as-is. Sections marked `<!-- --8<-- [start:X] -->` … `[end:X]` each become a page.
- **`site/spreadsheets/*.xlsx`** hold tabular data: the example checklists, NMEA Wi-Fi gateway comparison and tidal planner template. Each becomes a page, plus printable PDFs and downloadable copies.
- **`site/`** is the [Astro Starlight](https://starlight.astro.build) project that turns both into the web site.
- **`signalk-webapp/`** packages a copy of the site for offline use as a [SignalK](https://signalk.org) server webapp.

Everything under `site/src/content/docs/`, `site/public/images/`, `site/public/downloads/` and `signalk-webapp/public/` is generated. Don't edit it; it's gitignored and rebuilt every time.

## Tools

[mise](https://mise.jdx.dev) installs the tool versions in `mise.toml` (node, npm, uv, prek, lychee):

```bash
mise install
prek install
```

## Web site

```bash
cd site
npm ci
npm run dev       # local server with live reload
npm run build     # production build into site/dist/
npm run preview   # serve site/dist/
```

`dev` and `build` first run, in order:

1. `sync-readme`: `scripts/sync-readme.mjs` wipes `src/content/docs/` and regenerates a page per README section. It converts GitHub alerts (`> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`…, with an optional bold first line as the title) into Starlight asides, so call-outs render on both GitHub and the site. Markdown links to `https://boat-tech-directory.rhizomatics.org.uk/…` become relative links, so they also work in the SignalK plugin; `contributing.md` keeps its absolute badge snippet. It also generates the making_changes page from `contributing.md`, the home page from the README intro, and the 404 page, and copies `docs/images/`. It adds a favicon from `docs/images/icons/` in front of every link to a known host (GitHub, GitLab, Codeberg, npm, YouTube, Facebook, Wikipedia, PyPI, Substack); the mapping is `FAVICONS` in `src/favicons.mjs`, shared with the SignalK Plugins pages. `src/styles/custom.css` keeps these icons inline. Don't put icons in `README.md` itself.
2. `build-spreadsheets`: `scripts/build-spreadsheets.mjs` reads `spreadsheets/*.xlsx` and writes:
   - the Downloads section: an index page `downloads` plus `downloads/example-checklists`, `downloads/navigation-templates` and `downloads/nmea-wifi-gateways`
   - PDFs into `public/downloads/`: one per checklist, all checklists combined, and the tidal planner, which takes its column widths, shading and row heights from the spreadsheet
   - copies of the `.xlsx` files, also into `public/downloads/`
3. `build-signalk-plugins`: `scripts/build-signalk-plugins.mjs` fetches every SignalK plugin and webapp from npm (the same keyword searches the SignalK App Store uses) and joins on scores from the [SignalK Plugin Registry](https://signalk.org/signalk-plugin-registry/). It writes:
   - `signalk-plugins`, an index of categories, and a page per App Store category under `signalk-plugins/`, plus an "Official" page for `@signalk/` packages and an "Uncategorized" page for packages with no category. Deprecated packages are left out.
   - `signalk-plugins/new`, New Plugins: everything first published in the last 90 days, by month, then App Store category (a package under its first), newest first.
   - `signalk-plugins/top-50`, the leaderboard: the 50 most downloaded over the last 12 months, and `signalk-plugins/whats-hot`: the packages released in the last two weeks, by downloads last week. Both leave out packages the server installs along with itself. Downloads/week is coloured against the last 30 days' weekly average (`downloadsTrend` in `src/signalk-format.mjs`).
   - `public/signalk-plugins-new.xml`, an RSS feed of packages first published in the last 30 days, across all categories. What's New lists those of the last 90 days. npm only gives a package's latest release date, so "first published" is the first day it was downloaded, from the same year of daily figures the leaderboard uses.
   - `public/signalk-plugins.json`, the same data with npm keywords, badges and test status, for agents (linked from `llms.txt`). It leaves out package descriptions, which any npm author controls, to keep prompt injection away from agents. For the same reason the category pages aren't listed in `llms.txt`, and are dropped from `llms-small.txt` and `llms-full.txt` (`trimLlmsFull` in `astro.config.mjs`).
   - `generated/signalk-plugins.json`, unpublished and with descriptions, for the pages' schema.org JSON-LD (`src/components/Head.astro`)

   An emoji after each package's name, with hover text, grades it by its registry score: 🥇 100, 🥈 90 to 99, 🥉 80 to 89, ⚠️ under 50 (`src/score-badges.mjs`). 🛑 replaces it if the package has a critical vulnerability in its dependencies. The registry flags those, but many come from a dependency the SignalK server has too, so `src/signalk-audit.mjs` runs `npm audit` on each flagged package and on the latest `signalk-server`, and leaves out any the server shares, unless the package depends on the vulnerable one directly. It only resolves the dependency tree, installing nothing. If a package can't be audited, the registry's flag stands.

   Downloads come from one 365-day range request per bulk batch of unscoped packages, or per scoped package, which gives the week, month and year at once. Only the packages that could make the leaderboards or the feed are fetched, scoped ones capped at 12, two seconds apart, and the first throttled (429) answer ends them without a retry; the rest keep npm search's figures. A longer horizon than a year isn't attempted, because it would take several requests per package.

   The npm and registry data is untrusted, and the offline copy is served from the boat's SignalK server, so `src/signalk-format.mjs` validates names, versions and URLs and escapes all free text before it reaches a page. `npm test` (also run by the publish workflow) includes `scripts/check-signalk-format.mjs`, which feeds poisoned values through it and Astro's Markdown renderer. Categories follow the server's own rules, ported into `src/signalk-categories.mjs`, which also sets the page order used by the sidebar. Re-port it if the server's `src/categories.ts` changes. If the fetch fails, it writes a placeholder page and the build carries on. These pages aren't directory entries, so they're left out of the A–Z index, `directory.json` and `llms-small.txt`.
4. `build-signalk-server`: `scripts/build-signalk-server.mjs` reads the SignalK server's GitHub releases of the last 30 days, and their biggest new features, for a hero at the top of What's Hot (`src/components/ServerReleaseHero.astro`). With no release, or if GitHub can't be reached, there's no hero. Features are ordered by the size of their pull request, which needs `GH_TOKEN`; the workflows set it, and without one they're in release order.
5. `build-whats-new`: `scripts/build-whats-new.mjs` writes the What's New page and its RSS feed, `public/rss.xml`, from git history. There's nothing to keep up by hand:
   - **New entries.** An entry's date is the first commit that added a README list item with its link URL or name, whichever came first. Editing, moving, renaming or re-linking an entry doesn't make it new again, and entries from the README's first day of history (the original import) are never new.
   - **Site news.** Add a trailer to the commit message: `Site-News: <one line>` for a new feature or enhancement, `Security: <one line>` for a serious security fix. A trailer can start with a date (`Site-News: 2026-12-07 SignalK plugin leaderboard`) to backfill news from an earlier change. A commit that names a `CVE-…` or `GHSA-…` id anywhere in its message counts as a security fix without a trailer. Commits that change nothing outside `signalk-webapp/`, such as the monthly plugin release, are never site news: put news about the plugin on a commit that changes the site too.

   - **New SignalK plugins**: each month's 5 most downloaded, from the data `build-signalk-plugins` just wrote (so it runs after that step), with a link to that month on the New Plugins page. They're on the page only, as they have their own feed. Their descriptions come from npm, so the page's agent copies (`whats-new.md` and `llms-full.txt`) swap each list for a pointer to `signalk-plugins.json` (`src/agent-safe.mjs`), as the rest of the site keeps npm descriptions from agents.

   It also writes `generated/whats-new.json`, the last 30 days' counts, for the home page's What's New hero (`src/components/WhatsNewHero.astro`), which takes turns with the others.

   The page has a hero for the [newsletter](#newsletter) (`src/components/NewsletterHero.astro`). It shows the last 90 days. Each month lists the new entries under the site's own sections, in sidebar order, then a SignalK Plugins heading, then a Boat Tech Directory heading for the site news. The RSS feed has the latest 50 entries and site news, without plugins; the feed the latest 50 items. It needs the full history, so the publish workflow checks out with `fetch-depth: 0`; in a shallow clone it writes a placeholder page and no feed.
6. `build-terms-index`: `scripts/build-terms-index.mjs` builds the A–Z index page from every directory entry.

The section list, in order, lives in `site/sections.mjs`. A section's optional `emoji` is shown before its label in the sidebar only, hidden from screen readers. Both the sidebar (`astro.config.mjs`) and the home page's "Sections" list are generated from it, so add or rename a section there. A section's `children` appear indented under it in the sidebar, and can nest further. A child with `heading` is shown under that heading of its parent's outline instead, and the parent's outline stays open while you're on any page below it, as SignalK Plugins is under Open Source Projects' SignalK heading. The nav is rendered by `src/components/Sidebar.astro`; the home page lists top-level sections only.

### Newsletter

[Boat Tech Projects](https://automatedboat.substack.com), the Substack newsletter, has a monthly What's New in Boat Tech and, each January, The Year in SignalK. Both are drafted from the site's own data, then edited and posted by hand. `.github/workflows/newsletter.yml` writes the drafts:

- **1st of the month**: last month's new entries by section, editor's picks, SignalK server releases, the 10 most downloaded new plugins, the 10 busiest established ones with a new release, and site news.
- **3 January**: last year's most downloaded new plugins, the biggest changes in the SignalK server, and editor's picks. How many plugins isn't fixed: the list is cut at the biggest drop in downloads between the 3rd and 25th, then a second group, Also popular, at the next one. The log shows the figures around both cuts.

To post one:

1. Each draft opens an issue assigned to the maintainer. Download the HTML file it links to (it's also under Artifacts on the workflow's run).
2. Open it in a browser, and use its buttons to copy the title, subtitle and article into a new Substack post.
3. Replace each ✏️ with your own words, edit the rest, post it, and close the issue.

The run's summary page shows the draft too. For another month or year, run the workflow by hand with a period, or draft it locally into `site/generated/newsletter/`:

```bash
cd site
export GH_TOKEN=$(gh auth token)
npm run newsletter              # last month
npm run newsletter -- 2026-12   # a month
npm run newsletter -- 2026      # The Year in SignalK
```

The plugins are always as of now, so draft a month soon after it ends.

#### Editor's picks

To pick out an entry for the newsletter, put a comment at the end of its line in `README.md`, with a note if you like:

```markdown
- [Name](https://example.org) - Description. <!-- editors-pick -->
- [Name](https://example.org) - Description. <!-- editors-pick: Why I like it. -->
```

GitHub doesn't show it, though it's in the file's source for anyone who looks, and `sync-readme` takes it off the site altogether. Any entry can be picked, old or new. A new entry's pick goes in the draft for the month it was added, if it's marked by the 7th of the next month; any other goes in the month it was marked. Commit the mark in that month, as its date is the commit's.

### Publishing

`.github/workflows/publish.yml` runs on every push and pull request to `main`. It:

1. runs `awesome-lint` on `README.md`
2. runs `npm ci && npm run build` in `site/`
3. on pushes to `main`, and on a weekly schedule (Mondays 04:17 UTC) or manual run, deploys `site/dist/` to GitHub Pages at <https://boat-tech-directory.rhizomatics.org.uk>

The weekly run refreshes the SignalK Plugins pages. The offline copy in the SignalK webapp plugin refreshes when the plugin is released, at least monthly (see [Releasing](#releasing)).

Builds from the publish workflow on pushes to `main` also set `AGENTREADY_SUBMIT=true`, which submits the site to the AgentReady index. That has a limited monthly quota, so local and pull request builds never submit.

### Link checking

Lychee checks links. It's a manual pre-commit stage because it is slow and hits every linked site:

```bash
prek run lychee --hook-stage manual --all-files
```

## Spreadsheets

The `.xlsx` files are converted from the maintainer's Apple Numbers originals, listed in `site/spreadsheets/sources.json`. Converting to `.xlsx` keeps Numbers out of the build entirely, so CI only needs Node.

`site/scripts/sync_spreadsheets.py` does the conversion with [numbers-parser](https://github.com/masaccio/numbers-parser) and openpyxl. It keeps values, header rows, column widths, row heights, cell shading and bold, and stores the table title as the sheet's page header.

- It runs automatically as the `sync-spreadsheets` pre-commit hook, which stages any converted files.
- It only converts a spreadsheet when the content of its Numbers source has changed. Source hashes are kept in `sources.lock.json`, because `.xlsx` output differs byte-for-byte on every run.
- Where a source doesn't exist (anyone but the maintainer, and CI), it is skipped, so the hook is a no-op for other contributors.

To run it by hand:

```bash
cd site
npm run sync-spreadsheets                         # convert changed sources
uv run scripts/sync_spreadsheets.py --force       # convert everything
```

To add a spreadsheet, add it to `sources.json` and run the sync. Then add a page builder to `build-spreadsheets.mjs` and an entry under Downloads in `site/sections.mjs`, which the sidebar is generated from.

## SignalK webapp plugin

The plugin is published to npm as [`@rhizomatics/signalk-boat-tech-directory-plugin`](https://www.npmjs.com/package/@rhizomatics/signalk-boat-tech-directory-plugin). A SignalK server mounts it under `/@rhizomatics/signalk-boat-tech-directory-plugin/` and serves it offline.

It is the same site, built a second time with a different base path:

```bash
cd signalk-webapp
npm run build:webapp
```

This runs, in order:

1. `npm --prefix ../site run build:signalk`: the normal site build (including all the pre-build steps above), with `ASTRO_BASE=/@rhizomatics/signalk-boat-tech-directory-plugin` and output to `site/dist-signalk/`. It also sets `SIGNALK_PLUGIN_BUILD=true`, which leaves out content recommending the plugin: the home page hero (`src/components/PageTitle.astro`) and a line on the SignalK Plugins index page. In its place the home page has a note (`src/components/PluginBuildNote.astro`) with the build's date and time, which is also the cutoff for the SignalK plugin listings, fetched during the build, and that the plugin is updated monthly from the Appstore.
2. `scripts/copy-public.mjs`: copies `site/dist-signalk/` into `signalk-webapp/public/`, which is what gets published

Internal links in generated pages are relative, not root-absolute, so they work under either base path.

### Tests

`npm test` in `signalk-webapp/` runs the tests in `test/` with Node's built-in test runner (nothing to install), after a build. Without one, the built site's tests are skipped:

- `package.json`: Appstore keywords and display name, its version in step with `package-lock.json` and with a `CHANGELOG.md` section, its screenshots and app icon present
- the built site in `public/`: the home page's build note and no plugin hero, What's New built from history rather than the placeholder, the SignalK plugin pages fetched, every root-absolute URL under the mount path, every internal link resolving to a file in `public/`, nothing loaded from the internet (but the contributing page's badge), and the npm package holding only the built site, assets and docs

`.github/workflows/signalk-ci.yml` runs them on every pull request. It then installs the package in the oldest and latest supported SignalK servers and runs `npm run test:integration` (`integration/server.test.mjs`), which checks that the server lists the plugin and serves its pages, icon and search.

The [SignalK plugin registry](https://signalk.org/signalk-plugin-registry/) also runs `npm test`, for its score. It installs only `signalk-webapp/`'s own dependencies and has no network, so the site can't be built there and only the package's metadata and scripts are tested. It runs a script called `build` first if there is one, and gives up if that fails, which is why this one is `build:webapp`.

`release.yml` runs the tests before staging the package, and `release-monthly.yml` before it tags (without the version test, as it sets the version after). The downloads (PDFs and spreadsheets) are included, so they are available offline too.

### Releasing

The plugin is released automatically each month, so its offline copy of the directory and the SignalK Plugins pages stays fresh. `.github/workflows/release-monthly.yml` runs at 05:23 UTC on the 1st of the month, or by hand from the Actions tab. It:

1. runs the site's tests on `main`
2. bumps the patch version in `signalk-webapp/package.json` (and `package-lock.json`), unless that version isn't tagged yet, in which case it releases it as it is
3. writes the version's section in `signalk-webapp/CHANGELOG.md`, unless there already is one, under the [HQ docs policy](https://hq.rhizomatics.org.uk/policies/docs/)'s headings: each `Site-News:` trailer since the last release under Enhancements, each `Security:` trailer under Security, and "Monthly release", with "Links added" if `README.md` changed, under Other changes
4. commits to `main` as `github-actions[bot]`, pushes the `v<version>` tag, and starts `release.yml` on it

To release by hand instead, between months or with your own notes: set the version in `signalk-webapp/package.json`, add its `CHANGELOG.md` section, merge, then push the tag (`git tag v1.2.3 && git push origin v1.2.3`).

Either way, `.github/workflows/release.yml` tests the tag, publishes the GitHub release with the changelog section, builds the webapp and *stages* it on npm through trusted publishing (no npm token). npm emails the maintainer, and the version goes live once approved on npmjs.com (Staged Packages tab, or `npm stage approve <stage-id>`, both with 2FA).

See [`signalk-webapp/BUILD.md`](signalk-webapp/BUILD.md) for the plugin's own notes, and its [`README.md`](signalk-webapp/README.md) for what users see in the SignalK Appstore.
