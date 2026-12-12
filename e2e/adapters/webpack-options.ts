import path from "node:path";
export const options = {
	mode: "production" as const,
	entry: "./entry.ts",
	devtool: false as const,
	output: {
		path: path.resolve("out"),
		filename: "entry.js",
		module: true,
		library: { type: "module" },
		chunkFormat: "module",
		chunkLoading: "import" as const,
	},
};
export function report(
	error: Error | null | undefined,
	stats?: { hasErrors(): boolean; toString(): string },
) {
	if (error) console.error(error);
	else if (stats?.hasErrors()) console.error(stats.toString());
	else return;
	process.exitCode = 1;
}
