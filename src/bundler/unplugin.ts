import { createUnplugin, type UnpluginInstance, type UnpluginOptions } from "unplugin";

import {
	createFluentCompiler,
	type FluentCompiler,
	type FluentPluginOptions,
	isTargetFtlId,
	VIRTUAL_SHARED_TERMS_ID,
} from "#/compiler/index.js";

export type { FluentPluginOptions };

const ROLLUP_VIRTUAL_SHARED_TERMS_ID = "\0fluent-content-mapper:shared-terms";
const ROLLUP_LIKE_FRAMEWORKS = new Set(["vite", "rollup", "rolldown", "farm", "bun", "unloader"]);
const FTL_ID_PATTERN = /^[^\0]+\.ftl(?:\?.*)?$/;
const VIRTUAL_SPECIFIER_PATTERN = /^virtual:fluent-content-mapper\/shared-terms$/;
const ROLLUP_VIRTUAL_PATTERN = /^\0fluent-content-mapper:shared-terms$/;

interface WatchAwareContext {
	addWatchFile?: (id: string) => void;
}

function registerWatchTargets(
	context: WatchAwareContext | undefined,
	compiler: FluentCompiler,
): void {
	if (typeof context?.addWatchFile !== "function") {
		return;
	}
	for (const target of compiler.getWatchTargets()) {
		context.addWatchFile(target);
	}
}

function createSideEffectFreeRollupHooks(compiler: FluentCompiler, resolvedVirtualId: string) {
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

/**
 * Unified `unplugin` instance compiling `.ftl` files across Vite, Rollup, Rolldown, Webpack, Rspack, esbuild, Farm, and Bun.
 */
export const unplugin: UnpluginInstance<FluentPluginOptions | undefined, false> = createUnplugin<
	FluentPluginOptions | undefined,
	false
>((options, meta): UnpluginOptions => {
	const compiler = createFluentCompiler(options);
	const isRollupLike = ROLLUP_LIKE_FRAMEWORKS.has(meta.framework);
	const resolvedVirtualId = isRollupLike
		? ROLLUP_VIRTUAL_SHARED_TERMS_ID
		: VIRTUAL_SHARED_TERMS_ID;
	const virtualFilterPattern = isRollupLike ? ROLLUP_VIRTUAL_PATTERN : VIRTUAL_SPECIFIER_PATTERN;
	const rollupHooks = createSideEffectFreeRollupHooks(compiler, resolvedVirtualId);

	return {
		name: "fluent-content-mapper",
		buildStart() {
			if (meta.framework !== "esbuild") {
				registerWatchTargets(this, compiler);
			}
		},
		watchChange(id) {
			compiler.handleFileChange(id);
		},
		resolveId: {
			filter: { id: VIRTUAL_SPECIFIER_PATTERN },
			handler(id) {
				if (id === VIRTUAL_SHARED_TERMS_ID) {
					return resolvedVirtualId;
				}
				return null;
			},
		},
		load: {
			filter: { id: virtualFilterPattern },
			handler(id) {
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
			handler(code, id) {
				const cleanId = isTargetFtlId(id);
				if (cleanId === null) {
					return null;
				}
				registerWatchTargets(this, compiler);
				return {
					code: compiler.compileFtl(cleanId, code),
					map: null,
				};
			},
		},
		rollup: rollupHooks,
		rolldown: rollupHooks,
		vite: {
			...rollupHooks,
			configResolved(config) {
				compiler.setProjectRoot(config.root);
			},
			configureServer(server) {
				for (const target of compiler.getWatchTargets()) {
					server.watcher.add(target);
				}

				function handleSharedChange(changedPath: string): void {
					const { isTsconfig, isSharedTerm } = compiler.handleFileChange(changedPath);
					if (!isTsconfig && !isSharedTerm) {
						return;
					}

					if (isTsconfig) {
						for (const termPath of compiler.getSharedTermPaths()) {
							server.watcher.add(termPath);
						}
					}

					const virtualMod = server.moduleGraph.getModuleById(resolvedVirtualId);
					if (virtualMod) {
						server.moduleGraph.invalidateModule(virtualMod);
					}
					for (const mod of server.moduleGraph.idToModuleMap.values()) {
						if (mod.id && isTargetFtlId(mod.id) !== null) {
							server.moduleGraph.invalidateModule(mod);
						}
					}
					server.ws.send({ type: "full-reload" });
				}

				server.watcher.on("add", handleSharedChange);
				server.watcher.on("change", handleSharedChange);
				server.watcher.on("unlink", handleSharedChange);
			},
		},
	};
});

export default unplugin;
