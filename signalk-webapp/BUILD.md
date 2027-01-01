# signalk-boat-tech-dir-plugin Development

## Release

[`release-monthly.yml`](../.github/workflows/release-monthly.yml) releases a
patch version on the 1st of each month: it bumps `version`, writes the
`CHANGELOG.md` section, tags, and starts `release.yml`. See the root
[`BUILD.md`](../BUILD.md#releasing).

To release by hand:

1. Bump `version` in `package.json` and add a `CHANGELOG.md` entry.
2. Merge, then push the tag `v<version>` (use an `alpha`/`beta`/`rc` suffix for a
   non-`latest` dist-tag).
3. [`release.yml`](../.github/workflows/release.yml) builds the webapp and _stages_
   the publish on npm via trusted publishing (OIDC, no token).
4. Approve the staged version on npmjs.com (Staged Packages tab, or
   `npm stage approve <stage-id>`) to make it live.

The content here is a build output, not hand-edited. It's generated from the
[`site/`](../site) Astro project, which in turn is generated from the repo's root
[`README.md`](../README.md). To refresh `public/` from the current README:

```
npm run build:webapp
npm test
npm run lint
npm run fmt
```

The tests (`test/webapp.test.mjs`) check the package metadata and the built
site: offline links, the mount path, What's New and the SignalK plugin pages.
