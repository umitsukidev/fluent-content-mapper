import unplugin, { type FluentPluginOptions } from "./unplugin.js";

export type { FluentPluginOptions };

/**
 * Rolldown plugin that compiles `.ftl` files into tree-shakeable `@fluent/bundle` ES modules.
 */
export default unplugin.rolldown;
