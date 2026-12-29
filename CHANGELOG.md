# fluent-content-mapper

## 0.7.5

### Patch Changes

- [#151](https://github.com/umitsukidev/fluent-content-mapper/pull/151) [`4232a73`](https://github.com/umitsukidev/fluent-content-mapper/commit/4232a731f9fe5529de55f701594cde7bbbc05a06) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Support `${configDir}` substitution in `sharedTerms` paths configured in `tsconfig.json`, matching TypeScript's `extends` resolution semantics across the Content Mapper, bundler plugins, and Node.js loader.

- [#152](https://github.com/umitsukidev/fluent-content-mapper/pull/152) [`183dbae`](https://github.com/umitsukidev/fluent-content-mapper/commit/183dbaec991da60a3d6d8fe223aaa8fa75c27643) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Improve duplicate message key type diagnostics in `createMessages` and `createAsyncMessages` so TypeScript reports errors only on colliding modules and names the duplicate key instead of failing all elements with `never`.

- [#153](https://github.com/umitsukidev/fluent-content-mapper/pull/153) [`bf1e6c6`](https://github.com/umitsukidev/fluent-content-mapper/commit/bf1e6c61adb28dbc4638f0ffaa91460876929864) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Add static Fluent diagnostics (code `1009`) for missing required term arguments, unknown named arguments, and positional arguments on term calls while preserving default-variant selection, term-to-message scoping, and multi-locale shared term semantics without false positives.

## 0.7.4

### Patch Changes

- [#145](https://github.com/umitsukidev/fluent-content-mapper/pull/145) [`9f8903d`](https://github.com/umitsukidev/fluent-content-mapper/commit/9f8903df7d8f770bd5e88d84d98cb6b1a104360f) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Bound the per-module `FluentBundle` cache in `createFluentScope()` with an LRU eviction policy to prevent unbounded memory growth across dynamic locales.

- [#146](https://github.com/umitsukidev/fluent-content-mapper/pull/146) [`a0174a5`](https://github.com/umitsukidev/fluent-content-mapper/commit/a0174a5c653f35820002919a1b9be5f1e34739bf) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Scope the virtual shared-terms module URL per `registerFluentHooks()` registration so re-registering Node.js hooks with different `sharedTerms` options does not reuse a cached virtual module.

- [#148](https://github.com/umitsukidev/fluent-content-mapper/pull/148) [`f5c81cb`](https://github.com/umitsukidev/fluent-content-mapper/commit/f5c81cb75e1192290766be1c86b15c3b2640b057) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Preserve `transform` hook filters in the Vite, Rollup, and Rolldown bundler adapters and `load` hook filters in the Vite and Rolldown adapters while keeping `moduleSideEffects: false`.

- [#147](https://github.com/umitsukidev/fluent-content-mapper/pull/147) [`c001a20`](https://github.com/umitsukidev/fluent-content-mapper/commit/c001a20a7e5f73a9bc623cb1ec1bad212040d76b) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Validate `defaultLocale` with `Intl.getCanonicalLocales()` during compiler configuration and report diagnostic code `1008` for invalid locale tags across the Content Mapper, bundler plugins, and Node.js loader.

## 0.7.3

### Patch Changes

- [#133](https://github.com/umitsukidev/fluent-content-mapper/pull/133) [`b7ea992`](https://github.com/umitsukidev/fluent-content-mapper/commit/b7ea99245057c2ad1f92258dc9a926bbb8cfbbd8) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Expand hover type signatures for dynamically loaded Fluent messages with attributes instead of displaying the internal `LoadedEntry` alias.

- [#132](https://github.com/umitsukidev/fluent-content-mapper/pull/132) [`86d635f`](https://github.com/umitsukidev/fluent-content-mapper/commit/86d635fb21ba16e7af3cbc852b7d717223aae344) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Declare `engines.node` (`>=22.12.0`) in `package.json`.

- [#130](https://github.com/umitsukidev/fluent-content-mapper/pull/130) [`bf823bb`](https://github.com/umitsukidev/fluent-content-mapper/commit/bf823bbb0a4ddcad2ff1d0216ebceb70717345ae) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Avoid hitting TypeScript's type instantiation depth limit when merging many Fluent modules in `createMessages` and `createAsyncMessages`.

- [#131](https://github.com/umitsukidev/fluent-content-mapper/pull/131) [`d168f83`](https://github.com/umitsukidev/fluent-content-mapper/commit/d168f83b7cafcf5cc2b7e1eb4fc63045eecfb343) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Support `.ftl` and shared term files starting with a UTF-8 BOM while preserving UTF-16 source map and diagnostic positions.

## 0.7.2

### Patch Changes

- [#128](https://github.com/umitsukidev/fluent-content-mapper/pull/128) [`08272c7`](https://github.com/umitsukidev/fluent-content-mapper/commit/08272c71f94ad596d7ffd280a3a80e40aa1cb30d) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Update dependencies.

## 0.7.1

### Patch Changes

- [#124](https://github.com/umitsukidev/fluent-content-mapper/pull/124) [`72b27f1`](https://github.com/umitsukidev/fluent-content-mapper/commit/72b27f1fd27d6bf9f76a140b06deb1761600306c) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Restore go-to-definition and hover documentation for messages and attributes loaded with a union of locales by createAsyncMessages.

- [#123](https://github.com/umitsukidev/fluent-content-mapper/pull/123) [`fd465d1`](https://github.com/umitsukidev/fluent-content-mapper/commit/fd465d18638da68407481aa28bea24db35ea8def) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Keep generated TypeScript valid when a Fluent comment line starts with a slash.

- [#122](https://github.com/umitsukidev/fluent-content-mapper/pull/122) [`0657792`](https://github.com/umitsukidev/fluent-content-mapper/commit/0657792ef32bb99624abbdfdd2a90955a50eca7e) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Skip reading tsconfig.json when sharedTerms, defaultLocale, and useIsolating are all set explicitly.

## 0.7.0

### Minor Changes

- [#117](https://github.com/umitsukidev/fluent-content-mapper/pull/117) [`1fecd41`](https://github.com/umitsukidev/fluent-content-mapper/commit/1fecd4131ba2a96fd2242c6dfcf983ec3e778cc0) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Report duplicate shared term IDs within the same locale or common term set, including duplicates across files. Define each term only once per locale.

- [#117](https://github.com/umitsukidev/fluent-content-mapper/pull/117) [`2a7a73f`](https://github.com/umitsukidev/fluent-content-mapper/commit/2a7a73f38543657cc59f583eb6c1013c6a665287) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Reject local terms whose IDs conflict with shared terms in any configured locale, even when unused. Rename one of the conflicting definitions.

- [#111](https://github.com/umitsukidev/fluent-content-mapper/pull/111) [`19452b9`](https://github.com/umitsukidev/fluent-content-mapper/commit/19452b9b7fcb1f4eda55459bbbc66bb363ac0ced) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Pass variables first and formatting options second for every message and attribute. Migrate `message({ locale: "ja" })` to `message({}, { locale: "ja" })`. Calls without options can still use `message()`. Dynamic async locale selections now combine the required variables of the possible messages.

- [#117](https://github.com/umitsukidev/fluent-content-mapper/pull/117) [`7e2d29d`](https://github.com/umitsukidev/fluent-content-mapper/commit/7e2d29d9a6fdced94d9572d943ad3928f3f4ca2b) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Reject compiler inputs that mix common and per-locale shared term files. Either specify a locale for every shared term file or omit it for all files.

- [#111](https://github.com/umitsukidev/fluent-content-mapper/pull/111) [`9435745`](https://github.com/umitsukidev/fluent-content-mapper/commit/9435745e47a58048b7678a8a3b0f8a375b15f50b) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Resolve messages, async imports and shared terms by canonical locale. Requests must match exactly or select a unique more specific registration. Register explicit locale keys where you previously relied on a parent language or the first shared term. Ambiguous, missing and duplicate canonical locales now produce errors. Invalid or duplicate canonical `sharedTerms` keys are reported during configuration validation.

- [#117](https://github.com/umitsukidev/fluent-content-mapper/pull/117) [`45a4e93`](https://github.com/umitsukidev/fluent-content-mapper/commit/45a4e93699976c62d349cc68ef2698b519d207e6) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Resolve shared term references to local messages, attributes, and terms in each consuming module and locale. Undefined references in reachable shared patterns now produce diagnostics. Define the missing entries in each module that uses those patterns.

- [#117](https://github.com/umitsukidev/fluent-content-mapper/pull/117) [`079161d`](https://github.com/umitsukidev/fluent-content-mapper/commit/079161db8f3c63801a0eac428490f84fde8cdc99) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Report circular references involving shared terms separately for each locale, including cycles in unused definitions. Break these cycles before compiling.

- [#114](https://github.com/umitsukidev/fluent-content-mapper/pull/114) [`68a534d`](https://github.com/umitsukidev/fluent-content-mapper/commit/68a534d87d32b3c632723436da81bf3e112ffba7) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Redesign shared term resolution.

### Patch Changes

- [#117](https://github.com/umitsukidev/fluent-content-mapper/pull/117) [`1fd00b8`](https://github.com/umitsukidev/fluent-content-mapper/commit/1fd00b8ef41180bd43b3bd0411bfc2eff3ddb682) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Infer required message arguments consistently when the same message or attribute is referenced both directly and through a term, regardless of reference order.

- [#118](https://github.com/umitsukidev/fluent-content-mapper/pull/118) [`5eaa8f3`](https://github.com/umitsukidev/fluent-content-mapper/commit/5eaa8f38b807de60712729d20d573914d359b92d) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Allow messages named `undefined` when `useIsolating` is set without a default locale.

- [#111](https://github.com/umitsukidev/fluent-content-mapper/pull/111) [`4addfa2`](https://github.com/umitsukidev/fluent-content-mapper/commit/4addfa289c9f9dbc8031f752fa5e6ad91e11c254) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Reject potential duplicate message keys in synchronous and asynchronous module lists when a conditional import can supply a conflicting key in either order.

## 0.6.2

### Patch Changes

- [#109](https://github.com/umitsukidev/fluent-content-mapper/pull/109) [`1e86945`](https://github.com/umitsukidev/fluent-content-mapper/commit/1e86945df2daf4111f572acf369ddf5a18f9ec5c) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Resolve `tsconfig.json` and relative plugin `sharedTerms` paths from esbuild's `absWorkingDir` or the webpack and Rspack compiler `context` when building a package from a different working directory.

- [#106](https://github.com/umitsukidev/fluent-content-mapper/pull/106) [`8d069bd`](https://github.com/umitsukidev/fluent-content-mapper/commit/8d069bd192885e691ef7ebf18aa60d1620fd7a4d) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Parse `tsconfig.json` with `jsonc-parser` so trailing commas followed by comments, UTF-8 BOMs, and CR-only line endings are handled consistently with TypeScript.

- [#106](https://github.com/umitsukidev/fluent-content-mapper/pull/106) [`8d069bd`](https://github.com/umitsukidev/fluent-content-mapper/commit/8d069bd192885e691ef7ebf18aa60d1620fd7a4d) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Resolve `tsconfig.json` `extends` inheritance chains across bundler plugins, the Node.js loader, and the Content Mapper, resolving relative `sharedTerms` paths from the declaring config and watching inherited config files.

- [#106](https://github.com/umitsukidev/fluent-content-mapper/pull/106) [`8d069bd`](https://github.com/umitsukidev/fluent-content-mapper/commit/8d069bd192885e691ef7ebf18aa60d1620fd7a4d) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Validate `sharedTerms`, `defaultLocale`, and `useIsolating` configuration options consistently across the Content Mapper, bundler plugins, and Node.js loader, reporting option diagnostics with targeted JSON paths.

- [#110](https://github.com/umitsukidev/fluent-content-mapper/pull/110) [`41294c8`](https://github.com/umitsukidev/fluent-content-mapper/commit/41294c809a622e0fe3852a4793979f98656d27e5) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Preserve Vite's native `?raw` and `?url` imports for `.ftl` files in development and production builds, including when combined with other query parameters.

- [#106](https://github.com/umitsukidev/fluent-content-mapper/pull/106) [`8d069bd`](https://github.com/umitsukidev/fluent-content-mapper/commit/8d069bd192885e691ef7ebf18aa60d1620fd7a4d) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Invalidate shared-term and `.ftl` modules per Vite environment via `hotUpdate` so custom Vite environments reflect shared-term and `tsconfig` updates during development.

- [#106](https://github.com/umitsukidev/fluent-content-mapper/pull/106) [`8d069bd`](https://github.com/umitsukidev/fluent-content-mapper/commit/8d069bd192885e691ef7ebf18aa60d1620fd7a4d) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Retain configuration parse and validation errors during reload so watch builds and development servers stay alive on temporarily invalid `tsconfig.json` edits and recover once corrected.

## 0.6.1

### Patch Changes

- [#102](https://github.com/umitsukidev/fluent-content-mapper/pull/102) [`e3ad0b8`](https://github.com/umitsukidev/fluent-content-mapper/commit/e3ad0b883d948135c99c428f61a24e8830d5126a) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Preserve Go to Definition and hover JSDoc for message attributes after multi-locale `createMessages` composition, and format generated JSDoc with code-formatted previews, italic comments, and trailing separators for readability across locales.

- [#104](https://github.com/umitsukidev/fluent-content-mapper/pull/104) [`c4a9026`](https://github.com/umitsukidev/fluent-content-mapper/commit/c4a9026d8d0bc159882876868c8a8d5695c3ae95) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Simplify combined message argument and attribute group types after multi-locale `createMessages` composition so hover and completion displays show normalized object types instead of redundant intersections or internal mapped type aliases.

## 0.6.0

### Minor Changes

- [#75](https://github.com/umitsukidev/fluent-content-mapper/pull/75) [`27b10ae`](https://github.com/umitsukidev/fluent-content-mapper/commit/27b10ae880012a36025428afb649c02f49d3c20c) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Disallow `then` as a message or attribute export name to prevent Promise/thenable interference with dynamic `import()` and `createAsyncMessages()`, and disallow `eval` and `arguments` as top-level message export names in strict-mode ES modules.

- [#77](https://github.com/umitsukidev/fluent-content-mapper/pull/77) [`0122e34`](https://github.com/umitsukidev/fluent-content-mapper/commit/0122e34aa1f674a3d7fdd10648cf20b63cf2011b) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Support aggregating multiple `.ftl` modules in `createMessages` and `createAsyncMessages` via array inputs for both single-locale and multi-locale usage, with compile-time and runtime duplicate message ID detection. This is a breaking change for existing multi-locale `createMessages` and `createAsyncMessages` callers, which now pass arrays of modules or module promises per locale.

## 0.5.1

### Patch Changes

- [#71](https://github.com/umitsukidev/fluent-content-mapper/pull/71) [`2d95500`](https://github.com/umitsukidev/fluent-content-mapper/commit/2d95500ab4816dc3f37a6e152203fde51a7a7c69) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Diagnose undefined nested term references inside shared terms during static analysis instead of letting them fail at runtime.

- [#72](https://github.com/umitsukidev/fluent-content-mapper/pull/72) [`5a864de`](https://github.com/umitsukidev/fluent-content-mapper/commit/5a864debd8b1b4dd77a4136a57a03ff3f32b0c02) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Alias generated runtime helper imports when a Fluent message produces a conflicting camelCase export name (such as `create-fluent-scope`).

- [#70](https://github.com/umitsukidev/fluent-content-mapper/pull/70) [`7ec7e76`](https://github.com/umitsukidev/fluent-content-mapper/commit/7ec7e7608d49d0f6153e38fb2789f633654e85cb) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Normalize non-identifier characters in internal constant prefixes so BCP 47 locales with hyphens (such as `en-US` or `zh-Hant`) generate valid JavaScript for per-locale shared terms.

- [#74](https://github.com/umitsukidev/fluent-content-mapper/pull/74) [`1e7a4eb`](https://github.com/umitsukidev/fluent-content-mapper/commit/1e7a4eb5434be2a2815a95c1e877085845faa517) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Collect all message IDs before assigning synthetic attribute IDs and reuse the resolved ID during JavaScript code generation to prevent collisions with existing messages.

## 0.5.0

### Minor Changes

- [#67](https://github.com/umitsukidev/fluent-content-mapper/pull/67) [`f269b28`](https://github.com/umitsukidev/fluent-content-mapper/commit/f269b28db629b9742e57d1a4ecae42cffde31101) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Remove official Farm support. This is a breaking change for projects that import `fluent-content-mapper/farm`. Switch to a supported bundler before upgrading.

### Patch Changes

- [#67](https://github.com/umitsukidev/fluent-content-mapper/pull/67) [`3315cbc`](https://github.com/umitsukidev/fluent-content-mapper/commit/3315cbc304f1c1359e329417930433c54dd2e1a9) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Fix shared term resolution in Webpack and esbuild, refresh shared terms and configuration on Bun and esbuild rebuilds, and load `.ftl` files in Farm. Keep Node's shared terms separate from files on disk.

- [#60](https://github.com/umitsukidev/fluent-content-mapper/pull/60) [`dd20339`](https://github.com/umitsukidev/fluent-content-mapper/commit/dd2033928b41e1461db3f64f47701068613464ac) Thanks [@umitsukidev](https://github.com/umitsukidev)! - fix: bundled `rolldown.d.ts` was too large

## 0.4.1

### Patch Changes

- [#56](https://github.com/umitsukidev/fluent-content-mapper/pull/56) [`27ebb74`](https://github.com/umitsukidev/fluent-content-mapper/commit/27ebb7484f3d1a13e0251cf38739dbba65df9500) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Expose the low-level compiler API (`compileFtlToTs`, `compileFtlToJs`, `generateSharedTermsJs`, and associated types) via the `fluent-content-mapper/compiler` entry point.

## 0.4.0

### Minor Changes

- [#48](https://github.com/umitsukidev/fluent-content-mapper/pull/48) [`19d7457`](https://github.com/umitsukidev/fluent-content-mapper/commit/19d7457a7569f2953c095bce22024a58ec676292) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Support non-Vite environments via `unplugin` (`rollup`, `rolldown`, `webpack`, `rspack`, `esbuild`, `farm`, `bun`, and `unplugin` subpaths) and direct Node.js execution (`fluent-content-mapper/node` and `fluent-content-mapper/node/register` using `node:module` `registerHooks`).

### Patch Changes

- [#48](https://github.com/umitsukidev/fluent-content-mapper/pull/48) [`19d7457`](https://github.com/umitsukidev/fluent-content-mapper/commit/19d7457a7569f2953c095bce22024a58ec676292) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Cache shared term file reads across `.ftl` compilations and invalidate the cache when shared term files or `tsconfig.json` change in both dev and build watch modes.

## 0.3.0

### Minor Changes

- [#41](https://github.com/umitsukidev/fluent-content-mapper/pull/41) [`998c09e`](https://github.com/umitsukidev/fluent-content-mapper/commit/998c09e1904cbd7c8202f584bb3472f45b931d61) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Support differing locale attributes and argument requirements, and validate lazy locale module structure.

### Patch Changes

- [#42](https://github.com/umitsukidev/fluent-content-mapper/pull/42) [`c0c72c0`](https://github.com/umitsukidev/fluent-content-mapper/commit/c0c72c04da3c33471b97dc82fa292dfb4a5f1f27) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Generate only TypeScript in the Content Mapper and only JavaScript in the Vite plugin when compiling Fluent resources.

- [#37](https://github.com/umitsukidev/fluent-content-mapper/pull/37) [`5a824f0`](https://github.com/umitsukidev/fluent-content-mapper/commit/5a824f00cbcbd8e48a89258b8c6b897f8372655e) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Fix callable Fluent message attributes that share names with function properties.

- [#40](https://github.com/umitsukidev/fluent-content-mapper/pull/40) [`5b19904`](https://github.com/umitsukidev/fluent-content-mapper/commit/5b199043b2dadfea18dfde1737b42f43d287d7fe) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Allow failed locale loads to be retried while caching successful loads.

## 0.2.0

### Minor Changes

- [#31](https://github.com/umitsukidev/fluent-content-mapper/pull/31) [`bb69c80`](https://github.com/umitsukidev/fluent-content-mapper/commit/bb69c807099ca253f8444c2bee650ab18dfc4f3a) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Enable Fluent bidirectional isolation by default, matching `@fluent/bundle`. Formatted strings can now contain Unicode First Strong Isolate (`U+2068`) and Pop Directional Isolate (`U+2069`) characters around interpolated content. To restore the previous output, set `useIsolating: false` in `fluent({ useIsolating: false })` or in `tsconfig.json` under `contentMappers[].options` for `fluent-content-mapper`. An explicit Vite option takes precedence over the tsconfig setting.

### Patch Changes

- [#32](https://github.com/umitsukidev/fluent-content-mapper/pull/32) [`c76799c`](https://github.com/umitsukidev/fluent-content-mapper/commit/c76799c52d5831ebf8220615214d0b86a52751ef) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Include third-party Rust dependency licenses with the WebAssembly build in the npm package.

- [#29](https://github.com/umitsukidev/fluent-content-mapper/pull/29) [`652149e`](https://github.com/umitsukidev/fluent-content-mapper/commit/652149ece4f27802328d2618bd38a0560edb7c3e) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Handle malformed JSON-RPC requests without terminating the content mapper.

## 0.1.0

### Minor Changes

- [#3](https://github.com/umitsukidev/fluent-content-mapper/pull/3) [`7b7f6d4`](https://github.com/umitsukidev/fluent-content-mapper/commit/7b7f6d48a83d24ca37df7af39a2e85b4cd490ec3) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Initial alpha release of fluent-content-mapper.

### Patch Changes

- [#6](https://github.com/umitsukidev/fluent-content-mapper/pull/6) [`e06d0d5`](https://github.com/umitsukidev/fluent-content-mapper/commit/e06d0d5489ecfec3283980af28208adf5462452e) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Publish initial alpha release via Changesets v3 workflow.

- [#13](https://github.com/umitsukidev/fluent-content-mapper/pull/13) [`7a838c3`](https://github.com/umitsukidev/fluent-content-mapper/commit/7a838c3f6371b7500d47b16a7f937d03663685e5) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Bug fixes of strongly connected component

## 0.1.0-alpha.2

### Patch Changes

- [#13](https://github.com/umitsukidev/fluent-content-mapper/pull/13) [`7a838c3`](https://github.com/umitsukidev/fluent-content-mapper/commit/7a838c3f6371b7500d47b16a7f937d03663685e5) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Bug fixes of strongly connected component

## 0.1.0-alpha.1

### Patch Changes

- [#6](https://github.com/umitsukidev/fluent-content-mapper/pull/6) [`e06d0d5`](https://github.com/umitsukidev/fluent-content-mapper/commit/e06d0d5489ecfec3283980af28208adf5462452e) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Publish initial alpha release via Changesets v3 workflow.

## 0.1.0-alpha.0

### Minor Changes

- [#3](https://github.com/umitsukidev/fluent-content-mapper/pull/3) [`7b7f6d4`](https://github.com/umitsukidev/fluent-content-mapper/commit/7b7f6d48a83d24ca37df7af39a2e85b4cd490ec3) Thanks [@umitsukidev](https://github.com/umitsukidev)! - Initial alpha release of fluent-content-mapper.
