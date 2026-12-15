use crate::{
    analyzer::AnalyzedBundle, identifier::is_valid_property_identifier, types::VarType,
    utf16::utf16_len,
};
use std::collections::BTreeMap;

pub struct TsCodegenOutput {
    pub ts_code: String,
    pub mappings: Vec<[u32; 5]>,
}

struct TsWriter {
    buf: String,
    utf16_pos: u32,
    mappings: Vec<[u32; 5]>,
}

fn format_jsdoc_lines(text: &str, format_line: fn(&str) -> String) -> String {
    text.replace("*/", "*\\/")
        .split('\n')
        .map(format_line)
        .collect::<Vec<_>>()
        .join("\n")
}

fn max_backtick_run(text: &str) -> usize {
    let mut max = 0;
    let mut current = 0;
    for ch in text.chars() {
        if ch == '`' {
            current += 1;
            max = max.max(current);
        } else {
            current = 0;
        }
    }
    max
}

fn format_jsdoc_preview(preview: &str) -> String {
    let escaped = preview.replace("*/", "*\\/");
    let run = max_backtick_run(&escaped);
    if escaped.contains('\n') {
        let fence = "`".repeat((run + 1).max(3));
        format!("{fence}\n{escaped}\n{fence}")
    } else {
        let ticks = "`".repeat(run + 1);
        if escaped.starts_with('`') || escaped.ends_with('`') {
            format!("{ticks} {escaped} {ticks}")
        } else {
            format!("{ticks}{escaped}{ticks}")
        }
    }
}

impl TsWriter {
    fn new() -> Self {
        Self {
            buf: String::new(),
            utf16_pos: 0,
            mappings: Vec::new(),
        }
    }

    fn push_str(&mut self, s: &str) {
        self.buf.push_str(s);
        self.utf16_pos += utf16_len(s);
    }

    fn push_mapped_ident(
        &mut self,
        virt_ident: &str,
        orig_ident: &str,
        orig_start: u32,
        orig_len: u32,
    ) {
        let virt_start = self.utf16_pos;
        self.push_str(virt_ident);
        let virt_len = self.utf16_pos - virt_start;
        if virt_len > 0 && orig_len > 0 {
            let kind = if virt_ident == orig_ident { 0 } else { 2 };
            self.mappings
                .push([virt_start, virt_len, orig_start, orig_len, kind]);
        }
    }

    fn push_jsdoc(&mut self, indent: &str, preview: Option<&str>, comment: Option<&str>) {
        let mut blocks = Vec::new();
        if let Some(p) = preview
            && !p.is_empty()
        {
            blocks.push(format_jsdoc_preview(p));
        }
        if let Some(c) = comment
            && !c.is_empty()
        {
            blocks.push(format_jsdoc_lines(c, |line| {
                if line.is_empty() {
                    String::new()
                } else {
                    format!("*{line}*")
                }
            }));
        }
        if blocks.is_empty() {
            return;
        }
        let body = format!("{}\n\n---", blocks.join("\n\n"));
        self.push_str(indent);
        self.push_str("/**\n");
        for line in body.split('\n') {
            self.push_str(indent);
            if line.is_empty() {
                self.push_str(" *\n");
            } else {
                self.push_str(" * ");
                self.push_str(line);
                self.push_str("\n");
            }
        }
        self.push_str(indent);
        self.push_str(" *\n");
        self.push_str(indent);
        self.push_str(" */\n");
    }
}

fn format_property_key(name: &str) -> String {
    if is_valid_property_identifier(name) {
        name.to_string()
    } else {
        serde_json::to_string(name).unwrap_or_else(|_| format!("{name:?}"))
    }
}

fn format_fn_type(vars: &BTreeMap<String, VarType>) -> String {
    if vars.is_empty() {
        return "(args?: Record<string, never>, options?: FormatOptions) => string".to_string();
    }
    let fields = vars
        .iter()
        .map(|(name, var_type)| {
            format!(
                "readonly {}: {}",
                format_property_key(name),
                var_type.as_ts()
            )
        })
        .collect::<Vec<_>>()
        .join("; ");
    format!("(args: {{ {fields} }}, options?: FormatOptions) => string")
}

pub fn emit_ts_module(bundle: &AnalyzedBundle, runtime_import: &str) -> TsCodegenOutput {
    let has_exports = bundle.message_order.iter().any(|id| {
        bundle.messages.get(id).is_some_and(|msg| {
            msg.export_name.is_some() && (msg.value_preview.is_some() || !msg.attributes.is_empty())
        })
    });

    if !has_exports {
        return TsCodegenOutput {
            ts_code: String::from("export {};\n"),
            mappings: Vec::new(),
        };
    }

    let mut w = TsWriter::new();
    w.push_str(&format!(
        "import type {{ FormatOptions }} from {};\n\n",
        serde_json::to_string(runtime_import).expect("string serializes")
    ));

    for id in &bundle.message_order {
        let Some(msg) = bundle.messages.get(id) else {
            continue;
        };
        let Some(export_name) = &msg.export_name else {
            continue;
        };
        if msg.value_preview.is_none() && msg.attributes.is_empty() {
            continue;
        }

        if msg.attributes.is_empty() {
            w.push_jsdoc("", msg.value_preview.as_deref(), msg.comment.as_deref());
            w.push_str("export declare const ");
            w.push_mapped_ident(export_name, &msg.id, msg.id_utf16_start, msg.id_utf16_len);
            w.push_str(": ");
            w.push_str(&format_fn_type(&msg.resolved_value_vars));
            w.push_str(";\n\n");
            continue;
        }

        if let Some(value_preview) = &msg.value_preview {
            w.push_jsdoc("", Some(value_preview), msg.comment.as_deref());
            w.push_str("export declare const ");
            w.push_mapped_ident(export_name, &msg.id, msg.id_utf16_start, msg.id_utf16_len);
            w.push_str(": (");
            w.push_str(&format_fn_type(&msg.resolved_value_vars));
            w.push_str(") & {\n");
        } else {
            w.push_jsdoc("", None, msg.comment.as_deref());
            w.push_str("export declare const ");
            w.push_mapped_ident(export_name, &msg.id, msg.id_utf16_start, msg.id_utf16_len);
            w.push_str(": {\n");
        }

        for attr in &msg.attributes {
            w.push_jsdoc("\t", Some(&attr.preview), None);
            w.push_str("\treadonly ");
            w.push_mapped_ident(
                &attr.export_name,
                &attr.name,
                attr.id_utf16_start,
                attr.id_utf16_len,
            );
            w.push_str(": ");
            w.push_str(&format_fn_type(&attr.resolved_vars));
            w.push_str(";\n");
        }

        w.push_str("};\n\n");
    }

    TsCodegenOutput {
        ts_code: w.buf,
        mappings: w.mappings,
    }
}
