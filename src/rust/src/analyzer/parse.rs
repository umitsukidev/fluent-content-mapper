use super::{
    AnalyzedAttribute, AnalyzedMessage, AnalyzedTerm, SharedTermDef,
    format::{
        create_synthetic_attr_id, format_comment, format_pattern_preview,
        serialize_message_snippet, serialize_term_snippet, utf16_id_span,
    },
};
use crate::{
    identifier::{ExportKind, ExportNameError, to_camel_case, validate_export_name},
    pattern::analyze_pattern,
    types::{FtlDiagnostic, SharedTermFile, diag_code},
    utf16::Utf16Index,
};
use fluent_syntax::{ast, parser};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

pub(super) struct ParsedEntries {
    pub terms: BTreeMap<String, AnalyzedTerm>,
    pub messages: BTreeMap<String, AnalyzedMessage>,
    pub message_order: Vec<String>,
}

pub(super) fn collect_shared_terms(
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

struct ResourceParser<'a> {
    source: &'a str,
    index: Utf16Index,
    all_message_ids: HashSet<String>,
    terms: BTreeMap<String, AnalyzedTerm>,
    messages: BTreeMap<String, AnalyzedMessage>,
    message_order: Vec<String>,
    export_owners: HashMap<String, String>,
    used_synthetic_ids: HashSet<String>,
    diagnostics: &'a mut Vec<FtlDiagnostic>,
}

impl ResourceParser<'_> {
    fn parse_term_entry(&mut self, term: &ast::Term<&str>) {
        let id = term.id.name.to_string();
        let (id_start, id_len) = utf16_id_span(self.source, &self.index, term.id.name);
        if self.terms.contains_key(&id) {
            self.diagnostics.push(FtlDiagnostic {
                message_text: format!("Duplicate Fluent term \"-{id}\"."),
                start: id_start,
                length: id_len,
                code: diag_code::DUPLICATE_ID,
            });
            return;
        }
        let mut attribute_patterns = BTreeMap::new();
        for attr in &term.attributes {
            attribute_patterns.insert(
                attr.id.name.to_string(),
                analyze_pattern(&attr.value, self.source, &self.index),
            );
        }
        self.terms.insert(
            id.clone(),
            AnalyzedTerm {
                id,
                id_utf16_start: id_start,
                id_utf16_len: id_len,
                snippet: serialize_term_snippet(term),
                value_pattern: analyze_pattern(&term.value, self.source, &self.index),
                attribute_patterns,
                term_deps: BTreeSet::new(),
                message_deps: BTreeSet::new(),
                shared_term_deps: BTreeSet::new(),
            },
        );
    }

    fn parse_message_entry(&mut self, msg: &ast::Message<&str>) {
        let id = msg.id.name.to_string();
        let (id_start, id_len) = utf16_id_span(self.source, &self.index, msg.id.name);
        if self.messages.contains_key(&id) {
            self.diagnostics.push(FtlDiagnostic {
                message_text: format!("Duplicate Fluent message \"{id}\"."),
                start: id_start,
                length: id_len,
                code: diag_code::DUPLICATE_ID,
            });
            return;
        }

        let export_name = to_camel_case(&id);
        let mut valid_export = true;
        match validate_export_name(&export_name, ExportKind::Message) {
            Err(err) => {
                let message_text = match err {
                    ExportNameError::ThenableConflict => format!(
                        "Fluent ID \"{id}\" produces export name \"{export_name}\", which conflicts with Promise resolution (thenable) in dynamic imports."
                    ),
                    ExportNameError::StrictRestricted => format!(
                        "Fluent ID \"{id}\" produces strict mode restricted JS identifier \"{export_name}\"."
                    ),
                    ExportNameError::InvalidIdentifier | ExportNameError::ReservedWord => format!(
                        "Fluent ID \"{id}\" produces invalid or reserved JS identifier \"{export_name}\"."
                    ),
                };
                self.diagnostics.push(FtlDiagnostic {
                    message_text,
                    start: id_start,
                    length: id_len,
                    code: diag_code::INVALID_EXPORT_NAME,
                });
                valid_export = false;
            }
            Ok(()) => {
                if let Some(existing_raw) = self.export_owners.get(&export_name) {
                    self.diagnostics.push(FtlDiagnostic {
                        message_text: format!(
                            "Export name collision \"{export_name}\" between \"{existing_raw}\" and \"{id}\"."
                        ),
                        start: id_start,
                        length: id_len,
                        code: diag_code::INVALID_EXPORT_NAME,
                    });
                    valid_export = false;
                } else {
                    self.export_owners.insert(export_name.clone(), id.clone());
                }
            }
        }

        let mut seen_attr_exports: HashMap<String, String> = HashMap::new();
        let mut attributes = Vec::new();
        for attr in &msg.attributes {
            let attr_name = attr.id.name.to_string();
            let (attr_start, attr_len) = utf16_id_span(self.source, &self.index, attr.id.name);
            let attr_export = to_camel_case(&attr_name);
            if let Err(err) = validate_export_name(&attr_export, ExportKind::Attribute) {
                let message_text = match err {
                    ExportNameError::ThenableConflict => format!(
                        "Attribute \"{id}.{attr_name}\" produces property \"{attr_export}\", which makes the exported message thenable."
                    ),
                    _ => format!(
                        "Attribute \"{id}.{attr_name}\" produces invalid JS property \"{attr_export}\"."
                    ),
                };
                self.diagnostics.push(FtlDiagnostic {
                    message_text,
                    start: attr_start,
                    length: attr_len,
                    code: diag_code::INVALID_EXPORT_NAME,
                });
                continue;
            }
            if let Some(prev_attr) = seen_attr_exports.get(&attr_export) {
                self.diagnostics.push(FtlDiagnostic {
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
                &self.all_message_ids,
                &mut self.used_synthetic_ids,
            );
            let standalone_snippet =
                serialize_message_snippet(&synthetic_id, Some(attr.value.clone()), Vec::new());
            attributes.push(AnalyzedAttribute {
                name: attr_name,
                export_name: attr_export,
                synthetic_id,
                id_utf16_start: attr_start,
                id_utf16_len: attr_len,
                preview: format_pattern_preview(&id, &attr.value),
                standalone_snippet,
                pattern: analyze_pattern(&attr.value, self.source, &self.index),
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
            .map(|pat| analyze_pattern(pat, self.source, &self.index));

        self.message_order.push(id.clone());
        self.messages.insert(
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
}

pub(super) fn parse_resource_entries(
    source: &str,
    diagnostics: &mut Vec<FtlDiagnostic>,
) -> ParsedEntries {
    let index = Utf16Index::new(source);
    let resource = match parser::parse(source) {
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

    let all_message_ids: HashSet<String> = resource
        .body
        .iter()
        .filter_map(|entry| match entry {
            ast::Entry::Message(msg) => Some(msg.id.name.to_string()),
            _ => None,
        })
        .collect();

    let mut state = ResourceParser {
        source,
        index,
        all_message_ids,
        terms: BTreeMap::new(),
        messages: BTreeMap::new(),
        message_order: Vec::new(),
        export_owners: HashMap::new(),
        used_synthetic_ids: HashSet::new(),
        diagnostics,
    };

    for entry in resource.body {
        match entry {
            ast::Entry::Term(term) => state.parse_term_entry(&term),
            ast::Entry::Message(msg) => state.parse_message_entry(&msg),
            _ => {}
        }
    }

    ParsedEntries {
        terms: state.terms,
        messages: state.messages,
        message_order: state.message_order,
    }
}
