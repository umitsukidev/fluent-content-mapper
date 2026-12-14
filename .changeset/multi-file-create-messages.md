---
"fluent-content-mapper": minor
---

Support aggregating multiple `.ftl` modules in `createMessages` and `createAsyncMessages` via array inputs for both single-locale and multi-locale usage, with compile-time and runtime duplicate message ID detection. This is a breaking change for existing multi-locale `createMessages` and `createAsyncMessages` callers, which now pass arrays of modules or module promises per locale.
