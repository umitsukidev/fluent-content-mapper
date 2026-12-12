export const bundlers = [
	"vite",
	"rollup",
	"rolldown",
	"webpack",
	"rspack",
	"esbuild",
	"farm",
	"bun",
] as const;
export type Bundler = (typeof bundlers)[number];
export type Target = Bundler | "node";
export const targets: Target[] = [...bundlers, "node"];
