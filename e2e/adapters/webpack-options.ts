import path from "node:path";
export function options(context = process.cwd()) {
	return {
		context,
		mode: "production" as const,
		entry: "./entry.ts",
		devtool: false as const,
		output: {
			path: path.resolve(context, "out"),
			filename: "entry.js",
			module: true,
			library: { type: "module" },
			chunkFormat: "module",
			chunkLoading: "import" as const,
		},
	};
}
export function report(
	error: Error | null | undefined,
	stats?: { hasErrors(): boolean; toString(): string },
) {
	if (error) console.error(error);
	else if (stats?.hasErrors()) console.error(stats.toString());
	else return;
	process.exitCode = 1;
}

export const devOptions = {
	mode: "development" as const,
	entry: "./browser.js",
	output: { path: path.resolve("out"), filename: "app.js", publicPath: "/" },
};
export const serverOptions = {
	host: "127.0.0.1",
	port: 0,
	hot: false,
	liveReload: true,
	static: { directory: process.cwd(), watch: false },
	client: { overlay: false },
};
export async function listen(server: {
	start(): Promise<void>;
	server?: { address(): string | null | { port: number } };
}) {
	await server.start();
	const address = server.server?.address();
	if (!address || typeof address === "string") throw new Error("Missing development server port");
	console.log("URL=http://127.0.0.1:" + address.port + "/");
}
