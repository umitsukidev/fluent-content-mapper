import { existsSync, readFileSync } from "node:fs";

export interface SharedTermFile {
	path: string;
	source: string;
	locale?: string;
}

export interface AnalyzeFtlInput {
	fileName: string;
	source: string;
	sharedTerms?: SharedTermFile[];
	runtimeImport?: string;
	sharedTermsImport?: string;
}

export interface FtlDiagnostic {
	messageText: string;
	start: number;
	length: number;
	code: number;
}

export type SpanMapping = [
	virtualStart: number,
	virtualLength: number,
	originalStart: number,
	originalLength: number,
	kind: number,
];

export interface AnalyzeFtlOutput {
	tsCode: string;
	jsCode: string;
	mappings: SpanMapping[];
	diagnostics: FtlDiagnostic[];
	referencedSharedTerms: string[];
}

export interface SharedTermsJsInput {
	sharedTerms: SharedTermFile[];
	runtimeImport?: string;
}

export interface SharedTermsJsOutput {
	jsCode: string;
	diagnostics: FtlDiagnostic[];
}

interface CoreWasmExports {
	readonly memory: WebAssembly.Memory;
	alloc(len: number): number;
	dealloc(ptr: number, len: number): void;
	analyze_ftl_json(ptr: number, len: number): bigint;
	shared_terms_js_json(ptr: number, len: number): bigint;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

let cachedExports: CoreWasmExports | null = null;

function resolveWasmBytes(): Uint8Array<ArrayBuffer> {
	const distUrl = new URL("./core.wasm", import.meta.url);
	if (existsSync(distUrl)) {
		const buf = readFileSync(distUrl);
		return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
	}
	const targetUrl = new URL(
		"../target/wasm32-unknown-unknown/release/fluent_content_mapper_core.wasm",
		import.meta.url,
	);
	if (existsSync(targetUrl)) {
		const buf = readFileSync(targetUrl);
		return new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
	}
	throw new Error("Could not locate core.wasm. Run `pnpm build` first.");
}

function getWasmExports(): CoreWasmExports {
	if (cachedExports !== null) {
		return cachedExports;
	}
	const wasmBytes = resolveWasmBytes();
	const module = new WebAssembly.Module(wasmBytes);
	const instance = new WebAssembly.Instance(module, {});
	cachedExports = instance.exports as unknown as CoreWasmExports;
	return cachedExports;
}

function callWasmJson<TOutput>(
	invoke: (exports: CoreWasmExports, ptr: number, len: number) => bigint,
	payload: unknown,
): TOutput {
	const exports = getWasmExports();
	const encoded = textEncoder.encode(JSON.stringify(payload));
	const inPtr = exports.alloc(encoded.length);
	let packed: bigint;

	try {
		new Uint8Array(exports.memory.buffer, inPtr, encoded.length).set(encoded);
		packed = invoke(exports, inPtr, encoded.length);
	} finally {
		exports.dealloc(inPtr, encoded.length);
	}

	const outPtr = Number((packed >> 32n) & 0xffffffffn);
	const outLen = Number(packed & 0xffffffffn);
	try {
		const outBytes = new Uint8Array(exports.memory.buffer, outPtr, outLen);
		const jsonText = textDecoder.decode(outBytes);
		return JSON.parse(jsonText) as TOutput;
	} finally {
		exports.dealloc(outPtr, outLen);
	}
}

/**
 * Parse and statically analyze an `.ftl` file using the Rust/WASM core.
 */
export function analyzeFtl(input: AnalyzeFtlInput): AnalyzeFtlOutput {
	return callWasmJson<AnalyzeFtlOutput>(
		(exports, ptr, len) => exports.analyze_ftl_json(ptr, len),
		input,
	);
}

/**
 * Generate a tree-shakeable JS module for configured `sharedTerms` `.ftl` files.
 */
export function generateSharedTermsJs(input: SharedTermsJsInput): SharedTermsJsOutput {
	return callWasmJson<SharedTermsJsOutput>(
		(exports, ptr, len) => exports.shared_terms_js_json(ptr, len),
		input,
	);
}
