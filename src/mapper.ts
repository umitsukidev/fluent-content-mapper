import { realpathSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { startMapperServer } from "./mapper-protocol.js";

const invokedPath = process.argv[1] ? realpathSync(process.argv[1]) : "";
if (invokedPath === realpathSync(fileURLToPath(import.meta.url))) {
	startMapperServer();
}
