# fluent-content-mapper

[![NPM License](https://img.shields.io/npm/l/fluent-content-mapper)](https://github.com/umitsukidev/fluent-content-mapper/blob/main/LICENSE)
[![NPM Version (with dist tag)](https://img.shields.io/npm/v/fluent-content-mapper/latest)](https://www.npmjs.com/package/fluent-content-mapper)

A **TypeScript 7.1 Content Mapper**, **Bundler Plugin (`unplugin`)**, and **Node.js Loader** for [Project Fluent](https://projectfluent.org/) that lets you import `.ftl` files directly from anywhere in your codebase with full type safety—without generating `.ts` or `.d.ts` files on disk.

- **Zero Disk Codegen**: Uses TypeScript 7.1 Content Mappers to provide type definitions and source mappings in memory without generating `.ts` or `.d.ts` files on disk.
- **Full Fluent Compatibility**: Delegates runtime formatting, pluralization, and number/date localization to the official `@fluent/bundle` runtime.
- **Tree-Shakeable**: Unused messages and attributes are automatically tree-shaken from production bundles.
- **Scales from Single-Locale to Multi-Locale**: Start by importing a single `.ftl` file directly, then combine multiple locales with `createMessages` or `createAsyncMessages` whenever you need localization.

---

## Installation

```sh
pnpm add fluent-content-mapper
```

> [!NOTE]
> Direct `.ftl` imports require **TypeScript 7.1+** with Content Mappers support.

---

## Setup

### 1. `tsconfig.json`

Register `fluent-content-mapper` for `.ftl` files in `contentMappers`:

```json
{
    "compilerOptions": {
        "target": "ESNext",
        "module": "ESNext",
        "moduleResolution": "bundler",
        "strict": true
    },
    "contentMappers": [
        {
            "package": "fluent-content-mapper",
            "extensions": [".ftl"]
        }
    ]
}
```

When running type checking from the CLI, pass `--runExternalCode`:

```sh
tsc --noEmit --runExternalCode
```

### 2. Bundler Plugin (Vite, Rollup, Rolldown, Webpack, Rspack, esbuild, Bun)

Add the plugin matching your bundler to handle `.ftl` compilation:

```ts
// Vite example
import fluent from "fluent-content-mapper/vite";
import { defineConfig } from "vite";

export default defineConfig({
    plugins: [fluent({ defaultLocale: "en" })],
});
```

For other bundlers, import from the corresponding subpath (`fluent-content-mapper/rollup`, `/rolldown`, `/webpack`, `/rspack`, `/esbuild`, `/bun`, or `/unplugin`).

You can also configure `options.defaultLocale` in `tsconfig.json` instead of passing it to `fluent()`. Without a `defaultLocale`, calling a message requires `setLocale()`, `setLocaleResolver()`, `bindLocale()`, or `{ locale }`.

### 3. Node.js Direct Execution (No Bundler)

On Node.js 22.15+ (24+ / 26+ recommended), you can import `.ftl` files directly at runtime using `node:module` `registerHooks`—no bundler step required.

Preload via CLI with zero configuration (reads `tsconfig.json` automatically):

```sh
node --import fluent-content-mapper/node/register src/main.ts
```

Or register programmatically with explicit options and automatic cleanup:

```ts
import { registerFluentHooks } from "fluent-content-mapper/node";

using _hooks = registerFluentHooks({ defaultLocale: "en" });
const { welcome } = await import("./messages.ftl");
```

---

## Basic Usage (Single Locale)

You can place `.ftl` files anywhere in your project and import them directly.

### `src/messages.ftl`

```fluent
-brand-name = Fluent Mapper

app-title = { -brand-name } Portal

save-button = Save

# Greeting shown right after sign-in
welcome = Welcome, { $name }!

item-count = { NUMBER($count) } items

updated-at = Last updated: { DATETIME($date, dateStyle: "medium") }

# Attribute-only message
login-input =
    .placeholder = Enter your email
    .aria-label = Email address

# Message with both a value and attributes
search-box = Search
    .placeholder = Type a keyword...
```

### `src/main.ts`

```ts
import {
    appTitle,
    itemCount,
    loginInput,
    saveButton,
    searchBox,
    updatedAt,
    welcome,
} from "./messages.ftl";

// Message IDs are exported in camelCase
saveButton(); // => "Save"
appTitle(); // => "Fluent Mapper Portal"

// Argument types are inferred from Fluent syntax
welcome({ name: "Alice" }); // { name: string | number }
itemCount({ count: 1200 }); // { count: number }
updatedAt({ date: new Date() }); // { date: Date | number }

// Attributes are accessed as properties on the message export
loginInput.placeholder(); // => "Enter your email"
loginInput.ariaLabel(); // => "Email address"

// Messages with both a value and attributes support both call styles
searchBox(); // => "Search"
searchBox.placeholder(); // => "Type a keyword..."
```

### Combining Multiple `.ftl` Files

To access messages split across multiple `.ftl` files through a single namespace, pass them as an array to `createMessages`:

```ts
import { createAsyncMessages, createMessages } from "fluent-content-mapper";

import * as common from "@/ui-text/common.ftl";

import * as home from "./home.ftl";

const m = createMessages([common, home]);

m.welcome({ name: "Alice" }); // => "Welcome, Alice!"
m.close(); // => "Close"

// With dynamic imports
const loader = createAsyncMessages(() => [import("@/ui-text/common.ftl"), import("./home.ftl")]);
const loaded = await loader.load();
loaded.welcome({ name: "Alice" }); // => "Welcome, Alice!"
loaded.close(); // => "Close"
```

- Duplicate message IDs within the same array are reported as both TypeScript type errors and runtime errors. TypeScript checks every possible module in a union, regardless of the order of the imports.

---

## Multi-Locale Usage

No fixed directory layout or file naming convention is required. Import each locale's `.ftl` file normally and combine them with `createMessages` or `createAsyncMessages`.

### Synchronous Bundle with Static Imports (`createMessages`)

```ts
import { createMessages, setLocale } from "fluent-content-mapper";

import * as enCommon from "@/locales/en/common.ftl";
import * as jaCommon from "@/locales/ja/common.ftl";

import * as enHome from "./home.en.ftl";
import * as jaHome from "./home.ja.ftl";

const t = createMessages({
    en: [enCommon, enHome],
    ja: [jaCommon, jaHome],
});

setLocale("en");
t.welcome({ name: "Alice" }); // => "Welcome, Alice!"
t.close(); // => "Close"

// Specify a locale for an individual call
t.welcome({ name: "太郎" }, { locale: "ja" }); // => "ようこそ、太郎さん！"
t.close({}, { locale: "ja" }); // => "閉じる"
```

Message and attribute functions take variables first and formatting options second. For messages without variables, use `close()`, `close({}, { locale: "ja" })` or `close(undefined, { locale: "ja" })`. A first argument such as `{ locale: "ja" }` supplies a Fluent `$locale` variable.

- Locale maps, async loaders and shared terms use the same lookup rules. Runtime lookup canonicalizes tags with `Intl.getCanonicalLocales` and rejects duplicate canonical registrations.
- An exact match wins. Otherwise, a request can select one more specific tag at a subtag boundary. For example, `ja` can select `ja-JP`, and `zh-Hant` can select `zh-Hant-TW`. With only `en-US` and `en-GB`, requesting `en` is ambiguous. Requesting `ja-JP` with only `ja` registered also fails. Register an explicit key to resolve either error.
- Plural rules, `NUMBER`, `DATETIME` and independent shared term lookup use the requested canonical locale. Registration order never decides a match.
- Duplicate message IDs within the same locale array are reported as both TypeScript type errors and runtime errors. TypeScript checks every possible module in a union, regardless of the order of the imports.
- TypeScript statically verifies that the aggregated message keys and argument types match across all locales.

### Code-Split Bundle with Dynamic Imports (`createAsyncMessages`)

```ts
import { createAsyncMessages } from "fluent-content-mapper";

const loader = createAsyncMessages({
    en: () => [import("@/locales/en/common.ftl"), import("./home.en.ftl")],
    ja: () => [import("@/locales/ja/common.ftl"), import("./home.ja.ftl")],
});

// Load only the requested locale chunks on demand
const t = await loader.load("en");
t.welcome({ name: "Alice" }); // => "Welcome, Alice!"
t.close(); // => "Close"
```

`load` and `preload` share imports for requests that select the same registration. TypeScript checks literal tags case-insensitively and infers the selected module. Use canonical tags for aliases because TypeScript cannot perform the alias conversions provided by `Intl`.

Because this uses standard dynamic `import()`, bundlers split each locale into its own chunk automatically without extra configuration.

### SSR / Request-Scoped Locales

On servers handling concurrent requests, avoid mutating global state with `setLocale()`. Instead, use `setLocaleResolver` (with e.g. `AsyncLocalStorage` or your framework's request context) or `bindLocale`:

```ts
import { AsyncLocalStorage } from "node:async_hooks";

import { bindLocale, createMessages, setLocaleResolver } from "fluent-content-mapper";

import * as en from "./en.ftl";
import * as ja from "./ja.ftl";

const localeStorage = new AsyncLocalStorage<string>();
setLocaleResolver(() => localeStorage.getStore());

const messages = createMessages({ en: [en], ja: [ja] });

// Option 1: run each request inside AsyncLocalStorage
await localeStorage.run("ja", async () => {
    messages.welcome({ name: "太郎" }); // resolves "ja" for this request
});

// Option 2: bind a locale-specific view per request
const t = bindLocale(messages, "ja");
t.welcome({ name: "太郎" });
```

---

## Shared Terms

If you define shared terms (such as `-brand-name`) in separate `.ftl` files and reference them across multiple message files, configure `options.sharedTerms` in `tsconfig.json`. Both the bundler plugins and the Node.js loader automatically read this configuration from `tsconfig.json`, so you only need to define it in one place.

### Single / Common Term Files

```json
{
    "contentMappers": [
        {
            "package": "fluent-content-mapper",
            "extensions": [".ftl"],
            "options": {
                "sharedTerms": ["./src/terms.ftl"]
            }
        }
    ]
}
```

### Per-Locale Term Files

```json
{
    "contentMappers": [
        {
            "package": "fluent-content-mapper",
            "extensions": [".ftl"],
            "options": {
                "sharedTerms": {
                    "en": ["./src/locales/en/terms.ftl"],
                    "ja": ["./src/locales/ja/terms.ftl"]
                }
            }
        }
    ]
}
```

---

## IDE Experience & Static Analysis (Content Mapper)

The Content Mapper translates `.ftl` files into virtual TypeScript modules with full source mapping, enabling native editor features out of the box:

- **Hover Information**: Hovering over a message or attribute displays its Fluent message content (along with any attached `#` comment) as JSDoc.
- **Go to Definition**: Jump directly from any imported message or attribute in TypeScript to its definition in the `.ftl` file.
- **Diagnostics**: Reports syntax errors, duplicate message/term IDs, undefined term or message references, and circular references at the exact location in `.ftl`.

---

## Compiler API

`fluent-content-mapper/compiler` directly exposes the low-level compiler API for Fluent analysis and TypeScript / JavaScript code generation. Use it when you want to use only the Content Mapper functionality without depending on this package's standard runtime, or when building custom build integrations and runtime implementations.

Common use cases:

- **Use only the Content Mapper with a custom runtime**:
  Rely on the Content Mapper for type information while implementing your own runtime that conforms to the same type contract—either by overriding `runtimeImport` in `compileFtlToJs` or with your own code generation.
- **Custom bundlers, build systems, and static analysis tools**:
  Build integrations without `unplugin`, or create tools that inspect `.ftl` diagnostics (syntax errors, undefined references, circular references, etc.).
- **TypeScript versions without Content Mapper support**:
  Even on TypeScript versions earlier than 7.1, you can use `compileFtlToTs` to generate TypeScript code (type information) from `.ftl` files and share the same type contract.

### Exported Functions

- `compileFtlToTs(input: AnalyzeInput): CompileTsOutput` — Parses and analyzes `.ftl` source and returns `{ tsCode, mappings, diagnostics }`.
- `compileFtlToJs(input: AnalyzeInput): CompileJsOutput` — Parses and analyzes `.ftl` source and returns `{ jsCode, diagnostics }`.
- `generateSharedTermsJs(input: SharedTermsJsInput): SharedTermsJsOutput` — Generates the shared-terms ES module and returns `{ jsCode, diagnostics }`.

```ts
import {
    compileFtlToJs,
    compileFtlToTs,
    generateSharedTermsJs,
} from "fluent-content-mapper/compiler";

const source = "welcome = Welcome, { $name }!\n";

// Emit TypeScript code, source mappings, and diagnostics
const tsResult = compileFtlToTs({
    fileName: "messages.ftl",
    source,
});
// => {
//   tsCode: `export declare const welcome: (args: { readonly name: string | number }, options?: FormatOptions) => string; ...`,
//   mappings: [[...], ...],
//   diagnostics: [],
// }

// Emit a tree-shakeable ES module (with an optional custom runtime)
const jsResult = compileFtlToJs({
    fileName: "messages.ftl",
    source,
    runtimeImport: "./my-fluent-runtime",
});
// => {
//   jsCode: `import { ... } from "./my-fluent-runtime"; ...`,
//   diagnostics: [],
// }

// Emit the shared-terms ES module
const sharedTermsResult = generateSharedTermsJs({
    sharedTerms: [{ path: "terms.ftl", source: "-brand = Fluent Mapper\n" }],
});
// => {
//   jsCode: `import { defineTerm } from "fluent-content-mapper/runtime"; ...`,
//   diagnostics: [],
// }
```

---

## Conventions & API Summary

### Export Naming

| FTL Definition                               | TypeScript Export                         | Notes                                            |
| -------------------------------------------- | ----------------------------------------- | ------------------------------------------------ |
| `save-button = ...`                          | `saveButton()`                            | Message IDs are converted to `camelCase`         |
| `login-input =` + `.aria-label = ...`        | `loginInput.ariaLabel()`                  | Attributes are exposed as `camelCase` properties |
| `search-box = Search` + `.placeholder = ...` | `searchBox()` / `searchBox.placeholder()` | Both value and attributes are callable           |
| `-brand-name = ...`                          | _(not exported)_                          | Resolved for term references                     |

### Variable Type Inference

| Usage in FTL                                | Inferred Argument Type |
| ------------------------------------------- | ---------------------- |
| `{ NUMBER($count) }`                        | `number`               |
| `{ DATETIME($date) }`                       | `Date \| number`       |
| `{ $name }` / selectors / other expressions | `string \| number`     |

### Package Entry Points

| Entry Point                                                                     | Purpose                                                                                                    |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `fluent-content-mapper`                                                         | `createMessages`, `createAsyncMessages`, `bindLocale`, `setLocale`, `setLocaleResolver`, `getLocale`, etc. |
| `fluent-content-mapper/runtime`                                                 | `@fluent/bundle` wrapper and runtime primitives used by compiled modules                                   |
| `fluent-content-mapper/compiler`                                                | Low-level compiler API (`compileFtlToTs`, `compileFtlToJs`, `generateSharedTermsJs`) and types             |
| `fluent-content-mapper/(vite\|rollup\|rolldown\|webpack\|rspack\|esbuild\|bun)` | Default export (`fluent`) plugin for each supported bundler                                                |
| `fluent-content-mapper/unplugin`                                                | Unified `unplugin` instance                                                                                |
| `fluent-content-mapper/node`                                                    | `registerFluentHooks` programmatic Node.js `registerHooks` loader                                          |
| `fluent-content-mapper/node/register`                                           | Zero-config preload entry for `node --import fluent-content-mapper/node/register`                          |

## Acknowledgements

This project builds upon the foundations and insights provided by the following projects, their creators, and their contributors:

- [Project Fluent](https://projectfluent.org/) — for its expressive, declarative language for human-readable text.
- [Paraglide JS](https://paraglidejs.com/) — for inspiring the API design of this project.
- [TypeScript](https://github.com/microsoft/TypeScript) — for introducing Content Mappers and opening up new possibilities for language integration.
- [unplugin](https://github.com/unjs/unplugin) — for making bundler-agnostic integration possible.
- [wasm-bindgen](https://github.com/wasm-bindgen/wasm-bindgen) — for enabling seamless interoperability between Rust and JavaScript.

Special thanks to the maintainers and contributors who make these projects possible.
