import { build, context, type Plugin } from "esbuild";
export async function run(plugin: Plugin, mode: string) {
	const config = {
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
	const builder = await context(config);
	await builder.watch();
}
