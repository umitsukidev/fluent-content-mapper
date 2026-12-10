# fluent-content-mapper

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
