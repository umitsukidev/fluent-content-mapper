import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";

import { describe, expect, inject, it } from "vitest";
import { StreamMessageReader, type Message } from "vscode-jsonrpc/node";

import { fixture } from "../../consumer.ts";

function frameBody(body: string): Buffer {
	return Buffer.from(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
}

function frame(value: unknown): Buffer {
	return frameBody(JSON.stringify(value));
}

function request(id: number, method: string, params?: unknown): Buffer {
	return frame({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
}

function startMapper() {
	const child = spawn(process.execPath, [
		path.join(inject("consumerRoot"), "node_modules/fluent-content-mapper/dist/mapper.js"),
	]);
	const messages: Message[] = [];
	const reader = new StreamMessageReader(child.stdout);
	let notify = () => {};
	reader.listen((message) => {
		messages.push(message);
		notify();
	});
	async function receive(count: number): Promise<Message[]> {
		while (messages.length < count) {
			await new Promise<void>((resolve, reject) => {
				const timeout = setTimeout(
					() => reject(new Error("Timed out waiting for mapper")),
					5000,
				);
				notify = () => {
					clearTimeout(timeout);
					resolve();
				};
			});
		}
		return messages;
	}
	return { child, receive };
}

describe("mapper JSON-RPC transport", () => {
	it("recovers from malformed JSON and invalid requests while retaining byte framing", async () => {
		const { child, receive } = startMapper();
		try {
			child.stdin.write(
				Buffer.concat([
					frameBody('{"jsonrpc":'),
					frame({ jsonrpc: "1.0", id: 8, method: "initialize" }),
					frame({ jsonrpc: "2.0", id: {}, method: "initialize" }),
					frame(null),
					request(9, "initialize", { text: "こんにちは" }),
					request(10, "unknown"),
					request(11, "initialize", "invalid"),
				]),
			);
			const messages = await receive(7);
			expect(messages).toContainEqual({
				jsonrpc: "2.0",
				id: null,
				error: { code: -32700, message: "Parse error" },
			});
			expect(messages).toContainEqual({
				jsonrpc: "2.0",
				id: 8,
				error: { code: -32600, message: "Invalid Request" },
			});
			expect(
				messages.filter(
					(message) =>
						"error" in message &&
						"id" in message &&
						message.id === null &&
						message.error &&
						typeof message.error === "object" &&
						"code" in message.error &&
						message.error.code === -32600,
				),
			).toHaveLength(2);
			expect(messages).toContainEqual({
				jsonrpc: "2.0",
				id: 9,
				result: { positionEncoding: "utf-16", diagnosticSource: "fluent-content-mapper" },
			});
			expect(messages).toContainEqual(
				expect.objectContaining({
					id: 10,
					error: expect.objectContaining({ code: -32601 }),
				}),
			);
			expect(messages).toContainEqual(
				expect.objectContaining({
					id: 11,
					error: expect.objectContaining({ code: -32602 }),
				}),
			);
		} finally {
			child.kill();
		}
	});

	it("ignores malformed cancellation notifications and continues processing", async () => {
		const { child, receive } = startMapper();
		try {
			child.stdin.write(
				Buffer.concat([
					frame({ jsonrpc: "2.0", method: "$/cancelRequest" }),
					frame({ jsonrpc: "2.0", method: "$/cancelRequest", params: null }),
					frame({ jsonrpc: "2.0", method: "$/cancelRequest", params: {} }),
					frame({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id: null } }),
					frame({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id: 50 } }),
					request(51, "initialize"),
				]),
			);
			const messages = await receive(1);
			expect(messages).toEqual([
				{
					jsonrpc: "2.0",
					id: 51,
					result: {
						positionEncoding: "utf-16",
						diagnosticSource: "fluent-content-mapper",
					},
				},
			]);
		} finally {
			child.kill();
		}
	});

	it("rejects invalid parameters before changing project state and ignores notifications", async () => {
		await using tmp = await fixture(inject("consumerRoot"), "updates");
		const tsconfig = path.join(tmp.path, "tsconfig.json");
		const { child, receive } = startMapper();
		try {
			child.stdin.write(
				Buffer.concat([
					request(1, "openProject", {
						configFileName: tsconfig,
						projectHandle: "p",
						compilerOptions: {},
						options: { sharedTerms: ["./other.ftl"] },
					}),
					request(2, "openProject", {
						configFileName: tsconfig,
						projectHandle: "p",
						compilerOptions: null,
					}),
					request(3, "closeProject", { projectHandle: 1 }),
					request(4, "transform", {
						fileName: "app.ftl",
						content: 1,
						projectHandle: "p",
					}),
					request(8, "openProject", {
						configFileName: "",
						projectHandle: "p",
						compilerOptions: {},
					}),
					frame({
						jsonrpc: "2.0",
						method: "closeProject",
						params: { projectHandle: "p" },
					}),
					request(5, "transform", {
						fileName: "app.ftl",
						content: "title = { -brand }\n",
						projectHandle: "p",
					}),
					request(6, "closeProject", { projectHandle: "p" }),
					request(7, "transform", {
						fileName: "app.ftl",
						content: "title = { -brand }\n",
						projectHandle: "p",
					}),
				]),
			);
			const messages = await receive(8);
			for (const id of [2, 3, 4, 8]) {
				expect(messages).toContainEqual(
					expect.objectContaining({
						id,
						error: expect.objectContaining({ code: -32602 }),
					}),
				);
			}
			expect(messages).toContainEqual(
				expect.objectContaining({
					id: 5,
					result: expect.objectContaining({ diagnostics: [] }),
				}),
			);
			expect(messages).toContainEqual(expect.objectContaining({ id: 6, result: null }));
			expect(messages).toContainEqual(
				expect.objectContaining({
					id: 7,
					result: expect.objectContaining({
						diagnostics: expect.arrayContaining([
							expect.objectContaining({ code: 1004 }),
						]),
					}),
				}),
			);
		} finally {
			child.kill();
		}
	});

	it("reports optionDiagnostics with code 1008 for invalid options over JSON-RPC", async () => {
		await using tmp = await fixture(inject("consumerRoot"), "updates");
		const tsconfig = path.join(tmp.path, "tsconfig.json");
		const { child, receive } = startMapper();
		try {
			child.stdin.write(
				request(1, "openProject", {
					configFileName: tsconfig,
					projectHandle: "p",
					compilerOptions: {},
					options: {
						sharedTerms: 12345,
						defaultLocale: "",
						useIsolating: "no",
					},
				}),
			);
			const messages = await receive(1);
			expect(messages).toEqual([
				expect.objectContaining({
					id: 1,
					result: expect.objectContaining({
						optionDiagnostics: [
							expect.objectContaining({ path: ["sharedTerms"], code: 1008 }),
							expect.objectContaining({ path: ["defaultLocale"], code: 1008 }),
							expect.objectContaining({ path: ["useIsolating"], code: 1008 }),
						],
					}),
				}),
			]);
		} finally {
			child.kill();
		}
	});

	it.each(["Other: 1\r\n\r\n", "Content-Length: invalid\r\n\r\n", "Bad header\r\n\r\n"])(
		"exits on invalid framing: %s",
		async (header) => {
			const { child } = startMapper();
			let stderr = "";
			child.stderr.setEncoding("utf8");
			child.stderr.on("data", (chunk: string) => {
				stderr += chunk;
			});
			child.stdin.write(header);
			const [code] = await once(child, "exit");
			expect(code).toBe(1);
			expect(stderr).toContain("JSON-RPC read error");
		},
	);
});
