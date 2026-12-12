import { rspack, type RspackPluginInstance } from "@rspack/core";

import { options, report } from "./webpack-options.ts";
export function run(plugin: RspackPluginInstance, mode: string) {
	const compiler = rspack({
		...options,
		module: {
			rules: [
				{
					test: /\.ts$/,
					loader: "builtin:swc-loader",
					options: { jsc: { parser: { syntax: "typescript" } } },
				},
			],
		},
		plugins: [plugin],
	});
	if (mode === "build")
		compiler.run((error, stats) => {
			report(error, stats);
			compiler.close((error) => report(error));
		});
	else compiler.watch({}, report);
}
