use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use fluent_syntax::ast;
use fluent_syntax::parser;
use fluent_syntax::serializer;

use crate::analyzer::{AnalyzedBundle, AnalyzedMessage};
use crate::identifier::{shared_term_export_name, to_internal_const_name};
use crate::pattern::{RefKind, analyze_pattern};
use crate::types::{FtlDiagnostic, SharedTermsJsInput, SharedTermsJsOutput, diag_code};
use crate::utf16::Utf16Index;

#[derive(Clone, Eq, Hash, Ord, PartialEq, PartialOrd)]
enum ResourceKey {
    Term(String),
    Msg(String),
}

fn collect_topological_order(bundle: &AnalyzedBundle) -> Vec<ResourceKey> {
    let mut order = Vec::new();
    let mut state: HashMap<ResourceKey, u8> = HashMap::new(); // 1 = visiting, 2 = visited

    fn visit_term(
        id: &str,
        bundle: &AnalyzedBundle,
        state: &mut HashMap<ResourceKey, u8>,
        order: &mut Vec<ResourceKey>,
    ) {
        let key = ResourceKey::Term(id.to_string());
        if state.contains_key(&key) {
            return;
        }
        let Some(term) = bundle.terms.get(id) else {
            return;
        };
        state.insert(key.clone(), 1);
        for dep in &term.term_deps {
            visit_term(dep, bundle, state, order);
        }
        for dep in &term.message_deps {
            visit_msg(dep, bundle, state, order);
        }
        state.insert(key.clone(), 2);
        order.push(key);
    }

    fn visit_msg(
        id: &str,
        bundle: &AnalyzedBundle,
        state: &mut HashMap<ResourceKey, u8>,
        order: &mut Vec<ResourceKey>,
    ) {
        let Some(msg) = bundle.messages.get(id) else {
            return;
        };
        if !msg.referenced_by_others {
            return;
        }
        let key = ResourceKey::Msg(id.to_string());
        if state.contains_key(&key) {
            return;
        }
        state.insert(key.clone(), 1);
        let mut term_deps = msg.value_term_deps.clone();
        let mut msg_deps = msg.value_message_deps.clone();
        for attr in &msg.attributes {
            term_deps.extend(attr.term_deps.iter().cloned());
            msg_deps.extend(attr.message_deps.iter().cloned());
        }
        for dep in &term_deps {
            visit_term(dep, bundle, state, order);
        }
        for dep in &msg_deps {
            if dep == id {
                continue;
            }
            visit_msg(dep, bundle, state, order);
        }
        state.insert(key.clone(), 2);
        order.push(key);
    }

    for id in bundle.terms.keys() {
        visit_term(id, bundle, &mut state, &mut order);
    }
    for id in bundle.messages.keys() {
        visit_msg(id, bundle, &mut state, &mut order);
    }
    order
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
    for id in term_deps {
        if let Some(name) = term_consts.get(id) {
            refs.push(name.clone());
        }
    }
    for id in msg_deps {
        if let Some(name) = msg_consts.get(id) {
            refs.push(name.clone());
        }
    }
    for id in shared_term_deps {
        used_shared_terms.insert(id.clone());
        refs.push(shared_term_export_name(id));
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

pub fn emit_js_module(
    bundle: &AnalyzedBundle,
    runtime_import: &str,
    shared_terms_import: &str,
    default_locale: Option<&str>,
) -> (String, Vec<String>) {
    let mut used_consts = HashSet::from([String::from("_scope")]);
    for msg in bundle.messages.values() {
        if let Some(exp) = &msg.export_name {
            used_consts.insert(exp.clone());
        }
    }
    for id in bundle.shared_term_defs.keys() {
        used_consts.insert(shared_term_export_name(id));
    }

    let mut term_consts = BTreeMap::new();
    for id in bundle.terms.keys() {
        term_consts.insert(
            id.clone(),
            to_internal_const_name("term", id, &mut used_consts),
        );
    }
    let mut msg_consts = BTreeMap::new();
    for (id, msg) in &bundle.messages {
        if msg.referenced_by_others {
            msg_consts.insert(
                id.clone(),
                to_internal_const_name("msg", id, &mut used_consts),
            );
        }
    }

    let mut used_shared_terms = BTreeSet::new();
    let mut uses_define_term = false;
    let mut uses_define_resource = false;
    let mut uses_scope = false;
    let mut uses_define_attr_group = false;
    let mut uses_define_msg_with_attrs = false;

    let mut body_lines = Vec::new();
    let resource_order = collect_topological_order(bundle);

    for key in resource_order {
        match key {
            ResourceKey::Term(id) => {
                let term = &bundle.terms[&id];
                let const_name = &term_consts[&id];
                let deps_suffix = format_deps_suffix(
                    &term.term_deps,
                    &term.message_deps,
                    &term.shared_term_deps,
                    &term_consts,
                    &msg_consts,
                    &mut used_shared_terms,
                );
                uses_define_term = true;
                body_lines.push(format!(
                    "const {const_name} = /* @__PURE__ */ defineTerm({}{deps_suffix});",
                    serde_json::to_string(&term.snippet).expect("string serializes")
                ));
            }
            ResourceKey::Msg(id) => {
                let msg = &bundle.messages[&id];
                let const_name = &msg_consts[&id];
                let mut t_deps = msg.value_term_deps.clone();
                let mut m_deps = msg.value_message_deps.clone();
                let mut st_deps = msg.value_shared_term_deps.clone();
                for attr in &msg.attributes {
                    t_deps.extend(attr.term_deps.iter().cloned());
                    m_deps.extend(attr.message_deps.iter().cloned());
                    st_deps.extend(attr.shared_term_deps.iter().cloned());
                }
                m_deps.remove(&id);
                let deps_suffix = format_deps_suffix(
                    &t_deps,
                    &m_deps,
                    &st_deps,
                    &term_consts,
                    &msg_consts,
                    &mut used_shared_terms,
                );
                uses_define_resource = true;
                body_lines.push(format!(
                    "const {const_name} = /* @__PURE__ */ defineResource({}{deps_suffix});",
                    serde_json::to_string(&msg.full_snippet).expect("string serializes")
                ));
            }
        }
    }

    if !body_lines.is_empty() && !bundle.message_order.is_empty() {
        body_lines.push(String::new());
    }

    let mut export_lines = Vec::new();
    let mut emit_ctx = JsEmitContext {
        term_consts: &term_consts,
        msg_consts: &msg_consts,
        used_shared_terms: &mut used_shared_terms,
        uses_scope: &mut uses_scope,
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
            uses_define_msg_with_attrs = true;
            export_lines.push(format!(
				"export const {export_name} = /* @__PURE__ */ defineMessageWithAttributes(/* @__PURE__ */ {call}, {attrs_obj});"
			));
        } else {
            uses_define_attr_group = true;
            export_lines.push(format!(
                "export const {export_name} = /* @__PURE__ */ defineAttributeGroup({attrs_obj});"
            ));
        }
    }

    if export_lines.is_empty() {
        return (String::from("export {};\n"), Vec::new());
    }

    let mut imports = Vec::new();
    if uses_scope {
        imports.push("createFluentScope");
    }
    if uses_define_attr_group {
        imports.push("defineAttributeGroup");
    }
    if uses_define_msg_with_attrs {
        imports.push("defineMessageWithAttributes");
    }
    if uses_define_resource {
        imports.push("defineResource");
    }
    if uses_define_term {
        imports.push("defineTerm");
    }

    let mut header = Vec::new();
    if !imports.is_empty() {
        header.push(format!(
            "import {{ {} }} from {};",
            imports.join(", "),
            serde_json::to_string(runtime_import).expect("string serializes")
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
            serde_json::to_string(shared_terms_import).expect("string serializes")
        ));
    }

    let mut sections = Vec::new();
    if !header.is_empty() {
        sections.push(header.join("\n"));
    }
    if uses_scope {
        let scope_init = match default_locale {
            Some(loc) => format!(
                "const _scope = /* @__PURE__ */ createFluentScope({});",
                serde_json::to_string(loc).expect("string serializes")
            ),
            None => String::from("const _scope = /* @__PURE__ */ createFluentScope();"),
        };
        sections.push(scope_init);
    }
    if !body_lines.is_empty() {
        sections.push(body_lines.join("\n"));
    }
    sections.push(export_lines.join("\n"));

    let mut js_code = sections.join("\n\n");
    js_code.push('\n');

    (js_code, used_shared_terms.into_iter().collect())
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

struct ParsedTermEntry {
    snippet: String,
    term_deps: BTreeSet<String>,
}

fn parse_locale_terms(
    files: &[(&str, &str)],
    diagnostics: &mut Vec<FtlDiagnostic>,
) -> BTreeMap<String, ParsedTermEntry> {
    let mut map = BTreeMap::new();
    for (path, source) in files {
        let index = Utf16Index::new(source);
        let resource = match parser::parse(*source) {
            Ok(res) => res,
            Err((res, errors)) => {
                for err in errors {
                    diagnostics.push(FtlDiagnostic {
                        message_text: format!("Shared term syntax error in {path}: {err}"),
                        start: 0,
                        length: 0,
                        code: diag_code::SHARED_TERM_ERROR,
                    });
                }
                res
            }
        };
        for entry in resource.body {
            if let ast::Entry::Term(term) = entry {
                let id = term.id.name.to_string();
                let mut deps = BTreeSet::new();
                let val_pat = analyze_pattern(&term.value, source, &index);
                for r in &val_pat.references {
                    if let RefKind::Term = r.kind {
                        deps.insert(r.id.clone());
                    }
                }
                for attr in &term.attributes {
                    let attr_pat = analyze_pattern(&attr.value, source, &index);
                    for r in &attr_pat.references {
                        if let RefKind::Term = r.kind {
                            deps.insert(r.id.clone());
                        }
                    }
                }
                let clean = ast::Term {
                    id: term.id.clone(),
                    value: term.value.clone(),
                    attributes: term.attributes.clone(),
                    comment: None,
                };
                let snippet = serializer::serialize(&ast::Resource {
                    body: vec![ast::Entry::Term(clean)],
                })
                .trim_end()
                .to_string();
                map.insert(
                    id,
                    ParsedTermEntry {
                        snippet,
                        term_deps: deps,
                    },
                );
            }
        }
    }
    map
}

fn topo_sort_terms(terms: &BTreeMap<String, ParsedTermEntry>) -> Vec<String> {
    let mut order = Vec::new();
    let mut state: HashMap<String, u8> = HashMap::new();

    fn visit(
        id: &str,
        terms: &BTreeMap<String, ParsedTermEntry>,
        state: &mut HashMap<String, u8>,
        order: &mut Vec<String>,
    ) {
        if state.contains_key(id) {
            return;
        }
        let Some(entry) = terms.get(id) else {
            return;
        };
        state.insert(id.to_string(), 1);
        for dep in &entry.term_deps {
            visit(dep, terms, state, order);
        }
        state.insert(id.to_string(), 2);
        order.push(id.to_string());
    }

    for id in terms.keys() {
        visit(id, terms, &mut state, &mut order);
    }
    order
}

pub fn emit_shared_terms_js(input: &SharedTermsJsInput) -> SharedTermsJsOutput {
    let runtime_import = input
        .runtime_import
        .as_deref()
        .unwrap_or("fluent-content-mapper/runtime");
    let mut diagnostics = Vec::new();

    let has_per_locale = input.shared_terms.iter().any(|f| f.locale.is_some());
    if !has_per_locale {
        let files: Vec<(&str, &str)> = input
            .shared_terms
            .iter()
            .map(|f| (f.path.as_str(), f.source.as_str()))
            .collect();
        let terms = parse_locale_terms(&files, &mut diagnostics);
        if terms.is_empty() {
            return SharedTermsJsOutput {
                js_code: String::from("export {};\n"),
                diagnostics,
            };
        }
        let order = topo_sort_terms(&terms);
        let mut lines = vec![format!(
            "import {{ defineTerm }} from {};",
            serde_json::to_string(runtime_import).expect("string serializes")
        )];
        lines.push(String::new());
        for id in order {
            let entry = &terms[&id];
            let export_name = shared_term_export_name(&id);
            let deps: Vec<String> = entry
                .term_deps
                .iter()
                .filter(|dep| terms.contains_key(*dep))
                .map(|dep| shared_term_export_name(dep))
                .collect();
            let deps_suffix = if deps.is_empty() {
                String::new()
            } else {
                format!(", [{}]", deps.join(", "))
            };
            lines.push(format!(
                "export const {export_name} = /* @__PURE__ */ defineTerm({}{deps_suffix});",
                serde_json::to_string(&entry.snippet).expect("string serializes")
            ));
        }
        lines.push(String::new());
        return SharedTermsJsOutput {
            js_code: lines.join("\n"),
            diagnostics,
        };
    }

    let mut by_locale: BTreeMap<String, Vec<(&str, &str)>> = BTreeMap::new();
    for file in &input.shared_terms {
        if let Some(loc) = &file.locale {
            by_locale
                .entry(loc.clone())
                .or_default()
                .push((file.path.as_str(), file.source.as_str()));
        }
    }

    let mut parsed_by_locale = BTreeMap::new();
    let mut all_term_ids = BTreeSet::new();
    for (loc, files) in &by_locale {
        let parsed = parse_locale_terms(files, &mut diagnostics);
        for id in parsed.keys() {
            all_term_ids.insert(id.clone());
        }
        parsed_by_locale.insert(loc.clone(), parsed);
    }

    if all_term_ids.is_empty() {
        return SharedTermsJsOutput {
            js_code: String::from("export {};\n"),
            diagnostics,
        };
    }

    let mut used_consts = HashSet::from([String::from("_scope")]);
    for id in &all_term_ids {
        used_consts.insert(shared_term_export_name(id));
    }

    let mut lines = vec![format!(
        "import {{ defineLocaleTerm, defineTerm }} from {};",
        serde_json::to_string(runtime_import).expect("string serializes")
    )];
    lines.push(String::new());

    let mut locale_term_consts: BTreeMap<(String, String), String> = BTreeMap::new();
    for (loc, terms) in &parsed_by_locale {
        let order = topo_sort_terms(terms);
        let mut const_names_for_loc = BTreeMap::new();
        for id in &order {
            let const_name = to_internal_const_name(&format!("loc_{loc}"), id, &mut used_consts);
            const_names_for_loc.insert(id.clone(), const_name);
        }
        for id in order {
            let entry = &terms[&id];
            let const_name = &const_names_for_loc[&id];
            let deps: Vec<String> = entry
                .term_deps
                .iter()
                .filter_map(|dep| const_names_for_loc.get(dep).cloned())
                .collect();
            let deps_suffix = if deps.is_empty() {
                String::new()
            } else {
                format!(", [{}]", deps.join(", "))
            };
            lines.push(format!(
                "const {const_name} = /* @__PURE__ */ defineTerm({}{deps_suffix});",
                serde_json::to_string(&entry.snippet).expect("string serializes")
            ));
            locale_term_consts.insert((loc.clone(), id), const_name.clone());
        }
    }

    lines.push(String::new());
    for id in &all_term_ids {
        let export_name = shared_term_export_name(id);
        let mut map_entries = Vec::new();
        for loc in parsed_by_locale.keys() {
            if let Some(const_name) = locale_term_consts.get(&(loc.clone(), id.clone())) {
                map_entries.push(format!(
                    "{}: {const_name}",
                    serde_json::to_string(loc).expect("string serializes")
                ));
            }
        }
        lines.push(format!(
            "export const {export_name} = /* @__PURE__ */ defineLocaleTerm({{ {} }});",
            map_entries.join(", ")
        ));
    }
    lines.push(String::new());

    SharedTermsJsOutput {
        js_code: lines.join("\n"),
        diagnostics,
    }
}
