import { createUnplugin, type UnpluginInstance } from "unplugin";

import { createFluentCompiler, type FluentPluginOptions } from "#compiler/index.js";

import { createEsbuildHooks, createFluentHooks } from "./hooks.js";

export type { FluentPluginOptions };

/**
 * Unified `unplugin` instance compiling `.ftl` files across Vite, Rollup, Rolldown, Webpack, Rspack, esbuild, and Bun.
 */
export const unplugin: UnpluginInstance<FluentPluginOptions | undefined, false> = createUnplugin<
	FluentPluginOptions | undefined,
	false
>((options, meta) => {
	const compiler = createFluentCompiler(options);
	return {
		...createFluentHooks(compiler, meta.framework),
		esbuild: createEsbuildHooks(compiler),
	};
});

export default unplugin;
