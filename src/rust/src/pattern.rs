use crate::{
    types::VarType,
    utf16::{Utf16Index, byte_span_of},
};
use fluent_syntax::{ast, unicode::unescape_unicode_to_string};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug)]
pub enum RefKind {
    Term,
    Message,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum TermArgValue {
    String(String),
    Number(String),
    Dynamic,
}

#[derive(Clone, Debug)]
pub struct TermNamedArg {
    pub name: String,
    pub value: TermArgValue,
    pub utf16_start: u32,
    pub utf16_len: u32,
}

#[derive(Clone, Debug, Default)]
pub struct TermCallArgs {
    pub named: Vec<TermNamedArg>,
    pub positional_spans: Vec<(u32, u32)>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum VariantKeyProfile {
    Identifier(String),
    Number(String),
}

#[derive(Clone, Debug)]
pub struct VariantProfile {
    pub key: VariantKeyProfile,
    pub default: bool,
    pub profile: TermVarProfile,
}

#[derive(Clone, Debug)]
pub struct SelectProfile {
    pub selector_var: Option<String>,
    pub variants: Vec<VariantProfile>,
}

#[derive(Clone, Debug, Default)]
pub struct TermVarProfile {
    pub all_vars: BTreeSet<String>,
    pub unconditional_vars: BTreeSet<String>,
    pub all_message_refs: Vec<(String, Option<String>)>,
    pub unconditional_message_refs: Vec<(String, Option<String>)>,
    pub selects: Vec<SelectProfile>,
}

#[derive(Clone, Debug)]
pub struct ReferenceTarget {
    pub kind: RefKind,
    pub id: String,
    pub attribute: Option<String>,
    pub utf16_start: u32,
    pub utf16_len: u32,
    pub term_args: Option<TermCallArgs>,
    pub in_selector: bool,
}

#[derive(Clone, Debug, Default)]
pub struct AnalyzedPattern {
    pub direct_vars: BTreeMap<String, VarType>,
    pub references: Vec<ReferenceTarget>,
    pub term_vars: TermVarProfile,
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

fn extract_term_arg_value(expr: &ast::InlineExpression<&str>) -> TermArgValue {
    match expr {
        ast::InlineExpression::StringLiteral { value } => {
            TermArgValue::String(unescape_unicode_to_string(value).into_owned())
        }
        ast::InlineExpression::NumberLiteral { value } => {
            TermArgValue::Number((*value).to_string())
        }
        _ => TermArgValue::Dynamic,
    }
}

fn positional_arg_span(
    expr: &ast::InlineExpression<&str>,
    source: &str,
    index: &Utf16Index,
    fallback: (u32, u32),
) -> (u32, u32) {
    let slice = match expr {
        ast::InlineExpression::StringLiteral { value }
        | ast::InlineExpression::NumberLiteral { value } => Some(*value),
        ast::InlineExpression::VariableReference { id }
        | ast::InlineExpression::MessageReference { id, .. }
        | ast::InlineExpression::TermReference { id, .. }
        | ast::InlineExpression::FunctionReference { id, .. } => Some(id.name),
        ast::InlineExpression::Placeable { .. } => None,
    };
    slice
        .and_then(|s| byte_span_of(source, s).map(|(start, end)| index.span(start, end)))
        .unwrap_or(fallback)
}

fn extract_selector_var(expr: &ast::InlineExpression<&str>) -> Option<String> {
    match expr {
        ast::InlineExpression::VariableReference { id } => Some(id.name.to_string()),
        ast::InlineExpression::Placeable { expression } => match expression.as_ref() {
            ast::Expression::Inline(inner) => extract_selector_var(inner),
            ast::Expression::Select { .. } => None,
        },
        _ => None,
    }
}

fn inspect_inline_expr(
    expr: &ast::InlineExpression<&str>,
    source: &str,
    index: &Utf16Index,
    out: &mut AnalyzedPattern,
    term_vars: &mut TermVarProfile,
    in_selector: bool,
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
            term_vars.all_vars.insert(id.name.to_string());
            if !in_selector {
                term_vars.unconditional_vars.insert(id.name.to_string());
            }
        }
        ast::InlineExpression::TermReference {
            id,
            attribute,
            arguments,
        } => {
            let (utf16_start, utf16_len) = span_for_slice(source, index, id.name);
            let mut term_args = TermCallArgs::default();
            if let Some(args) = arguments {
                for pos in &args.positional {
                    term_args.positional_spans.push(positional_arg_span(
                        pos,
                        source,
                        index,
                        (utf16_start, utf16_len),
                    ));
                    inspect_inline_expr(pos, source, index, out, term_vars, in_selector);
                }
                for named in &args.named {
                    let (name_start, name_len) = span_for_slice(source, index, named.name.name);
                    term_args.named.push(TermNamedArg {
                        name: named.name.name.to_string(),
                        value: extract_term_arg_value(&named.value),
                        utf16_start: name_start,
                        utf16_len: name_len,
                    });
                    inspect_inline_expr(&named.value, source, index, out, term_vars, in_selector);
                }
            }
            out.references.push(ReferenceTarget {
                kind: RefKind::Term,
                id: id.name.to_string(),
                attribute: attribute.as_ref().map(|a| a.name.to_string()),
                utf16_start,
                utf16_len,
                term_args: Some(term_args),
                in_selector,
            });
        }
        ast::InlineExpression::MessageReference { id, attribute } => {
            let (utf16_start, utf16_len) = span_for_slice(source, index, id.name);
            let attr = attribute.as_ref().map(|a| a.name.to_string());
            term_vars
                .all_message_refs
                .push((id.name.to_string(), attr.clone()));
            if !in_selector {
                term_vars
                    .unconditional_message_refs
                    .push((id.name.to_string(), attr.clone()));
            }
            out.references.push(ReferenceTarget {
                kind: RefKind::Message,
                id: id.name.to_string(),
                attribute: attr,
                utf16_start,
                utf16_len,
                term_args: None,
                in_selector,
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
                    term_vars.all_vars.insert(var_id.name.to_string());
                    if !in_selector {
                        term_vars.unconditional_vars.insert(var_id.name.to_string());
                    }
                    continue;
                }
                inspect_inline_expr(pos, source, index, out, term_vars, in_selector);
            }
            for named in &arguments.named {
                inspect_inline_expr(&named.value, source, index, out, term_vars, in_selector);
            }
        }
        ast::InlineExpression::Placeable { expression } => {
            inspect_expr(expression, source, index, out, term_vars, in_selector);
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
    term_vars: &mut TermVarProfile,
    in_selector: bool,
) {
    match expr {
        ast::Expression::Select { selector, variants } => {
            let selector_var = extract_selector_var(selector);
            inspect_inline_expr(selector, source, index, out, term_vars, true);
            let mut variant_profiles = Vec::with_capacity(variants.len());
            for variant in variants {
                let mut child_profile = TermVarProfile::default();
                inspect_pattern(
                    &variant.value,
                    source,
                    index,
                    out,
                    &mut child_profile,
                    false,
                );
                term_vars
                    .all_vars
                    .extend(child_profile.all_vars.iter().cloned());
                term_vars
                    .all_message_refs
                    .extend(child_profile.all_message_refs.iter().cloned());
                let key = match &variant.key {
                    ast::VariantKey::Identifier { name } => {
                        VariantKeyProfile::Identifier((*name).to_string())
                    }
                    ast::VariantKey::NumberLiteral { value } => {
                        VariantKeyProfile::Number((*value).to_string())
                    }
                };
                variant_profiles.push(VariantProfile {
                    key,
                    default: variant.default,
                    profile: child_profile,
                });
            }
            if !in_selector {
                term_vars.selects.push(SelectProfile {
                    selector_var,
                    variants: variant_profiles,
                });
            }
        }
        ast::Expression::Inline(inline) => {
            inspect_inline_expr(inline, source, index, out, term_vars, in_selector);
        }
    }
}

fn inspect_pattern(
    pattern: &ast::Pattern<&str>,
    source: &str,
    index: &Utf16Index,
    out: &mut AnalyzedPattern,
    term_vars: &mut TermVarProfile,
    in_selector: bool,
) {
    for element in &pattern.elements {
        if let ast::PatternElement::Placeable { expression } = element {
            inspect_expr(expression, source, index, out, term_vars, in_selector);
        }
    }
}

pub fn analyze_pattern(
    pattern: &ast::Pattern<&str>,
    source: &str,
    index: &Utf16Index,
) -> AnalyzedPattern {
    let mut out = AnalyzedPattern::default();
    let mut term_vars = TermVarProfile::default();
    inspect_pattern(pattern, source, index, &mut out, &mut term_vars, false);
    out.term_vars = term_vars;
    out
}
