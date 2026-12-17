---
"fluent-content-mapper": patch
---

Avoid hitting TypeScript's type instantiation depth limit when merging many Fluent modules in `createMessages` and `createAsyncMessages`.
