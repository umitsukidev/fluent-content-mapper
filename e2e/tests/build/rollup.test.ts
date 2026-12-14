import { buildSuite } from "../../build.ts";
import { watchSuite } from "../../watch.ts";

buildSuite("rollup");
watchSuite("rollup");
