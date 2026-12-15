---
"fluent-content-mapper": minor
---

Pass variables first and formatting options second for every message and attribute. Migrate `message({ locale: "ja" })` to `message({}, { locale: "ja" })`. Calls without options can still use `message()`. Dynamic async locale selections now combine the required variables of the possible messages.
