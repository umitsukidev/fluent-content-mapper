import { existsSync } from "node:fs";
import path from "node:path";

import {
	computeConfigIdentity,
	type ConfigOptionDiagnostic,
	validateAndResolveFluentOptions,
} from "#compiler/config.js";
import { loadFluentConfigFromTsconfig, readSharedTermFiles } from "#compiler/files.js";
export interface OpenProjectParams {
	configFileName: string;
	projectHandle: string;
	options?: Record<string, unknown>;
	compilerOptions: unknown;
}

export function resolveProject(
	params: OpenProjectParams,
	io = {
		exists: (file: string) => existsSync(file),
		loadConfig: loadFluentConfigFromTsconfig,
		readSharedTerms: readSharedTermFiles,
	},
) {
	if (!io.exists(params.configFileName)) {
		throw new Error(`tsconfig file not found: ${params.configFileName}`);
	}
	const loaded = io.loadConfig(params.configFileName);
	const baseDir = path.dirname(loaded.declaringConfigPath ?? params.configFileName);

	const optionResult =
		params.options !== undefined
			? validateAndResolveFluentOptions(params.options, baseDir)
			: loaded;

	const { files, watchedFiles, missingPaths } = io.readSharedTerms(optionResult.sharedTerms);

	const optionDiagnostics: ConfigOptionDiagnostic[] = [
		...optionResult.diagnostics,
		...missingPaths.map((missingPath) => ({
			path: ["sharedTerms"] as Array<string | number>,
			messageText: `Shared term file not found: ${missingPath}`,
			code: 1007,
		})),
	];

	return {
		files,
		response: {
			configIdentity: computeConfigIdentity(files),
			watchedFiles,
			...(optionDiagnostics.length > 0 ? { optionDiagnostics } : {}),
		},
	};
}
