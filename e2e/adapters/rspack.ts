import { rspack, type RspackPluginInstance } from "@rspack/core";

import { devOptions, listen, serverOptions, options, report } from "./webpack-options.ts";
export async function run(plugin: RspackPluginInstance, mode: string, projectRoot?: string) {
	const compiler = rspack({
		...(mode === "dev" ? devOptions : options(projectRoot)),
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
	if (mode === "dev") {
		const { RspackDevServer } = await import("@rspack/dev-server");
		return listen(new RspackDevServer(serverOptions, compiler));
	}
	if (mode === "build")
		compiler.run((error, stats) => {
			report(error, stats);
			compiler.close((error) => report(error));
		});
	else compiler.watch({}, report);
}
