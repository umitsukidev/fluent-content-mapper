import webpack, { type WebpackPluginInstance } from "webpack";

import { options, report } from "./webpack-options.ts";
export function run(plugin: WebpackPluginInstance, mode: string) {
	const compiler = webpack({
		...options,
		experiments: { outputModule: true, typescript: true },
		plugins: [plugin],
	});
	if (mode === "build")
		compiler.run((error, stats) => {
			report(error, stats);
			compiler.close((error) => report(error));
		});
	else compiler.watch({}, report);
}
