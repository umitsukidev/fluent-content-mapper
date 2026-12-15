---
"fluent-content-mapper": minor
---

Pass variables first and formatting options second for every message and attribute. Migrate `close({ locale: "ja" })` to `close({}, { locale: "ja" })`. Calls without options can still use `close()`. Dynamic async locale selections now combine the required variables of the possible messages.
