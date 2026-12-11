import unplugin, { type FluentPluginOptions } from "./unplugin.js";

export type { FluentPluginOptions };

/**
 * Rspack plugin that compiles `.ftl` files into `@fluent/bundle` ES modules.
 */
export default unplugin.rspack;
