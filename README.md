<p align="center"><img width="112" src="assets/icon.png" alt="Performance Radar logo"></p>
<h1 align="center">Performance Radar</h1>
<p align="center">Find JavaScript and TypeScript performance risks with source-level explanations.</p>
<p align="center">
  <a href="https://github.com/YESSS-STAR/performance-radar/actions/workflows/verify.yml"><img alt="Verify workflow" src="https://github.com/YESSS-STAR/performance-radar/actions/workflows/verify.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-6551b8"></a>
</p>
<p align="center"><img width="920" src="assets/banner.png" alt="Performance Radar · Local static analysis for JavaScript and TypeScript"></p>

- Flag repeated searches, sorts and copies inside loops.
- Find awaits, fetch requests and recognizable Prisma queries during iteration.
- Report synchronous Node.js filesystem calls inside async functions and inline callbacks on custom JSX components.
- See potential hotspots ranked by finding count. The scanner does not measure application performance.

The activity-bar panel and **Problems** link findings to the source. Group by file or category, search, filter, cancel scans and export current findings to JSON, Markdown, CSV or SARIF. Manual scan history shows the most recent ten scans from the session.

## Install

Desktop VS Code 1.100 or later.

### A. Install from GitHub Releases

1. Open [the latest GitHub Release](https://github.com/YESSS-STAR/performance-radar/releases/latest).
2. Download the `performance-radar-<version>.vsix` asset.
3. Open **Extensions** in VS Code and select the three-dot menu.
4. Choose **Install from VSIX…**, select the downloaded file and reload if prompted.

Compare the VSIX’s SHA-256 with the accompanying `SHA256SUMS` to verify the download.

### B. Install from a terminal

Open a terminal in the directory containing the package. Replace the version below with the downloaded version.

**Windows PowerShell**

```powershell
code --install-extension ".\performance-radar-1.0.0.vsix"
Get-FileHash -Algorithm SHA256 ".\performance-radar-1.0.0.vsix"
```

**macOS or Linux**

```sh
code --install-extension "./performance-radar-1.0.0.vsix"
```

On macOS select **Shell Command: Install 'code' command in PATH** from the Command Palette, then open a new terminal. If the command is unavailable, use the Extensions menu. VSCodium users can substitute `codium` for `code`.

On Linux, including Bazzite, use the Flatpak app’s file picker if the downloaded file is outside its filesystem permissions.

```sh
flatpak run com.visualstudio.code --install-extension "$PWD/performance-radar-1.0.0.vsix"
flatpak run com.vscodium.codium --install-extension "$PWD/performance-radar-1.0.0.vsix"
```

The app identifiers are documented by [Flathub for VS Code](https://flathub.org/en/apps/com.visualstudio.code) and [VSCodium](https://vscodium.com/install). Flatpak installation still needs validation.

### C. Install from an extension registry

Marketplace and Open VSX publication require publisher access. See [publishing instructions](docs/PUBLISHING.md).

## Quick start

1. Open the [example folder](examples) as a workspace.
2. Select **Performance Radar** in the Activity Bar and click **Scan Workspace**.
3. Open a finding to jump to its source. Hover over a finding to read its explanation and suggested action.
4. Use **Ignore Finding** from the findings context menu to dismiss one occurrence. **Reset Ignored Findings** clears saved dismissals for the workspace.

## Supported languages and rules

| Language | Coverage |
| --- | --- |
| JavaScript, ESM, CommonJS | Rules below where applicable |
| TypeScript, MTS, CTS | Rules below where applicable |
| JSX, TSX | JSX-aware parsing and applicable rules below |
| Python, Lua, Luau and other languages | No analyzer in this release |

| ID | Finding | Priority | Evidence |
| --- | --- | --- | --- |
| PR001 | Nested explicit loops | Medium | Bounds and early exits matter |
| PR002 | Repeated linear search | Medium | Recognizable search method |
| PR003 | Sorting in a loop | Medium | Collection and comparator may vary |
| PR004 | Copy-like operation in a loop | Medium | Recognizable array spread or method |
| PR005 | Await in a loop | Low | Ordering or dependencies may require sequential execution |
| PR006 | Synchronous Node.js filesystem call in async code | High | Built-in import binding |
| PR007 | Fetch in a loop | Medium | Global fetch binding |
| PR008 | Inline callback on a custom JSX component | Low | Callback identity may affect memoization |
| PR009 | Prisma query in a loop | Medium | Direct Prisma client constructor binding |

```ts
for (const id of ids) {
  const row = rows.find(item => item.id === id); // PR002
  if (row) render(row);
}
```

With stable, unique IDs, building a lookup once can avoid repeated searches.

```ts
const byId = new Map(rows.map(row => [row.id, row]));
for (const id of ids) {
  const row = byId.get(id);
  if (row) render(row);
}
```

For ordinary arrays, the first example has a static upper estimate of O(n × m) for n outer iterations and m candidates per search. The map adds memory use. Duplicate IDs and equality semantics can change behavior. Review ordering, dependencies and side effects before changing a sequential await to concurrent work.

## Platform compatibility

The universal VSIX uses a Node.js workspace extension host and has no platform-specific binaries.

| Environment | Validation |
| --- | --- |
| Bazzite 45 Linux x86-64 | See the [validation notes](docs/VALIDATION.md). |
| Windows, macOS and other Linux distros or architectures | Cross-platform desktop workflow configured. See [workflow runs](https://github.com/YESSS-STAR/performance-radar/actions/workflows/verify.yml) for validation. |
| WSL, Remote SSH, Dev Containers and VSCodium | Designed around the workspace extension host. These configurations need validation. |
| Browser-based VS Code and virtual workspaces | Unsupported. Scanning uses filesystem-backed workspaces and Node.js workers. |

## Settings

Search for **Performance Radar** in Settings. Each key uses the `performanceRadar.` prefix.

| Setting | Default | Behavior |
| --- | --- | --- |
| `mode` | `"save"` | Choose `manual`, `save` or debounced `edit`. |
| `debounceMs` | `550` | Time before analyzing an edited buffer. |
| `exclude` | `[]` | Additional workspace-relative gitignore-style exclusions. |
| `disabledRules` | `[]` | Rule identifiers to suppress. |
| `maxFileBytes` | `512000` | Maximum UTF-8 source bytes per file. |
| `maxFiles` | `5000` | Maximum files checked per workspace root or selected folder. |
| `decorations` | `true` | Theme-aware overview-ruler markers. |

## Limitations and troubleshooting

- All results are potential. A pattern may be harmless on representative inputs. A custom receiver can implement methods such as `find` or `sort` differently.
- The static complexity example assumes ordinary arrays and a worst-case full search. Loop sizes can be fixed, correlated or independent.
- Database coverage requires an imported Prisma client bound as a top-level constant. React coverage is limited to inline callbacks on custom JSX components.
- Runtime profiling, recursion analysis, broad memory and resource lifetime checks, layout thrashing and Lua/Luau rules are outside this release.
- Workspace scans skip common dependency and build folders, generated files and symlink entries. The ignore matcher handles common directory-local `.gitignore` patterns. Global Git excludes, tracked-file exceptions and some Git wildcard edge cases are outside the scanner’s subset.
- The scanner uses a single worker and caches up to 1,024 results or about 8 MB. It retains up to 250 findings per file and 10,000 per scan. Inspect **Output → Performance Radar** for read failures, parse errors and skips.
- Analysis requires a trusted, filesystem-backed workspace. Open editor contents take priority over saved files.
- Analysis, findings and reports stay local. The extension collects no telemetry.

## Develop and contribute

Use Node.js 24.

```sh
npm ci
npm test
npm run test:integration
npm run benchmark
```

The desktop test requires an installed VS Code and a display. Set `VSCODE_CLI` to the desktop binary if needed. See [validation notes](docs/VALIDATION.md), the [contribution guide](CONTRIBUTING.md) and the [MIT license](LICENSE).
