use std::path::{Path, PathBuf};

use regex::Regex;
use walkdir::DirEntry;

/// One depth-first WalkDir per root. Pass every entry through filter_entry
/// so matching directories are pruned before their children are visited.
pub(super) struct Rules {
    active: Vec<Scope>,
    plex_ignore: bool,
    sample_bytes: u64,
}

struct Scope {
    directory: PathBuf,
    patterns: Vec<Pattern>,
}

struct Pattern {
    directory_only: bool,
    matcher: Regex,
}

impl Rules {
    pub(super) fn new(root: &Path, plex_ignore: bool, sample_mb: u32) -> Self {
        let mut rules = Self {
            active: Vec::new(),
            plex_ignore,
            sample_bytes: u64::from(sample_mb) * 1024 * 1024,
        };
        rules.load(root);
        rules
    }

    fn load(&mut self, directory: &Path) {
        let mut patterns = Vec::new();
        for name in [".embyignore", ".plexignore"] {
            if name == ".plexignore" && !self.plex_ignore {
                continue;
            }
            if let Ok(contents) = std::fs::read_to_string(directory.join(name)) {
                patterns.extend(
                    contents
                        .trim_start_matches('\u{feff}')
                        .lines()
                        .filter_map(pattern),
                );
            }
        }
        if !patterns.is_empty() {
            self.active.push(Scope {
                directory: directory.to_owned(),
                patterns,
            });
        }
    }

    pub(super) fn ignored(&mut self, entry: &DirEntry) -> bool {
        if entry.depth() == 0 {
            return false;
        }
        let path = entry.path();
        let is_dir = entry.file_type().is_dir();
        while self
            .active
            .last()
            .is_some_and(|s| !path.starts_with(&s.directory))
        {
            self.active.pop();
        }
        for scope in &self.active {
            let relative = path
                .strip_prefix(&scope.directory)
                .unwrap()
                .to_string_lossy();
            #[cfg(windows)]
            let relative = relative.replace('\\', "/");
            if scope
                .patterns
                .iter()
                .any(|p| (!p.directory_only || is_dir) && p.matcher.is_match(&relative))
            {
                return true;
            }
        }
        if is_dir {
            self.load(path);
        }
        self.sample_bytes > 0
            && entry.file_type().is_file()
            && entry
                .file_name()
                .to_string_lossy()
                .split(|c: char| !c.is_alphanumeric())
                .any(|word| word.eq_ignore_ascii_case("sample"))
            && entry.metadata().is_ok_and(|m| m.len() < self.sample_bytes)
    }
}

// Bare names match at any depth. A slash anchors a path to its ignore file.
// A trailing slash restricts the rule to directories.
fn pattern(line: &str) -> Option<Pattern> {
    let line = line.trim();
    let glob = line.trim_end_matches('/');
    if glob.is_empty() || glob.starts_with('#') {
        return None;
    }
    let mut expression = String::from("(?is)^");
    if !glob.contains('/') {
        expression.push_str("(?:.*/)?");
    }
    let mut rest = glob.trim_start_matches('/');
    while !rest.is_empty() {
        if let Some(tail) = rest.strip_prefix("**/") {
            expression.push_str("(?:.*/)?");
            rest = tail;
        } else if let Some(tail) = rest.strip_prefix("**") {
            expression.push_str(".*");
            rest = tail;
        } else if let Some(tail) = rest.strip_prefix('*') {
            expression.push_str("[^/]*");
            rest = tail;
        } else if let Some(tail) = rest.strip_prefix('?') {
            expression.push_str("[^/]");
            rest = tail;
        } else {
            let end = rest.find(['*', '?']).unwrap_or(rest.len());
            expression.push_str(&regex::escape(&rest[..end]));
            rest = &rest[end..];
        }
    }
    expression.push('$');
    Some(Pattern {
        directory_only: line.ends_with('/'),
        matcher: Regex::new(&expression).ok()?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn videos(root: &Path, plex: bool, mb: u32) -> Vec<PathBuf> {
        let mut rules = Rules::new(root, plex, mb);
        walkdir::WalkDir::new(root)
            .sort_by_file_name()
            .into_iter()
            .filter_entry(|entry| !rules.ignored(entry))
            .map(Result::unwrap)
            .filter(|e| e.file_type().is_file() && e.path().extension().is_some_and(|s| s == "mkv"))
            .map(|e| e.path().strip_prefix(root).unwrap().to_owned())
            .collect()
    }

    #[test]
    fn relative_patterns_inherit_and_stop_at_siblings() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        for name in [
            "A/Hidden/movie.mkv",
            "A/S1/cut1.mkv",
            "A/S1/deep/cut1.mkv",
            "A/S1/deep/clip.mkv",
            "A/clip.mkv",
            "B/clip.mkv",
            "B/movie.tmp.mkv",
        ] {
            let path = root.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::File::create(path).unwrap();
        }
        fs::write(
            root.join(".embyignore"),
            "# comment\n\nHidden/\n*.tmp.mkv\n",
        )
        .unwrap();
        fs::write(root.join("A/.embyignore"), "S?/cut*.mkv\n**/clip.mkv\n").unwrap();
        fs::write(root.join(".plexignore"), "B/\n").unwrap();
        let deep = PathBuf::from("A/S1/deep/cut1.mkv");
        assert_eq!(
            videos(root, false, 0),
            [deep.clone(), PathBuf::from("B/clip.mkv")]
        );
        assert_eq!(videos(root, true, 0), [deep]);
    }

    #[test]
    fn sample_requires_a_whole_word_and_size_strictly_below_limit() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        for (name, size) in [
            ("Movie_SaMpLe-1.mkv", 1024 * 1024 - 1),
            ("Resampled.mkv", 1),
            ("sample.mkv", 1024 * 1024),
        ] {
            fs::File::create(root.join(name))
                .unwrap()
                .set_len(size)
                .unwrap();
        }
        assert_eq!(videos(root, false, 0).len(), 3);
        assert_eq!(
            videos(root, false, 1),
            [PathBuf::from("Resampled.mkv"), PathBuf::from("sample.mkv")]
        );
    }
}
