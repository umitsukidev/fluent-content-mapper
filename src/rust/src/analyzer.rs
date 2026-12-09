use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use fluent_syntax::ast;
use fluent_syntax::parser;
use fluent_syntax::serializer;

use crate::identifier::{is_valid_export_identifier, is_valid_property_identifier, to_camel_case};
use crate::pattern::{AnalyzedPattern, RefKind, analyze_pattern, merge_var_map};
use crate::types::{AnalyzeInput, FtlDiagnostic, SharedTermFile, VarType, diag_code};
use crate::utf16::{Utf16Index, byte_span_of};

#[derive(Clone, Debug)]
pub struct AnalyzedAttribute {
    pub name: String,
    pub export_name: String,
    pub id_utf16_start: u32,
    pub id_utf16_len: u32,
    pub preview: String,
    pub standalone_snippet: String,
    pub pattern: AnalyzedPattern,
    pub resolved_vars: BTreeMap<String, VarType>,
    pub term_deps: BTreeSet<String>,
    pub message_deps: BTreeSet<String>,
    pub shared_term_deps: BTreeSet<String>,
}

#[derive(Clone, Debug)]
pub struct AnalyzedMessage {
    pub id: String,
    pub export_name: Option<String>,
    pub id_utf16_start: u32,
    pub id_utf16_len: u32,
    pub comment: Option<String>,
    pub value_preview: Option<String>,
    pub value_snippet: Option<String>,
    pub full_snippet: String,
    pub value_pattern: Option<AnalyzedPattern>,
    pub resolved_value_vars: BTreeMap<String, VarType>,
    pub value_term_deps: BTreeSet<String>,
    pub value_message_deps: BTreeSet<String>,
    pub value_shared_term_deps: BTreeSet<String>,
    pub attributes: Vec<AnalyzedAttribute>,
    pub referenced_by_others: bool,
}

#[derive(Clone, Debug)]
pub struct AnalyzedTerm {
    pub id: String,
    pub id_utf16_start: u32,
    pub id_utf16_len: u32,
    pub snippet: String,
    pub value_pattern: AnalyzedPattern,
    pub attribute_patterns: BTreeMap<String, AnalyzedPattern>,
    pub term_deps: BTreeSet<String>,
    pub message_deps: BTreeSet<String>,
    pub shared_term_deps: BTreeSet<String>,
}

#[derive(Clone, Debug)]
pub struct SharedTermDef {
    pub locale: Option<String>,
    pub snippet: String,
    pub value_pattern: AnalyzedPattern,
    pub attribute_patterns: BTreeMap<String, AnalyzedPattern>,
}

#[derive(Clone, Debug)]
pub struct AnalyzedBundle {
    pub terms: BTreeMap<String, AnalyzedTerm>,
    pub messages: BTreeMap<String, AnalyzedMessage>,
    pub message_order: Vec<String>,
    pub shared_term_defs: BTreeMap<String, Vec<SharedTermDef>>,
    pub configured_locales: BTreeSet<String>,
    pub diagnostics: Vec<FtlDiagnostic>,
}

fn serialize_message_snippet(
    id: &str,
    value: Option<ast::Pattern<&str>>,
    attributes: Vec<ast::Attribute<&str>>,
) -> String {
    let clean = ast::Message {
        id: ast::Identifier { name: id },
        value,
        attributes,
        comment: None,
    };
    let res = ast::Resource {
        body: vec![ast::Entry::Message(clean)],
    };
    serializer::serialize(&res).trim_end().to_string()
}

fn serialize_term_snippet(term: &ast::Term<&str>) -> String {
    let clean = ast::Term {
        id: term.id.clone(),
        value: term.value.clone(),
        attributes: term.attributes.clone(),
        comment: None,
    };
    let res = ast::Resource {
        body: vec![ast::Entry::Term(clean)],
    };
    serializer::serialize(&res).trim_end().to_string()
}

fn format_pattern_preview(id: &str, pattern: &ast::Pattern<&str>) -> String {
    let serialized = serialize_message_snippet(id, Some(pattern.clone()), Vec::new());
    let prefix = format!("{id} =");
    let Some(rest) = serialized.strip_prefix(&prefix) else {
        return serialized;
    };
    if let Some(inline) = rest.strip_prefix(' ') {
        return inline.to_string();
    }
    if let Some(multiline) = rest.strip_prefix('\n') {
        return multiline
            .lines()
            .map(|line| line.strip_prefix("    ").unwrap_or(line))
            .collect::<Vec<_>>()
            .join("\n");
    }
    rest.trim().to_string()
}

fn format_comment(comment: &Option<ast::Comment<&str>>) -> Option<String> {
    let c = comment.as_ref()?;
    let joined = c.content.join("\n").trim().to_string();
    if joined.is_empty() {
        None
    } else {
        Some(joined)
    }
}

fn utf16_id_span(source: &str, index: &Utf16Index, id_name: &str) -> (u32, u32) {
    if let Some((start, end)) = byte_span_of(source, id_name) {
        index.span(start, end)
    } else {
        (0, 0)
    }
}

fn create_synthetic_attr_id(
    message_id: &str,
    attr_name: &str,
    messages: &BTreeMap<String, AnalyzedMessage>,
    used: &mut HashSet<String>,
) -> String {
    let base = format!("f-attr--{message_id}--{attr_name}");
    let mut candidate = base.clone();
    let mut suffix = 1usize;
    while messages.contains_key(&candidate) || used.contains(&candidate) {
        candidate = format!("{base}--{suffix}");
        suffix += 1;
    }
    used.insert(candidate.clone());
    candidate
}

fn collect_shared_terms(
    shared_files: &[SharedTermFile],
    diagnostics: &mut Vec<FtlDiagnostic>,
) -> (BTreeMap<String, Vec<SharedTermDef>>, BTreeSet<String>) {
    let mut defs: BTreeMap<String, Vec<SharedTermDef>> = BTreeMap::new();
    let mut locales = BTreeSet::new();

    for file in shared_files {
        if let Some(loc) = &file.locale {
            locales.insert(loc.clone());
        }
        let index = Utf16Index::new(&file.source);
        let resource = match parser::parse(file.source.as_str()) {
            Ok(res) => res,
            Err((res, errors)) => {
                for err in errors {
                    diagnostics.push(FtlDiagnostic {
                        message_text: format!("Shared term syntax error in {}: {err}", file.path),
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
                let mut attr_patterns = BTreeMap::new();
                for attr in &term.attributes {
                    attr_patterns.insert(
                        attr.id.name.to_string(),
                        analyze_pattern(&attr.value, &file.source, &index),
                    );
                }
                let def = SharedTermDef {
                    locale: file.locale.clone(),
                    snippet: serialize_term_snippet(&term),
                    value_pattern: analyze_pattern(&term.value, &file.source, &index),
                    attribute_patterns: attr_patterns,
                };
                defs.entry(term.id.name.to_string()).or_default().push(def);
            }
        }
    }

    (defs, locales)
}

#[derive(Clone, Eq, Hash, Ord, PartialEq, PartialOrd)]
enum NodeKey {
    Term(String),
    Message(String),
}

impl NodeKey {
    fn label(&self) -> String {
        match self {
            Self::Term(id) => format!("-{id}"),
            Self::Message(id) => id.clone(),
        }
    }
}

fn detect_cycles(
    terms: &BTreeMap<String, AnalyzedTerm>,
    messages: &BTreeMap<String, AnalyzedMessage>,
    diagnostics: &mut Vec<FtlDiagnostic>,
) -> HashSet<NodeKey> {
    let mut adjacency: BTreeMap<NodeKey, Vec<NodeKey>> = BTreeMap::new();
    let mut node_spans: HashMap<NodeKey, (u32, u32)> = HashMap::new();

    for (id, term) in terms {
        let key = NodeKey::Term(id.clone());
        node_spans.insert(key.clone(), (term.id_utf16_start, term.id_utf16_len));
        let mut edges = Vec::new();
        for r in &term.value_pattern.references {
            edges.push(match r.kind {
                RefKind::Term => NodeKey::Term(r.id.clone()),
                RefKind::Message => NodeKey::Message(r.id.clone()),
            });
        }
        for pat in term.attribute_patterns.values() {
            for r in &pat.references {
                edges.push(match r.kind {
                    RefKind::Term => NodeKey::Term(r.id.clone()),
                    RefKind::Message => NodeKey::Message(r.id.clone()),
                });
            }
        }
        adjacency.insert(key, edges);
    }

    for (id, msg) in messages {
        let key = NodeKey::Message(id.clone());
        node_spans.insert(key.clone(), (msg.id_utf16_start, msg.id_utf16_len));
        let mut edges = Vec::new();
        if let Some(pat) = &msg.value_pattern {
            for r in &pat.references {
                edges.push(match r.kind {
                    RefKind::Term => NodeKey::Term(r.id.clone()),
                    RefKind::Message => NodeKey::Message(r.id.clone()),
                });
            }
        }
        for attr in &msg.attributes {
            for r in &attr.pattern.references {
                edges.push(match r.kind {
                    RefKind::Term => NodeKey::Term(r.id.clone()),
                    RefKind::Message => NodeKey::Message(r.id.clone()),
                });
            }
        }
        adjacency.insert(key, edges);
    }

    #[derive(Clone, Copy, Eq, PartialEq)]
    enum State {
        Visiting,
        Visited,
    }

    let mut state: HashMap<NodeKey, State> = HashMap::new();
    let mut stack: Vec<NodeKey> = Vec::new();
    let mut cyclic_nodes: HashSet<NodeKey> = HashSet::new();
    let mut reported_cycles: HashSet<String> = HashSet::new();

    fn visit(
        node: &NodeKey,
        adjacency: &BTreeMap<NodeKey, Vec<NodeKey>>,
        node_spans: &HashMap<NodeKey, (u32, u32)>,
        state: &mut HashMap<NodeKey, State>,
        stack: &mut Vec<NodeKey>,
        cyclic_nodes: &mut HashSet<NodeKey>,
        reported_cycles: &mut HashSet<String>,
        diagnostics: &mut Vec<FtlDiagnostic>,
    ) {
        match state.get(node).copied() {
            Some(State::Visited) => return,
            Some(State::Visiting) => {
                if let Some(start_idx) = stack.iter().position(|n| n == node) {
                    let mut cycle_nodes: Vec<NodeKey> = stack[start_idx..].to_vec();
                    for n in &cycle_nodes {
                        cyclic_nodes.insert(n.clone());
                    }
                    cycle_nodes.push(node.clone());
                    let cycle_str = cycle_nodes
                        .iter()
                        .map(NodeKey::label)
                        .collect::<Vec<_>>()
                        .join(" -> ");
                    if reported_cycles.insert(cycle_str.clone()) {
                        let (start, length) = node_spans.get(node).copied().unwrap_or((0, 0));
                        diagnostics.push(FtlDiagnostic {
                            message_text: format!(
                                "Circular Fluent reference detected: {cycle_str}"
                            ),
                            start,
                            length,
                            code: diag_code::CIRCULAR_REFERENCE,
                        });
                    }
                }
                return;
            }
            None => {}
        }

        state.insert(node.clone(), State::Visiting);
        stack.push(node.clone());
        if let Some(neighbors) = adjacency.get(node) {
            for next in neighbors {
                visit(
                    next,
                    adjacency,
                    node_spans,
                    state,
                    stack,
                    cyclic_nodes,
                    reported_cycles,
                    diagnostics,
                );
            }
        }
        stack.pop();
        state.insert(node.clone(), State::Visited);
    }

    let keys: Vec<NodeKey> = adjacency.keys().cloned().collect();
    for key in &keys {
        visit(
            key,
            &adjacency,
            &node_spans,
            &mut state,
            &mut stack,
            &mut cyclic_nodes,
            &mut reported_cycles,
            diagnostics,
        );
    }

    cyclic_nodes
}

struct ResolveContext<'a> {
    terms: &'a BTreeMap<String, AnalyzedTerm>,
    messages: &'a BTreeMap<String, AnalyzedMessage>,
    shared_terms: &'a BTreeMap<String, Vec<SharedTermDef>>,
    configured_locales: &'a BTreeSet<String>,
    cyclic_nodes: &'a HashSet<NodeKey>,
}

fn resolve_shared_term(
    term_id: &str,
    attr: Option<&str>,
    ref_start: u32,
    ref_len: u32,
    ctx: &ResolveContext<'_>,
    out_vars: &mut BTreeMap<String, VarType>,
    out_shared_term_deps: &mut BTreeSet<String>,
    visited_shared: &mut HashSet<String>,
    diagnostics: &mut Vec<FtlDiagnostic>,
) -> bool {
    let Some(defs) = ctx.shared_terms.get(term_id) else {
        return false;
    };

    if !ctx.configured_locales.is_empty() {
        for loc in ctx.configured_locales {
            let has_for_loc = defs
                .iter()
                .any(|d| d.locale.as_deref() == Some(loc.as_str()));
            if !has_for_loc {
                diagnostics.push(FtlDiagnostic {
                    message_text: format!(
                        "Shared term \"-{term_id}\" is missing for locale \"{loc}\"."
                    ),
                    start: ref_start,
                    length: ref_len,
                    code: diag_code::SHARED_TERM_ERROR,
                });
            }
        }
    }

    out_shared_term_deps.insert(term_id.to_string());
    let visit_key = match attr {
        Some(a) => format!("{term_id}.{a}"),
        None => term_id.to_string(),
    };
    if !visited_shared.insert(visit_key) {
        return true;
    }

    for def in defs {
        let pattern = match attr {
            Some(attr_name) => {
                let Some(pat) = def.attribute_patterns.get(attr_name) else {
                    diagnostics.push(FtlDiagnostic {
                        message_text: format!(
                            "Undefined shared term attribute \"-{term_id}.{attr_name}\"."
                        ),
                        start: ref_start,
                        length: ref_len,
                        code: diag_code::UNDEFINED_TERM,
                    });
                    continue;
                };
                pat
            }
            None => &def.value_pattern,
        };
        merge_var_map(out_vars, &pattern.direct_vars);
        for nested in &pattern.references {
            if let RefKind::Term = nested.kind {
                resolve_shared_term(
                    &nested.id,
                    nested.attribute.as_deref(),
                    ref_start,
                    ref_len,
                    ctx,
                    out_vars,
                    out_shared_term_deps,
                    visited_shared,
                    diagnostics,
                );
            }
        }
    }
    true
}

fn validate_and_resolve_pattern(
    pattern: &AnalyzedPattern,
    ctx: &ResolveContext<'_>,
    out_vars: &mut BTreeMap<String, VarType>,
    out_term_deps: &mut BTreeSet<String>,
    out_message_deps: &mut BTreeSet<String>,
    out_shared_term_deps: &mut BTreeSet<String>,
    referenced_messages: &mut HashSet<String>,
    visited_local: &mut HashSet<NodeKey>,
    visited_shared: &mut HashSet<String>,
    diagnostics: &mut Vec<FtlDiagnostic>,
) {
    merge_var_map(out_vars, &pattern.direct_vars);

    for r in &pattern.references {
        match r.kind {
            RefKind::Term => {
                if let Some(target_term) = ctx.terms.get(&r.id) {
                    let target_pattern = match &r.attribute {
                        Some(attr_name) => {
                            let Some(pat) = target_term.attribute_patterns.get(attr_name) else {
                                diagnostics.push(FtlDiagnostic {
                                    message_text: format!(
                                        "Undefined term attribute \"-{}.{attr_name}\".",
                                        r.id
                                    ),
                                    start: r.utf16_start,
                                    length: r.utf16_len,
                                    code: diag_code::UNDEFINED_TERM,
                                });
                                continue;
                            };
                            pat
                        }
                        None => &target_term.value_pattern,
                    };
                    out_term_deps.insert(r.id.clone());
                    let key = NodeKey::Term(r.id.clone());
                    if ctx.cyclic_nodes.contains(&key) || !visited_local.insert(key) {
                        continue;
                    }
                    validate_and_resolve_pattern(
                        target_pattern,
                        ctx,
                        out_vars,
                        out_term_deps,
                        out_message_deps,
                        out_shared_term_deps,
                        referenced_messages,
                        visited_local,
                        visited_shared,
                        diagnostics,
                    );
                } else if !resolve_shared_term(
                    &r.id,
                    r.attribute.as_deref(),
                    r.utf16_start,
                    r.utf16_len,
                    ctx,
                    out_vars,
                    out_shared_term_deps,
                    visited_shared,
                    diagnostics,
                ) {
                    diagnostics.push(FtlDiagnostic {
                        message_text: format!("Undefined Fluent term \"-{}\".", r.id),
                        start: r.utf16_start,
                        length: r.utf16_len,
                        code: diag_code::UNDEFINED_TERM,
                    });
                }
            }
            RefKind::Message => {
                let Some(target_msg) = ctx.messages.get(&r.id) else {
                    diagnostics.push(FtlDiagnostic {
                        message_text: format!("Undefined Fluent message \"{}\".", r.id),
                        start: r.utf16_start,
                        length: r.utf16_len,
                        code: diag_code::UNDEFINED_MESSAGE,
                    });
                    continue;
                };
                let target_pattern = match &r.attribute {
                    Some(attr_name) => {
                        let Some(attr) =
                            target_msg.attributes.iter().find(|a| a.name == *attr_name)
                        else {
                            diagnostics.push(FtlDiagnostic {
                                message_text: format!(
                                    "Undefined message attribute \"{}.{attr_name}\".",
                                    r.id
                                ),
                                start: r.utf16_start,
                                length: r.utf16_len,
                                code: diag_code::UNDEFINED_MESSAGE,
                            });
                            continue;
                        };
                        &attr.pattern
                    }
                    None => {
                        let Some(val_pat) = &target_msg.value_pattern else {
                            diagnostics.push(FtlDiagnostic {
                                message_text: format!("Message \"{}\" has no value pattern.", r.id),
                                start: r.utf16_start,
                                length: r.utf16_len,
                                code: diag_code::UNDEFINED_MESSAGE,
                            });
                            continue;
                        };
                        val_pat
                    }
                };
                referenced_messages.insert(r.id.clone());
                out_message_deps.insert(r.id.clone());
                let key = NodeKey::Message(r.id.clone());
                if ctx.cyclic_nodes.contains(&key) || !visited_local.insert(key) {
                    continue;
                }
                validate_and_resolve_pattern(
                    target_pattern,
                    ctx,
                    out_vars,
                    out_term_deps,
                    out_message_deps,
                    out_shared_term_deps,
                    referenced_messages,
                    visited_local,
                    visited_shared,
                    diagnostics,
                );
            }
        }
    }
}

pub fn analyze_resource(input: &AnalyzeInput) -> AnalyzedBundle {
    let mut diagnostics = Vec::new();
    let (shared_term_defs, configured_locales) =
        collect_shared_terms(&input.shared_terms, &mut diagnostics);

    let index = Utf16Index::new(&input.source);
    let resource = match parser::parse(input.source.as_str()) {
        Ok(res) => res,
        Err((res, errors)) => {
            for err in errors {
                let (start, length) = index.span(err.pos.start, err.pos.end);
                diagnostics.push(FtlDiagnostic {
                    message_text: format!("Fluent syntax error: {err}"),
                    start,
                    length,
                    code: diag_code::SYNTAX_ERROR,
                });
            }
            res
        }
    };

    let mut terms = BTreeMap::new();
    let mut messages = BTreeMap::new();
    let mut message_order = Vec::new();
    let mut export_owners: HashMap<String, String> = HashMap::new();
    let mut used_synthetic_ids = HashSet::new();

    for entry in resource.body {
        match entry {
            ast::Entry::Term(term) => {
                let id = term.id.name.to_string();
                let (id_start, id_len) = utf16_id_span(&input.source, &index, term.id.name);
                if terms.contains_key(&id) {
                    diagnostics.push(FtlDiagnostic {
                        message_text: format!("Duplicate Fluent term \"-{id}\"."),
                        start: id_start,
                        length: id_len,
                        code: diag_code::DUPLICATE_ID,
                    });
                    continue;
                }
                let mut attribute_patterns = BTreeMap::new();
                for attr in &term.attributes {
                    attribute_patterns.insert(
                        attr.id.name.to_string(),
                        analyze_pattern(&attr.value, &input.source, &index),
                    );
                }
                terms.insert(
                    id.clone(),
                    AnalyzedTerm {
                        id,
                        id_utf16_start: id_start,
                        id_utf16_len: id_len,
                        snippet: serialize_term_snippet(&term),
                        value_pattern: analyze_pattern(&term.value, &input.source, &index),
                        attribute_patterns,
                        term_deps: BTreeSet::new(),
                        message_deps: BTreeSet::new(),
                        shared_term_deps: BTreeSet::new(),
                    },
                );
            }
            ast::Entry::Message(msg) => {
                let id = msg.id.name.to_string();
                let (id_start, id_len) = utf16_id_span(&input.source, &index, msg.id.name);
                if messages.contains_key(&id) {
                    diagnostics.push(FtlDiagnostic {
                        message_text: format!("Duplicate Fluent message \"{id}\"."),
                        start: id_start,
                        length: id_len,
                        code: diag_code::DUPLICATE_ID,
                    });
                    continue;
                }

                let export_name = to_camel_case(&id);
                let mut valid_export = true;
                if !is_valid_export_identifier(&export_name) {
                    diagnostics.push(FtlDiagnostic {
                        message_text: format!(
							"Fluent ID \"{id}\" produces invalid or reserved JS identifier \"{export_name}\"."
						),
                        start: id_start,
                        length: id_len,
                        code: diag_code::INVALID_EXPORT_NAME,
                    });
                    valid_export = false;
                } else if let Some(existing_raw) = export_owners.get(&export_name) {
                    diagnostics.push(FtlDiagnostic {
                        message_text: format!(
							"Export name collision \"{export_name}\" between \"{existing_raw}\" and \"{id}\"."
						),
                        start: id_start,
                        length: id_len,
                        code: diag_code::INVALID_EXPORT_NAME,
                    });
                    valid_export = false;
                } else {
                    export_owners.insert(export_name.clone(), id.clone());
                }

                let mut seen_attr_exports: HashMap<String, String> = HashMap::new();
                let mut attributes = Vec::new();
                for attr in &msg.attributes {
                    let attr_name = attr.id.name.to_string();
                    let (attr_start, attr_len) = utf16_id_span(&input.source, &index, attr.id.name);
                    let attr_export = to_camel_case(&attr_name);
                    if !is_valid_property_identifier(&attr_export) {
                        diagnostics.push(FtlDiagnostic {
                            message_text: format!(
								"Attribute \"{id}.{attr_name}\" produces invalid JS property \"{attr_export}\"."
							),
                            start: attr_start,
                            length: attr_len,
                            code: diag_code::INVALID_EXPORT_NAME,
                        });
                        continue;
                    }
                    if let Some(prev_attr) = seen_attr_exports.get(&attr_export) {
                        diagnostics.push(FtlDiagnostic {
							message_text: format!(
								"Attribute export collision \"{attr_export}\" between \"{id}.{prev_attr}\" and \"{id}.{attr_name}\"."
							),
							start: attr_start,
							length: attr_len,
							code: diag_code::INVALID_EXPORT_NAME,
						});
                        continue;
                    }
                    seen_attr_exports.insert(attr_export.clone(), attr_name.clone());

                    let synthetic_id = create_synthetic_attr_id(
                        &id,
                        &attr_name,
                        &messages,
                        &mut used_synthetic_ids,
                    );
                    let standalone_snippet = serialize_message_snippet(
                        &synthetic_id,
                        Some(attr.value.clone()),
                        Vec::new(),
                    );
                    attributes.push(AnalyzedAttribute {
                        name: attr_name,
                        export_name: attr_export,
                        id_utf16_start: attr_start,
                        id_utf16_len: attr_len,
                        preview: format_pattern_preview(&id, &attr.value),
                        standalone_snippet,
                        pattern: analyze_pattern(&attr.value, &input.source, &index),
                        resolved_vars: BTreeMap::new(),
                        term_deps: BTreeSet::new(),
                        message_deps: BTreeSet::new(),
                        shared_term_deps: BTreeSet::new(),
                    });
                }

                let value_preview = msg
                    .value
                    .as_ref()
                    .map(|pat| format_pattern_preview(&id, pat));
                let value_snippet = msg
                    .value
                    .as_ref()
                    .map(|pat| serialize_message_snippet(&id, Some(pat.clone()), Vec::new()));
                let full_snippet =
                    serialize_message_snippet(&id, msg.value.clone(), msg.attributes.clone());
                let value_pattern = msg
                    .value
                    .as_ref()
                    .map(|pat| analyze_pattern(pat, &input.source, &index));

                message_order.push(id.clone());
                messages.insert(
                    id.clone(),
                    AnalyzedMessage {
                        id,
                        export_name: if valid_export {
                            Some(export_name)
                        } else {
                            None
                        },
                        id_utf16_start: id_start,
                        id_utf16_len: id_len,
                        comment: format_comment(&msg.comment),
                        value_preview,
                        value_snippet,
                        full_snippet,
                        value_pattern,
                        resolved_value_vars: BTreeMap::new(),
                        value_term_deps: BTreeSet::new(),
                        value_message_deps: BTreeSet::new(),
                        value_shared_term_deps: BTreeSet::new(),
                        attributes,
                        referenced_by_others: false,
                    },
                );
            }
            _ => {}
        }
    }

    let cyclic_nodes = detect_cycles(&terms, &messages, &mut diagnostics);
    let mut referenced_messages = HashSet::new();

    let term_ids: Vec<String> = terms.keys().cloned().collect();
    for term_id in term_ids {
        let term = terms.get(&term_id).cloned().expect("term exists");
        let mut dummy_vars = BTreeMap::new();
        let mut t_deps = BTreeSet::new();
        let mut m_deps = BTreeSet::new();
        let mut st_deps = BTreeSet::new();
        let mut visited_local = HashSet::from([NodeKey::Term(term_id.clone())]);
        let mut visited_shared = HashSet::new();
        {
            let ctx = ResolveContext {
                terms: &terms,
                messages: &messages,
                shared_terms: &shared_term_defs,
                configured_locales: &configured_locales,
                cyclic_nodes: &cyclic_nodes,
            };
            validate_and_resolve_pattern(
                &term.value_pattern,
                &ctx,
                &mut dummy_vars,
                &mut t_deps,
                &mut m_deps,
                &mut st_deps,
                &mut referenced_messages,
                &mut visited_local,
                &mut visited_shared,
                &mut diagnostics,
            );
            for pat in term.attribute_patterns.values() {
                validate_and_resolve_pattern(
                    pat,
                    &ctx,
                    &mut dummy_vars,
                    &mut t_deps,
                    &mut m_deps,
                    &mut st_deps,
                    &mut referenced_messages,
                    &mut visited_local,
                    &mut visited_shared,
                    &mut diagnostics,
                );
            }
        }
        if let Some(target) = terms.get_mut(&term_id) {
            target.term_deps = t_deps;
            target.message_deps = m_deps;
            target.shared_term_deps = st_deps;
        }
    }

    let msg_ids: Vec<String> = message_order.clone();
    for msg_id in msg_ids {
        let msg = messages.get(&msg_id).cloned().expect("message exists");
        let mut val_vars = BTreeMap::new();
        let mut val_t_deps = BTreeSet::new();
        let mut val_m_deps = BTreeSet::new();
        let mut val_st_deps = BTreeSet::new();
        let mut resolved_attrs = msg.attributes.clone();

        {
            let ctx = ResolveContext {
                terms: &terms,
                messages: &messages,
                shared_terms: &shared_term_defs,
                configured_locales: &configured_locales,
                cyclic_nodes: &cyclic_nodes,
            };
            if let Some(val_pat) = &msg.value_pattern {
                let mut visited_local = HashSet::from([NodeKey::Message(msg_id.clone())]);
                let mut visited_shared = HashSet::new();
                validate_and_resolve_pattern(
                    val_pat,
                    &ctx,
                    &mut val_vars,
                    &mut val_t_deps,
                    &mut val_m_deps,
                    &mut val_st_deps,
                    &mut referenced_messages,
                    &mut visited_local,
                    &mut visited_shared,
                    &mut diagnostics,
                );
            }
            for attr in &mut resolved_attrs {
                let mut visited_local = HashSet::from([NodeKey::Message(msg_id.clone())]);
                let mut visited_shared = HashSet::new();
                validate_and_resolve_pattern(
                    &attr.pattern,
                    &ctx,
                    &mut attr.resolved_vars,
                    &mut attr.term_deps,
                    &mut attr.message_deps,
                    &mut attr.shared_term_deps,
                    &mut referenced_messages,
                    &mut visited_local,
                    &mut visited_shared,
                    &mut diagnostics,
                );
            }
        }

        if let Some(target) = messages.get_mut(&msg_id) {
            target.resolved_value_vars = val_vars;
            target.value_term_deps = val_t_deps;
            target.value_message_deps = val_m_deps;
            target.value_shared_term_deps = val_st_deps;
            target.attributes = resolved_attrs;
        }
    }

    for msg_id in referenced_messages {
        if let Some(msg) = messages.get_mut(&msg_id) {
            msg.referenced_by_others = true;
        }
    }

    AnalyzedBundle {
        terms,
        messages,
        message_order,
        shared_term_defs,
        configured_locales,
        diagnostics,
    }
}
