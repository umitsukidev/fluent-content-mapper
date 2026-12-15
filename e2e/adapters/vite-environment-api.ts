import {
	createBuilder,
	createServer,
	isRunnableDevEnvironment,
	type HotPayload,
	type NormalizedServerHotChannel,
	type Plugin,
} from "vite";

const CUSTOM_BROWSER_SCRIPT = `const response = await fetch("/__custom-run");
if (!response.ok) throw new Error(await response.text());
document.querySelector("output").textContent = await response.text();`;

export async function run(plugin: Plugin, mode: string) {
	if (mode === "dev") {
		const customRunnerPlugin: Plugin = {
			name: "e2e-vite-custom-env-runner",
			configureServer(server) {
				const custom = server.environments.custom;
				if (!custom || !isRunnableDevEnvironment(custom)) {
					throw new Error("Expected runnable custom Vite environment");
				}

				const channel = custom.hot as NormalizedServerHotChannel;
				channel.api?.outsideEmitter.on("send", (payload: HotPayload) => {
					if (payload.type === "full-reload") {
						custom.runner.evaluatedModules.clear();
						server.environments.client.hot.send({ type: "full-reload" });
					}
				});

				server.middlewares.use("/browser.js", (_req, res) => {
					res.statusCode = 200;
					res.setHeader("Content-Type", "application/javascript; charset=utf-8");
					res.end(CUSTOM_BROWSER_SCRIPT);
				});

				server.middlewares.use("/__custom-run", async (_req, res) => {
					try {
						const mod: { run(serverUrl?: string): unknown } =
							await custom.runner.import("/entry.ts");
						const result = String(await mod.run(server.resolvedUrls?.local[0]));
						res.statusCode = 200;
						res.setHeader("Content-Type", "text/plain; charset=utf-8");
						res.end(result);
					} catch (error) {
						custom.runner.evaluatedModules.clear();
						res.statusCode = 500;
						res.setHeader("Content-Type", "text/plain; charset=utf-8");
						res.end(error instanceof Error ? error.message : String(error));
					}
				});
			},
		};

		const server = await createServer({
			plugins: [plugin, customRunnerPlugin],
			configFile: false,
			logLevel: "error",
			server: { host: "127.0.0.1", port: 0 },
			environments: {
				custom: {},
			},
		});

		await server.listen();
		console.log("URL=" + server.resolvedUrls?.local[0]);
		return;
	}

	const builder = await createBuilder({
		plugins: [plugin],
		configFile: false,
		logLevel: "error",
		environments: {
			custom: {
				build: {
					outDir: "out",
					watch: mode === "watch" ? {} : null,
					lib: { entry: "entry.ts", formats: ["es"], fileName: () => "entry.js" },
				},
			},
		},
	});
	const custom = builder.environments.custom;
	if (!custom) {
		throw new Error("Expected custom Vite build environment");
	}
	const result = await builder.build(custom);
	if ("on" in result) {
		result.on("event", (event) => {
			if (event.code === "ERROR") console.error(event.error);
		});
	}
}
