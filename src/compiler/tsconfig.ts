import { parse as parseJsoncTree, printParseErrorCode, type ParseError } from "jsonc-parser";

export interface ExtendedContentMappers {
	contentMappers: unknown;
	declaringConfigPath?: string;
	configFiles: string[];
}

export interface TsconfigGraphNode {
	path: string;
	extendsPaths: readonly string[];
	hasContentMappers: boolean;
	contentMappers?: unknown;
}

/**
 * Parse JSONC text into a top-level object, supporting comments, trailing commas, UTF-8 BOM, and CR-only line endings.
 */
export function parseJsonc(input: string, filePath?: string): Record<string, unknown> {
	const normalized = input.startsWith("\uFEFF") ? input.slice(1) : input;
	const errors: ParseError[] = [];
	const parsed: unknown = parseJsoncTree(normalized, errors, {
		allowTrailingComma: true,
		disallowComments: false,
		allowEmptyContent: true,
	});
	const location = filePath ? ` (${filePath})` : "";
	if (errors.length > 0) {
		const first = errors[0]!;
		throw new Error(
			`Invalid JSONC${location}: ${printParseErrorCode(first.error)} at offset ${first.offset}`,
		);
	}
	if (parsed === undefined) {
		return {};
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new Error(`Invalid JSONC${location}: expected a top-level JSON object`);
	}
	return parsed as Record<string, unknown>;
}

/**
 * Validate and extract `extends` specifiers from a parsed `tsconfig.json` object.
 */
export function extractExtendsSpecifiers(
	parsed: Record<string, unknown>,
	filePath: string,
): string[] {
	const extendsValue = parsed.extends;
	if (extendsValue === undefined) {
		return [];
	}
	if (typeof extendsValue === "string") {
		return [extendsValue];
	}
	if (Array.isArray(extendsValue)) {
		const specifiers: string[] = [];
		for (const item of extendsValue) {
			if (typeof item !== "string") {
				throw new Error(`Invalid tsconfig extends entry in ${filePath}`);
			}
			specifiers.push(item);
		}
		return specifiers;
	}
	throw new Error(`Invalid tsconfig extends value in ${filePath}`);
}

/**
 * Resolve effective `contentMappers` and visited config files across an in-memory `tsconfig` `extends` graph.
 */
export function resolveContentMappersGraph(
	rootKey: string,
	graph: ReadonlyMap<string, TsconfigGraphNode>,
): ExtendedContentMappers {
	const configFiles: string[] = [];
	const seenConfigFiles = new Set<string>();
	const visiting = new Set<string>();
	let contentMappers: unknown = undefined;
	let declaringConfigPath: string | undefined;

	function visit(nodeKey: string): void {
		const node = graph.get(nodeKey);
		if (!node) {
			throw new Error(`Missing tsconfig graph node for ${nodeKey}`);
		}
		if (visiting.has(nodeKey)) {
			throw new Error(`Circular tsconfig extends detected at ${node.path}`);
		}
		if (!seenConfigFiles.has(nodeKey)) {
			seenConfigFiles.add(nodeKey);
			configFiles.push(node.path);
		}
		visiting.add(nodeKey);
		try {
			for (const parentKey of node.extendsPaths) {
				visit(parentKey);
			}
			if (node.hasContentMappers) {
				contentMappers = node.contentMappers;
				declaringConfigPath = node.path;
			}
		} finally {
			visiting.delete(nodeKey);
		}
	}

	visit(rootKey);
	return {
		contentMappers,
		...(declaringConfigPath !== undefined ? { declaringConfigPath } : {}),
		configFiles,
	};
}
