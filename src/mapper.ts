import { Buffer } from "node:buffer";
import { realpathSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
	computeConfigIdentity,
	loadSharedTermsFromTsconfig,
	readSharedTermFiles,
	resolveSharedTermsOption,
} from "./config.js";
import { analyzeFtl, type FtlDiagnostic, type SharedTermFile } from "./wasm.js";

export interface JsonRpcRequest {
	jsonrpc?: string;
	id?: string | number | null;
	method: string;
	params?: unknown;
}

export interface JsonRpcResponse {
	jsonrpc: "2.0";
	id: string | number;
	result?: unknown;
	error?: { code: number; message: string };
}

interface OpenProjectParams {
	configFileName: string;
	projectHandle: string;
	options?: {
		sharedTerms?: unknown;
	};
	compilerOptions: unknown;
}

interface TransformParams {
	fileName: string;
	content: string;
	projectHandle: string;
}

interface CloseProjectParams {
	projectHandle: string;
}

interface ProjectState {
	sharedTermFiles: SharedTermFile[];
}

export interface MapperSession {
	handleRequest(request: JsonRpcRequest): JsonRpcResponse | null;
}

/**
 * Create an in-memory TypeScript 7.1 Content Mapper JSON-RPC session.
 */
export function createMapperSession(): MapperSession {
	const projects = new Map<string, ProjectState>();

	function handleOpenProject(params: OpenProjectParams): {
		configIdentity: string;
		watchedFiles: string[];
		optionDiagnostics?: Array<{
			path: Array<string | number>;
			messageText: string;
			code: number;
		}>;
	} {
		const baseDir = params.configFileName
			? path.dirname(params.configFileName)
			: process.cwd();

		const resolved =
			params.options !== undefined
				? resolveSharedTermsOption(params.options.sharedTerms, baseDir)
				: params.configFileName
					? loadSharedTermsFromTsconfig(params.configFileName)
					: [];

		const { files, watchedFiles, missingPaths } = readSharedTermFiles(resolved);
		projects.set(params.projectHandle, { sharedTermFiles: files });

		const optionDiagnostics = missingPaths.map((missingPath) => ({
			path: ["sharedTerms"] as Array<string | number>,
			messageText: `Shared term file not found: ${missingPath}`,
			code: 1007,
		}));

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
		const output = analyzeFtl({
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

	function handleRequest(request: JsonRpcRequest): JsonRpcResponse | null {
		if (request.id === undefined || request.id === null) {
			return null;
		}

		try {
			let result: unknown;
			switch (request.method) {
				case "initialize":
					result = {
						positionEncoding: "utf-16",
						diagnosticSource: "fluent-content-mapper",
					};
					break;
				case "openProject":
					result = handleOpenProject(request.params as OpenProjectParams);
					break;
				case "transform":
					result = handleTransform(request.params as TransformParams);
					break;
				case "closeProject":
					projects.delete((request.params as CloseProjectParams).projectHandle);
					result = null;
					break;
				default:
					return {
						jsonrpc: "2.0",
						id: request.id,
						error: {
							code: -32601,
							message: `Method not found: ${request.method}`,
						},
					};
			}

			return {
				jsonrpc: "2.0",
				id: request.id,
				result,
			};
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return {
				jsonrpc: "2.0",
				id: request.id,
				error: {
					code: -32603,
					message,
				},
			};
		}
	}

	return { handleRequest };
}

/**
 * Encode a JSON-RPC payload with LSP-style `Content-Length` framing.
 */
export function encodeFramedMessage(payload: unknown): Buffer {
	const body = JSON.stringify(payload);
	const byteLength = Buffer.byteLength(body, "utf8");
	return Buffer.from(`Content-Length: ${byteLength}\r\n\r\n${body}`, "utf8");
}

/**
 * Incrementally parse `Content-Length`-framed JSON-RPC messages from a byte buffer.
 */
export function consumeFramedMessages(
	buffer: Buffer,
	onMessage: (message: JsonRpcRequest) => void,
): Buffer {
	let remaining = buffer;

	while (true) {
		const headerEnd = remaining.indexOf("\r\n\r\n");
		if (headerEnd === -1) {
			break;
		}

		const headerText = remaining.subarray(0, headerEnd).toString("ascii");
		const match = /Content-Length:\s*(\d+)/i.exec(headerText);
		if (!match) {
			remaining = remaining.subarray(headerEnd + 4);
			continue;
		}

		const contentLength = Number.parseInt(match[1]!, 10);
		const bodyStart = headerEnd + 4;
		const bodyEnd = bodyStart + contentLength;
		if (remaining.length < bodyEnd) {
			break;
		}

		const jsonText = remaining.subarray(bodyStart, bodyEnd).toString("utf8");
		remaining = remaining.subarray(bodyEnd);
		onMessage(JSON.parse(jsonText) as JsonRpcRequest);
	}

	return remaining;
}

function startMapperServer(): void {
	const session = createMapperSession();
	let buffer: Buffer = Buffer.alloc(0);

	process.stdin.on("data", (chunk: Buffer) => {
		buffer = Buffer.concat([buffer, chunk]);
		buffer = consumeFramedMessages(buffer, (message) => {
			const response = session.handleRequest(message);
			if (response !== null) {
				process.stdout.write(encodeFramedMessage(response));
			}
		});
	});
}

const invokedPath = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invokedPath === realpathSync(fileURLToPath(import.meta.url))) {
	startMapperServer();
}
