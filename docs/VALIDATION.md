# Validation

## Build, installation and tests

- Node.js 24.22.1 on Bazzite 45 x86-64. Lockfile installation from the npm cache and TypeScript compilation succeeded.
- The local test suite passed **18 tests**. These tests cover individual rules, false-positive regressions, parser failures, the Node worker lifecycle, cancellation, report formats, Unicode and space-containing filesystem paths, generated paths, unsaved buffers, multi-root scans and scoped settings.
- The VS Code 1.151.0 CLI installed the unsigned offline-built VSIX into a temporary extensions directory and listed `yesss-star.performance-radar@1.0.0`. The package checksum passed.
- The desktop host integration test could not run in the sandbox. Electron exited at `sandbox_host_linux.cc` with `Operation not permitted`. The suite in `test/extension-host.cjs` waits for an explicit completion marker to distinguish assertions from a detached CLI.
- Windows, macOS and Linux desktop jobs are configured in GitHub Actions. Flatpak, VSCodium, WSL, Remote SSH, Dev Containers and other distributions and architectures still need direct validation. No live editor screenshot is included.
- Offline packaging used the local fallback script because `@vscode/vsce` was unavailable in the npm cache. The GitHub Actions workflow uses official `vsce` for release packages.

## Dependencies and privacy

The only runtime dependency is TypeScript 6.0.3 under Apache-2.0. Its bundled license and third-party notices remain in the VSIX. The compiler runs in a worker and loads no project dependencies. The checked-in VS Code 1.100 declaration is a build-time input, distributed with its upstream MIT license. Its Git blob matches the versioned upstream declaration.

The online npm audit could not reach the registry because DNS failed. A cached install does not establish current vulnerability status. The release workflow repeats the online audit.

## Scan benchmark

Bazzite 45 (Linux 6.18.68-ogc1.1.fc45.x86_64), Intel Core i7-12700H, 15,641 MiB RAM, Node.js 24.22.1. Run `npm run benchmark` from the repository root to reproduce.

Each row is the median of three independent Node processes scanning generated TypeScript service modules structured into packages. The filesystem, workspace walker, worker, result cache and analysis code are real. The VS Code API calls use a test double. Activation counts loading and registering the extension in that host. Workspace time includes discovery, reads, analysis and diagnostic projection. Peak RSS includes the worker and host process. Cancellation times a workspace scan cancelled shortly after dispatch and does not characterize cancellation under all workloads.

| Files | Source bytes | Cold activation (ms) | Cold workspace (ms) | Cached 25-file folder (ms) | Changed file (ms) | Cancel settle (ms) | Peak RSS (MiB) | RSS above activation (MiB) | Findings |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 30 | 15140 | 7.87 | 234.18 | 2.27 | 2.44 | 0.1 | 143.22 | 88.25 | 60 |
| 300 | 151690 | 7.22 | 454.12 | 3.95 | 2.28 | 0.13 | 220.74 | 165.86 | 600 |
| 1500 | 759390 | 7.31 | 1184.59 | 4.51 | 2.35 | 0.26 | 270.78 | 215.59 | 3000 |

The compiler is loaded by the worker on first use. Keeping rule metadata separate reduced the pre-scan activation cost in this harness. The worker uses a bounded young-generation heap and a cache with an entry and approximate byte cap. The generated repositories do not model every production codebase or the editor’s own overhead.
