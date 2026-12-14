---
"fluent-content-mapper": minor
---

Disallow `then` as a message or attribute export name to prevent Promise/thenable interference with dynamic `import()` and `createAsyncMessages()`, and disallow `eval` and `arguments` as top-level message export names in strict-mode ES modules.
