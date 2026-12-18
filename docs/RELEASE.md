# Performance Radar 1.0.0

Find JavaScript and TypeScript performance risks with source-level explanations.

- Flag repeated searches, sorts and copies inside loops.
- Find awaits, fetch requests and recognizable Prisma queries during iteration.
- Report synchronous Node.js filesystem calls inside async functions and inline callbacks on custom JSX components.
- See potential hotspots ranked by finding count. The scanner does not measure application performance.

**Languages** · JavaScript, TypeScript, JSX and TSX.

**Platforms** · Universal desktop VSIX targeting VS Code 1.100+. See the repository’s validation notes and workflow runs for evidence. Browser and virtual workspaces are unsupported.

**Install** · Download the VSIX asset. In VS Code, open Extensions → the three-dot menu → **Install from VSIX…**. From a terminal use `code --install-extension path-to-file.vsix` or `codium --install-extension path-to-file.vsix`.

**Integrity** · Compare the downloaded file’s SHA-256 against the attached `SHA256SUMS`.

## Known limitations

- All results are potential. A pattern may be harmless on representative inputs. A custom receiver can implement methods such as `find` or `sort` differently.
- The static complexity example assumes ordinary arrays and a worst-case full search. Loop sizes can be fixed, correlated or independent.
- Database coverage requires an imported Prisma client bound as a top-level constant. React coverage is limited to inline callbacks on custom JSX components.
- Runtime profiling, recursion analysis, broad memory and resource lifetime checks, layout thrashing and Lua/Luau rules are outside this release.
