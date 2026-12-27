# WME Quick HN RPP Importer for NP

This userscript augments the [Waze Map Editor](https://www.waze.com/editor/) by making it easier to quickly add **House Numbers (HNs)** and **Residential Point Places (RPPs)** from external open data sources. The script provides an overview of all known address points on the map and supports loading data from both API sources and multiple geospatial file formats.

### Currently supported regions

- **Nepal**: Lalitpur Metropolitan City (via `geonep.com.np` API — all 29 wards)

### Supported file formats

- GeoJSON / JSON
- KML / KMZ (with native 2D elevation stripping and RFC 7946 winding)
- GML
- GPX
- WKT (Well-Known Text)
- ZIP (Shapefile: SHP, SHX, DBF — including multi-shapefile archives)

## Features

- **Pure WME SDK Async Mode**: Built on `getWmeSdk({ mode: 'async' })` with zero legacy `W.model` dependencies (`fetchHouseNumbers`, `Venues`, `LayerSwitcher`, `Shortcuts`).
- **HN, RPP & Auto Add Modes**: Switch between **HN Mode**, **RPP Mode**, and **Auto Mode** from the sidebar or via a custom WME keyboard shortcut:
  - **Auto Mode**: Plain/hyphenated numbers (`1`, `10`, `261-1`, `261-5`) automatically add a segment **HN**; slash-separated numbers (`301/60-1`, `200/1`) automatically create an **RPP**. Applies to both click-to-add and Autofill.
- **Smart RPP Creation**:
  - Automatically snaps the RPP entry/navigation point to the **nearest segment** (including non-drivable segments such as walking trails/paths) using Turf.js, while keeping the address linked to the matched street.
  - Optional **Auto-lock** (`L1`–`L6`, clamped to your editor rank) for newly created RPPs.
- **RPP & HN Duplicate Detection**:
  - Tracks both segment House Numbers and existing RPPs (`isResidential === true` only — commercial POIs sharing a house number will not block additions).
  - Already-added circles fade to `0.3` opacity with click-through (`pointer-events: none`) so underlying RPPs remain selectable, plus an optional **"Hide already-added RPP circles"** toggle (off by default).
  - Detects when WME's **Residential Places** sub-layer is turned off and provides a one-click **Enable Residential Places** button.
- **Layer Switcher Toggle**: Adds a **Quick HN importer for NP** checkbox in WME's Layer Switcher for quick visibility control.
- **Layer Offset Adjustment**: Shift loaded address points in 1m or 10m increments (N/S/E/W) via the draggable offset dialog.
- **Nepali Street Name Normalization & Tooltips**: Normalizes common Nepal street variations (`Marg` → `Marga`, `Street` → `St`, `Road` → `Rd`, `Saraswoti` → `Saraswati`) and converts Preeti font attributes to Unicode Nepali in hover tooltips.
- **WME Light & Dark Theme UI**: Styled with native WME CSS custom properties (`wme-ui`) across the sidebar panel, offset dialog, and attribute import modal.
- **API & File Persistence**: Stores both uploaded files and LMC API features in IndexedDB across browser sessions.
- **Customizable Keyboard Shortcuts**: Integrates `WME Key Codes` for both **Autofill missing visible house numbers** and **Toggle House Number / RPP add mode** (unassigned by default so you can set your preferred keys in WME Settings).

## Installation instructions

Userscripts are snippets of code that are executed after the loading of certain webpages. This script runs after loading the Waze Map Editor. To run userscripts in your browser, use Firefox or Google Chrome.

You will need to install an add-on that manages userscripts for this to work. There is TamperMonkey for [Firefox](https://addons.mozilla.org/en-US/firefox/addon/tampermonkey/) and [Chrome](https://chrome.google.com/webstore/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo).

Install the script from [Greasy Fork](https://greasyfork.org/en/scripts/566190-wme-quick-hn-importer-for-np) by clicking the green install button.
__When installing userscripts always pay attention to the site(s) on which the script runs.__ This script only runs on Waze.com, so other sites will not be affected in any way.

After installing, refresh WME if you already had it open. TamperMonkey will notify you when new versions are available.

## How to use

### Using API Data Source (Lalitpur Metropolitan City)

1. Open the **🏠QHN4NP** tab in the WME sidebar
2. Check **"Load Metric House for LMC"**
3. Navigate to Lalitpur Metropolitan City and zoom to level 19 or higher
4. Enable the **House Numbers** layer in WME (and **Places → Residential** for RPP duplicate detection)
5. Choose your add mode (**HN**, **RPP**, or **Auto**) and click any address circle to add it
6. Select a street segment to highlight matching numbers and use your assigned **Autofill** shortcut in WME Settings to add visible missing numbers

### Using File Upload

1. Open the **🏠QHN4NP** tab in the WME sidebar
2. Click **"📁 Choose File"** and select your geospatial file
3. Review the sample feature properties and map the **Number** (required), **Street** (optional), and **Nepali Name** (optional) attributes
4. The script transforms coordinates to WGS84 if needed, zooms to the data, and persists it in IndexedDB
5. Use **"↕️ Configure Offset"** if the imported points need fine alignment, or **"🗑️ Clear Uploaded Data"** to remove imported file data

### Tips

- Address circles appear at zoom level 19+ when both **House Numbers** and the **Quick HN importer for NP** Layer Switcher checkbox are enabled
- Assign your own keys in WME Keyboard Shortcuts for **Autofill missing visible house numbers** and **Toggle House Number / RPP add mode**
- Unchecking **"Load Metric House for LMC"** removes API data from memory and IndexedDB; **"Clear Uploaded Data"** clears only uploaded file data

## Technical Details

### Dependencies

- **Turf.js** (v7.2.0): Geospatial analysis, centroids, offsets, and nearest-segment navpoint snapping
- **Proj4.js** (v2.19.10): Coordinate reference system transformations
- **GeoKMLer, GeoKMZer, GeoWKTer, GeoGPXer, GeoGMLer, GeoSHPer**: Geospatial file format parsers
- **WazeToastr**: Toast notifications, dialogs, and update monitor
- **WME Key Codes**: Cross-format WME keyboard shortcut normalization and binding
- **Preeti to Unicode Converter**: Nepali text conversion for hover tooltips

### Storage

- **IndexedDB (`QHNI_Database` v3)**:
  - `uploadedFeatures` store: Uploaded file features (persistent across sessions)
  - `urlFeatures` store: API-sourced features from `geonep.com.np` (persistent across sessions)
- **LocalStorage**: User preferences (URL source toggle, HN/RPP/Auto add mode, RPP auto-lock rank, RPP duplicate detection & visibility toggles, Layer Switcher state, collapsed notes card state, and saved custom shortcuts)

### Credits

- Original concept: Glodenox (WME Quick HN Importer)
- File parsing architecture: JS55CT (WME GeoFile)
- Nepal & RPP implementation: kid4rm90s

## Version History

### v1.2.8.5 (2026-12-27)
- Migrated to WME SDK async mode (`mode: 'async'`) and removed all legacy `W.model` usage via `fetchHouseNumbers()`
- Added full **RPP** support: **HN / RPP / Auto** add modes (sidebar + shortcut), nearest-segment navpoint snapping (including non-drivable segments), optional auto-lock (`L1`–`L6`), RPP-only duplicate detection, Residential Places layer check/quick-enable, and click-through transparent circles behind added RPPs
- Added a WME Layer Switcher checkbox (`Quick HN importer for NP`)
- Redesigned sidebar panel, offset dialog, and attribute import modal with WME light/dark theme tokens (`wme-ui`)
- Integrated `WME Key Codes` (shortcuts default to unassigned so users can assign their own in WME Settings)
- Updated `Geo*.js` parser integrations (GeoKMLer v3 native elevation stripping & RFC 7946 winding, KMZ null-guard, multi-shapefile ZIP support)
- Fixed street name normalization consistency across `selectedStreetNames` and `streetNames`, and removed dead code

### v1.2.7.x (2026-02-15 – 2026-02-17)
- Added Nepali text display (Preeti → Unicode) in hover tooltips and offset shifting for house number layers
- Added version display in sidebar tab, dynamic circle sizing by house number length, and Road/Rd + Saraswoti/Saraswati normalization

### v1.2.6 – v1.2.6.2 (2026-02-14)
- Made street name attribute optional during file import with cross-street duplicate detection
- Added automatic 3D/Z-coordinate stripping for Turf.js compatibility and sample feature preview in the attribute selection dialog

### v1.2.4 (2026-02-13)
- **Critical Bug Fix**: Fixed issue where data loaded from IndexedDB would not display after page refresh

### v1.2.3 (2026-02-12)
- Introduced support for Lalitpur Metric House data via `geonep.com.np` with IndexedDB v3 persistence and self-healing DB validation

### v1.2.0 (2025-02-13)
- Implemented IndexedDB for file storage, enhanced API error handling, and improved restore notifications

### v1.1.0
- Initial fork for Nepal with Lalitpur Metropolitan City API integration, multi-format file import, and CRS transformation

## License

MIT License - See [LICENSE](LICENSE) file for details.

## Feedback and Support

For issues, suggestions, or contributions, please contact the author or open an issue on the project repository.
