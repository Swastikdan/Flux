use serde_json::Value;

pub fn certification(detail: &Value, kind: &str, region: &str) -> Option<String> {
    let tv = kind == "tv";
    let rows = if tv {
        &detail["content_ratings"]["results"]
    } else {
        &detail["release_dates"]["results"]
    };
    let rows = rows.as_array()?;
    let region = region.trim();
    for country in [region, "US"]
        .into_iter()
        .filter(|country| !country.is_empty())
    {
        if let Some(value) = rows
            .iter()
            .filter(|row| {
                row["iso_3166_1"]
                    .as_str()
                    .is_some_and(|code| code.eq_ignore_ascii_case(country))
            })
            .find_map(|row| rating(row, tv))
        {
            return Some(value.to_owned());
        }
    }
    rows.iter()
        .find_map(|row| rating(row, tv))
        .map(str::to_owned)
}

fn rating(row: &Value, tv: bool) -> Option<&str> {
    if tv {
        nonblank(&row["rating"])
    } else {
        row["release_dates"]
            .as_array()?
            .iter()
            .find_map(|date| nonblank(&date["certification"]))
    }
}

fn nonblank(value: &Value) -> Option<&str> {
    value
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

/// Matching deliberately keeps articles and Unicode letters. The catalog's
/// search/sort normalization serves a different purpose.
pub fn match_title(title: &str) -> String {
    title
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

pub fn exact_title(title: &str, entry: &Value) -> bool {
    let query = match_title(title);
    !query.is_empty()
        && ["title", "name", "original_title", "original_name"]
            .iter()
            .filter_map(|field| entry[*field].as_str())
            .any(|value| match_title(value) == query)
}

pub fn year(entry: &Value) -> Option<i64> {
    ["release_date", "first_air_date"].iter().find_map(|field| {
        entry[*field]
            .as_str()?
            .get(..4)?
            .parse::<i64>()
            .ok()
            .filter(|year| *year > 0)
    })
}

pub struct Evidence {
    pub id: i64,
    pub year: Option<i64>,
    pub exact: bool,
    pub runtime_agrees: Option<bool>,
}

/// Only accept a unique best title/year match. Where title and year tie,
/// runtime can resolve the tie if all contenders have known runtimes.
pub fn choose_match(
    year: Option<i64>,
    candidates: impl IntoIterator<Item = Evidence>,
) -> Option<i64> {
    let exact: Vec<Evidence> = candidates
        .into_iter()
        .filter(|candidate| candidate.exact && candidate.id > 0)
        .collect();
    // If any candidate has a known year, undated results are not eligible to
    // win over a known disagreement. A search page with no dates at all still
    // works for a unique exact title.
    let has_known_year = year.is_some() && exact.iter().any(|candidate| candidate.year.is_some());
    let ranked: Vec<_> = exact
        .into_iter()
        .filter_map(|candidate| {
            let distance = match year {
                Some(year) => match candidate.year {
                    Some(candidate_year) => year.abs_diff(candidate_year),
                    None if has_known_year => return None,
                    None => 2,
                },
                None => 0,
            };
            (distance <= 2).then_some((distance, candidate))
        })
        .collect();
    let best_distance = ranked.iter().map(|(distance, _)| *distance).min()?;
    let mut best = ranked
        .iter()
        .filter(|(distance, _)| *distance == best_distance)
        .map(|(_, candidate)| candidate);
    let first = best.next()?;
    if best.clone().all(|other| other.id == first.id) {
        return Some(first.id);
    }
    let mut runtime_match = None;
    for candidate in std::iter::once(first).chain(best) {
        if candidate.runtime_agrees? {
            if runtime_match.is_some_and(|id| id != candidate.id) {
                return None;
            }
            runtime_match = Some(candidate.id);
        }
    }
    runtime_match
}
