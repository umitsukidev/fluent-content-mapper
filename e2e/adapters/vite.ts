import { build, createServer, type Plugin } from "vite";
export async function run(plugin: Plugin, mode: string) {
	const config = { plugins: [plugin], configFile: false as const, logLevel: "error" as const };
	if (mode === "dev") {
		const server = await createServer({ ...config, server: { host: "127.0.0.1", port: 0 } });
		await server.listen();
		console.log("URL=" + server.resolvedUrls?.local[0]);
		return;
	}
	const result = await build({
		...config,
		build: {
			outDir: "out",
			watch: mode === "watch" ? {} : null,
			lib: { entry: "entry.ts", formats: ["es"], fileName: () => "entry.js" },
		},
	});
	if ("on" in result)
		result.on("event", (event) => {
			if (event.code === "ERROR") console.error(event.error);
		});
}
