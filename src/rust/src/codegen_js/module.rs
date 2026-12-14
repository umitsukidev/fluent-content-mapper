use super::graph::strongly_connected_components;
use crate::{
    analyzer::{AnalyzedBundle, AnalyzedMessage},
    identifier::{shared_term_export_name, to_internal_const_name},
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

fn add_valid_deps(
    deps: &mut BTreeSet<ResourceKey>,
    term_deps: &BTreeSet<String>,
    msg_deps: &BTreeSet<String>,
    valid_keys: &BTreeSet<ResourceKey>,
) {
    for dep in term_deps {
        let key = ResourceKey::Term(dep.clone());
        if valid_keys.contains(&key) {
            deps.insert(key);
        }
    }
    for dep in msg_deps {
        let key = ResourceKey::Msg(dep.clone());
        if valid_keys.contains(&key) {
            deps.insert(key);
        }
    }
}

fn build_resource_adjacency(
    bundle: &AnalyzedBundle,
) -> BTreeMap<ResourceKey, BTreeSet<ResourceKey>> {
    let mut valid_keys = BTreeSet::new();
    for id in bundle.terms.keys() {
        valid_keys.insert(ResourceKey::Term(id.clone()));
    }
    for (id, msg) in &bundle.messages {
        if msg.referenced_by_others {
            valid_keys.insert(ResourceKey::Msg(id.clone()));
        }
    }

    let mut adjacency = BTreeMap::new();
    for (id, term) in &bundle.terms {
        let mut deps = BTreeSet::new();
        add_valid_deps(&mut deps, &term.term_deps, &term.message_deps, &valid_keys);
        adjacency.insert(ResourceKey::Term(id.clone()), deps);
    }

    for (id, msg) in &bundle.messages {
        if !msg.referenced_by_others {
            continue;
        }
        let mut deps = BTreeSet::new();
        add_valid_deps(
            &mut deps,
            &msg.value_term_deps,
            &msg.value_message_deps,
            &valid_keys,
        );
        for attr in &msg.attributes {
            add_valid_deps(&mut deps, &attr.term_deps, &attr.message_deps, &valid_keys);
        }
        adjacency.insert(ResourceKey::Msg(id.clone()), deps);
    }

    adjacency
}

fn format_deps_suffix(
    term_deps: &BTreeSet<String>,
    msg_deps: &BTreeSet<String>,
    shared_term_deps: &BTreeSet<String>,
    term_consts: &BTreeMap<String, String>,
    msg_consts: &BTreeMap<String, String>,
    used_shared_terms: &mut BTreeSet<String>,
) -> String {
    let mut refs = Vec::new();
    let mut seen = HashSet::new();
    for id in term_deps {
        if let Some(name) = term_consts.get(id)
            && seen.insert(name.clone())
        {
            refs.push(name.clone());
        }
    }
    for id in msg_deps {
        if let Some(name) = msg_consts.get(id)
            && seen.insert(name.clone())
        {
            refs.push(name.clone());
        }
    }
    for id in shared_term_deps {
        used_shared_terms.insert(id.clone());
        let name = shared_term_export_name(id);
        if seen.insert(name.clone()) {
            refs.push(name);
        }
    }
    if refs.is_empty() {
        String::new()
    } else {
        format!(", [{}]", refs.join(", "))
    }
}

struct JsEmitContext<'a> {
    term_consts: &'a BTreeMap<String, String>,
    msg_consts: &'a BTreeMap<String, String>,
    used_shared_terms: &'a mut BTreeSet<String>,
    uses_scope: &'a mut bool,
}

#[derive(Default)]
struct ImportFlags {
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
    term_consts: &BTreeMap<String, String>,
    msg_consts: &BTreeMap<String, String>,
    target: &mut EmitTarget<'_>,
) -> Vec<String> {
    let mut body_lines = Vec::new();
    for (scc, const_name) in sccs.iter().zip(scc_consts.iter()) {
        let mut scc_terms = HashSet::new();
        let mut scc_msgs = HashSet::new();
        for key in scc {
            match key {
                ResourceKey::Term(id) => {
                    scc_terms.insert(id.as_str());
                }
                ResourceKey::Msg(id) => {
                    scc_msgs.insert(id.as_str());
                }
            }
        }

        let mut snippets = Vec::with_capacity(scc.len());
        let mut t_deps = BTreeSet::new();
        let mut m_deps = BTreeSet::new();
        let mut st_deps = BTreeSet::new();
        for key in scc {
            match key {
                ResourceKey::Term(id) => {
                    let term = &bundle.terms[id];
                    snippets.push(term.snippet.as_str());
                    t_deps.extend(term.term_deps.iter().cloned());
                    m_deps.extend(term.message_deps.iter().cloned());
                    st_deps.extend(term.shared_term_deps.iter().cloned());
                }
                ResourceKey::Msg(id) => {
                    let msg = &bundle.messages[id];
                    snippets.push(msg.full_snippet.as_str());
                    t_deps.extend(msg.value_term_deps.iter().cloned());
                    m_deps.extend(msg.value_message_deps.iter().cloned());
                    st_deps.extend(msg.value_shared_term_deps.iter().cloned());
                    for attr in &msg.attributes {
                        t_deps.extend(attr.term_deps.iter().cloned());
                        m_deps.extend(attr.message_deps.iter().cloned());
                        st_deps.extend(attr.shared_term_deps.iter().cloned());
                    }
                }
            }
        }
        t_deps.retain(|dep| !scc_terms.contains(dep.as_str()));
        m_deps.retain(|dep| !scc_msgs.contains(dep.as_str()));

        let deps_suffix = format_deps_suffix(
            &t_deps,
            &m_deps,
            &st_deps,
            term_consts,
            msg_consts,
            target.used_shared_terms,
        );
        let combined_snippet = snippets.join("\n\n");
        let define_fn = if scc.iter().all(|k| matches!(k, ResourceKey::Term(_))) {
            target.flags.uses_define_term = true;
            target.runtime.define_term.as_str()
        } else {
            target.flags.uses_define_resource = true;
            target.runtime.define_resource.as_str()
        };
        body_lines.push(format!(
            "const {const_name} = /* @__PURE__ */ {define_fn}({}{deps_suffix});",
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
    if let Some(sc) = shared_const {
        let method = if has_args {
            "defineMessageFromResourceWithArgs"
        } else {
            "defineMessageFromResource"
        };
        Some(format!(
            "_scope.{method}({}, {sc})",
            serde_json::to_string(&msg.id).expect("string serializes")
        ))
    } else {
        let deps_suffix = format_deps_suffix(
            &msg.value_term_deps,
            &msg.value_message_deps,
            &msg.value_shared_term_deps,
            ctx.term_consts,
            ctx.msg_consts,
            ctx.used_shared_terms,
        );
        let method = if has_args {
            "defineMessageWithArgs"
        } else {
            "defineMessage"
        };
        Some(format!(
            "_scope.{method}({}, {}{deps_suffix})",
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
            let attr_call = if let Some(sc) = shared_const {
                *emit_ctx.uses_scope = true;
                let method = if has_args {
                    "defineMessageFromResourceWithArgs"
                } else {
                    "defineMessageFromResource"
                };
                format!(
                    "_scope.{method}({}, {sc}, {})",
                    serde_json::to_string(&msg.id).expect("string serializes"),
                    serde_json::to_string(&attr.name).expect("string serializes"),
                )
            } else {
                let deps_suffix = format_deps_suffix(
                    &attr.term_deps,
                    &attr.message_deps,
                    &attr.shared_term_deps,
                    emit_ctx.term_consts,
                    emit_ctx.msg_consts,
                    emit_ctx.used_shared_terms,
                );
                *emit_ctx.uses_scope = true;
                let method = if has_args {
                    "defineMessageWithArgs"
                } else {
                    "defineMessage"
                };
                let synth_id = format!("f-attr--{}--{}", msg.id, attr.name);
                format!(
                    "_scope.{method}({}, {}{deps_suffix})",
                    serde_json::to_string(&synth_id).expect("string serializes"),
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
    let body_lines = emit_resource_sccs(
        bundle,
        &sccs,
        &scc_consts,
        &term_consts,
        &msg_consts,
        &mut target,
    );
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
