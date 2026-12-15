---
"fluent-content-mapper": minor
---

Resolve messages, async imports and shared terms by canonical locale. Requests must match exactly or select a unique more specific registration. Register explicit locale keys where you previously relied on a parent language or the first shared term. Ambiguous, missing and duplicate canonical locales now produce errors. Invalid or duplicate canonical `sharedTerms` keys are reported during configuration validation.
