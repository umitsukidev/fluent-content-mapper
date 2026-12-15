import webpack, { type WebpackPluginInstance } from "webpack";

import { devOptions, listen, serverOptions, options, report } from "./webpack-options.ts";
export async function run(plugin: WebpackPluginInstance, mode: string, projectRoot?: string) {
	const compiler = webpack({
		...(mode === "dev" ? devOptions : options(projectRoot)),
		experiments: { outputModule: true, typescript: true },
		plugins: [plugin],
	});
	if (mode === "dev") {
		const { default: Server } = await import("webpack-dev-server");
		return listen(new Server(serverOptions, compiler));
	}
	if (mode === "build")
		compiler.run((error, stats) => {
			report(error, stats);
			compiler.close((error) => report(error));
		});
	else compiler.watch({}, report);
}
