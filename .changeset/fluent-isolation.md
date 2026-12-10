---
"fluent-content-mapper": minor
---

Enable Fluent bidirectional isolation by default, matching `@fluent/bundle`. Formatted strings can now contain Unicode First Strong Isolate (`U+2068`) and Pop Directional Isolate (`U+2069`) characters around interpolated content. To restore the previous output, set `useIsolating: false` in `fluent({ useIsolating: false })` or in `tsconfig.json` under `contentMappers[].options` for `fluent-content-mapper`. An explicit Vite option takes precedence over the tsconfig setting.
