import { registerHooks } from "node:module";

import { nodeResolve } from "@rollup/plugin-node-resolve";
import { rollup, watch, type Plugin } from "rollup";

// plugin-typescript reads the classic compiler API at import time, before
// its "typescript" option can take effect. Scope resolution to this import.
async function loadTransform() {
	const pluginUrl = import.meta.resolve("@rollup/plugin-typescript");
	const hook = registerHooks({
		resolve(id, context, next) {
			if (id === "typescript" && context.parentURL === pluginUrl)
				return next("@typescript/typescript6", context);
			return next(id, context);
		},
	});
	try {
		const module: { default: typeof import("@rollup/plugin-typescript").default } =
			await import(pluginUrl);
		return module.default;
	} finally {
		hook.deregister();
	}
}

export async function run(plugin: Plugin, mode: string) {
	const typescript = await loadTransform();
	const input = {
		input: "entry.ts",
		plugins: [
			plugin,
			nodeResolve(),
			typescript({
				tsconfig: false,
				compilerOptions: {
					target: "ESNext",
					module: "ESNext",
					moduleResolution: "bundler",
					types: [],
					noCheck: true,
				},
			}),
		],
	};
	const output = { dir: "out", format: "es" as const };
	if (mode !== "build") {
		watch({ ...input, output }).on("event", async (event) => {
			if (event.code === "ERROR") console.error(event.error);
			if (event.code === "BUNDLE_END") await event.result.close();
		});
		return;
	}
	await using bundle = await rollup(input);
	await bundle.write(output);
}
