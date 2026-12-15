use super::{AnalyzedMessage, AnalyzedTerm};
use crate::pattern::{AnalyzedPattern, RefKind, ReferenceTarget};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub(super) enum NodeKey {
    TermValue(String),
    TermAttr(String, String),
    MessageValue(String),
    MessageAttr(String, String),
}

impl NodeKey {
    pub(super) fn label(&self) -> String {
        match self {
            Self::TermValue(id) => format!("-{id}"),
            Self::TermAttr(id, attr) => format!("-{id}.{attr}"),
            Self::MessageValue(id) => id.clone(),
            Self::MessageAttr(id, attr) => format!("{id}.{attr}"),
        }
    }
}

fn ref_to_node_key(r: &ReferenceTarget) -> NodeKey {
    match (&r.kind, &r.attribute) {
        (RefKind::Term, None) => NodeKey::TermValue(r.id.clone()),
        (RefKind::Term, Some(attr)) => NodeKey::TermAttr(r.id.clone(), attr.clone()),
        (RefKind::Message, None) => NodeKey::MessageValue(r.id.clone()),
        (RefKind::Message, Some(attr)) => NodeKey::MessageAttr(r.id.clone(), attr.clone()),
    }
}

pub(super) struct Node<'a> {
    pub span: (u32, u32),
    pub pattern: &'a AnalyzedPattern,
}

impl<'a> Node<'a> {
    fn new(pattern: &'a AnalyzedPattern, span: (u32, u32)) -> Self {
        Self { span, pattern }
    }

    pub fn edges(&self) -> impl Iterator<Item = NodeKey> + '_ {
        self.pattern.references.iter().map(ref_to_node_key)
    }
}

pub(super) type ReferenceGraph<'a> = BTreeMap<NodeKey, Node<'a>>;

pub(super) fn build_graph<'a>(
    terms: &'a BTreeMap<String, AnalyzedTerm>,
    messages: &'a BTreeMap<String, AnalyzedMessage>,
) -> ReferenceGraph<'a> {
    let mut graph = BTreeMap::new();
    for (id, term) in terms {
        let span = (term.id_utf16_start, term.id_utf16_len);
        graph.insert(
            NodeKey::TermValue(id.clone()),
            Node::new(&term.value_pattern, span),
        );
        for (name, pattern) in &term.attribute_patterns {
            graph.insert(
                NodeKey::TermAttr(id.clone(), name.clone()),
                Node::new(pattern, span),
            );
        }
    }
    for (id, msg) in messages {
        if let Some(pattern) = &msg.value_pattern {
            graph.insert(
                NodeKey::MessageValue(id.clone()),
                Node::new(pattern, (msg.id_utf16_start, msg.id_utf16_len)),
            );
        }
        for attr in &msg.attributes {
            graph.insert(
                NodeKey::MessageAttr(id.clone(), attr.name.clone()),
                Node::new(&attr.pattern, (attr.id_utf16_start, attr.id_utf16_len)),
            );
        }
    }
    graph
}
