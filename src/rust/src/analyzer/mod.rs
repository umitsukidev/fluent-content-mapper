mod cycle;
mod format;
mod graph;
mod parse;
mod resolve;
mod shared_terms;
mod term_args;
mod variables;

pub use resolve::PatternDependencies;
pub(crate) use shared_terms::collect_shared_terms;

pub(super) fn strip_bom(source: &str) -> (&str, usize) {
    match source.strip_prefix('\u{feff}') {
        Some(stripped) => (stripped, '\u{feff}'.len_utf8()),
        None => (source, 0),
    }
}

use crate::{
    pattern::AnalyzedPattern,
    types::{AnalyzeInput, FtlDiagnostic, VarType, diag_code},
};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug)]
pub struct AnalyzedAttribute {
    pub name: String,
    pub export_name: String,
    pub synthetic_id: String,
    pub id_utf16_start: u32,
    pub id_utf16_len: u32,
    pub preview: String,
    pub standalone_snippet: String,
    pub pattern: AnalyzedPattern,
    pub dependencies: PatternDependencies,
    pub resolved_vars: BTreeMap<String, VarType>,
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
    pub value_dependencies: PatternDependencies,
    pub resolved_value_vars: BTreeMap<String, VarType>,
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
}

#[derive(Clone, Debug)]
pub struct SharedTermDef {
    pub path: String,
    pub locale: Option<String>,
    pub snippet: String,
    pub value_pattern: AnalyzedPattern,
    pub attribute_patterns: BTreeMap<String, AnalyzedPattern>,
}

impl SharedTermDef {
    fn context(&self) -> String {
        match &self.locale {
            Some(locale) => format!(" in {} for locale \"{locale}\"", self.path),
            None => format!(" in {}", self.path),
        }
    }
}

pub(crate) fn check_shared_cycles(
    defs: &BTreeMap<String, Vec<SharedTermDef>>,
    locales: &BTreeSet<String>,
    diagnostics: &mut Vec<FtlDiagnostic>,
) {
    graph::for_each_locale(&BTreeMap::new(), defs, locales, |_, graph| {
        cycle::detect_cycles(graph, diagnostics);
    });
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

pub fn analyze_resource(input: &AnalyzeInput) -> AnalyzedBundle {
    let mut diagnostics = Vec::new();
    let (shared_term_defs, configured_locales) =
        collect_shared_terms(&input.shared_terms, Some(input), &mut diagnostics);

    // TypeScript may include a configured shared file as a project root. Its messages
    // remain importable, but its terms already belong to the shared namespace.
    let is_shared_file = input
        .shared_terms
        .iter()
        .any(|file| file.path == input.file_name);
    let mut entries =
        parse::parse_resource_entries(&input.source, is_shared_file, &mut diagnostics);
    for (id, term) in &entries.terms {
        if shared_term_defs.contains_key(id) {
            diagnostics.push(FtlDiagnostic {
                message_text: format!("Local Fluent term \"-{id}\" conflicts with a shared term."),
                start: term.id_utf16_start,
                length: term.id_utf16_len,
                code: diag_code::DUPLICATE_ID,
            });
        }
    }
    let graph = graph::build_graph(&entries.terms, &entries.messages);
    let mut cyclic_nodes = std::collections::HashSet::new();
    let mut resolution = resolve::Resolution::default();
    graph::for_each_locale(
        &graph,
        &shared_term_defs,
        &configured_locales,
        |locale, graph| {
            resolution.resolve_locale(
                graph,
                &entries.messages,
                &shared_term_defs,
                locale,
                &mut diagnostics,
            );
            cyclic_nodes.extend(cycle::detect_cycles(graph, &mut diagnostics));
        },
    );

    let mut variables = variables::infer_external_variables(&graph, &cyclic_nodes);
    term_args::check_term_arguments(
        &graph,
        &shared_term_defs,
        &input.file_name,
        is_shared_file,
        &mut diagnostics,
    );
    for (id, message) in &mut entries.messages {
        message.referenced_by_others = resolution.referenced_messages.contains(id);
        message.value_dependencies = resolution
            .patterns
            .remove(&graph::NodeKey::MessageValue(id.clone()))
            .unwrap_or_default();
        message.resolved_value_vars = variables
            .remove(&graph::NodeKey::MessageValue(id.clone()))
            .unwrap_or_default();
        for attr in &mut message.attributes {
            attr.dependencies = resolution
                .patterns
                .remove(&graph::NodeKey::MessageAttr(id.clone(), attr.name.clone()))
                .expect("attribute has dependencies");
            attr.resolved_vars = variables
                .remove(&graph::NodeKey::MessageAttr(id.clone(), attr.name.clone()))
                .expect("attribute has a graph node");
        }
    }

    AnalyzedBundle {
        terms: entries.terms,
        messages: entries.messages,
        message_order: entries.message_order,
        shared_term_defs,
        configured_locales,
        diagnostics,
    }
}
