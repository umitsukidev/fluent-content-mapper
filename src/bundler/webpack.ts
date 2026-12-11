import unplugin, { type FluentPluginOptions } from "./unplugin.js";

export type { FluentPluginOptions };

/**
 * Webpack plugin that compiles `.ftl` files into `@fluent/bundle` ES modules.
 */
export default unplugin.webpack;
