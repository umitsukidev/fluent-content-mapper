use super::AnalyzedMessage;
use crate::utf16::{Utf16Index, byte_span_of};
use fluent_syntax::{ast, serializer};
use std::collections::{BTreeMap, HashSet};

pub(super) fn serialize_message_snippet(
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

pub(super) fn serialize_term_snippet(term: &ast::Term<&str>) -> String {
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

pub(super) fn format_pattern_preview(id: &str, pattern: &ast::Pattern<&str>) -> String {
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

pub(super) fn format_comment(comment: &Option<ast::Comment<&str>>) -> Option<String> {
    let c = comment.as_ref()?;
    let joined = c.content.join("\n").trim().to_string();
    if joined.is_empty() {
        None
    } else {
        Some(joined)
    }
}

pub(super) fn utf16_id_span(source: &str, index: &Utf16Index, id_name: &str) -> (u32, u32) {
    if let Some((start, end)) = byte_span_of(source, id_name) {
        index.span(start, end)
    } else {
        (0, 0)
    }
}

pub(super) fn create_synthetic_attr_id(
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
