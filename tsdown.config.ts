import { defineConfig } from "tsdown";

export default defineConfig({
	entry: ["src/index.ts", "src/runtime.ts", "src/vite.ts", "src/mapper.ts"],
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
