---
"fluent-content-mapper": patch
---

Cache shared term file reads across `.ftl` compilations and invalidate the cache when shared term files or `tsconfig.json` change in both dev and build watch modes.
