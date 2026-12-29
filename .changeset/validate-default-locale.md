---
"fluent-content-mapper": patch
---

Validate `defaultLocale` with `Intl.getCanonicalLocales()` during compiler configuration and report diagnostic code `1008` for invalid locale tags across the Content Mapper, bundler plugins, and Node.js loader.
