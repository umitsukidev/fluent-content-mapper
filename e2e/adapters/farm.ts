import { build, watch, type JsPlugin, type UserConfig } from "@farmfe/core";
export async function run(plugin: JsPlugin, mode: string) {
	const config: UserConfig = {
		plugins: [plugin],
		compilation: {
			input: { entry: "./entry.ts" },
			output: {
				path: "out",
				entryFilename: "entry.js",
				format: "esm",
				targetEnv: "library",
				libraryBundleType: "multiple-bundle",
			},
			persistentCache: false,
			treeShaking: true,
		},
	};
	if (mode === "build") await build(config);
	else await watch(config);
}
