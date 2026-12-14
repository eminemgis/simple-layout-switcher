use crate::system_layout::{self, InputLang};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Direction {
    RuToEn,
    EnToRu,
}

/// Direction-aware EN↔RU maps (so `"` can mean `@` in Ru→En and `Э` in En→Ru).
#[derive(Clone)]
pub struct LayoutPair {
    pub id: &'static str,
    pub label: &'static str,
    ru_to_en: HashMap<char, char>,
    en_to_ru: HashMap<char, char>,
}

impl LayoutPair {
    /// `pairs` are (english_char, russian_char) for the same physical key.
    fn from_pairs(id: &'static str, label: &'static str, pairs: &[(char, char)]) -> Self {
        let mut ru_to_en = HashMap::new();
        let mut en_to_ru = HashMap::new();
        for &(en, ru) in pairs {
            en_to_ru.insert(en, ru);
            ru_to_en.insert(ru, en);
        }
        Self {
            id,
            label,
            ru_to_en,
            en_to_ru,
        }
    }

    fn detect_direction(&self, text: &str) -> Direction {
        let mut cyrillic = 0usize;
        let mut latin = 0usize;
        let mut ru_hint = 0usize;
        let mut en_hint = 0usize;

        for c in text.chars() {
            if c.is_ascii_alphabetic() {
                latin += 1;
            } else if ('\u{0400}'..='\u{04FF}').contains(&c) {
                cyrillic += 1;
            } else if c == '№' {
                ru_hint += 1;
            } else if matches!(c, '@' | '#' | '$' | '^' | '&') {
                en_hint += 1;
            }
        }

        // Clear letter script wins (so ghbdtn / привет stay correct).
        if cyrillic != latin && (cyrillic > 0 || latin > 0) {
            return if cyrillic > latin {
                Direction::RuToEn
            } else {
                Direction::EnToRu
            };
        }

        // Distinctive punctuation (@, №, …) when there are no letters.
        if ru_hint != en_hint {
            return if ru_hint > en_hint {
                Direction::RuToEn
            } else {
                Direction::EnToRu
            };
        }

        // Punctuation-only (e.g. `"` from RU Shift+2): use active OS layout.
        if let Some(lang) = system_layout::current_lang() {
            return match lang {
                InputLang::Russian => Direction::RuToEn,
                InputLang::English => Direction::EnToRu,
            };
        }

        // Quote-only fallback: RU Shift+2 typo → @
        if text.chars().any(|c| c == '"') && !text.contains('@') {
            return Direction::RuToEn;
        }

        Direction::EnToRu
    }

    pub fn convert(&self, text: &str) -> String {
        // Surgical: RU Shift+2 (`"`) as `@` inside a Latin token (user"domain.com).
        // Full Ru→En would also turn `.` into `/`.
        if looks_like_ru_at_typo(text) {
            return text
                .chars()
                .map(|c| if c == '"' { '@' } else { c })
                .collect();
        }

        let direction = self.detect_direction(text);
        let map = match direction {
            Direction::RuToEn => &self.ru_to_en,
            Direction::EnToRu => &self.en_to_ru,
        };
        text.chars()
            .map(|c| map.get(&c).copied().unwrap_or(c))
            .collect()
    }
}

/// Lone/only quotes, or `"` between word-like chars (email typo from RU Shift+2).
fn looks_like_ru_at_typo(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    if chars.is_empty() {
        return false;
    }

    if chars.iter().all(|&c| c == '"') {
        return true;
    }

    let wordish = |c: char| c.is_alphanumeric() || matches!(c, '.' | '_' | '-' | '+');

    for (i, &c) in chars.iter().enumerate() {
        if c != '"' {
            continue;
        }
        let before = i.checked_sub(1).map(|j| chars[j]);
        let after = chars.get(i + 1).copied();

        if let (Some(b), Some(a)) = (before, after) {
            if wordish(b) && wordish(a) {
                return true;
            }
        }
    }
    false
}

fn en_ru_pairs() -> Vec<(char, char)> {
    let mut pairs = Vec::new();

    pairs.extend([('`', 'ё'), ('~', 'Ё')]);

    // Number-row Shift: Digit2 is EN `@` ↔ RU `"`
    let en_num = "!@#$%^&*()";
    let ru_num = "!\"№;%:?*()";
    for (en, ru) in en_num.chars().zip(ru_num.chars()) {
        if en != ru {
            pairs.push((en, ru));
        }
    }

    let en_lower = "qwertyuiop[]asdfghjkl;'zxcvbnm,./";
    let ru_lower = "йцукенгшщзхъфывапролджэячсмитьбю.";
    pairs.extend(en_lower.chars().zip(ru_lower.chars()));

    // Quote key: EN `"` ↔ RU `Э`
    let en_upper = "QWERTYUIOP{}ASDFGHJKL:\"ZXCVBNM<>?";
    let ru_upper = "ЙЦУКЕНГШЩЗХЪФЫВАПРОЛДЖЭЯЧСМИТЬБЮ,";
    pairs.extend(en_upper.chars().zip(ru_upper.chars()));

    pairs
}

pub fn en_ru() -> LayoutPair {
    LayoutPair::from_pairs("en-ru", "English ↔ Russian", &en_ru_pairs())
}

pub fn available_pairs() -> Vec<LayoutPair> {
    vec![en_ru()]
}

pub fn pair_by_id(id: &str) -> Option<LayoutPair> {
    available_pairs().into_iter().find(|p| p.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_word_both_ways() {
        let pair = en_ru();
        assert_eq!(pair.convert("ghbdtn"), "привет");
        assert_eq!(pair.convert("привет"), "ghbdtn");
        assert_eq!(pair.convert("Ghbdtn"), "Привет");
    }

    #[test]
    fn quote_from_ru_shift2_becomes_at() {
        let pair = en_ru();
        assert_eq!(pair.convert("\""), "@");
        assert_eq!(pair.convert("\"\"\"\""), "@@@@");
        assert_eq!(pair.convert("user\"domain.com"), "user@domain.com");
    }

    #[test]
    fn at_becomes_ru_quote() {
        let pair = en_ru();
        assert_eq!(pair.convert("@"), "\"");
    }

    #[test]
    fn ru_e_letter_becomes_en_quotes() {
        let pair = en_ru();
        assert_eq!(pair.convert("Э"), "\"");
        assert_eq!(pair.convert("э"), "'");
    }

    #[test]
    fn number_row_symbols() {
        let pair = en_ru();
        assert_eq!(pair.convert("№"), "#");
        assert_eq!(pair.convert("#"), "№");
    }

    #[test]
    fn leaves_digits() {
        let pair = en_ru();
        assert_eq!(pair.convert("hi 123"), "рш 123");
    }

    #[test]
    fn english_space_quoted_speech_keeps_quote_path() {
        let pair = en_ru();
        let out = pair.convert("say \"x\"");
        assert!(!out.contains('@'), "got {out:?}");
    }
}
