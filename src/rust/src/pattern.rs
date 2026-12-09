use crate::{
    types::VarType,
    utf16::{Utf16Index, byte_span_of},
};
use fluent_syntax::ast;
use std::collections::BTreeMap;

#[derive(Clone, Debug)]
pub enum RefKind {
    Term,
    Message,
}

#[derive(Clone, Debug)]
pub struct ReferenceTarget {
    pub kind: RefKind,
    pub id: String,
    pub attribute: Option<String>,
    pub utf16_start: u32,
    pub utf16_len: u32,
}

#[derive(Clone, Debug, Default)]
pub struct AnalyzedPattern {
    pub direct_vars: BTreeMap<String, VarType>,
    pub references: Vec<ReferenceTarget>,
}

pub fn merge_var_map(target: &mut BTreeMap<String, VarType>, source: &BTreeMap<String, VarType>) {
    for (name, var_type) in source {
        let merged = target
            .get(name)
            .copied()
            .map_or(*var_type, |curr| curr.merge(*var_type));
        target.insert(name.clone(), merged);
    }
}

fn span_for_slice(source: &str, index: &Utf16Index, slice: &str) -> (u32, u32) {
    if let Some((start, end)) = byte_span_of(source, slice) {
        index.span(start, end)
    } else {
        (0, 0)
    }
}

fn inspect_inline_expr(
    expr: &ast::InlineExpression<&str>,
    source: &str,
    index: &Utf16Index,
    out: &mut AnalyzedPattern,
) {
    match expr {
        ast::InlineExpression::VariableReference { id } => {
            let merged = out
                .direct_vars
                .get(id.name)
                .copied()
                .map_or(VarType::StringOrNumber, |curr| {
                    curr.merge(VarType::StringOrNumber)
                });
            out.direct_vars.insert(id.name.to_string(), merged);
        }
        ast::InlineExpression::TermReference {
            id,
            attribute,
            arguments,
        } => {
            let (utf16_start, utf16_len) = span_for_slice(source, index, id.name);
            out.references.push(ReferenceTarget {
                kind: RefKind::Term,
                id: id.name.to_string(),
                attribute: attribute.as_ref().map(|a| a.name.to_string()),
                utf16_start,
                utf16_len,
            });
            if let Some(args) = arguments {
                for pos in &args.positional {
                    inspect_inline_expr(pos, source, index, out);
                }
                for named in &args.named {
                    inspect_inline_expr(&named.value, source, index, out);
                }
            }
        }
        ast::InlineExpression::MessageReference { id, attribute } => {
            let (utf16_start, utf16_len) = span_for_slice(source, index, id.name);
            out.references.push(ReferenceTarget {
                kind: RefKind::Message,
                id: id.name.to_string(),
                attribute: attribute.as_ref().map(|a| a.name.to_string()),
                utf16_start,
                utf16_len,
            });
        }
        ast::InlineExpression::FunctionReference { id, arguments } => {
            let inferred = match id.name {
                "NUMBER" => Some(VarType::Number),
                "DATETIME" => Some(VarType::DateOrNumber),
                _ => None,
            };
            for (idx, pos) in arguments.positional.iter().enumerate() {
                if idx == 0
                    && let Some(var_type) = inferred
                    && let ast::InlineExpression::VariableReference { id: var_id } = pos
                {
                    let merged = out
                        .direct_vars
                        .get(var_id.name)
                        .copied()
                        .map_or(var_type, |curr| curr.merge(var_type));
                    out.direct_vars.insert(var_id.name.to_string(), merged);
                    continue;
                }
                inspect_inline_expr(pos, source, index, out);
            }
            for named in &arguments.named {
                inspect_inline_expr(&named.value, source, index, out);
            }
        }
        ast::InlineExpression::Placeable { expression } => {
            inspect_expr(expression, source, index, out);
        }
        ast::InlineExpression::StringLiteral { .. }
        | ast::InlineExpression::NumberLiteral { .. } => {}
    }
}

fn inspect_expr(
    expr: &ast::Expression<&str>,
    source: &str,
    index: &Utf16Index,
    out: &mut AnalyzedPattern,
) {
    match expr {
        ast::Expression::Select { selector, variants } => {
            inspect_inline_expr(selector, source, index, out);
            for variant in variants {
                inspect_pattern(&variant.value, source, index, out);
            }
        }
        ast::Expression::Inline(inline) => {
            inspect_inline_expr(inline, source, index, out);
        }
    }
}

fn inspect_pattern(
    pattern: &ast::Pattern<&str>,
    source: &str,
    index: &Utf16Index,
    out: &mut AnalyzedPattern,
) {
    for element in &pattern.elements {
        if let ast::PatternElement::Placeable { expression } = element {
            inspect_expr(expression, source, index, out);
        }
    }
}

pub fn analyze_pattern(
    pattern: &ast::Pattern<&str>,
    source: &str,
    index: &Utf16Index,
) -> AnalyzedPattern {
    let mut out = AnalyzedPattern::default();
    inspect_pattern(pattern, source, index, &mut out);
    out
}
