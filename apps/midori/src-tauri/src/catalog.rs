use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::OnceLock;

use serde::Serialize;

use crate::diet::Diet;

const NUTRIENTS: &str = include_str!("../data/nutrients.csv");
const FOODS: &str = include_str!("../data/foods.csv");
const ALIASES: &str = include_str!("../data/aliases.csv");
const PORTIONS: &str = include_str!("../data/portions.csv");
const DIETS: &str = include_str!("../data/diets.csv");
const SUGGESTIONS: &str = include_str!("../data/suggestions.csv");

#[derive(Debug, Serialize)]
pub struct Nutrient {
    pub key: &'static str,
    pub group: &'static str,
    pub code: &'static str,
    pub unit: &'static str,
    pub factor: f64,
    pub reference: Option<f64>,
    pub name_en: &'static str,
    pub name_de: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Portion {
    pub mg: i64,
    pub name_de: &'static str,
    pub name_en: &'static str,
}

#[derive(Debug, Serialize)]
pub struct Food {
    pub code: &'static str,
    pub name_de: Cow<'static, str>,
    pub name_en: Cow<'static, str>,
    pub values: Vec<Option<f64>>,
    pub portion: Option<Portion>,
    pub diet: Option<Diet>,
}

impl Food {
    #[cfg(test)]
    pub fn value(&self, key: &str) -> Option<f64> {
        let index = nutrients().iter().position(|n| n.key == key)?;
        self.values[index]
    }
}

struct Name {
    text: String,
    joined: String,
    words: usize,
    raw: bool,
}

struct Catalog {
    foods: Vec<Food>,
    names: Vec<[Name; 2]>,
    codes: HashMap<&'static str, usize>,
}

pub fn nutrients() -> &'static [Nutrient] {
    static LIST: OnceLock<Vec<Nutrient>> = OnceLock::new();
    LIST.get_or_init(|| {
        NUTRIENTS
            .lines()
            .skip(1)
            .map(|line| {
                let cols: Vec<&str> = line.split(';').collect();
                Nutrient {
                    key: cols[0],
                    group: cols[1],
                    code: cols[2],
                    unit: cols[3],
                    factor: cols[4].parse().expect("nutrient factor"),
                    reference: cols[5].parse().ok(),
                    name_en: cols[6],
                    name_de: cols[7],
                }
            })
            .collect()
    })
}

fn portions() -> HashMap<&'static str, Portion> {
    PORTIONS
        .lines()
        .skip(1)
        .map(|line| {
            let cols: Vec<&str> = line.split(';').collect();
            let portion = Portion {
                mg: cols[1].parse().expect("portion weight"),
                name_de: cols[2],
                name_en: cols[3],
            };
            (cols[0], portion)
        })
        .collect()
}

fn diets() -> HashMap<&'static str, Diet> {
    DIETS
        .lines()
        .skip(1)
        .filter_map(|line| line.split_once(';'))
        .filter_map(|(code, diet)| Some((code, Diet::of(diet)?)))
        .collect()
}

fn catalog() -> &'static Catalog {
    static CATALOG: OnceLock<Catalog> = OnceLock::new();
    CATALOG.get_or_init(|| {
        let portions = portions();
        let diets = diets();
        let foods: Vec<Food> = FOODS
            .lines()
            .skip(1)
            .map(|line| {
                let mut cols = fields(line).into_iter();
                let mut next = || cols.next().expect("food column");
                let Cow::Borrowed(code) = next() else {
                    panic!("quoted food code");
                };
                Food {
                    code,
                    name_de: next(),
                    name_en: next(),
                    values: cols.map(|v| v.parse().ok()).collect(),
                    portion: portions.get(code).copied(),
                    diet: diets.get(code).copied(),
                }
            })
            .collect();
        let names = foods
            .iter()
            .map(|f| [name(&f.name_de), name(&f.name_en)])
            .collect();
        let codes = foods.iter().enumerate().map(|(i, f)| (f.code, i)).collect();
        Catalog {
            foods,
            names,
            codes,
        }
    })
}

pub fn food(code: &str) -> Option<&'static Food> {
    let catalog = catalog();
    catalog.codes.get(code).map(|&i| &catalog.foods[i])
}

pub fn suggestions() -> impl Iterator<Item = &'static Food> {
    SUGGESTIONS
        .lines()
        .skip(1)
        .filter_map(|line| line.split_once(';'))
        .filter_map(|(code, _)| food(code))
}

fn fold(text: &str) -> Vec<String> {
    let mut folded = String::with_capacity(text.len());
    for c in text.chars().flat_map(char::to_lowercase) {
        match c {
            'ä' => folded.push_str("ae"),
            'ö' => folded.push_str("oe"),
            'ü' => folded.push_str("ue"),
            'ß' => folded.push_str("ss"),
            'à' | 'á' | 'â' => folded.push('a'),
            'è' | 'é' | 'ê' => folded.push('e'),
            'î' | 'ï' => folded.push('i'),
            'ô' => folded.push('o'),
            'û' => folded.push('u'),
            'ç' => folded.push('c'),
            'ñ' => folded.push('n'),
            '\u{300}'..='\u{36f}' => {}
            c if c.is_alphanumeric() => folded.push(c),
            _ => folded.push(' '),
        }
    }
    folded.split_whitespace().map(String::from).collect()
}

fn name(text: &str) -> Name {
    let words = fold(text);
    Name {
        text: format!(" {} ", words.join(" ")),
        joined: words.concat(),
        words: words.len(),
        raw: words.iter().any(|w| w == "roh" || w == "raw"),
    }
}

pub type Rank = (u8, usize, usize, u8, bool, bool, usize, usize);

pub struct Query {
    joined: String,
    words: Vec<[String; 3]>,
}

impl Query {
    pub fn new(text: &str) -> Option<Query> {
        let folded = fold(text);
        if folded.is_empty() {
            return None;
        }
        Some(Query {
            joined: folded.concat(),
            words: folded
                .into_iter()
                .map(|w| [format!(" {w} "), format!(" {w}"), w])
                .collect(),
        })
    }

    pub fn rank(&self, text: &str) -> Option<Rank> {
        self.score(&name(text), false)
    }

    fn score(&self, name: &Name, dish: bool) -> Option<Rank> {
        let mut score = 0;
        for [exact, prefix, part] in &self.words {
            score += if name.text.contains(exact) {
                0
            } else if name.text.contains(prefix) {
                1
            } else if name.joined.contains(part) {
                2
            } else {
                return None;
            };
        }
        let start = if self.words.iter().any(|w| name.text.starts_with(&w[0])) {
            0
        } else if self.words.iter().any(|w| name.text.starts_with(&w[1])) {
            1
        } else {
            2
        };
        Some((
            if name.joined == self.joined { 0 } else { 2 },
            0,
            score,
            start,
            dish,
            !name.raw,
            name.words,
            name.text.len(),
        ))
    }

    fn aliases(&self) -> impl Iterator<Item = &'static str> + '_ {
        ALIASES
            .lines()
            .skip(1)
            .filter_map(|line| line.split_once(';'))
            .filter(|(word, _)| *word == self.joined)
            .flat_map(|(_, codes)| codes.split(' '))
    }
}

pub fn ranked(query: &Query) -> Vec<(Rank, &'static Food)> {
    let catalog = catalog();
    let pinned: Vec<usize> = query
        .aliases()
        .filter_map(|code| catalog.codes.get(code).copied())
        .collect();
    let mut hits: Vec<(Rank, usize)> = pinned
        .iter()
        .enumerate()
        .map(|(position, &i)| ((1, position, 0, 0, false, false, 0, 0), i))
        .collect();
    hits.extend(
        catalog
            .names
            .iter()
            .enumerate()
            .filter(|(i, _)| !pinned.contains(i))
            .filter_map(|(i, names)| {
                let dish = catalog.foods[i].code.starts_with(['X', 'Y']);
                let ranks = names.each_ref().map(|n| query.score(n, dish));
                let mut best = *ranks.iter().flatten().min()?;
                best.3 = ranks.iter().flatten().next()?.3;
                Some((best, i))
            }),
    );
    hits.sort_unstable();
    hits.into_iter()
        .map(|(rank, i)| (rank, &catalog.foods[i]))
        .collect()
}

fn fields(line: &'static str) -> Vec<Cow<'static, str>> {
    let mut fields = Vec::new();
    let mut rest = line;
    loop {
        let (field, end) = match rest.strip_prefix('"') {
            Some(quoted) => {
                let mut end = 0;
                while let Some(at) = quoted[end..].find('"') {
                    end += at;
                    if !quoted[end + 1..].starts_with('"') {
                        break;
                    }
                    end += 2;
                }
                let field = Cow::Owned(quoted[..end].replace("\"\"", "\""));
                (field, (end + 2).min(rest.len()))
            }
            None => {
                let end = rest.find(';').unwrap_or(rest.len());
                (Cow::Borrowed(&rest[..end]), end)
            }
        };
        fields.push(field);
        match rest[end..].strip_prefix(';') {
            Some(next) => rest = next,
            None => return fields,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::time::{Duration, Instant};

    fn search(query: &str, limit: usize) -> Vec<&'static Food> {
        Query::new(query)
            .map(|q| ranked(&q))
            .unwrap_or_default()
            .into_iter()
            .take(limit)
            .map(|(_, food)| food)
            .collect()
    }

    fn value(code: &str, key: &str) -> Option<f64> {
        food(code).unwrap().value(key)
    }

    fn names(query: &str, limit: usize) -> Vec<&'static str> {
        search(query, limit)
            .iter()
            .map(|f| f.name_de.as_ref())
            .collect()
    }

    #[test]
    fn there_are_7140_foods_with_unique_codes() {
        let codes: HashSet<&str> = FOODS.lines().skip(1).map(|l| &l[..7]).collect();
        assert_eq!(FOODS.lines().count(), 7141);
        assert_eq!(codes.len(), 7140);
        assert!(codes.iter().all(|c| food(c).is_some_and(|f| f.code == *c)));
        assert!(food("nope").is_none());
        assert!(food("").is_none());
    }

    #[test]
    fn every_food_has_a_portion() {
        assert_eq!(PORTIONS.lines().count(), FOODS.lines().count());
        assert!(PORTIONS.lines().all(|l| l.split(';').count() == 4));
        for food in &catalog().foods {
            let portion = food.portion.unwrap_or_else(|| panic!("{}", food.code));
            assert!((60..=500_000).contains(&portion.mg), "{}", food.code);
            assert!(!portion.name_de.is_empty() && !portion.name_en.is_empty());
        }
    }

    #[test]
    fn everyday_portions_are_plausible() {
        for (code, mg, name) in [
            ("F110100", 150_000, "Stück"),
            ("F503100", 120_000, "Stück"),
            ("B101000", 50_000, "Scheibe"),
            ("Q120000", 10_000, "EL"),
            ("E111100", 55_000, "Stück"),
            ("M111200", 200_000, "Glas"),
        ] {
            let food = food(code).unwrap();
            let portion = food.portion.unwrap();
            assert_eq!(
                (portion.mg, portion.name_de),
                (mg, name),
                "{}",
                food.name_de
            );
        }
    }

    #[test]
    fn every_row_has_the_right_number_of_columns() {
        let header = fields(FOODS.lines().next().unwrap());
        let expected: Vec<&str> = ["code", "name_de", "name_en"]
            .into_iter()
            .chain(nutrients().iter().map(|n| n.key))
            .collect();
        assert_eq!(header, expected);
        for line in FOODS.lines() {
            assert_eq!(fields(line).len(), expected.len(), "{line}");
        }
    }

    #[test]
    fn quoted_fields_keep_separators_and_quotes() {
        assert_eq!(
            fields("a;\"b;\"\"c\"\"\";;d \"e\""),
            ["a", "b;\"c\"", "", "d \"e\""]
        );
    }

    #[test]
    fn the_nutrients_are_complete_and_valid() {
        let keys: HashSet<&str> = nutrients().iter().map(|n| n.key).collect();
        assert_eq!(nutrients().len(), 42);
        assert_eq!(keys.len(), 42);
        for n in nutrients() {
            assert!(["energy", "macro", "fat", "vitamin", "mineral", "other"].contains(&n.group));
            assert!(["kcal", "kJ", "g", "mg", "µg"].contains(&n.unit));
            assert!(n.factor > 0.0);
            assert!(!n.code.is_empty() && !n.name_en.is_empty() && !n.name_de.is_empty());
        }
    }

    #[test]
    fn a_missing_value_is_none_and_not_zero() {
        assert_eq!(value("B121000", "iodine"), None);
        assert_eq!(value("B121000", "no_such_nutrient"), None);
    }

    #[test]
    fn a_trace_is_zero() {
        assert_eq!(value("B121000", "cholesterol"), Some(0.0));
    }

    #[test]
    fn b6_is_in_milligrams() {
        let b6 = nutrients().iter().find(|n| n.key == "vitamin_b6").unwrap();
        assert_eq!((b6.unit, b6.factor, b6.reference), ("mg", 0.001, Some(1.4)));
        assert!(value("F110100", "vitamin_b6").is_some_and(|v| v > 0.0 && v < 1.0));
    }

    #[test]
    fn search_finds_german_and_english_names() {
        assert_eq!(names("Apfel", 1), ["Apfel roh"]);
        assert_eq!(names("apple", 1), ["Apfel roh"]);
        assert_eq!(names("APFEL ROH", 1), ["Apfel roh"]);
        assert_eq!(names("roh apfel", 1), ["Apfel roh"]);
        assert!(names("apfel kuchen", 50)
            .iter()
            .all(|n| n.to_lowercase().contains("kuchen")));
        assert!(!names("apfel kuchen", 50).is_empty());
    }

    #[test]
    fn search_ranks_plain_foods_before_compounds_and_dishes() {
        assert!(names("Butter", 2).iter().all(|n| n.starts_with("Butter ")));
        assert!(names("Milch", 4).iter().all(|n| n.starts_with("Milch ")));
        assert_eq!(names("Haferflocken", 1), ["Hafer Flocken"]);
    }

    #[test]
    fn everyday_words_lead_with_the_everyday_food() {
        assert_eq!(names("Ei", 1), ["Hühnerei roh"]);
        assert_eq!(names("Eier", 1), ["Hühnerei roh"]);
        assert_eq!(names("egg", 1), ["Hühnerei roh"]);
        assert!(names("Quark", 3)
            .iter()
            .all(|n| n.starts_with("Speisequark ")));
        assert_eq!(names("Brot", 2), ["Weizenmischbrot", "Vollkornbrot"]);
        assert_eq!(
            names("Nudeln", 2),
            ["Eierteigwaren gekocht", "Teigwaren eifrei, gekocht"]
        );
        assert!(names("Milch", 6)
            .iter()
            .any(|n| n.starts_with("Vollmilch ")));
        assert_eq!(names(" nudel ", 6), names("Nudeln", 6));
    }

    #[test]
    fn aliases_point_to_foods_and_do_not_repeat_them() {
        for line in ALIASES.lines().skip(1) {
            let (word, codes) = line.split_once(';').unwrap();
            assert_eq!(fold(word).concat(), word, "{line}");
            assert!(codes.split(' ').all(|c| food(c).is_some()), "{line}");
            let found = names(word, 100);
            let unique: HashSet<&&str> = found.iter().collect();
            assert_eq!(found.len(), unique.len(), "{line}");
        }
    }

    #[test]
    fn every_food_has_a_diet() {
        assert!(catalog().foods.iter().all(|f| f.diet.is_some()));
        for (code, diet) in [
            ("F110100", Diet::Vegan),
            ("M111300", Diet::Vegetarian),
            ("T410072", Diet::Pescetarian),
            ("U010182", Diet::Omnivore),
        ] {
            assert_eq!(food(code).unwrap().diet, Some(diet), "{code}");
        }
    }

    #[test]
    fn suggestions_are_known_foods_with_a_portion() {
        let mut seen = HashSet::new();
        for line in SUGGESTIONS.lines().skip(1) {
            let (code, name) = line.split_once(';').unwrap();
            let food = food(code).unwrap_or_else(|| panic!("{line}"));
            assert_eq!(food.name_de, name, "{line}");
            assert!(food.portion.is_some(), "{line}");
            assert!(seen.insert(code), "{line}");
        }
        assert_eq!(suggestions().count(), seen.len());
    }

    #[test]
    fn search_tolerates_umlauts() {
        assert!(!names("Müsli", 5).is_empty());
        assert_eq!(names("Muesli", 5), names("Müsli", 5));
        assert!(!names("Weißkraut", 5).is_empty());
        assert_eq!(names("weisskraut", 5), names("Weißkraut", 5));
        assert_eq!(names("GEMÜSE", 5), names("gemuese", 5));
    }

    #[test]
    fn search_handles_empty_and_unknown_input() {
        assert!(search("", 10).is_empty());
        assert!(search("  ;\"% ", 10).is_empty());
        assert!(search("apfel", 0).is_empty());
        assert!(search("xyzzyq", 10).is_empty());
        assert!(search("apfel xyzzyq", 10).is_empty());
        assert!(search(&"apfel ".repeat(1000), 3).len() == 3);
    }

    #[test]
    fn searching_the_whole_list_is_fast() {
        search("a", 1);
        let start = Instant::now();
        for _ in 0..20 {
            assert_eq!(search("a", 20).len(), 20);
        }
        assert!(start.elapsed() < Duration::from_secs(2));
    }
}
