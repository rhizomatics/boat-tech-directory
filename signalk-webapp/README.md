<img src="https://boat-tech-directory.rhizomatics.org.uk/images/logo.jpg" height="96" alt="Boat Tech Directory logo, a blueprint of a yacht">

# Boat Tech Directory - The whole directory aboard, no internet needed

[![Rhizomatics Open Source](https://img.shields.io/badge/rhizomatics%20open%20source-lightseagreen)](https://www.rhizomatics.org.uk) [![managed by hq](https://raw.githubusercontent.com/rhizomatics/hq/main/assets/badge-managed-by-hq.svg)](https://hq.rhizomatics.org.uk/)
[![npm version](https://img.shields.io/npm/v/@rhizomatics/signalk-boat-tech-directory-plugin.svg)](https://www.npmjs.com/package/@rhizomatics/signalk-boat-tech-directory-plugin)
[![npm downloads](https://img.shields.io/npm/dm/@rhizomatics/signalk-boat-tech-directory-plugin.svg)](https://www.npmjs.com/package/@rhizomatics/signalk-boat-tech-directory-plugin)
[![Release](https://github.com/rhizomatics/boat-tech-directory/actions/workflows/release.yml/badge.svg)](https://github.com/rhizomatics/boat-tech-directory/actions/workflows/release.yml)
[![CodeQL](https://github.com/rhizomatics/boat-tech-directory/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/rhizomatics/boat-tech-directory/actions/workflows/github-code-scanning/codeql)
[![code style: oxfmt](https://img.shields.io/badge/code_style-oxfmt-blue.svg)](https://oxc.rs)
[![License: CC BY-SA 4.0](https://img.shields.io/badge/License-CC_BY--SA_4.0-blue.svg)](https://github.com/rhizomatics/boat-tech-directory/blob/main/signalk-webapp/LICENSE)

Find the plotter app, NMEA gateway or SignalK plugin you need while you're at anchor with no signal. This puts an offline, searchable copy of the [Boat Tech Directory](https://boat-tech-directory.rhizomatics.org.uk) on your SignalK server.

![The Open Source Projects page, listing boat software with a line on each, and a menu of the other sections](https://raw.githubusercontent.com/rhizomatics/boat-tech-directory/main/signalk-webapp/assets/screenshots/open_source_projects.png)

- **Curated**: open source projects, hardware and software vendors, standards, charts, blogs, vlogs and forums
- **Every SignalK plugin** in the App Store, by category, with registry scores and downloads
- **Nothing to configure**: it's all served from your own server, and only the links to other sites need the internet

## Install

In the SignalK server's Admin UI, open the **Appstore** and search for "Boat Tech Directory". Or install it from the server's SignalK data directory, such as `~/.signalk`, and restart the server:

```bash
npm install @rhizomatics/signalk-boat-tech-directory-plugin
```

Then open the **Boat Tech Directory** tile on the server's Webapps page.

It needs SignalK server 2.29.0 or later, and Node 22 or later.

## Updating

The directory is a copy taken when the plugin was built. A new version is released each month, with the latest listings and SignalK plugin pages: update it from the **Appstore** in the SignalK Admin UI, as you would any other plugin. The home page shows the date and time the copy was built.

## Removal

Uninstall from the SignalK Admin UI. There is no additional data or configuration to remove.

## Suggesting Links or Corrections

Use the [Suggest a Listing](https://github.com/rhizomatics/boat-tech-directory/issues/new?template=suggest-a-listing.yml) form, or see [Making Changes](https://boat-tech-directory.rhizomatics.org.uk/making_changes/) for corrections and pull requests.

## Techie Stuff

The main list is an [awesome list](https://awesome.re), a single `README.md`. A build turns it into a web site with _Astro Starlight_, which is then packaged for npm as a SignalK webapp. Links within the directory are checked on every release; links to other sites are checked from time to time, so tell us if you find a broken one.

---

More from Rhizomatics for SignalK: [eInk Labels](https://signalk-einklabel.rhizomatics.org.uk) · [Data Lab](https://signalk-datalab.rhizomatics.org.uk) · [Delta Squelch](https://signalk-delta-squelch.rhizomatics.org.uk) · [Bluetti Monitoring](https://github.com/rhizomatics/signalk-bluetti-plugin)
