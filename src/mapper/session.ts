import { existsSync } from "node:fs";
import path from "node:path";

import {
	computeConfigIdentity,
	type ConfigOptionDiagnostic,
	validateAndResolveFluentOptions,
} from "#compiler/config.js";
import { compileFtlToTs, type FtlDiagnostic, type SharedTermFile } from "#compiler/core/index.js";
import { loadFluentConfigFromTsconfig, readSharedTermFiles } from "#compiler/files.js";

interface OpenProjectParams {
	configFileName: string;
	projectHandle: string;
	options?: Record<string, unknown>;
	compilerOptions: unknown;
}

interface TransformParams {
	fileName: string;
	content: string;
	projectHandle: string;
}

interface ProjectState {
	sharedTermFiles: SharedTermFile[];
}

/** Create an in-memory TypeScript 7.1 Content Mapper session. */
export function createMapperSession() {
	const projects = new Map<string, ProjectState>();

	function handleOpenProject(params: OpenProjectParams): {
		configIdentity: string;
		watchedFiles: string[];
		optionDiagnostics?: ConfigOptionDiagnostic[];
	} {
		if (!existsSync(params.configFileName)) {
			throw new Error(`tsconfig file not found: ${params.configFileName}`);
		}
		const loaded = loadFluentConfigFromTsconfig(params.configFileName);
		const baseDir = path.dirname(loaded.declaringConfigPath ?? params.configFileName);

		const optionResult =
			params.options !== undefined
				? validateAndResolveFluentOptions(params.options, baseDir)
				: loaded;

		const { files, watchedFiles, missingPaths } = readSharedTermFiles(optionResult.sharedTerms);
		projects.set(params.projectHandle, { sharedTermFiles: files });

		const optionDiagnostics: ConfigOptionDiagnostic[] = [
			...optionResult.diagnostics,
			...missingPaths.map((missingPath) => ({
				path: ["sharedTerms"] as Array<string | number>,
				messageText: `Shared term file not found: ${missingPath}`,
				code: 1007,
			})),
		];

		return {
			configIdentity: computeConfigIdentity(files),
			watchedFiles,
			...(optionDiagnostics.length > 0 ? { optionDiagnostics } : {}),
		};
	}

	function handleTransform(params: TransformParams): {
		text: string;
		extension: ".ts";
		mappings: [number, number, number, number, number][];
		diagnostics: FtlDiagnostic[];
	} {
		const project = projects.get(params.projectHandle);
		const output = compileFtlToTs({
			fileName: params.fileName,
			source: params.content,
			sharedTerms: project?.sharedTermFiles ?? [],
		});

		return {
			text: output.tsCode,
			extension: ".ts",
			mappings: output.mappings,
			diagnostics: output.diagnostics,
		};
	}

	function closeProject(projectHandle: string): null {
		projects.delete(projectHandle);
		return null;
	}

	return { openProject: handleOpenProject, transform: handleTransform, closeProject };
}
