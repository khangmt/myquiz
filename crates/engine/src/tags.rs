//! Tag names: the rules shared by the API and quiz files.
//!
//! A tag is a short personal label such as `IT001` or `Chapter 7`. Names
//! compare without regard to case, so `it001` and `IT001` are one tag.

/// Longest tag name, in characters.
pub const TAG_MAX_CHARS: usize = 30;
/// Most tags one person can put on one quiz.
pub const MAX_TAGS_PER_QUIZ: usize = 10;
/// Most distinct tags one person can have.
pub const MAX_TAGS_PER_USER: usize = 200;

/// The tag as stored: trimmed, inner spaces collapsed, a leading `#`
/// dropped. None when nothing is left, it is too long, or it holds a comma
/// (the list filter separates tags with commas) or a control character.
pub fn clean_tag(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let raw = raw.strip_prefix('#').unwrap_or(raw);
    let name = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let ok = !name.is_empty()
        && name.chars().count() <= TAG_MAX_CHARS
        && !name.chars().any(|c| c == ',' || c.is_control());
    ok.then_some(name)
}

/// Cleans a list of names and drops repeats (case aside), keeping the first
/// spelling and the order. Err with the first name that is not a tag.
pub fn clean_tags<'a, I>(raw: I) -> Result<Vec<String>, String>
where
    I: IntoIterator<Item = &'a String>,
{
    let mut out: Vec<String> = Vec::new();
    for r in raw {
        if r.trim().is_empty() {
            continue;
        }
        let Some(t) = clean_tag(r) else {
            return Err(r.trim().to_string());
        };
        if !out.iter().any(|o| o.to_lowercase() == t.to_lowercase()) {
            out.push(t);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_cleaned_or_refused() {
        assert_eq!(clean_tag("  #Chapter   7 ").as_deref(), Some("Chapter 7"));
        assert_eq!(clean_tag("Mảng & chuỗi").as_deref(), Some("Mảng & chuỗi"));
        assert_eq!(clean_tag(&"x".repeat(30)).map(|s| s.len()), Some(30));
        for bad in ["", "   ", "#", "a,b", "a\u{7}b", &"x".repeat(31)] {
            assert_eq!(clean_tag(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn repeats_differing_in_case_collapse() {
        let raw: Vec<String> = ["IT001", "it001", " ", "Midterm"].map(String::from).into();
        assert_eq!(clean_tags(&raw).unwrap(), vec!["IT001", "Midterm"]);
        let bad: Vec<String> = vec!["ok".into(), "a,b".into()];
        assert_eq!(clean_tags(&bad).unwrap_err(), "a,b");
    }
}
