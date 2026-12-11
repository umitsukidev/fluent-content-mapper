import { defineConfig } from "tsdown";

export default defineConfig({
	entry: {
		index: "src/runtime/index.ts",
		runtime: "src/runtime/runtime.ts",
		vite: "src/vite.ts",
		mapper: "src/mapper/index.ts",
	},
	format: "esm",
	platform: "node",
	fixedExtension: false,
	dts: true,
	clean: true,
	deps: {
		neverBundle: [/generated\/wasm\/fluent_content_mapper_core\.js$/],
	},
	copy: [
		{
			from: ["src/generated/wasm/*", "!src/generated/wasm/.gitignore"],
			to: "dist/generated/wasm",
		},
	],
});
