---
"fluent-content-mapper": patch
---

Parse `tsconfig.json` with `jsonc-parser` so trailing commas followed by comments, UTF-8 BOMs, and CR-only line endings are handled consistently with TypeScript.
