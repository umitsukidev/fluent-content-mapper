export type Bundler =
	| "vite"
	| "vite-environment-api"
	| "rollup"
	| "rolldown"
	| "webpack"
	| "rspack"
	| "esbuild"
	| "bun";
export type Target = Bundler | "node";
