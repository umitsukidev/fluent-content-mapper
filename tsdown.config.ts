import { defineConfig } from "tsdown";

export default defineConfig({
	entry: {
		index: "src/runtime/index.ts",
		runtime: "src/runtime/runtime.ts",
		compiler: "src/compiler/core/index.ts",
		mapper: "src/mapper/index.ts",
		unplugin: "src/bundler/unplugin.ts",
		vite: "src/bundler/vite.ts",
		rollup: "src/bundler/rollup.ts",
		rolldown: "src/bundler/rolldown.ts",
		webpack: "src/bundler/webpack.ts",
		rspack: "src/bundler/rspack.ts",
		esbuild: "src/bundler/esbuild.ts",
		farm: "src/bundler/farm.ts",
		bun: "src/bundler/bun.ts",
		"node/index": "src/node/index.ts",
		"node/register": "src/node/register.ts",
	},
	format: "esm",
	platform: "node",
	fixedExtension: false,
	dts: true,
	clean: true,
	deps: {
		neverBundle: [/generated\/wasm\/fluent_content_mapper_core\.js$/],
		dts: { neverBundle: true },
	},
	copy: [
		{
			from: ["src/generated/wasm/*", "!src/generated/wasm/.gitignore"],
			to: "dist/generated/wasm",
		},
	],
});
