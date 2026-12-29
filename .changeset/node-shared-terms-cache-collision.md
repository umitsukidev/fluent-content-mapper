---
"fluent-content-mapper": patch
---

Scope the virtual shared-terms module URL per `registerFluentHooks()` registration so re-registering Node.js hooks with different `sharedTerms` options does not reuse a cached virtual module.
