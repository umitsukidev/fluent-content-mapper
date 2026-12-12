import { build, watch, type Plugin } from "rolldown";
export async function run(plugin: Plugin, mode: string) {
	const config = {
		input: "entry.ts",
		plugins: [plugin],
		output: { dir: "out", format: "es" as const },
	};
	if (mode === "build") {
		await build(config);
		return;
	}
	watch(config).on("event", (event) => {
		if (event.code === "ERROR") console.error(event.error);
	});
}
