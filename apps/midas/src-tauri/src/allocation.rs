use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::OnceLock;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::assets::portfolio;
use crate::error::{msg, AppResult};
use crate::i18n::tr;
use mid_core::i18n::is_de;

const GICS: &str = include_str!("../data/gics.json");
const REGIONS: &str = include_str!("../data/regions.json");
pub const FULL: i64 = 10_000;
pub const OTHER: &str = "other";
pub const CUSTOM: &str = "custom";

const PALETTE: [&str; 11] = [
    "#4f7a8a", "#c27c3a", "#3f8a6e", "#b5566a", "#5d6b99", "#a3842c", "#8c5a8f", "#c25b4a",
    "#6b7f3a", "#8a6a4f", "#9a5f7a",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Taxonomy {
    Sectors,
    Regions,
    Risk,
}

impl Taxonomy {
    pub const ALL: [Taxonomy; 3] = [Taxonomy::Sectors, Taxonomy::Regions, Taxonomy::Risk];

    pub fn key(self) -> &'static str {
        match self {
            Taxonomy::Sectors => "sectors",
            Taxonomy::Regions => "regions",
            Taxonomy::Risk => "risk",
        }
    }

    pub fn parse(key: &str) -> AppResult<Self> {
        Self::ALL
            .into_iter()
            .find(|t| t.key() == key)
            .ok_or_else(|| {
                msg(tr!(
                    "Unknown classification {key}, use sectors, regions or risk",
                    "Unbekannte Einteilung {key}, möglich sind sectors, regions oder risk"
                ))
            })
    }

    fn single(self) -> bool {
        self == Taxonomy::Risk
    }

    pub fn categories(self) -> &'static Tree {
        static TREES: OnceLock<[Tree; 3]> = OnceLock::new();
        let trees = TREES.get_or_init(|| {
            [
                Tree::parse(GICS),
                Tree::parse(REGIONS),
                Tree::new(RISK.iter().map(|(k, p, en, de, c)| Node {
                    key: k.to_string(),
                    parent: p.map(str::to_string),
                    en: en.to_string(),
                    de: de.to_string(),
                    color: c.to_string(),
                })),
            ]
        });
        &trees[self as usize]
    }
}

type RiskRow = (
    &'static str,
    Option<&'static str>,
    &'static str,
    &'static str,
    &'static str,
);

const RISK: &[RiskRow] = &[
    ("low", None, "Low", "Niedrig", "#3f8a6e"),
    (
        "1",
        Some("low"),
        "Risk class 1",
        "Risikoklasse 1",
        "#3f8a6e",
    ),
    (
        "2",
        Some("low"),
        "Risk class 2",
        "Risikoklasse 2",
        "#6b7f3a",
    ),
    ("medium", None, "Medium", "Mittel", "#a3842c"),
    (
        "3",
        Some("medium"),
        "Risk class 3",
        "Risikoklasse 3",
        "#8f8a3a",
    ),
    (
        "4",
        Some("medium"),
        "Risk class 4",
        "Risikoklasse 4",
        "#a3842c",
    ),
    (
        "5",
        Some("medium"),
        "Risk class 5",
        "Risikoklasse 5",
        "#c27c3a",
    ),
    ("high", None, "High", "Hoch", "#c25b4a"),
    (
        "6",
        Some("high"),
        "Risk class 6",
        "Risikoklasse 6",
        "#b8663f",
    ),
    (
        "7",
        Some("high"),
        "Risk class 7",
        "Risikoklasse 7",
        "#c25b4a",
    ),
];

#[derive(Debug, Deserialize)]
struct Node {
    key: String,
    parent: Option<String>,
    en: String,
    de: String,
    color: String,
}

pub struct Tree {
    nodes: Vec<Node>,
    index: HashMap<String, usize>,
}

impl Tree {
    fn parse(text: &str) -> Self {
        let rows: Vec<(String, Option<String>, String, String, String)> =
            serde_json::from_str(text).expect("valid classification data");
        Self::new(rows.into_iter().map(|(key, parent, en, de, color)| Node {
            key,
            parent,
            en,
            de,
            color,
        }))
    }

    fn new(nodes: impl Iterator<Item = Node>) -> Self {
        let nodes: Vec<Node> = nodes.collect();
        let index = nodes
            .iter()
            .enumerate()
            .map(|(i, n)| (n.key.clone(), i))
            .collect();
        Self { nodes, index }
    }

    fn get(&self, key: &str) -> Option<&Node> {
        self.index.get(key).map(|i| &self.nodes[*i])
    }

    pub fn contains(&self, key: &str) -> bool {
        self.index.contains_key(key)
    }

    pub fn name(&self, key: &str) -> String {
        self.get(key)
            .map(|n| if is_de() { n.de.clone() } else { n.en.clone() })
            .unwrap_or_else(|| key.to_string())
    }

    fn color(&self, key: &str) -> Option<String> {
        self.get(key).map(|n| n.color.clone())
    }

    pub fn parent(&self, key: &str) -> Option<&str> {
        self.get(key)?.parent.as_deref()
    }

    pub fn depth(&self, key: &str) -> usize {
        let mut depth = 0;
        let mut cur = key;
        while let Some(p) = self.parent(cur) {
            depth += 1;
            cur = p;
        }
        depth
    }

    pub fn root(&self, key: &str) -> String {
        let mut cur = key;
        while let Some(p) = self.parent(cur) {
            cur = p;
        }
        cur.to_string()
    }

    pub fn lineage<'a>(&'a self, key: &'a str) -> impl Iterator<Item = &'a str> {
        std::iter::successors(Some(key), move |k| self.parent(k))
    }
}

#[derive(Debug, Serialize)]
pub struct Category {
    pub key: String,
    pub parent: Option<String>,
    pub name: String,
    pub color: String,
    pub depth: usize,
}

pub async fn taxonomy(taxonomy: String) -> AppResult<Vec<Category>> {
    let tree = Taxonomy::parse(&taxonomy)?.categories();
    Ok(tree
        .nodes
        .iter()
        .map(|n| Category {
            key: n.key.clone(),
            parent: n.parent.clone(),
            name: tree.name(&n.key),
            color: n.color.clone(),
            depth: tree.depth(&n.key),
        })
        .collect())
}

#[derive(Debug, Clone, Serialize, Deserialize, schemars::JsonSchema, PartialEq)]
pub struct Share {
    pub category: String,
    pub weight_bp: i64,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Classification {
    pub security_id: String,
    pub taxonomy: String,
    pub category: String,
    pub weight_bp: i64,
    pub source: String,
}

pub fn list_classifications(
    conn: &Connection,
    security_id: Option<String>,
) -> AppResult<Vec<Classification>> {
    let mut stmt = conn.prepare(
        "SELECT security_id, taxonomy, category, weight_bp, source FROM security_classes
         WHERE ?1 IS NULL OR security_id = ?1 ORDER BY security_id, taxonomy, weight_bp DESC, category",
    )?;
    let rows = stmt.query_map(params![security_id], |r| {
        Ok(Classification {
            security_id: r.get(0)?,
            taxonomy: r.get(1)?,
            category: r.get(2)?,
            weight_bp: r.get(3)?,
            source: r.get(4)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn check_shares(taxonomy: Taxonomy, shares: &[Share]) -> AppResult<()> {
    let tree = taxonomy.categories();
    let mut seen = HashSet::new();
    for s in shares {
        if !tree.contains(&s.category) {
            return Err(msg(tr!(
                "Unknown category {}",
                "Unbekannte Kategorie {}",
                s.category
            )));
        }
        if !seen.insert(s.category.as_str()) {
            return Err(msg(tr!(
                "{} is listed twice",
                "{} steht doppelt in der Liste",
                tree.name(&s.category)
            )));
        }
        if s.weight_bp <= 0 || s.weight_bp > FULL {
            return Err(msg(tr!(
                "Shares must be between 0.01 % and 100 %",
                "Anteile müssen zwischen 0,01 % und 100 % liegen"
            )));
        }
    }
    if shares.iter().map(|s| s.weight_bp).sum::<i64>() > FULL {
        return Err(msg(tr!(
            "The shares add up to more than 100 %",
            "Die Anteile ergeben zusammen mehr als 100 %"
        )));
    }
    if taxonomy.single() {
        if shares.len() > 1 {
            return Err(msg(tr!(
                "A security has one risk class",
                "Ein Wertpapier hat genau eine Risikoklasse"
            )));
        }
        if shares.iter().any(|s| tree.depth(&s.category) != 1) {
            return Err(msg(tr!(
                "Pick a risk class from 1 to 7",
                "Eine Risikoklasse von 1 bis 7 wählen"
            )));
        }
    }
    Ok(())
}

pub fn store_classification(
    conn: &Connection,
    security_id: &str,
    taxonomy: Taxonomy,
    shares: &[Share],
    source: &str,
) -> AppResult<()> {
    check_shares(taxonomy, shares)?;
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "DELETE FROM security_classes WHERE security_id = ?1 AND taxonomy = ?2",
        params![security_id, taxonomy.key()],
    )?;
    for s in shares {
        tx.execute(
            "INSERT INTO security_classes (security_id, taxonomy, category, weight_bp, source) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![security_id, taxonomy.key(), s.category, s.weight_bp, source],
        )?;
    }
    tx.commit()?;
    Ok(())
}

pub fn set_classification(
    conn: &Connection,
    security_id: String,
    taxonomy: String,
    shares: Vec<Share>,
) -> AppResult<()> {
    let taxonomy = Taxonomy::parse(&taxonomy)?;
    let shares: Vec<Share> = shares
        .into_iter()
        .map(|s| Share {
            weight_bp: if taxonomy.single() { FULL } else { s.weight_bp },
            ..s
        })
        .collect();
    store_classification(conn, &security_id, taxonomy, &shares, "manual")
}

fn fitted(taxonomy: Taxonomy, shares: &[Share]) -> Vec<Share> {
    if taxonomy.single() {
        return shares
            .iter()
            .max_by_key(|s| s.weight_bp)
            .map(|s| Share {
                category: s.category.clone(),
                weight_bp: FULL,
            })
            .into_iter()
            .collect();
    }
    let total: i64 = shares.iter().map(|s| s.weight_bp).sum();
    if total <= FULL {
        return shares.to_vec();
    }
    let parts = split(
        FULL,
        &shares
            .iter()
            .map(|s| s.weight_bp as f64)
            .collect::<Vec<_>>(),
    );
    shares
        .iter()
        .zip(parts)
        .filter(|(_, w)| *w > 0)
        .map(|(s, w)| Share {
            category: s.category.clone(),
            weight_bp: w,
        })
        .collect()
}

pub fn merge_synced(
    conn: &Connection,
    security_id: &str,
    taxonomy: Taxonomy,
    shares: &[Share],
    source: &str,
) -> AppResult<bool> {
    let manual: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM security_classes WHERE security_id = ?1 AND taxonomy = ?2 AND source = 'manual')",
        params![security_id, taxonomy.key()],
        |r| r.get(0),
    )?;
    let shares = fitted(taxonomy, shares);
    if manual || check_shares(taxonomy, &shares).is_err() {
        return Ok(false);
    }
    store_classification(conn, security_id, taxonomy, &shares, source)?;
    Ok(true)
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Target {
    pub category: String,
    pub target_bp: i64,
}

fn load_targets(conn: &Connection, taxonomy: Taxonomy) -> AppResult<Vec<Target>> {
    let mut stmt = conn.prepare(
        "SELECT category, target_bp FROM allocation_targets WHERE taxonomy = ?1 ORDER BY target_bp DESC, category",
    )?;
    let rows = stmt.query_map(params![taxonomy.key()], |r| {
        Ok(Target {
            category: r.get(0)?,
            target_bp: r.get(1)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn check_total(targets: &[Share]) -> AppResult<()> {
    if targets.iter().any(|t| !(0..=FULL).contains(&t.weight_bp)) {
        return Err(msg(tr!(
            "Targets must be between 0 % and 100 %",
            "Ziele müssen zwischen 0 % und 100 % liegen"
        )));
    }
    if !targets.is_empty() && targets.iter().map(|t| t.weight_bp).sum::<i64>() != FULL {
        return Err(msg(tr!(
            "The targets must add up to 100 %",
            "Die Ziele müssen zusammen 100 % ergeben"
        )));
    }
    Ok(())
}

fn security_names(conn: &Connection) -> AppResult<HashMap<String, String>> {
    let mut stmt = conn.prepare("SELECT id, name FROM securities")?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn set_custom_targets(conn: &Connection, targets: Vec<Share>) -> AppResult<()> {
    let names = security_names(conn)?;
    let mut keys = HashSet::new();
    for t in &targets {
        let name = if t.category == OTHER {
            tr!("Others", "Andere")
        } else if let Some(name) = names.get(&t.category) {
            name.clone()
        } else {
            return Err(msg(tr!(
                "Unknown security {}",
                "Unbekanntes Wertpapier {}",
                t.category
            )));
        };
        if !keys.insert(t.category.as_str()) {
            return Err(msg(tr!(
                "{} is listed twice",
                "{} steht doppelt in der Liste",
                name
            )));
        }
    }
    check_total(&targets)?;
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM custom_targets", [])?;
    for t in &targets {
        tx.execute(
            "INSERT INTO custom_targets (security_id, target_bp) VALUES (?1, ?2)",
            params![t.category, t.weight_bp],
        )?;
    }
    tx.commit()?;
    Ok(())
}

fn load_custom(conn: &Connection) -> AppResult<Vec<Target>> {
    let mut stmt = conn.prepare(
        "SELECT security_id, target_bp FROM custom_targets ORDER BY target_bp DESC, security_id",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Target {
            category: r.get(0)?,
            target_bp: r.get(1)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn set_targets(conn: &Connection, taxonomy: String, targets: Vec<Share>) -> AppResult<()> {
    if taxonomy == CUSTOM {
        return set_custom_targets(conn, targets);
    }
    let taxonomy = Taxonomy::parse(&taxonomy)?;
    let tree = taxonomy.categories();
    let mut keys = HashSet::new();
    for t in &targets {
        if t.category != OTHER && !tree.contains(&t.category) {
            return Err(msg(tr!(
                "Unknown category {}",
                "Unbekannte Kategorie {}",
                t.category
            )));
        }
        if !keys.insert(t.category.as_str()) {
            return Err(msg(tr!(
                "{} is listed twice",
                "{} steht doppelt in der Liste",
                bucket_name(tree, &t.category, true)
            )));
        }
    }
    for t in targets.iter().filter(|t| t.category != OTHER) {
        if let Some(ancestor) = tree.lineage(&t.category).skip(1).find(|k| keys.contains(k)) {
            return Err(msg(tr!(
                "{} already lies in {}",
                "{} liegt schon in {}",
                tree.name(&t.category),
                tree.name(ancestor)
            )));
        }
    }
    check_total(&targets)?;
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "DELETE FROM allocation_targets WHERE taxonomy = ?1",
        params![taxonomy.key()],
    )?;
    for t in &targets {
        tx.execute(
            "INSERT INTO allocation_targets (taxonomy, category, target_bp) VALUES (?1, ?2, ?3)",
            params![taxonomy.key(), t.category, t.weight_bp],
        )?;
    }
    tx.commit()?;
    Ok(())
}

#[derive(Debug, Clone, PartialEq)]
pub struct Exposure {
    pub security_id: String,
    pub name: String,
    pub value_cents: i64,
    pub shares: Vec<Share>,
}

fn held(conn: &Connection) -> AppResult<BTreeMap<String, (String, i64)>> {
    let mut held: BTreeMap<String, (String, i64)> = BTreeMap::new();
    for h in portfolio(conn)?.open {
        let e = held.entry(h.security_id).or_insert((h.name, 0));
        e.1 += h.value_cents;
    }
    Ok(held)
}

pub fn exposures(conn: &Connection, taxonomy: Taxonomy) -> AppResult<Vec<Exposure>> {
    let held = held(conn)?;
    let mut shares: HashMap<String, Vec<Share>> = HashMap::new();
    for c in list_classifications(conn, None)?
        .into_iter()
        .filter(|c| c.taxonomy == taxonomy.key())
    {
        shares.entry(c.security_id).or_default().push(Share {
            category: c.category,
            weight_bp: c.weight_bp,
        });
    }
    Ok(held
        .into_iter()
        .filter(|(_, (_, v))| *v > 0)
        .map(|(id, (name, value_cents))| Exposure {
            shares: shares.remove(&id).unwrap_or_default(),
            security_id: id,
            name,
            value_cents,
        })
        .collect())
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Holder {
    pub security_id: String,
    pub name: String,
    pub value_cents: i64,
    pub share_pct: f64,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Bucket {
    pub key: String,
    pub name: String,
    pub color: Option<String>,
    pub value_cents: i64,
    pub actual_pct: f64,
    pub target_pct: Option<f64>,
    pub rebalance_cents: i64,
    pub buy_cents: i64,
    pub holders: Vec<Holder>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Allocation {
    pub taxonomy: String,
    pub value_cents: i64,
    pub classified_cents: i64,
    pub unassigned_cents: i64,
    pub contribution_cents: i64,
    pub has_targets: bool,
    pub buckets: Vec<Bucket>,
    pub targets: Vec<Target>,
}

fn bucket_name(tree: &Tree, key: &str, targeted: bool) -> String {
    match (key == OTHER, targeted) {
        (true, true) => tr!("Others", "Andere"),
        (true, false) => tr!("Without target", "Ohne Ziel"),
        _ => tree.name(key),
    }
}

fn bucket_of(tree: &Tree, category: &str, targets: &HashSet<&str>) -> String {
    if targets.is_empty() {
        return tree.root(category);
    }
    tree.lineage(category)
        .find(|k| targets.contains(k))
        .unwrap_or(OTHER)
        .to_string()
}

fn split(total: i64, weights: &[f64]) -> Vec<i64> {
    let sum: f64 = weights.iter().sum();
    if total <= 0 || sum <= 0.0 {
        return vec![0; weights.len()];
    }
    let exact: Vec<f64> = weights.iter().map(|w| total as f64 * w / sum).collect();
    let mut out: Vec<i64> = exact.iter().map(|x| x.floor() as i64).collect();
    let mut rest = total - out.iter().sum::<i64>();
    let mut order: Vec<usize> = (0..weights.len()).collect();
    order.sort_by(|a, b| {
        (exact[*b] - out[*b] as f64)
            .partial_cmp(&(exact[*a] - out[*a] as f64))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    for i in order {
        if rest <= 0 {
            break;
        }
        out[i] += 1;
        rest -= 1;
    }
    out
}

pub fn buy_only(values: &[i64], targets: &[i64], contribution: i64) -> Vec<i64> {
    let total: i64 = values.iter().sum::<i64>() + contribution;
    let needs: Vec<f64> = values
        .iter()
        .zip(targets)
        .map(|(v, t)| (total as f64 * *t as f64 / FULL as f64 - *v as f64).max(0.0))
        .collect();
    let need: f64 = needs.iter().sum();
    if need >= contribution as f64 {
        return split(contribution, &needs);
    }
    let base: Vec<i64> = needs.iter().map(|n| n.floor() as i64).collect();
    let left = contribution - base.iter().sum::<i64>();
    let extra = split(left, &targets.iter().map(|t| *t as f64).collect::<Vec<_>>());
    base.iter().zip(extra).map(|(a, b)| a + b).collect()
}

pub fn compute(
    taxonomy: Taxonomy,
    exposures: &[Exposure],
    targets: &[Target],
    contribution_cents: i64,
) -> Allocation {
    let tree = taxonomy.categories();
    let keys: HashSet<&str> = targets.iter().map(|t| t.category.as_str()).collect();
    let mut values: BTreeMap<String, i64> = BTreeMap::new();
    let mut holders: HashMap<String, BTreeMap<String, (String, i64)>> = HashMap::new();
    let total: i64 = exposures.iter().map(|e| e.value_cents).sum();
    let mut classified = 0;
    for e in exposures {
        let parts = split(
            e.value_cents * e.shares.iter().map(|s| s.weight_bp).sum::<i64>().min(FULL) / FULL,
            &e.shares
                .iter()
                .map(|s| s.weight_bp as f64)
                .collect::<Vec<_>>(),
        );
        for (s, part) in e.shares.iter().zip(parts) {
            let key = bucket_of(tree, &s.category, &keys);
            *values.entry(key.clone()).or_default() += part;
            let h = holders
                .entry(key)
                .or_default()
                .entry(e.security_id.clone())
                .or_insert((e.name.clone(), 0));
            h.1 += part;
            classified += part;
        }
    }
    for t in targets {
        values.entry(t.category.clone()).or_default();
    }
    let mut rows: Vec<(String, i64, Option<i64>)> = values
        .into_iter()
        .map(|(k, v)| {
            let target = targets
                .iter()
                .find(|t| t.category == k)
                .map(|t| t.target_bp);
            (k, v, target)
        })
        .collect();
    rows.sort_by(|a, b| {
        (a.0 == OTHER)
            .cmp(&(b.0 == OTHER))
            .then(b.2.unwrap_or(0).cmp(&a.2.unwrap_or(0)))
            .then(b.1.cmp(&a.1))
            .then(a.0.cmp(&b.0))
    });
    let has_targets = !targets.is_empty();
    let target_bp: Vec<i64> = rows.iter().map(|r| r.2.unwrap_or(0)).collect();
    let current: Vec<i64> = rows.iter().map(|r| r.1).collect();
    let rebalance: Vec<i64> = if has_targets {
        let wanted = split(
            classified,
            &target_bp.iter().map(|t| *t as f64).collect::<Vec<_>>(),
        );
        wanted.iter().zip(&current).map(|(w, v)| w - v).collect()
    } else {
        vec![0; rows.len()]
    };
    let buy: Vec<i64> = if has_targets {
        buy_only(&current, &target_bp, contribution_cents.max(0))
    } else {
        vec![0; rows.len()]
    };
    let buckets = rows
        .into_iter()
        .enumerate()
        .map(|(i, (key, value, target))| {
            let mut list: Vec<Holder> = holders
                .remove(&key)
                .unwrap_or_default()
                .into_iter()
                .map(|(security_id, (name, v))| Holder {
                    security_id,
                    name,
                    value_cents: v,
                    share_pct: if value > 0 {
                        v as f64 / value as f64 * 100.0
                    } else {
                        0.0
                    },
                })
                .collect();
            list.sort_by_key(|h| std::cmp::Reverse(h.value_cents));
            Bucket {
                name: bucket_name(tree, &key, target.is_some()),
                color: tree.color(&key),
                actual_pct: if classified > 0 {
                    value as f64 / classified as f64 * 100.0
                } else {
                    0.0
                },
                target_pct: target.map(|t| t as f64 / 100.0),
                rebalance_cents: rebalance[i],
                buy_cents: buy[i],
                value_cents: value,
                holders: list,
                key,
            }
        })
        .collect();
    Allocation {
        taxonomy: taxonomy.key().into(),
        value_cents: total,
        classified_cents: classified,
        unassigned_cents: total - classified,
        contribution_cents: contribution_cents.max(0),
        has_targets,
        buckets,
        targets: targets.to_vec(),
    }
}

fn untargeted(held: &BTreeMap<String, (String, i64)>, targets: &[Target]) -> Vec<Holder> {
    let mut list: Vec<Holder> = held
        .iter()
        .filter(|(id, h)| h.1 > 0 && !targets.iter().any(|t| &t.category == *id))
        .map(|(id, (name, v))| Holder {
            security_id: id.clone(),
            name: name.clone(),
            value_cents: *v,
            share_pct: 0.0,
        })
        .collect();
    list.sort_by_key(|h| std::cmp::Reverse(h.value_cents));
    let rest: i64 = list.iter().map(|h| h.value_cents).sum();
    for h in &mut list {
        h.share_pct = h.value_cents as f64 / rest as f64 * 100.0;
    }
    list
}

pub fn compute_custom(
    held: &BTreeMap<String, (String, i64)>,
    names: &HashMap<String, String>,
    targets: &[Target],
    contribution_cents: i64,
) -> Allocation {
    let mut targets = targets.to_vec();
    targets.sort_by_key(|t| t.category == OTHER);
    let total: i64 = held.values().map(|h| h.1).sum();
    let mut others = untargeted(held, &targets);
    let rest: i64 = others.iter().map(|h| h.value_cents).sum();
    let current: Vec<i64> = targets
        .iter()
        .map(|t| {
            if t.category == OTHER {
                rest
            } else {
                held.get(&t.category).map_or(0, |h| h.1)
            }
        })
        .collect();
    let picked: i64 = current.iter().sum();
    let bp = split(
        FULL,
        &targets
            .iter()
            .map(|t| t.target_bp as f64)
            .collect::<Vec<_>>(),
    );
    let wanted = split(picked, &bp.iter().map(|t| *t as f64).collect::<Vec<_>>());
    let contribution = contribution_cents.max(0);
    let buy = buy_only(&current, &bp, contribution);
    let buckets = targets
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let other = t.category == OTHER;
            Bucket {
                key: t.category.clone(),
                name: if other {
                    tr!("Others", "Andere")
                } else {
                    names
                        .get(&t.category)
                        .cloned()
                        .unwrap_or_else(|| t.category.clone())
                },
                color: (!other).then(|| PALETTE[i % PALETTE.len()].to_string()),
                value_cents: current[i],
                actual_pct: if picked > 0 {
                    current[i] as f64 / picked as f64 * 100.0
                } else {
                    0.0
                },
                target_pct: Some(bp[i] as f64 / 100.0),
                rebalance_cents: wanted[i] - current[i],
                buy_cents: buy[i],
                holders: if other {
                    std::mem::take(&mut others)
                } else {
                    Vec::new()
                },
            }
        })
        .collect();
    Allocation {
        taxonomy: CUSTOM.into(),
        value_cents: total,
        classified_cents: picked,
        unassigned_cents: total - picked,
        contribution_cents: contribution,
        has_targets: !targets.is_empty(),
        buckets,
        targets,
    }
}

pub fn allocation(
    conn: &Connection,
    taxonomy: String,
    contribution_cents: i64,
) -> AppResult<Allocation> {
    if !(0..=100_000_000_000).contains(&contribution_cents) {
        return Err(msg(tr!(
            "The amount to invest must be between 0 and 1 billion",
            "Der Sparbetrag muss zwischen 0 und 1 Milliarde liegen"
        )));
    }
    if taxonomy == CUSTOM {
        return Ok(compute_custom(
            &held(conn)?,
            &security_names(conn)?,
            &load_custom(conn)?,
            contribution_cents,
        ));
    }
    let taxonomy = Taxonomy::parse(&taxonomy)?;
    Ok(compute(
        taxonomy,
        &exposures(conn, taxonomy)?,
        &load_targets(conn, taxonomy)?,
        contribution_cents,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assets::tests::{depot, trade};
    use crate::assets::{save_price, save_security, save_trade, SecurityInput};
    use crate::db::open_in_memory;

    fn share(category: &str, weight_bp: i64) -> Share {
        Share {
            category: category.into(),
            weight_bp,
        }
    }

    fn exposure(id: &str, value_cents: i64, shares: Vec<Share>) -> Exposure {
        Exposure {
            security_id: id.into(),
            name: id.to_uppercase(),
            value_cents,
            shares,
        }
    }

    fn target(category: &str, target_bp: i64) -> Target {
        Target {
            category: category.into(),
            target_bp,
        }
    }

    #[test]
    fn data_files_form_trees_with_german_names() {
        for t in Taxonomy::ALL {
            let tree = t.categories();
            assert!(!tree.nodes.is_empty());
            assert_eq!(tree.index.len(), tree.nodes.len(), "{:?} keys", t);
            for n in &tree.nodes {
                if let Some(p) = &n.parent {
                    assert!(tree.contains(p), "{} has unknown parent {p}", n.key);
                }
                assert!(!n.de.is_empty() && !n.en.is_empty(), "{} name", n.key);
                assert!(n.color.starts_with('#') && n.color.len() == 7);
            }
        }
        let sectors = Taxonomy::Sectors.categories();
        assert_eq!(sectors.root("45103010"), "45");
        assert_eq!(sectors.depth("45103010"), 3);
        assert_eq!(
            sectors.nodes.iter().filter(|n| n.parent.is_none()).count(),
            11
        );
        let regions = Taxonomy::Regions.categories();
        assert_eq!(regions.root("country_DE"), "R10");
        assert_eq!(regions.get("country_DE").unwrap().de, "Deutschland");
        assert_eq!(Taxonomy::Risk.categories().root("4"), "medium");
    }

    #[test]
    fn shares_are_checked() {
        let sectors = Taxonomy::Sectors;
        assert!(check_shares(sectors, &[share("45", 6000), share("40", 4000)]).is_ok());
        assert!(check_shares(sectors, &[share("45", 6000), share("40", 4001)]).is_err());
        assert!(check_shares(sectors, &[share("99", 100)]).is_err());
        assert!(check_shares(sectors, &[share("45", 100), share("45", 100)]).is_err());
        assert!(check_shares(sectors, &[share("45", 0)]).is_err());
        assert!(check_shares(Taxonomy::Risk, &[share("4", FULL)]).is_ok());
        assert!(check_shares(Taxonomy::Risk, &[share("medium", FULL)]).is_err());
        assert!(check_shares(Taxonomy::Risk, &[share("3", 5000), share("4", 5000)]).is_err());
    }

    #[test]
    fn exposures_roll_up_to_the_top_level_without_targets() {
        let list = [
            exposure(
                "world",
                10_000,
                vec![share("country_US", 7000), share("country_DE", 3000)],
            ),
            exposure("sap", 5_000, vec![share("country_DE", FULL)]),
            exposure("gold", 5_000, vec![]),
        ];
        let a = compute(Taxonomy::Regions, &list, &[], 0);
        assert_eq!(
            (a.value_cents, a.classified_cents, a.unassigned_cents),
            (20_000, 15_000, 5_000)
        );
        let keys: Vec<(&str, i64)> = a
            .buckets
            .iter()
            .map(|b| (b.key.as_str(), b.value_cents))
            .collect();
        assert_eq!(keys, vec![("R10", 8_000), ("R20", 7_000)]);
        let europe = &a.buckets[0];
        assert_eq!(europe.holders[0].security_id, "sap");
        assert!((europe.actual_pct - 53.333).abs() < 0.01);
        assert!(a
            .buckets
            .iter()
            .all(|b| b.rebalance_cents == 0 && b.buy_cents == 0));
    }

    #[test]
    fn targets_give_rebalancing_and_buy_only_suggestions() {
        let list = [
            exposure("us", 8_000, vec![share("country_US", FULL)]),
            exposure("eu", 2_000, vec![share("country_FR", FULL)]),
        ];
        let targets = [target("R2010", 6000), target("R10", 4000)];
        let a = compute(Taxonomy::Regions, &list, &targets, 1_000);
        let rows: Vec<(&str, i64, i64)> = a
            .buckets
            .iter()
            .map(|b| (b.key.as_str(), b.rebalance_cents, b.buy_cents))
            .collect();
        assert_eq!(rows, vec![("R2010", -2_000, 0), ("R10", 2_000, 1_000)]);
        assert_eq!(a.buckets.iter().map(|b| b.rebalance_cents).sum::<i64>(), 0);
    }

    #[test]
    fn money_beyond_the_gap_follows_the_targets() {
        assert_eq!(
            buy_only(&[5_000, 5_000], &[5000, 5000], 1_000),
            vec![500, 500]
        );
        assert_eq!(
            buy_only(&[6_000, 4_000], &[5000, 5000], 4_000),
            vec![1_000, 3_000]
        );
        assert_eq!(
            buy_only(&[6_000, 4_000], &[5000, 5000], 1_001)
                .iter()
                .sum::<i64>(),
            1_001
        );
        assert_eq!(
            buy_only(&[0, 0, 0], &[3333, 3333, 3334], 100)
                .iter()
                .sum::<i64>(),
            100
        );
    }

    #[test]
    fn value_outside_every_target_is_sold() {
        let list = [
            exposure("tech", 6_000, vec![share("45103010", FULL)]),
            exposure("bank", 4_000, vec![share("40", FULL)]),
        ];
        let a = compute(Taxonomy::Sectors, &list, &[target("45", FULL)], 0);
        let other = a.buckets.iter().find(|b| b.key == OTHER).unwrap();
        assert_eq!((other.value_cents, other.rebalance_cents), (4_000, -4_000));
        assert_eq!(a.buckets[0].rebalance_cents, 4_000);
        assert_eq!(a.buckets.last().unwrap().key, OTHER);
    }

    #[test]
    fn others_take_everything_without_a_target_of_its_own() {
        let list = [
            exposure("tech", 6_000, vec![share("45103010", FULL)]),
            exposure("bank", 2_000, vec![share("40", FULL)]),
            exposure("care", 2_000, vec![share("35", FULL)]),
        ];
        let targets = [target("45", 5000), target(OTHER, 5000)];
        let a = compute(Taxonomy::Sectors, &list, &targets, 0);
        let other = a.buckets.iter().find(|b| b.key == OTHER).unwrap();
        assert_eq!(other.value_cents, 4_000);
        assert_eq!(other.target_pct, Some(50.0));
        assert_eq!(other.rebalance_cents, 1_000);
        assert_eq!(
            other.name,
            bucket_name(Taxonomy::Sectors.categories(), OTHER, true)
        );
        let conn = open_in_memory();
        let t = || "sectors".to_string();
        set_targets(&conn, t(), vec![share("45", 5000), share(OTHER, 5000)]).unwrap();
        assert!(set_targets(&conn, t(), vec![share(OTHER, 5000), share(OTHER, 5000)]).is_err());
        set_targets(&conn, "risk".into(), vec![share(OTHER, FULL)]).unwrap();
    }

    #[test]
    fn targets_must_add_up_and_not_overlap() {
        let conn = open_in_memory();
        let t = || "regions".to_string();
        assert!(set_targets(&conn, t(), vec![share("R10", 5000), share("R20", 4000)]).is_err());
        assert!(set_targets(
            &conn,
            t(),
            vec![share("R10", 5000), share("country_DE", 5000)]
        )
        .is_err());
        assert!(set_targets(&conn, "colors".into(), vec![]).is_err());
        set_targets(&conn, t(), vec![share("R10", 4000), share("R2010", 6000)]).unwrap();
        assert_eq!(load_targets(&conn, Taxonomy::Regions).unwrap().len(), 2);
        set_targets(&conn, t(), vec![]).unwrap();
        assert!(load_targets(&conn, Taxonomy::Regions).unwrap().is_empty());
    }

    #[test]
    fn manual_classification_wins_over_synced() {
        let conn = open_in_memory();
        let s = depot(&conn);
        let regions = |list: &[Share]| {
            merge_synced(&conn, &s, Taxonomy::Regions, list, "wealthfolio").unwrap()
        };
        assert!(regions(&[share("R10", 5001), share("R20", 5000)]));
        let stored = list_classifications(&conn, Some(s.clone())).unwrap();
        assert_eq!(stored.iter().map(|c| c.weight_bp).sum::<i64>(), FULL);
        assert!(regions(&[]));
        assert!(list_classifications(&conn, Some(s.clone()))
            .unwrap()
            .is_empty());
        assert!(merge_synced(
            &conn,
            &s,
            Taxonomy::Risk,
            &[share("3", 4000), share("5", 6000)],
            "wealthfolio"
        )
        .unwrap());
        assert_eq!(
            list_classifications(&conn, Some(s.clone())).unwrap()[0].category,
            "5"
        );
        set_classification(&conn, s.clone(), "risk".into(), vec![]).unwrap();
        assert!(merge_synced(
            &conn,
            &s,
            Taxonomy::Sectors,
            &[share("45", FULL)],
            "wealthfolio"
        )
        .unwrap());
        assert!(merge_synced(
            &conn,
            &s,
            Taxonomy::Sectors,
            &[share("40", FULL)],
            "wealthfolio"
        )
        .unwrap());
        assert_eq!(
            list_classifications(&conn, Some(s.clone())).unwrap()[0].category,
            "40"
        );
        set_classification(&conn, s.clone(), "sectors".into(), vec![share("35", FULL)]).unwrap();
        assert!(!merge_synced(
            &conn,
            &s,
            Taxonomy::Sectors,
            &[share("45", FULL)],
            "wealthfolio"
        )
        .unwrap());
        let list = list_classifications(&conn, Some(s.clone())).unwrap();
        assert_eq!(
            (list[0].category.as_str(), list[0].source.as_str()),
            ("35", "manual")
        );
        set_classification(&conn, s.clone(), "risk".into(), vec![share("6", 1)]).unwrap();
        let risk = list_classifications(&conn, Some(s)).unwrap();
        assert!(risk
            .iter()
            .any(|c| c.taxonomy == "risk" && c.weight_bp == FULL));
    }

    #[test]
    fn allocation_reads_the_open_positions() {
        let conn = open_in_memory();
        let world = depot(&conn);
        let sap = save_security(
            &conn,
            SecurityInput {
                id: None,
                name: "SAP".into(),
                isin: Some("DE0007164600".into()),
                symbol: None,
                kind: "stock".into(),
                currency: None,
            },
        )
        .unwrap();
        save_trade(&conn, trade(&world, "2026-01-10", "buy", 10.0, 100.0)).unwrap();
        save_trade(&conn, trade(&sap, "2026-01-10", "buy", 5.0, 200.0)).unwrap();
        save_price(&conn, sap.clone(), "2026-11-20".into(), 200_000_000).unwrap();
        set_classification(&conn, world.clone(), "risk".into(), vec![share("4", FULL)]).unwrap();
        set_classification(&conn, sap, "risk".into(), vec![share("6", FULL)]).unwrap();
        set_targets(
            &conn,
            "risk".into(),
            vec![share("medium", 8000), share("high", 2000)],
        )
        .unwrap();
        let a = allocation(&conn, "risk".into(), 50_000).unwrap();
        assert_eq!(a.value_cents, 200_000);
        let medium = a.buckets.iter().find(|b| b.key == "medium").unwrap();
        assert_eq!(
            (medium.value_cents, medium.rebalance_cents),
            (100_000, 60_000)
        );
        assert_eq!(medium.buy_cents, 50_000);
        assert!(allocation(&conn, "risk".into(), -1).is_err());
    }

    #[test]
    fn custom_allocation_rebalances_the_picked_positions() {
        let conn = open_in_memory();
        let world = depot(&conn);
        let security = |name: &str, isin: &str| {
            save_security(
                &conn,
                SecurityInput {
                    id: None,
                    name: name.into(),
                    isin: Some(isin.into()),
                    symbol: None,
                    kind: "stock".into(),
                    currency: None,
                },
            )
            .unwrap()
        };
        let sap = security("SAP", "DE0007164600");
        let bund = security("Bund", "DE0001102580");
        save_trade(&conn, trade(&world, "2026-01-10", "buy", 10.0, 100.0)).unwrap();
        save_trade(&conn, trade(&sap, "2026-01-10", "buy", 5.0, 200.0)).unwrap();
        save_trade(&conn, trade(&bund, "2026-01-10", "buy", 5.0, 100.0)).unwrap();

        assert!(set_targets(&conn, "custom".into(), vec![share("nope", FULL)]).is_err());
        assert!(set_targets(&conn, "custom".into(), vec![share(&world, 6000)]).is_err());
        assert!(set_targets(
            &conn,
            "custom".into(),
            vec![share(&world, 5000), share(&world, 5000)]
        )
        .is_err());
        set_targets(
            &conn,
            "custom".into(),
            vec![share(&world, 7000), share(&sap, 3000)],
        )
        .unwrap();

        let a = allocation(&conn, "custom".into(), 50_000).unwrap();
        assert_eq!(a.taxonomy, "custom");
        assert!(a.has_targets);
        assert_eq!(
            (a.value_cents, a.classified_cents, a.unassigned_cents),
            (250_000, 200_000, 50_000)
        );
        let rows: Vec<(&str, i64, i64, i64)> = a
            .buckets
            .iter()
            .map(|b| {
                (
                    b.name.as_str(),
                    b.value_cents,
                    b.rebalance_cents,
                    b.buy_cents,
                )
            })
            .collect();
        assert_eq!(
            rows,
            vec![
                ("MSCI World", 100_000, 40_000, 50_000),
                ("SAP", 100_000, -40_000, 0)
            ]
        );
        assert!(a.buckets.iter().all(|b| b.color.is_some()));

        conn.execute(
            "DELETE FROM custom_targets WHERE security_id = ?1",
            params![sap],
        )
        .unwrap();
        let left = allocation(&conn, "custom".into(), 50_000).unwrap();
        assert_eq!(left.buckets[0].target_pct, Some(100.0));
        assert_eq!(left.buckets[0].buy_cents, 50_000);

        set_targets(&conn, "custom".into(), vec![]).unwrap();
        let empty = allocation(&conn, "custom".into(), 0).unwrap();
        assert!(!empty.has_targets && empty.buckets.is_empty());
        assert_eq!(empty.unassigned_cents, 250_000);

        set_targets(
            &conn,
            "custom".into(),
            vec![share(OTHER, 5000), share(&world, 5000)],
        )
        .unwrap();
        let mixed = allocation(&conn, "custom".into(), 0).unwrap();
        assert_eq!(
            (mixed.classified_cents, mixed.unassigned_cents),
            (250_000, 0)
        );
        let other = mixed.buckets.last().unwrap();
        assert_eq!(other.key, OTHER);
        assert_eq!(
            (other.value_cents, other.rebalance_cents),
            (150_000, -25_000)
        );
        assert_eq!(other.color, None);
        let holders: Vec<&str> = other.holders.iter().map(|h| h.name.as_str()).collect();
        assert_eq!(holders, vec!["SAP", "Bund"]);

        crate::assets::delete_security(&conn, world.clone()).unwrap();
        assert_eq!(load_custom(&conn).unwrap(), vec![target(OTHER, 5000)]);
    }
}
