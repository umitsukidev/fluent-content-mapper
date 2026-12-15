use super::graph::strongly_connected_components;
use crate::{
    analyzer::{AnalyzedBundle, AnalyzedMessage, PatternDependencies},
    identifier::{shared_term_export_name, to_internal_const_name},
    pattern::{AnalyzedPattern, RefKind},
};
use std::collections::{BTreeMap, BTreeSet, HashSet};

#[derive(Clone, Eq, Hash, Ord, PartialEq, PartialOrd)]
enum ResourceKey {
    Term(String),
    Msg(String),
}

impl ResourceKey {
    fn id(&self) -> &str {
        match self {
            Self::Term(id) | Self::Msg(id) => id,
        }
    }
}

fn local_edges<'a>(patterns: impl Iterator<Item = &'a AnalyzedPattern>) -> BTreeSet<ResourceKey> {
    patterns
        .flat_map(|pattern| &pattern.references)
        .map(|reference| match reference.kind {
            RefKind::Term => ResourceKey::Term(reference.id.clone()),
            RefKind::Message => ResourceKey::Msg(reference.id.clone()),
        })
        .collect()
}

fn build_resource_adjacency(
    bundle: &AnalyzedBundle,
) -> BTreeMap<ResourceKey, BTreeSet<ResourceKey>> {
    let mut adjacency = BTreeMap::new();
    for (id, term) in &bundle.terms {
        let patterns = std::iter::once(&term.value_pattern).chain(term.attribute_patterns.values());
        adjacency.insert(ResourceKey::Term(id.clone()), local_edges(patterns));
    }
    for (id, msg) in &bundle.messages {
        if msg.referenced_by_others {
            let patterns = msg
                .value_pattern
                .iter()
                .chain(msg.attributes.iter().map(|attr| &attr.pattern));
            adjacency.insert(ResourceKey::Msg(id.clone()), local_edges(patterns));
        }
    }
    adjacency
}

struct JsEmitContext<'a> {
    term_consts: &'a BTreeMap<String, String>,
    msg_consts: &'a BTreeMap<String, String>,
    used_shared_terms: &'a mut BTreeSet<String>,
    uses_scope: &'a mut bool,
    uses_group: &'a mut bool,
    group: &'a str,
}

impl JsEmitContext<'_> {
    fn resources(&mut self, deps: &PatternDependencies, root: Option<&String>) -> String {
        let mut by_locale = BTreeMap::new();
        for (locale, deps) in deps {
            let mut names = BTreeSet::new();
            names.extend(
                deps.terms
                    .iter()
                    .filter_map(|id| self.term_consts.get(id))
                    .cloned(),
            );
            names.extend(
                deps.messages
                    .iter()
                    .filter_map(|id| self.msg_consts.get(id))
                    .cloned(),
            );
            for id in &deps.shared {
                self.used_shared_terms.insert(id.clone());
                names.insert(shared_term_export_name(id));
            }
            if let Some(root) = root {
                names.remove(root);
            }
            by_locale.insert(locale, names.into_iter().collect::<Vec<_>>().join(", "));
        }
        let first = by_locale
            .values()
            .next()
            .map(String::as_str)
            .unwrap_or_default();
        if by_locale.values().all(|names| names == first) {
            return match (root, first.is_empty()) {
                (Some(name), true) => name.clone(),
                (None, true) => String::new(),
                (None, false) => format!(", [{first}]"),
                (Some(name), false) => {
                    *self.uses_group = true;
                    format!("/* @__PURE__ */ {}([{first}, {name}])", self.group)
                }
            };
        }
        let entries = by_locale
            .into_iter()
            .map(|(locale, names)| {
                format!(
                    "{}: [{names}]",
                    serde_json::to_string(locale).expect("locale serializes")
                )
            })
            .collect::<Vec<_>>()
            .join(", ");
        *self.uses_group = true;
        let resource = root.map(String::as_str).unwrap_or_default();
        let group = format!(
            "/* @__PURE__ */ {}([{resource}], {{ {entries} }})",
            self.group
        );
        if root.is_some() {
            group
        } else {
            format!(", [{group}]")
        }
    }
}

#[derive(Default)]
struct ImportFlags {
    uses_group: bool,
    uses_define_term: bool,
    uses_define_resource: bool,
    uses_scope: bool,
    uses_define_attr_group: bool,
    uses_define_msg_with_attrs: bool,
}

struct RuntimeBindings {
    create_fluent_scope: String,
    define_attribute_group: String,
    define_message_with_attributes: String,
    define_resource: String,
    define_term: String,
    define_group: String,
}

fn resolve_runtime_binding(
    exported_name: &str,
    message_exports: &HashSet<&str>,
    used_consts: &mut HashSet<String>,
) -> String {
    if message_exports.contains(exported_name) {
        to_internal_const_name("rt", exported_name, used_consts)
    } else {
        used_consts.insert(exported_name.to_string());
        exported_name.to_string()
    }
}

fn resolve_runtime_bindings(
    message_exports: &HashSet<&str>,
    used_consts: &mut HashSet<String>,
) -> RuntimeBindings {
    RuntimeBindings {
        create_fluent_scope: resolve_runtime_binding(
            "createFluentScope",
            message_exports,
            used_consts,
        ),
        define_attribute_group: resolve_runtime_binding(
            "defineAttributeGroup",
            message_exports,
            used_consts,
        ),
        define_message_with_attributes: resolve_runtime_binding(
            "defineMessageWithAttributes",
            message_exports,
            used_consts,
        ),
        define_resource: resolve_runtime_binding("defineResource", message_exports, used_consts),
        define_group: resolve_runtime_binding("defineResourceGroup", message_exports, used_consts),
        define_term: resolve_runtime_binding("defineTerm", message_exports, used_consts),
    }
}

fn format_import_specifier(exported: &str, local: &str) -> String {
    if exported == local {
        exported.to_string()
    } else {
        format!("{exported} as {local}")
    }
}

struct EmitTarget<'a> {
    used_shared_terms: &'a mut BTreeSet<String>,
    flags: &'a mut ImportFlags,
    runtime: &'a RuntimeBindings,
}

fn assign_scc_consts(
    sccs: &[Vec<ResourceKey>],
    used_consts: &mut HashSet<String>,
) -> (
    BTreeMap<String, String>,
    BTreeMap<String, String>,
    Vec<String>,
) {
    let mut term_consts = BTreeMap::new();
    let mut msg_consts = BTreeMap::new();
    let mut scc_consts = Vec::with_capacity(sccs.len());
    for scc in sccs {
        let const_name = if scc.len() == 1 {
            match &scc[0] {
                ResourceKey::Term(id) => to_internal_const_name("term", id, used_consts),
                ResourceKey::Msg(id) => to_internal_const_name("msg", id, used_consts),
            }
        } else {
            to_internal_const_name("scc", scc[0].id(), used_consts)
        };
        for key in scc {
            match key {
                ResourceKey::Term(id) => {
                    term_consts.insert(id.clone(), const_name.clone());
                }
                ResourceKey::Msg(id) => {
                    msg_consts.insert(id.clone(), const_name.clone());
                }
            }
        }
        scc_consts.push(const_name);
    }
    (term_consts, msg_consts, scc_consts)
}

fn emit_resource_sccs(
    bundle: &AnalyzedBundle,
    sccs: &[Vec<ResourceKey>],
    scc_consts: &[String],
    target: &mut EmitTarget<'_>,
) -> Vec<String> {
    let mut body_lines = Vec::new();
    for (scc, const_name) in sccs.iter().zip(scc_consts.iter()) {
        let combined_snippet = scc
            .iter()
            .map(|key| match key {
                ResourceKey::Term(id) => bundle.terms[id].snippet.as_str(),
                ResourceKey::Msg(id) => bundle.messages[id].full_snippet.as_str(),
            })
            .collect::<Vec<_>>()
            .join("\n\n");
        let define_fn = if scc.iter().all(|k| matches!(k, ResourceKey::Term(_))) {
            target.flags.uses_define_term = true;
            target.runtime.define_term.as_str()
        } else {
            target.flags.uses_define_resource = true;
            target.runtime.define_resource.as_str()
        };
        body_lines.push(format!(
            "const {const_name} = /* @__PURE__ */ {define_fn}({});",
            serde_json::to_string(&combined_snippet).expect("string serializes")
        ));
    }

    if !body_lines.is_empty() && !bundle.message_order.is_empty() {
        body_lines.push(String::new());
    }
    body_lines
}

fn build_value_call(
    msg: &AnalyzedMessage,
    shared_const: Option<&String>,
    ctx: &mut JsEmitContext<'_>,
) -> Option<String> {
    let snippet = msg.value_snippet.as_ref()?;
    let has_args = !msg.resolved_value_vars.is_empty();
    *ctx.uses_scope = true;
    let resources = ctx.resources(&msg.value_dependencies, shared_const);
    if shared_const.is_some() {
        let method = if has_args {
            "defineMessageFromResourceWithArgs"
        } else {
            "defineMessageFromResource"
        };
        Some(format!(
            "_scope.{method}({}, {resources})",
            serde_json::to_string(&msg.id).expect("string serializes")
        ))
    } else {
        let method = if has_args {
            "defineMessageWithArgs"
        } else {
            "defineMessage"
        };
        Some(format!(
            "_scope.{method}({}, {}{resources})",
            serde_json::to_string(&msg.id).expect("string serializes"),
            serde_json::to_string(snippet).expect("string serializes")
        ))
    }
}

fn build_export_lines(
    bundle: &AnalyzedBundle,
    term_consts: &BTreeMap<String, String>,
    msg_consts: &BTreeMap<String, String>,
    target: &mut EmitTarget<'_>,
) -> Vec<String> {
    let mut export_lines = Vec::new();
    let mut emit_ctx = JsEmitContext {
        term_consts,
        msg_consts,
        used_shared_terms: target.used_shared_terms,
        uses_scope: &mut target.flags.uses_scope,
        uses_group: &mut target.flags.uses_group,
        group: &target.runtime.define_group,
    };

    for id in &bundle.message_order {
        let Some(msg) = bundle.messages.get(id) else {
            continue;
        };
        let Some(export_name) = &msg.export_name else {
            continue;
        };
        if msg.value_snippet.is_none() && msg.attributes.is_empty() {
            continue;
        }

        let shared_const = msg_consts.get(id);
        let value_call = build_value_call(msg, shared_const, &mut emit_ctx);

        if msg.attributes.is_empty() {
            if let Some(call) = value_call {
                export_lines.push(format!(
                    "export const {export_name} = /* @__PURE__ */ {call};"
                ));
            }
            continue;
        }

        let mut attr_entries = Vec::new();
        for attr in &msg.attributes {
            let has_args = !attr.resolved_vars.is_empty();
            let resources = emit_ctx.resources(&attr.dependencies, shared_const);
            let attr_call = if shared_const.is_some() {
                *emit_ctx.uses_scope = true;
                let method = if has_args {
                    "defineMessageFromResourceWithArgs"
                } else {
                    "defineMessageFromResource"
                };
                format!(
                    "_scope.{method}({}, {resources}, {})",
                    serde_json::to_string(&msg.id).expect("string serializes"),
                    serde_json::to_string(&attr.name).expect("string serializes"),
                )
            } else {
                *emit_ctx.uses_scope = true;
                let method = if has_args {
                    "defineMessageWithArgs"
                } else {
                    "defineMessage"
                };
                format!(
                    "_scope.{method}({}, {}{resources})",
                    serde_json::to_string(&attr.synthetic_id).expect("string serializes"),
                    serde_json::to_string(&attr.standalone_snippet).expect("string serializes"),
                )
            };
            attr_entries.push(format!(
                "\t{}: /* @__PURE__ */ {attr_call},",
                attr.export_name
            ));
        }
        let attrs_obj = format!("{{\n{}\n}}", attr_entries.join("\n"));

        if let Some(call) = value_call {
            target.flags.uses_define_msg_with_attrs = true;
            let define_fn = target.runtime.define_message_with_attributes.as_str();
            export_lines.push(format!(
                "export const {export_name} = /* @__PURE__ */ {define_fn}(/* @__PURE__ */ {call}, {attrs_obj});"
            ));
        } else {
            target.flags.uses_define_attr_group = true;
            let define_fn = target.runtime.define_attribute_group.as_str();
            export_lines.push(format!(
                "export const {export_name} = /* @__PURE__ */ {define_fn}({attrs_obj});"
            ));
        }
    }

    export_lines
}

struct ModuleSpecifiers<'a> {
    runtime_import: &'a str,
    shared_terms_import: &'a str,
}

fn assemble_js_module(
    specifiers: ModuleSpecifiers<'_>,
    scope_options: (Option<&str>, Option<bool>),
    used_shared_terms: &BTreeSet<String>,
    flags: &ImportFlags,
    runtime: &RuntimeBindings,
    body_lines: Vec<String>,
    export_lines: Vec<String>,
) -> String {
    let mut imports = Vec::new();
    if flags.uses_scope {
        imports.push(format_import_specifier(
            "createFluentScope",
            &runtime.create_fluent_scope,
        ));
    }
    if flags.uses_define_attr_group {
        imports.push(format_import_specifier(
            "defineAttributeGroup",
            &runtime.define_attribute_group,
        ));
    }
    if flags.uses_define_msg_with_attrs {
        imports.push(format_import_specifier(
            "defineMessageWithAttributes",
            &runtime.define_message_with_attributes,
        ));
    }
    if flags.uses_define_resource {
        imports.push(format_import_specifier(
            "defineResource",
            &runtime.define_resource,
        ));
    }
    if flags.uses_group {
        imports.push(format_import_specifier(
            "defineResourceGroup",
            &runtime.define_group,
        ));
    }
    if flags.uses_define_term {
        imports.push(format_import_specifier("defineTerm", &runtime.define_term));
    }

    let mut header = Vec::new();
    if !imports.is_empty() {
        header.push(format!(
            "import {{ {} }} from {};",
            imports.join(", "),
            serde_json::to_string(specifiers.runtime_import).expect("string serializes")
        ));
    }
    if !used_shared_terms.is_empty() {
        let st_imports: Vec<String> = used_shared_terms
            .iter()
            .map(|id| shared_term_export_name(id))
            .collect();
        header.push(format!(
            "import {{ {} }} from {};",
            st_imports.join(", "),
            serde_json::to_string(specifiers.shared_terms_import).expect("string serializes")
        ));
    }

    let mut sections = Vec::new();
    if !header.is_empty() {
        sections.push(header.join("\n"));
    }
    if flags.uses_scope {
        let scope_fn = runtime.create_fluent_scope.as_str();
        let scope_init = match scope_options {
            (locale, Some(isolating)) => format!(
                "const _scope = /* @__PURE__ */ {scope_fn}({}, {{ useIsolating: {} }});",
                locale
                    .map(|loc| serde_json::to_string(loc).expect("string serializes"))
                    .unwrap_or_else(|| String::from("undefined")),
                isolating
            ),
            (Some(loc), None) => format!(
                "const _scope = /* @__PURE__ */ {scope_fn}({});",
                serde_json::to_string(loc).expect("string serializes")
            ),
            (None, None) => format!("const _scope = /* @__PURE__ */ {scope_fn}();"),
        };
        sections.push(scope_init);
    }
    if !body_lines.is_empty() {
        sections.push(body_lines.join("\n"));
    }
    sections.push(export_lines.join("\n"));

    let mut js_code = sections.join("\n\n");
    js_code.push('\n');
    js_code
}

pub fn emit_js_module(
    bundle: &AnalyzedBundle,
    runtime_import: &str,
    shared_terms_import: &str,
    default_locale: Option<&str>,
    use_isolating: Option<bool>,
) -> String {
    let mut used_consts = HashSet::from([String::from("_scope")]);
    let mut message_exports = HashSet::new();
    for msg in bundle.messages.values() {
        if let Some(exp) = &msg.export_name {
            used_consts.insert(exp.clone());
            message_exports.insert(exp.as_str());
        }
    }
    for id in bundle.shared_term_defs.keys() {
        used_consts.insert(shared_term_export_name(id));
    }

    let runtime = resolve_runtime_bindings(&message_exports, &mut used_consts);
    let adjacency = build_resource_adjacency(bundle);
    let sccs = strongly_connected_components(&adjacency);
    let (term_consts, msg_consts, scc_consts) = assign_scc_consts(&sccs, &mut used_consts);

    let mut used_shared_terms = BTreeSet::new();
    let mut flags = ImportFlags::default();
    let mut target = EmitTarget {
        used_shared_terms: &mut used_shared_terms,
        flags: &mut flags,
        runtime: &runtime,
    };
    let body_lines = emit_resource_sccs(bundle, &sccs, &scc_consts, &mut target);
    let export_lines = build_export_lines(bundle, &term_consts, &msg_consts, &mut target);

    if export_lines.is_empty() {
        return String::from("export {};\n");
    }

    assemble_js_module(
        ModuleSpecifiers {
            runtime_import,
            shared_terms_import,
        },
        (default_locale, use_isolating),
        &used_shared_terms,
        &flags,
        &runtime,
        body_lines,
        export_lines,
    )
}
