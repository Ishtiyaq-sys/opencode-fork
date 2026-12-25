use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use opencode_local::paths::Paths;
use opencode_util::error;
use serde_json::{Value, json};

use super::Context;
use super::client::{block_on, connect, pretty};
use super::find::{get, post};
use crate::args::{SetupArgs, TokenArgs, WhereArgs};
use crate::output::print;

pub fn token(context: &Context, args: &TokenArgs) -> error::Result<()> {
    block_on(async {
        let server = connect(context).await?;
        let mut body = json!({ "scope": if args.read_only { "read-only" } else { "full" } });
        if let Some(ttl) = args.ttl {
            body["ttl_seconds"] = ttl.into();
        }
        let minted = post(&server.client, "/api/experimental/auth/token", &body).await?;
        // The token goes to stdout alone so it can be captured; the rest is for the person reading.
        print(&format!("{}\n", minted["token"].as_str().unwrap_or_default()))?;
        let minutes = (minted["expires_in"].as_f64().unwrap_or_default() / 60.0).round();
        eprintln!(
            "{} token, valid for {minutes} minutes. Use it as the password with the username \"opencode\". Changing the server password revokes it.",
            minted["scope"].as_str().unwrap_or_default()
        );
        Ok(())
    })?
}

fn count(value: &Value) -> usize {
    value.as_array().map_or(0, Vec::len)
}

pub fn export(context: &Context, args: &SetupArgs) -> error::Result<()> {
    block_on(async {
        let server = connect(context).await?;
        let bundle = get(&server.client, "/api/experimental/setup/export").await?;
        std::fs::write(&args.file, pretty(&bundle)?)?;
        print(&format!(
            "Wrote {}: {} skills, {} memory entries, config without secrets. Credentials are not included.\n",
            args.file,
            count(&bundle["skills"]),
            count(&bundle["memoryNotes"])
        ))
    })?
}

pub fn import(context: &Context, args: &SetupArgs) -> error::Result<()> {
    block_on(async {
        let bundle: Value = serde_json::from_slice(&std::fs::read(&args.file)?)?;
        let server = connect(context).await?;
        let result = post(&server.client, "/api/experimental/setup/import", &bundle).await?;
        // Config is never applied on its own: it lands beside the archive for a person to read and copy over.
        let review = format!("{}.config.json", args.file);
        std::fs::write(&review, pretty(&result["config"])?)?;
        let missing: Vec<&str> = result["skillsToScan"]
            .as_array()
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .filter(|skill| skill["installed"] != true)
            .filter_map(|skill| skill["sourceUrl"].as_str().or_else(|| skill["name"].as_str()))
            .collect();
        let skills = if missing.is_empty() {
            "Every skill in the archive is already in the pool.".to_owned()
        } else {
            format!("Skills to find and admit again (each is scanned): {}", missing.join(", "))
        };
        print(&opencode_ui::terminal_text(&format!(
            "Added {} memory entries.\nConfig saved for review at {review}; nothing in your config was changed.\n{skills}\n",
            result["memoryAdded"]
        )))
    })?
}

struct Place {
    label: String,
    now: PathBuf,
    target: PathBuf,
}

/// Every folder the harness owns, and where the one-home layout puts it.
fn places(data: &Path, config: &Path, harness: &Path, project: &Path) -> Vec<Place> {
    let place = |label: &str, now: PathBuf, target: PathBuf| Place { label: label.to_owned(), now, target };
    let mut all = vec![
        place("database", data.join("opencode-local.db"), data.join("opencode-local.db")),
        place("harness home", harness.to_owned(), data.join("harness")),
        place("versions", harness.join("versions"), data.join("versions")),
        place("skill pool", data.join("skills/pool"), data.join("skills/pool")),
        place("chain folders", data.join("chains"), data.join("chains")),
        place("settings", config.to_owned(), config.to_owned()),
    ];
    all.extend(
        ["cache", "checkpoints", "learning", "ledger", "memory"]
            .map(|name| place(&format!("project {name}"), project.join(".opencode").join(name), data.join(name))),
    );
    all
}

fn planned(all: &[Place]) -> Vec<&Place> {
    all.iter().filter(|place| place.now != place.target && place.now.exists()).collect()
}

#[cfg(unix)]
fn link(target: &Path, at: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, at)
}
#[cfg(windows)]
fn link(target: &Path, at: &Path) -> std::io::Result<()> {
    std::os::windows::fs::symlink_dir(target, at)
}

/// Renames each folder to its place and leaves a link at the old path. Deletes nothing; what cannot move is skipped with the
/// reason. Deeper folders move first, so the versions folder leaves the harness home before the home itself moves.
fn relocate(all: &[Place]) -> Vec<String> {
    let mut moves = planned(all);
    moves.sort_by_key(|place| std::cmp::Reverse(place.now.as_os_str().len()));
    moves
        .into_iter()
        .map(|Place { label, now, target }| {
            let (from, to) = (now.display(), target.display());
            if now.is_symlink() {
                return format!("  skip  {label}: {from} is already a link");
            }
            if target.symlink_metadata().is_ok() {
                return format!("  skip  {label}: {to} already exists");
            }
            if let Err(error) = std::fs::rename(now, target) {
                let reason = if error.kind() == ErrorKind::CrossesDevices { "it is on another disk".to_owned() } else { error.to_string() };
                return format!("  skip  {label}: {reason}");
            }
            match link(target, now) {
                Ok(()) => format!("  moved {label}: {from} -> {to} (link left at the old path)"),
                Err(error) => format!("  moved {label}: {from} -> {to} (no link at the old path: {error})"),
            }
        })
        .collect()
}

pub fn locations(args: &WhereArgs) -> error::Result<()> {
    if args.apply && !args.yes {
        return print("--apply needs --yes. Run with --plan first to see the moves.\n");
    }
    let paths = Paths::from_env()?;
    let harness = std::env::var_os("OPENCODE_HARNESS_HOME").map_or_else(|| paths.home.join(".opencode-harness"), PathBuf::from);
    let all = places(&paths.data, &paths.config, &harness, &std::env::current_dir()?);
    let mut lines = if args.apply {
        relocate(&all)
    } else if args.plan {
        planned(&all).iter().map(|place| format!("  move  {}: {} -> {}", place.label, place.now.display(), place.target.display())).collect()
    } else {
        all.iter()
            .map(|place| format!("{}  {:<26} {}", if place.now.exists() { "present" } else { "absent " }, place.label, place.now.display()))
            .collect()
    };
    if lines.is_empty() {
        lines.push("  nothing to move".to_owned());
    }
    if args.plan && !args.apply {
        lines.insert(0, "Plan only. Nothing is moved, copied or deleted; each move waits for your go-ahead.".to_owned());
    }
    print(&(lines.join("\n") + "\n"))
}

#[cfg(all(test, unix))]
mod tests {
    use super::{places, planned, relocate};

    #[test]
    fn moving_leaves_links_and_never_replaces_what_is_there() {
        let root = std::env::temp_dir().join(format!("oc-where-{}", std::process::id()));
        let (data, harness, project) = (root.join("data"), root.join("harness"), root.join("project"));
        for folder in [data.join("memory"), harness.join("versions"), project.join(".opencode/memory")] {
            std::fs::create_dir_all(folder).unwrap();
        }
        std::fs::write(harness.join("versions/one"), "1").unwrap();
        let all = places(&data, &root.join("config"), &harness, &project);
        assert_eq!(planned(&all).len(), 3);
        let done = relocate(&all).join("\n");
        assert!(done.contains("moved versions") && done.contains("moved harness home"));
        assert!(done.contains("skip  project memory") && done.contains("already exists"));
        assert_eq!(std::fs::read_to_string(harness.join("versions/one")).unwrap(), "1");
        assert!(relocate(&all).iter().all(|line| line.contains("skip")));
        std::fs::remove_dir_all(root).unwrap();
    }
}
