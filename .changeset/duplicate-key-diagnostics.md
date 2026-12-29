---
"fluent-content-mapper": patch
---

Improve duplicate message key type diagnostics in `createMessages` and `createAsyncMessages` so TypeScript reports errors only on colliding modules and names the duplicate key instead of failing all elements with `never`.
