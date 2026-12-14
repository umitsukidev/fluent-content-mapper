---
"fluent-content-mapper": patch
---

Normalize non-identifier characters in internal constant prefixes so BCP 47 locales with hyphens (such as `en-US` or `zh-Hant`) generate valid JavaScript for per-locale shared terms.
