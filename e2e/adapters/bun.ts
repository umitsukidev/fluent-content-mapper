import { watch } from "node:fs/promises";

import { build, type BunPlugin } from "bun";
export async function run(plugin: BunPlugin, mode: string) {
	async function bundle() {
		const result = await build({
			entrypoints: ["./entry.ts"],
			outdir: "out",
			splitting: true,
			format: "esm",
			plugins: [plugin],
		});
		if (!result.success) throw new AggregateError(result.logs);
	}
	await bundle();
	if (mode === "build") return;
	// Bun.build has no incremental watch API. Keep the plugin and its compiler
	// alive while repeating builds in this process, including after a failed build.
	for await (const event of watch(".", { recursive: true })) {
		if (!event.filename?.match(/\.(ftl|json)$/)) continue;
		try {
			await bundle();
		} catch (error) {
			console.error(error);
		}
	}
}
