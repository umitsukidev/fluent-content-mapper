import { build, context, type Plugin } from "esbuild";
export async function run(plugin: Plugin, mode: string, projectRoot?: string) {
	const config = {
		absWorkingDir: projectRoot,
		entryPoints: ["entry.ts"],
		outdir: "out",
		bundle: true,
		splitting: true,
		format: "esm" as const,
		plugins: [plugin],
	};
	if (mode === "build") {
		await build(config);
		return;
	}
	if (mode === "dev") {
		const builder = await context({
			...config,
			entryPoints: ["browser.js"],
			outdir: "out",
			banner: {
				js: "new EventSource('/esbuild').addEventListener('change', () => location.reload());",
			},
		});
		await builder.watch();
		const { port } = await builder.serve({ host: "127.0.0.1", port: 0, servedir: "." });
		console.log("URL=http://127.0.0.1:" + port + "/");
		return;
	}
	const builder = await context(config);
	await builder.watch();
}
