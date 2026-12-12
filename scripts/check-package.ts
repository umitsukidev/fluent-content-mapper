import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { pack } from "./pack.ts";

await using temporary = await mkdtempDisposable(path.join(tmpdir(), "package-check-"));
await pack(temporary.path);
