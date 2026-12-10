use crate::{
    analyzer::{AnalyzedBundle, AnalyzedMessage},
    identifier::{shared_term_export_name, to_internal_const_name},
    pattern::{RefKind, analyze_pattern},
    types::{FtlDiagnostic, SharedTermsJsInput, SharedTermsJsOutput, diag_code},
    utf16::Utf16Index,
};
use fluent_syntax::{ast, parser, serializer};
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

fn strongly_connected_components<K: Clone + Ord>(
    adjacency: &BTreeMap<K, BTreeSet<K>>,
) -> Vec<Vec<K>> {
    struct Tarjan<'a, K: Clone + Ord> {
        adjacency: &'a BTreeMap<K, BTreeSet<K>>,
        next_index: usize,
        indices: BTreeMap<K, usize>,
        lowlink: BTreeMap<K, usize>,
        stack: Vec<K>,
        on_stack: BTreeSet<K>,
        sccs: Vec<Vec<K>>,
    }

    impl<K: Clone + Ord> Tarjan<'_, K> {
        fn strongconnect(&mut self, v: &K) {
            let v_idx = self.next_index;
            self.next_index += 1;
            self.indices.insert(v.clone(), v_idx);
            self.lowlink.insert(v.clone(), v_idx);
            self.stack.push(v.clone());
            self.on_stack.insert(v.clone());

            if let Some(neighbors) = self.adjacency.get(v) {
                for w in neighbors {
                    if !self.adjacency.contains_key(w) {
                        continue;
                    }
                    if let Some(&w_idx) = self.indices.get(w) {
                        if self.on_stack.contains(w) {
                            let v_low = self.lowlink[v];
                            if w_idx < v_low {
                                self.lowlink.insert(v.clone(), w_idx);
                            }
                        }
                    } else {
                        self.strongconnect(w);
                        let w_low = self.lowlink[w];
                        let v_low = self.lowlink[v];
                        if w_low < v_low {
                            self.lowlink.insert(v.clone(), w_low);
                        }
                    }
                }
            }

            if self.lowlink[v] == v_idx {
                let mut component = Vec::new();
                while let Some(w) = self.stack.pop() {
                    self.on_stack.remove(&w);
                    let done = &w == v;
                    component.push(w);
                    if done {
                        break;
                    }
                }
                component.sort();
                self.sccs.push(component);
            }
        }
    }

    let mut tarjan = Tarjan {
        adjacency,
        next_index: 0,
        indices: BTreeMap::new(),
        lowlink: BTreeMap::new(),
        stack: Vec::new(),
        on_stack: BTreeSet::new(),
        sccs: Vec::new(),
    };

    for key in adjacency.keys() {
        if !tarjan.indices.contains_key(key) {
            tarjan.strongconnect(key);
        }
    }

    tarjan.sccs
}

fn build_resource_adjacency(
    bundle: &AnalyzedBundle,
) -> BTreeMap<ResourceKey, BTreeSet<ResourceKey>> {
    let mut valid_keys: BTreeSet<ResourceKey> = BTreeSet::new();
    for id in bundle.terms.keys() {
        valid_keys.insert(ResourceKey::Term(id.clone()));
    }
    for (id, msg) in &bundle.messages {
        if msg.referenced_by_others {
            valid_keys.insert(ResourceKey::Msg(id.clone()));
        }
    }

    let mut adjacency: BTreeMap<ResourceKey, BTreeSet<ResourceKey>> = BTreeMap::new();
    for (id, term) in &bundle.terms {
        let mut deps = BTreeSet::new();
        for dep in &term.term_deps {
            let key = ResourceKey::Term(dep.clone());
            if valid_keys.contains(&key) {
                deps.insert(key);
            }
        }
        for dep in &term.message_deps {
            let key = ResourceKey::Msg(dep.clone());
            if valid_keys.contains(&key) {
                deps.insert(key);
            }
        }
        adjacency.insert(ResourceKey::Term(id.clone()), deps);
    }

    for (id, msg) in &bundle.messages {
        if !msg.referenced_by_others {
            continue;
        }
        let mut deps = BTreeSet::new();
        for dep in &msg.value_term_deps {
            let key = ResourceKey::Term(dep.clone());
            if valid_keys.contains(&key) {
                deps.insert(key);
            }
        }
        for dep in &msg.value_message_deps {
            let key = ResourceKey::Msg(dep.clone());
            if valid_keys.contains(&key) {
                deps.insert(key);
            }
        }
        for attr in &msg.attributes {
            for dep in &attr.term_deps {
                let key = ResourceKey::Term(dep.clone());
                if valid_keys.contains(&key) {
                    deps.insert(key);
                }
            }
            for dep in &attr.message_deps {
                let key = ResourceKey::Msg(dep.clone());
                if valid_keys.contains(&key) {
                    deps.insert(key);
                }
            }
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

    let adjacency = build_resource_adjacency(bundle);
    let sccs = strongly_connected_components(&adjacency);

    let mut term_consts = BTreeMap::new();
    let mut msg_consts = BTreeMap::new();
    let mut scc_consts = Vec::with_capacity(sccs.len());
    for scc in &sccs {
        let const_name = if scc.len() == 1 {
            match &scc[0] {
                ResourceKey::Term(id) => to_internal_const_name("term", id, &mut used_consts),
                ResourceKey::Msg(id) => to_internal_const_name("msg", id, &mut used_consts),
            }
        } else {
            to_internal_const_name("scc", scc[0].id(), &mut used_consts)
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

    let mut used_shared_terms = BTreeSet::new();
    let mut uses_define_term = false;
    let mut uses_define_resource = false;
    let mut uses_scope = false;
    let mut uses_define_attr_group = false;
    let mut uses_define_msg_with_attrs = false;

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
            &term_consts,
            &msg_consts,
            &mut used_shared_terms,
        );
        let combined_snippet = snippets.join("\n\n");
        let define_fn = if scc.iter().all(|k| matches!(k, ResourceKey::Term(_))) {
            uses_define_term = true;
            "defineTerm"
        } else {
            uses_define_resource = true;
            "defineResource"
        };
        body_lines.push(format!(
            "const {const_name} = /* @__PURE__ */ {define_fn}({}{deps_suffix});",
            serde_json::to_string(&combined_snippet).expect("string serializes")
        ));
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

fn build_shared_term_adjacency(
    terms: &BTreeMap<String, ParsedTermEntry>,
) -> BTreeMap<String, BTreeSet<String>> {
    let mut adjacency = BTreeMap::new();
    for (id, entry) in terms {
        let deps = entry
            .term_deps
            .iter()
            .filter(|dep| terms.contains_key(*dep))
            .cloned()
            .collect();
        adjacency.insert(id.clone(), deps);
    }
    adjacency
}

fn format_shared_term_deps_suffix(
    scc: &[String],
    terms: &BTreeMap<String, ParsedTermEntry>,
    const_names: &BTreeMap<String, String>,
) -> String {
    let scc_set: HashSet<&str> = scc.iter().map(String::as_str).collect();
    let mut external_deps = BTreeSet::new();
    for id in scc {
        for dep in &terms[id].term_deps {
            if !scc_set.contains(dep.as_str()) {
                external_deps.insert(dep.as_str());
            }
        }
    }
    let mut refs = Vec::new();
    let mut seen = HashSet::new();
    for dep in external_deps {
        if let Some(name) = const_names.get(dep)
            && seen.insert(name.clone())
        {
            refs.push(name.clone());
        }
    }
    if refs.is_empty() {
        String::new()
    } else {
        format!(", [{}]", refs.join(", "))
    }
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

        let adjacency = build_shared_term_adjacency(&terms);
        let sccs = strongly_connected_components(&adjacency);
        let mut used_consts = HashSet::from([String::from("_scope")]);
        for id in terms.keys() {
            used_consts.insert(shared_term_export_name(id));
        }

        let mut term_consts = BTreeMap::new();
        let mut scc_consts = Vec::with_capacity(sccs.len());
        for scc in &sccs {
            let const_name = if scc.len() == 1 {
                shared_term_export_name(&scc[0])
            } else {
                to_internal_const_name("scc", &scc[0], &mut used_consts)
            };
            for id in scc {
                term_consts.insert(id.clone(), const_name.clone());
            }
            scc_consts.push(const_name);
        }

        let mut lines = vec![format!(
            "import {{ defineTerm }} from {};",
            serde_json::to_string(runtime_import).expect("string serializes")
        )];
        lines.push(String::new());
        for (scc, const_name) in sccs.iter().zip(scc_consts.iter()) {
            let deps_suffix = format_shared_term_deps_suffix(scc, &terms, &term_consts);
            if scc.len() == 1 {
                let entry = &terms[&scc[0]];
                lines.push(format!(
                    "export const {const_name} = /* @__PURE__ */ defineTerm({}{deps_suffix});",
                    serde_json::to_string(&entry.snippet).expect("string serializes")
                ));
            } else {
                let combined_snippet = scc
                    .iter()
                    .map(|id| terms[id].snippet.as_str())
                    .collect::<Vec<_>>()
                    .join("\n\n");
                lines.push(format!(
                    "const {const_name} = /* @__PURE__ */ defineTerm({}{deps_suffix});",
                    serde_json::to_string(&combined_snippet).expect("string serializes")
                ));
                for id in scc {
                    let export_name = shared_term_export_name(id);
                    lines.push(format!("export const {export_name} = {const_name};"));
                }
            }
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
        let adjacency = build_shared_term_adjacency(terms);
        let sccs = strongly_connected_components(&adjacency);
        let mut const_names_for_loc = BTreeMap::new();
        let mut scc_consts = Vec::with_capacity(sccs.len());
        for scc in &sccs {
            let const_name =
                to_internal_const_name(&format!("loc_{loc}"), &scc[0], &mut used_consts);
            for id in scc {
                const_names_for_loc.insert(id.clone(), const_name.clone());
            }
            scc_consts.push(const_name);
        }
        for (scc, const_name) in sccs.iter().zip(scc_consts.iter()) {
            let deps_suffix = format_shared_term_deps_suffix(scc, terms, &const_names_for_loc);
            let combined_snippet = scc
                .iter()
                .map(|id| terms[id].snippet.as_str())
                .collect::<Vec<_>>()
                .join("\n\n");
            lines.push(format!(
                "const {const_name} = /* @__PURE__ */ defineTerm({}{deps_suffix});",
                serde_json::to_string(&combined_snippet).expect("string serializes")
            ));
            for id in scc {
                locale_term_consts.insert((loc.clone(), id.clone()), const_name.clone());
            }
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
