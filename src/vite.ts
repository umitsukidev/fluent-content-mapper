import type { Plugin } from "vite";

import {
	createFluentCompiler,
	type FluentPluginOptions,
	isTargetFtlId,
	VIRTUAL_SHARED_TERMS_ID,
} from "#/compiler/index.js";

export type { FluentPluginOptions };

const RESOLVED_VIRTUAL_SHARED_TERMS_ID = "\0fluent-content-mapper:shared-terms";

/**
 * Vite plugin that compiles `.ftl` files into tree-shakeable `@fluent/bundle` ES modules.
 */
export default function fluent(options?: FluentPluginOptions): Plugin {
	const compiler = createFluentCompiler(options);

	return {
		name: "fluent-content-mapper",
		configResolved(config) {
			compiler.setProjectRoot(config.root);
		},
		resolveId(id) {
			if (id === VIRTUAL_SHARED_TERMS_ID) {
				return RESOLVED_VIRTUAL_SHARED_TERMS_ID;
			}
			return null;
		},
		load(id) {
			if (id !== RESOLVED_VIRTUAL_SHARED_TERMS_ID) {
				return null;
			}
			return {
				code: compiler.loadSharedTermsModule(),
				map: null,
				moduleSideEffects: false,
			};
		},
		transform(code, id) {
			const cleanId = isTargetFtlId(id);
			if (cleanId === null) {
				return null;
			}
			return {
				code: compiler.compileFtl(cleanId, code),
				map: null,
				moduleSideEffects: false,
			};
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

				const virtualMod = server.moduleGraph.getModuleById(
					RESOLVED_VIRTUAL_SHARED_TERMS_ID,
				);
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
	};
}
