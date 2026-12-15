---
"fluent-content-mapper": patch
---

Resolve `tsconfig.json` and relative plugin `sharedTerms` paths from esbuild's `absWorkingDir` or the webpack and Rspack compiler `context` when building a package from a different working directory.
