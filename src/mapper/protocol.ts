import {
	ErrorCodes,
	ParameterStructures,
	RequestType,
	ResponseError,
	StreamMessageReader,
	StreamMessageWriter,
	createMessageConnection,
	type DataCallback,
	type Disposable,
	type Message,
	type MessageReader,
	type ResponseMessage,
} from "vscode-jsonrpc/node";

import { createMapperSession } from "./session.js";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validId(value: unknown): value is string | number {
	return typeof value === "string" || (typeof value === "number" && Number.isFinite(value));
}

/** Validate messages before the connection classifies or queues them. */
function validatingReader(reader: MessageReader, writer: StreamMessageWriter): MessageReader {
	function respond(code: number, message: string, id: string | number | null): void {
		const response: ResponseMessage = { jsonrpc: "2.0", id, error: { code, message } };
		void writer.write(response).catch((error: unknown) => {
			console.error("JSON-RPC write error:", error);
			process.exit(1);
		});
	}

	reader.onError((error) => {
		if (error instanceof SyntaxError) {
			respond(ErrorCodes.ParseError, "Parse error", null);
		} else {
			console.error(`JSON-RPC read error: ${error.message}`);
			process.exit(1);
		}
	});

	return {
		onError: reader.onError,
		onClose: reader.onClose,
		onPartialMessage: reader.onPartialMessage,
		dispose: () => reader.dispose(),
		listen(callback: DataCallback): Disposable {
			return reader.listen((message: Message) => {
				const value: unknown = message;
				if (
					!isRecord(value) ||
					value.jsonrpc !== "2.0" ||
					typeof value.method !== "string" ||
					("id" in value && !validId(value.id))
				) {
					const id = isRecord(value) && validId(value.id) ? value.id : null;
					respond(ErrorCodes.InvalidRequest, "Invalid Request", id);
					return;
				}
				if (
					value.method === "$/cancelRequest" &&
					!("id" in value) &&
					(!isRecord(value.params) || !validId(value.params.id))
				) {
					return;
				}
				callback(message);
			});
		},
	};
}

function invalidParams(): never {
	throw new ResponseError(ErrorCodes.InvalidParams, "Invalid params");
}

export function startMapperServer(): void {
	const session = createMapperSession();
	const reader = new StreamMessageReader(process.stdin);
	const writer = new StreamMessageWriter(process.stdout);
	const connection = createMessageConnection(
		validatingReader(reader, writer),
		writer,
		undefined,
		{
			maxParallelism: 1,
		},
	);

	connection.onRequest("initialize", (...args: unknown[]) => {
		// The connection appends a cancellation token after the request parameters.
		if (args.length > 2 || (args.length === 2 && !isRecord(args[0]))) {
			return invalidParams();
		}
		return { positionEncoding: "utf-16", diagnosticSource: "fluent-content-mapper" };
	});
	connection.onRequest(
		new RequestType<unknown, ReturnType<typeof session.openProject>, void>(
			"openProject",
			ParameterStructures.byName,
		),
		(params) => {
			if (
				!isRecord(params) ||
				typeof params.configFileName !== "string" ||
				params.configFileName.length === 0 ||
				typeof params.projectHandle !== "string" ||
				!isRecord(params.compilerOptions) ||
				(params.options !== undefined && !isRecord(params.options))
			) {
				return invalidParams();
			}
			return session.openProject({
				configFileName: params.configFileName,
				projectHandle: params.projectHandle,
				options: params.options,
				compilerOptions: params.compilerOptions,
			});
		},
	);
	connection.onRequest(
		new RequestType<unknown, ReturnType<typeof session.transform>, void>(
			"transform",
			ParameterStructures.byName,
		),
		(params) => {
			if (
				!isRecord(params) ||
				typeof params.fileName !== "string" ||
				typeof params.content !== "string" ||
				typeof params.projectHandle !== "string"
			) {
				return invalidParams();
			}
			return session.transform({
				fileName: params.fileName,
				content: params.content,
				projectHandle: params.projectHandle,
			});
		},
	);
	connection.onRequest(
		new RequestType<unknown, null, void>("closeProject", ParameterStructures.byName),
		(params) => {
			if (!isRecord(params) || typeof params.projectHandle !== "string") {
				return invalidParams();
			}
			return session.closeProject(params.projectHandle);
		},
	);
	connection.listen();
}
