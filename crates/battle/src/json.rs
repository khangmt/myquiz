//! A small JSON reader and writer (the crate has no dependencies).
//! `Value` keeps objects in key order; numbers are `f64`.

use std::fmt::Write;

#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<Value>),
    Obj(Vec<(String, Value)>),
}

pub static NULL: Value = Value::Null;
impl Default for Value {
    fn default() -> Self {
        Value::Null
    }
}

impl Value {
    pub fn get(&self, k: &str) -> &Value {
        if let Value::Obj(v) = self {
            for (a, b) in v {
                if a == k {
                    return b;
                }
            }
        }
        &NULL
    }
    pub fn idx(&self, i: usize) -> &Value {
        if let Value::Arr(v) = self {
            v.get(i).unwrap_or(&NULL)
        } else {
            &NULL
        }
    }
    pub fn arr(&self) -> &[Value] {
        if let Value::Arr(v) = self {
            v
        } else {
            &[]
        }
    }
    pub fn obj(&self) -> &[(String, Value)] {
        if let Value::Obj(v) = self {
            v
        } else {
            &[]
        }
    }
    pub fn is_null(&self) -> bool {
        matches!(self, Value::Null)
    }
    /// Present and not an empty string (the page treats "" as "not set").
    pub fn is_set(&self) -> bool {
        !matches!(self, Value::Null) && !matches!(self, Value::Str(s) if s.is_empty())
    }
    /// A number like JavaScript's `+x`: numbers, numeric strings and booleans; anything else is None.
    pub fn num(&self) -> Option<f64> {
        match self {
            Value::Num(n) => Some(*n),
            Value::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
            Value::Str(s) => {
                let t = s.trim();
                if t.is_empty() {
                    None
                } else {
                    t.parse::<f64>().ok()
                }
            }
            _ => None,
        }
    }
    pub fn f(&self, d: f64) -> f64 {
        self.num().filter(|x| x.is_finite()).unwrap_or(d)
    }
    pub fn s(&self) -> &str {
        if let Value::Str(s) = self {
            s
        } else {
            ""
        }
    }
    pub fn str_or(&self, d: &str) -> String {
        match self {
            Value::Str(s) if !s.is_empty() => s.clone(),
            Value::Num(n) => fmt_num(*n),
            _ => d.to_string(),
        }
    }
    pub fn truthy(&self) -> bool {
        match self {
            Value::Null => false,
            Value::Bool(b) => *b,
            Value::Num(n) => *n != 0.0 && !n.is_nan(),
            Value::Str(s) => !s.is_empty(),
            _ => true,
        }
    }
    pub fn set(&mut self, k: &str, v: Value) {
        if let Value::Obj(o) = self {
            for (a, b) in o.iter_mut() {
                if a == k {
                    *b = v;
                    return;
                }
            }
            o.push((k.to_string(), v));
        }
    }
    pub fn to_string(&self) -> String {
        let mut s = String::new();
        write_value(&mut s, self);
        s
    }
}

fn fmt_num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        format!("{}", n)
    }
}

pub fn write_value(out: &mut String, v: &Value) {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Num(n) => {
            if n.is_finite() {
                out.push_str(&fmt_num(*n));
            } else {
                out.push_str("null");
            }
        }
        Value::Str(s) => write_str(out, s),
        Value::Arr(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_value(out, x);
            }
            out.push(']');
        }
        Value::Obj(o) => {
            out.push('{');
            for (i, (k, x)) in o.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_str(out, k);
                out.push(':');
                write_value(out, x);
            }
            out.push('}');
        }
    }
}
pub fn write_str(out: &mut String, s: &str) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

/// Builds objects for output: `obj(vec![("a", num(1.0))])`.
pub fn obj(v: Vec<(&str, Value)>) -> Value {
    Value::Obj(v.into_iter().map(|(k, x)| (k.to_string(), x)).collect())
}
pub fn num(n: f64) -> Value {
    Value::Num(n)
}
pub fn st(s: &str) -> Value {
    Value::Str(s.to_string())
}

pub fn parse(src: &str) -> Result<Value, String> {
    let mut p = P {
        b: src.as_bytes(),
        i: 0,
    };
    p.ws();
    let v = p.value()?;
    p.ws();
    if p.i != p.b.len() {
        return Err(format!("extra text at byte {}", p.i));
    }
    Ok(v)
}
struct P<'a> {
    b: &'a [u8],
    i: usize,
}
impl<'a> P<'a> {
    fn ws(&mut self) {
        while self.i < self.b.len() && matches!(self.b[self.i], b' ' | b'\n' | b'\r' | b'\t') {
            self.i += 1;
        }
    }
    fn err<T>(&self, m: &str) -> Result<T, String> {
        Err(format!("{} at byte {}", m, self.i))
    }
    fn value(&mut self) -> Result<Value, String> {
        if self.i >= self.b.len() {
            return self.err("unexpected end");
        }
        match self.b[self.i] {
            b'{' => {
                self.i += 1;
                let mut o = Vec::new();
                self.ws();
                if self.peek(b'}') {
                    self.i += 1;
                    return Ok(Value::Obj(o));
                }
                loop {
                    self.ws();
                    let k = self.string()?;
                    self.ws();
                    if !self.peek(b':') {
                        return self.err("expected :");
                    }
                    self.i += 1;
                    self.ws();
                    let v = self.value()?;
                    o.push((k, v));
                    self.ws();
                    if self.peek(b',') {
                        self.i += 1;
                        continue;
                    }
                    if self.peek(b'}') {
                        self.i += 1;
                        return Ok(Value::Obj(o));
                    }
                    return self.err("expected , or }");
                }
            }
            b'[' => {
                self.i += 1;
                let mut a = Vec::new();
                self.ws();
                if self.peek(b']') {
                    self.i += 1;
                    return Ok(Value::Arr(a));
                }
                loop {
                    self.ws();
                    a.push(self.value()?);
                    self.ws();
                    if self.peek(b',') {
                        self.i += 1;
                        continue;
                    }
                    if self.peek(b']') {
                        self.i += 1;
                        return Ok(Value::Arr(a));
                    }
                    return self.err("expected , or ]");
                }
            }
            b'"' => Ok(Value::Str(self.string()?)),
            b't' => self.lit("true", Value::Bool(true)),
            b'f' => self.lit("false", Value::Bool(false)),
            b'n' => self.lit("null", Value::Null),
            _ => self.number(),
        }
    }
    fn peek(&self, c: u8) -> bool {
        self.i < self.b.len() && self.b[self.i] == c
    }
    fn lit(&mut self, w: &str, v: Value) -> Result<Value, String> {
        if self.b[self.i..].starts_with(w.as_bytes()) {
            self.i += w.len();
            Ok(v)
        } else {
            self.err("bad literal")
        }
    }
    fn number(&mut self) -> Result<Value, String> {
        let s = self.i;
        while self.i < self.b.len()
            && matches!(
                self.b[self.i],
                b'-' | b'+' | b'.' | b'e' | b'E' | b'0'..=b'9'
            )
        {
            self.i += 1;
        }
        std::str::from_utf8(&self.b[s..self.i])
            .ok()
            .and_then(|t| t.parse::<f64>().ok())
            .map(Value::Num)
            .ok_or_else(|| format!("bad number at byte {}", s))
    }
    fn hex4(&mut self) -> Result<u32, String> {
        if self.i + 4 > self.b.len() {
            return self.err("bad escape");
        }
        let h = std::str::from_utf8(&self.b[self.i..self.i + 4])
            .map_err(|_| "bad escape".to_string())?;
        self.i += 4;
        u32::from_str_radix(h, 16).map_err(|_| "bad escape".to_string())
    }
    fn string(&mut self) -> Result<String, String> {
        if !self.peek(b'"') {
            return self.err("expected string");
        }
        self.i += 1;
        let mut out = String::new();
        loop {
            if self.i >= self.b.len() {
                return self.err("unterminated string");
            }
            let c = self.b[self.i];
            if c == b'"' {
                self.i += 1;
                return Ok(out);
            }
            if c == b'\\' {
                self.i += 1;
                let e = self.b.get(self.i).copied().unwrap_or(0);
                self.i += 1;
                match e {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
                    b'b' => out.push('\u{8}'),
                    b'f' => out.push('\u{c}'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    b'u' => {
                        let mut cp = self.hex4()?;
                        if (0xD800..0xDC00).contains(&cp) && self.b[self.i..].starts_with(b"\\u") {
                            self.i += 2;
                            let lo = self.hex4()?;
                            cp =
                                0x10000 + ((cp - 0xD800) << 10) + (lo.wrapping_sub(0xDC00) & 0x3FF);
                        }
                        out.push(char::from_u32(cp).unwrap_or('\u{FFFD}'));
                    }
                    _ => return self.err("bad escape"),
                }
                continue;
            }
            // copy one UTF-8 character
            let len = if c < 0x80 {
                1
            } else if c >= 0xF0 {
                4
            } else if c >= 0xE0 {
                3
            } else {
                2
            };
            let end = (self.i + len).min(self.b.len());
            out.push_str(std::str::from_utf8(&self.b[self.i..end]).unwrap_or("\u{FFFD}"));
            self.i = end;
        }
    }
}

#[cfg(test)]
mod t {
    use super::*;
    #[test]
    fn round_trip() {
        let v = parse(r#"{"a":[1,2.5,"x\"y",true,null],"b":{"c":"Tử Mãng Xà","d":-3e2}}"#).unwrap();
        assert_eq!(v.get("a").idx(1).f(0.0), 2.5);
        assert_eq!(v.get("b").get("c").s(), "Tử Mãng Xà");
        assert_eq!(v.get("b").get("d").f(0.0), -300.0);
        assert_eq!(parse(&v.to_string()).unwrap(), v);
    }
}
