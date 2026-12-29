---
"fluent-content-mapper": patch
---

Bound the per-module `FluentBundle` cache in `createFluentScope()` with an LRU eviction policy to prevent unbounded memory growth across dynamic locales.
