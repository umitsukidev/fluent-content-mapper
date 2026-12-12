import { Server, build, watch, type JsPlugin, type UserConfig } from "@farmfe/core";
export async function run(plugin: JsPlugin, mode: string) {
	if (mode === "dev") {
		const server = await Server.createServer({
			plugins: [plugin],
			compilation: { input: { index: "./index.html" }, persistentCache: false },
			server: { host: "127.0.0.1", port: 0 },
		});
		await server.listen();
		const address = server.httpServer?.address();
		if (!address || typeof address === "string") throw new Error("Missing Farm server port");
		console.log("URL=http://127.0.0.1:" + address.port + "/");
		return;
	}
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
