# Architecture Overview

## 1. Bird's-Eye View and Mental Model

`fluent-content-mapper` is a library and compiler integration layer that lets TypeScript projects import Project Fluent (`.ftl`) files directly with full type safety—**without generating `.ts` or `.d.ts` files on disk**.

The core architectural idea is that **a single `.ftl` source feeds two distinct paths—the type-checking / IDE path and the build / execution path—while a single Rust / WebAssembly analysis and codegen core powers both**.

```mermaid
flowchart LR
    FTL[".ftl files / Shared terms"] --> Core["Analysis & Codegen Core (Rust / WASM)"]

    Core -->|"Virtual TS + source map + diagnostics"| Mapper["TypeScript 7.1 Content Mapper"]
    Mapper --> IDE["tsc / IDE (type checking, hover, go-to-definition)"]

    Core -->|"Tree-shakeable ES Module"| Compiler["Shared Compiler Layer (config, diagnostics, cache)"]
    Compiler --> Bundler["Bundler Integration (unplugin targets)"]
    Compiler --> NodeLoader["Node.js Direct Loader (registerHooks)"]

    Bundler --> Runtime["Universal Runtime (@fluent/bundle wrapper)"]
    NodeLoader --> Runtime
```

- **Type-checking / IDE path**: Provides in-memory virtual TypeScript modules and UTF-16 source maps through the TypeScript 7.1 Content Mapper protocol.
- **Build / execution path**: Compiles `.ftl` files into tree-shakeable ES modules via `unplugin`-based bundlers or the Node.js module loader, backed by the universal runtime.

---

## 2. Layer Structure and Responsibility Boundaries

### Analysis & Codegen Core (Rust / WebAssembly)

The single source of truth from Fluent syntax parsing to output emission.

- Parses `.ftl` syntax, resolves message, term, and variable references, and extracts diagnostics such as cycles and undefined references.
- Computes strongly connected components (SCCs) over the internal reference graph to safely group mutually referencing definitions.
- Emits both type-checking virtual TypeScript (with UTF-16 source maps) and execution ES modules (including shared-term modules) from the same analysis implementation.

### Shared Term Namespaces and Dependencies

Shared terms and local definitions form a single namespace for each consuming FTL module and locale. The analyzer enforces uniqueness at compile time. Neither local definitions nor import order take precedence.

Modules share the resource definitions for shared terms. Because a reference can resolve to different definitions depending on the consuming module and locale, the compiler resolves dependencies independently for each combination.

Separating resource definitions from dependency resolution allows local and shared definitions to reference each other while preserving resource sharing, tree-shaking, and lazy registration.

### Type-Checking Integration (TypeScript 7.1 Content Mapper)

The process boundary bridging the TypeScript compiler / editor and the WASM core.

- Runs as a JSON-RPC server over stdio and tracks per-project configuration (such as resolved shared terms).
- Returns `dynamicConfig` fingerprints (`configIdentity`) and watched file lists so changes to shared terms propagate immediately into the type system.
- Keeps all generated TypeScript and diagnostics in memory without writing intermediate files to disk.

### Shared Compiler Layer (Common Build / Execution Foundation)

The configuration, compilation, and caching layer shared by bundlers and the Node.js loader.

- Merges `tsconfig.json` settings with explicit plugin or loader options to resolve the effective configuration.
- Coordinates `.ftl` compilation, virtual shared-terms module generation, and location-aware diagnostic formatting.
- **Owns an in-memory cache of shared-term file contents and exposes cache invalidation hooks**, eliminating repeated synchronous file I/O on every `.ftl` transformation.

### Bundler Integration Layer (`unplugin`)

A thin adapter connecting the shared compiler layer to build tools.

- Exposes entry points for the supported `unplugin` targets (`vite`, `rollup`, `rolldown`, `webpack`, `rspack`, `esbuild`, `bun`, and `unplugin` itself).
- Abstracts bundler-specific conventions such as virtual module ID handling for shared terms.
- Declares `moduleSideEffects: false` on supporting bundlers (such as Rollup, Vite, and Rolldown) to preserve tree-shaking of unused messages.
- Connects host file-watching mechanisms (Vite dev server HMR watchers as well as build-watch `addWatchFile` / `watchChange` hooks) to invalidate the shared-term cache and dependent modules when shared terms or `tsconfig.json` change.

### Node.js Direct Execution Loader

Enables direct `.ftl` imports in Node.js without a bundler step.

- Uses synchronous Node.js Module Customization Hooks (`registerHooks` from `node:module`, targeting Node.js 22.15+ / 24+ / 26+) to resolve and load `.ftl` files and the virtual shared-terms module directly as ESM.
- Splits side-effect behavior into two clear entry points:
    - **Programmatic API (`fluent-content-mapper/node`)**: Side-effect-free API supporting explicit options and teardown (including `using`-based disposal).
    - **CLI preload entry (`fluent-content-mapper/node/register`)**: Zero-config entry with registration side effects for `node --import fluent-content-mapper/node/register ...` (explicitly marked in `package.json` `sideEffects`).

### Universal Runtime

The lightweight, environment-agnostic runtime invoked by compiled ES modules.

- Delegates actual message formatting, plural selection, and number/date localization to `@fluent/bundle`.
- Maintains an isolated scope per `.ftl` module and registers messages and terms lazily on demand, avoiding upfront registration cost and bundle bloat for unused definitions.
- Resolves locales in precedence order: per-call explicit option > request-scoped resolver / global locale > `defaultLocale`.
- Provides multi-locale composition helpers for static bundles, code-split async loading, and SSR request-bound views.

---

## 3. Architectural Invariants

1. **Respect Fluent Semantics and Avoid Arbitrary Restrictions**
   This library remains a thin wrapper over Project Fluent (`@fluent/bundle`) and never alters or reimplements Fluent's runtime semantics. Using this tooling must not impose unnecessary constraints on Fluent syntax, directory layout, or file naming conventions.
2. **Zero Disk Codegen**
   No generated `.ts` or `.d.ts` files are written to disk. Type information and source maps flow in memory via the Content Mapper, and executable modules flow in memory via bundlers or the Node.js loader.
3. **Single Analysis Core for Type and Runtime Consistency**
   Export naming (`camelCase` conversion rules), argument type inference, and diagnostics are derived from the same Rust/WASM analysis implementation, preventing drift between TypeScript signatures and runtime behavior.
4. **Tree-Shaking and Lazy Registration**
   Generated modules separate definitions by message and attribute, grouping cyclic internal dependencies as SCC-level lazy resource handles. Bundlers can eliminate unused exports, and remaining messages register only their required dependencies on first use.
5. **Separation of Cache Ownership and Invalidation Triggers**
   The shared compiler layer owns the in-memory shared-terms cache and invalidation API, while host integrations (dev server watchers, build-watch hooks) trigger invalidation. Missing-file error states are never cached so newly created files recover immediately.
6. **Separation of Browser-Facing and Node.js-Only Code**
   Code distributed to browsers (such as the universal runtime) avoids Explicit Resource Management (`using` / `await using`) for Safari compatibility, whereas Node.js-only modules (loader handles, scripts, tests) use disposable resource management.
7. **Separation of I/O, State, and Pure Computation**
   Domain logic computes results from explicit inputs, independently of filesystem access and mutable application state. Integration boundaries isolate environment-specific operations. Stateful components manage the lifecycle of the state they own and coordinate these operations.

    Each arrow points from a component to what it depends on. Pure domain logic has no dependency on state management or I/O.

    ```mermaid
    flowchart TD
        Integration["Host Integration"] --> Coordination["State & Coordination"]
        Coordination --> Domain["Pure Domain Logic"]
        Coordination --> IO["Environment-Specific I/O"]
        IO --> External["External Environment"]
    ```

---

## 4. Module Map

| Area / Directory                   | Responsibility                                                                                                                                                                      |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/rust/` & `src/compiler/core/` | `.ftl` parsing, reference/SCC resolution, virtual TS + source map emission, tree-shakeable JS emission, shared-terms module generation, and WASM bindings (exposed as `./compiler`) |
| `src/mapper/`                      | TypeScript 7.1 JSON-RPC Content Mapper server, project state tracking, and dynamic configuration watching                                                                           |
| `src/runtime/`                     | Universal runtime (`.`, `./runtime`): `@fluent/bundle` wrapper, lazy scopes, locale resolution, multi-locale composition, and SSR helpers                                           |
| `src/compiler/`                    | Configuration merging (`tsconfig.json` + explicit options), diagnostic formatting, shared compilation entry, and shared-term caching & invalidation                                 |
| `src/bundler/`                     | `unplugin`-based bundler integration (`vite`, `rollup`, `rolldown`, `webpack`, `rspack`, `esbuild`, `bun`, `unplugin`) and watch integration                                        |
| `src/node/`                        | Node.js `registerHooks` direct execution loader (`node`, `node/register`)                                                                                                           |

---

## 5. Testing Architecture

### 5.1. Unit and End-to-End Testing Boundaries

Unit tests verify domain logic and state transitions using explicit, in-memory inputs. They run independently of the host filesystem and external tools.

The end-to-end suite verifies integration with real filesystems, host environments, and external tools through the package as distributed to users. It exercises the same module resolution path as a consumer application, from loading public entry points to resolving the runtime imported by generated modules and integrating with TypeScript.

Coverage is split along the two paths of the library:

- **Build / execution path (`build`, `dev`)**: Runs the same application across each supported bundler and Node.js direct execution to verify rendered translations, tree-shaking, lazy loading, and live updates during development.
- **Type-checking / IDE path (`content-mapper`, `typecheck`, `lsp`)**: Verifies the Content Mapper JSON-RPC protocol, `tsc --noEmit --runExternalCode` type checking and diagnostics, and IDE features (go-to-definition, hover, and completion) over `tsc --lsp -stdio`.

### 5.2. Responsibilities of the Shared Suite and Adapters

```mermaid
flowchart LR
    Fixture["Shared fixture"] --> Suite["Shared test suite"]
    Suite -->|Actions| Bundler["Bundler adapters"]
    Suite -->|Actions| Node["Node.js direct execution adapter"]
    Bundler -->|Runtime results, build artifacts, rendered output| Suite
    Node -->|Runtime results| Suite
```

On the build / execution path, environment-specific details are isolated behind adapters so every target is evaluated against the same expectations:

- **Fixtures** provide the application code, Fluent resources, and configuration shared across environments. Each test runs independently, unaffected by changes or cached state from other tests.
- **The shared suite** defines user actions and expected outcomes. It evaluates observations from each environment against the same criteria.
- **Adapters** translate those actions into calls to each environment's APIs and return observations to the suite. They encapsulate environment-specific behavior and leave expectations to the shared suite.

On the type-checking / IDE path, dedicated fixtures run in the same packaged consumer environment and connect directly to the Content Mapper and TypeScript LSP over JSON-RPC to verify diagnostics, source mappings, hover documentation, and completions.

### 5.3. Compatibility Guarantees

- **Consistent runtime behavior** — Given the same inputs and configuration, every supported bundler and direct execution in Node.js produce the same translations.
- **Tree-shaking and lazy loading** — Each bundler can eliminate unused definitions from its output. Resources for lazy-loaded locales stay out of the initial bundle and load on demand.
- **Updates during development** — Changes to Fluent resources or configuration invalidate affected caches and propagate to dependent modules. Watch builds update their output and development servers refresh the rendered content without requiring a restart or manual reload.
- **Type safety and IDE experience** — Across direct imports, single- and multi-locale `createMessages`, `createAsyncMessages`, and `bindLocale`, type checking, Fluent diagnostics, go-to-definition to `.ftl` message and attribute declarations, hover documentation, and completions behave consistently.

Every newly supported environment runs the existing shared suite. Each new shared feature adds coverage to that suite so that the same guarantees hold across all applicable environments.
