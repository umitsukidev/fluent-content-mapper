import path from "node:path";

import {
	createUnplugin,
	type UnpluginContextMeta,
	type UnpluginInstance,
	type UnpluginOptions,
} from "unplugin";

import {
	createFluentCompiler,
	type FluentCompiler,
	type FluentPluginOptions,
	isTargetFtlId,
	VIRTUAL_SHARED_TERMS_ID,
} from "#compiler/index.js";

export type { FluentPluginOptions };

const PLUGIN_NAME = "fluent-content-mapper";
const ROLLUP_VIRTUAL_SHARED_TERMS_ID = "\0fluent-content-mapper:shared-terms";
const ROLLUP_LIKE_FRAMEWORKS = new Set(["vite", "rollup", "rolldown", "bun", "unloader"]);
const FTL_ID_PATTERN = /^[^\0]+\.ftl(?:\?.*)?$/;
const VIRTUAL_SPECIFIER_PATTERN = /^fluent-content-mapper\/shared-terms$/;
const ROLLUP_VIRTUAL_PATTERN = /^\0fluent-content-mapper:shared-terms$/;

interface WatchAwareContext {
	addWatchFile?: (id: string) => void;
}

function registerWatchTargets(
	context: WatchAwareContext | undefined,
	compiler: HookCompiler,
): void {
	if (typeof context?.addWatchFile !== "function") {
		return;
	}
	for (const target of compiler.getWatchTargets()) {
		context.addWatchFile(target);
	}
}

function createSideEffectFreeRollupHooks(compiler: HookCompiler, resolvedVirtualId: string) {
	return {
		load(this: WatchAwareContext, id: string) {
			if (id !== resolvedVirtualId) {
				return null;
			}
			registerWatchTargets(this, compiler);
			return {
				code: compiler.loadSharedTermsModule(),
				map: null,
				moduleSideEffects: false,
			};
		},
		transform(this: WatchAwareContext, code: string, id: string) {
			const cleanId = isTargetFtlId(id);
			if (cleanId === null) {
				return null;
			}
			registerWatchTargets(this, compiler);
			return {
				code: compiler.compileFtl(cleanId, code),
				map: null,
				moduleSideEffects: false,
			};
		},
	};
}

function createEsbuildHooks(compiler: HookCompiler): NonNullable<UnpluginOptions["esbuild"]> {
	return {
		setup(build) {
			// unplugin derives resolveDir from the module ID, which is not a file path.
			build.onLoad({ filter: VIRTUAL_SPECIFIER_PATTERN, namespace: PLUGIN_NAME }, () => {
				try {
					return {
						contents: compiler.loadSharedTermsModule(),
						loader: "js",
						resolveDir: path.dirname(compiler.getTsconfigPath()),
						watchFiles: compiler.getWatchTargets(),
					};
				} catch (error) {
					return {
						errors: [
							{
								text: error instanceof Error ? error.message : String(error),
							},
						],
						watchFiles: compiler.getWatchTargets(),
					};
				}
			});
		},
	};
}

type HookCompiler = Pick<
	FluentCompiler,
	| "getWatchTargets"
	| "loadSharedTermsModule"
	| "compileFtl"
	| "refreshConfig"
	| "handleFileChange"
	| "getTsconfigPath"
	| "setProjectRoot"
	| "isRelevantWatchPath"
>;

export function createFluentHooks(
	compiler: HookCompiler,
	framework: UnpluginContextMeta["framework"],
) {
	const isRollupLike = ROLLUP_LIKE_FRAMEWORKS.has(framework);
	const resolvedVirtualId = isRollupLike
		? ROLLUP_VIRTUAL_SHARED_TERMS_ID
		: VIRTUAL_SHARED_TERMS_ID;
	const virtualFilterPattern = isRollupLike ? ROLLUP_VIRTUAL_PATTERN : VIRTUAL_SPECIFIER_PATTERN;
	const rollupHooks = createSideEffectFreeRollupHooks(compiler, resolvedVirtualId);

	return {
		name: PLUGIN_NAME,
		buildStart(this: WatchAwareContext) {
			// These adapters do not report individual changes through watchChange.
			if (framework === "bun" || framework === "esbuild") {
				compiler.refreshConfig();
			}
			if (framework !== "esbuild") {
				registerWatchTargets(this, compiler);
			}
		},
		watchChange(this: void, id) {
			compiler.handleFileChange(id);
		},
		resolveId: {
			filter: { id: VIRTUAL_SPECIFIER_PATTERN },
			handler(this: void, id) {
				if (id === VIRTUAL_SHARED_TERMS_ID) {
					return resolvedVirtualId;
				}
				return null;
			},
		},
		load: {
			filter: { id: virtualFilterPattern },
			handler(this: WatchAwareContext, id) {
				if (id !== resolvedVirtualId) {
					return null;
				}
				registerWatchTargets(this, compiler);
				return {
					code: compiler.loadSharedTermsModule(),
					map: null,
				};
			},
		},
		transform: {
			filter: { id: FTL_ID_PATTERN },
			handler(this: WatchAwareContext & { error(message: string): void }, code, id) {
				const cleanId = isTargetFtlId(id);
				if (cleanId === null) {
					return null;
				}
				registerWatchTargets(this, compiler);
				try {
					return { code: compiler.compileFtl(cleanId, code), map: null };
				} catch (error) {
					if (framework !== "esbuild") throw error;
					// Returning a result preserves watchFiles while a shared file is missing.
					this.error(error instanceof Error ? error.message : String(error));
					return { code: "", map: null };
				}
			},
		},
		rollup: rollupHooks,
		rolldown: rollupHooks,
		vite: {
			enforce: "pre",
			...rollupHooks,
			configResolved(config) {
				compiler.setProjectRoot(config.root);
			},
			hotUpdate({ file, modules }) {
				if (!compiler.isRelevantWatchPath(file)) {
					return;
				}
				const affected = new Set(modules);
				const virtualMod = this.environment.moduleGraph.getModuleById(resolvedVirtualId);
				if (virtualMod) {
					affected.add(virtualMod);
				}
				for (const mod of this.environment.moduleGraph.idToModuleMap.values()) {
					if (mod.id && isTargetFtlId(mod.id) !== null) {
						affected.add(mod);
					}
				}
				return [...affected];
			},
		},
	} satisfies UnpluginOptions;
}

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
