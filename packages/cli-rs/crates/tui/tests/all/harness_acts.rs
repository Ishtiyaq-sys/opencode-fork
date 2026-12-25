//! The harness commands that act: what each sends, and what it asks of the person first.

use crate::support::{self, Fake, Harness, Log, Seen, WAIT};

use std::path::Path;
use std::sync::Arc;

use opencode_tui::dialogs::{harness_acts, harness_evolve, harness_local, harness_studio};
use opencode_tui::{Args, Deps, Route};
use serde_json::{Value, json};

const DIRECTORY: &str = "/tmp/opencode/app";

fn mission(status: &str) -> Value {
    json!({
        "id": "evm_1", "branch": "evolve/faster", "status": status, "revision": 3,
        "contract": { "objective": "Start faster", "requirements": ["start in 1 s"] },
    })
}

fn answer(seen: &Seen) -> Option<Value> {
    let path = seen.path.strip_prefix("/api/")?;
    Some(match (seen.method.as_str(), path) {
        ("GET", "experimental/evolve/missions") => json!([mission("draft")]),
        ("GET", "experimental/control/backups") => {
            json!([{ "id": "bak_1", "status": "verified", "kind": "manual", "bytes": 1048576 }])
        }
        ("GET", "experimental/control/backup/bak_1/restore-preview") => json!({ "id": "bak_1", "parts": ["database"] }),
        ("GET", "experimental/control/halt") => json!({ "halted": false }),
        ("GET", "experimental/control/forget/prj_1") => {
            json!({ "tables": [{ "table": "session", "rows": 7 }], "files": [] })
        }
        ("GET", "experimental/find") => {
            json!({ "candidates": [{ "name": "weather", "kind": "mcp", "source": "npm", "description": "Forecasts", "sourceUrl": "https://example.com" }], "outcomes": [] })
        }
        ("POST", "experimental/find/prepare") => json!({
            "id": "card_1", "kind": "mcp", "name": "weather", "blocked": false, "tokens": 200, "notes": [], "findings": [],
            "plan": { "type": "mcp", "config": { "type": "local", "command": ["weather"] }, "environment": ["WEATHER_KEY"] },
        }),
        ("POST", "experimental/find/install") => {
            json!({ "id": "card_1", "kind": "mcp", "name": "weather", "path": "/x" })
        }
        ("GET", "experimental/admission/project") => {
            json!({ "ask": true, "waiting": [{ "target": "/tmp/plugin.ts", "digest": "d1" }] })
        }
        ("GET", "experimental/session/ses_1/instructions/entries") => json!([]),
        ("GET", "config") => json!([]),
        ("GET", path) if path.starts_with("experimental/") => json!({}),
        ("POST" | "PUT" | "PATCH" | "DELETE", _) => json!({ "ok": true, "message": "done", "branch": "evolve/faster" }),
        _ => return None,
    })
}

fn mount(route: Route) -> (Harness, Log, opencode_util::temp::TempDir) {
    let home = opencode_util::temp::tempdir().unwrap();
    let fake = Fake::new(move |seen| match seen.path.as_str() {
        "/api/session/ses_1" => (200, json!({ "data": support::session("ses_1", "One") })),
        "/api/session/ses_1/message" => (200, json!({ "data": [], "cursor": {} })),
        _ => match answer(seen) {
            Some(data) => (200, support::list(DIRECTORY, data)),
            None => support::base(seen, DIRECTORY),
        },
    });
    let log = fake.log();
    let deps = Deps {
        directory: DIRECTORY.into(),
        config: support::config(support::decode(r#"{ "theme": { "name": "opencode", "mode": "dark" } }"#)),
        roots: support::roots(support::home_paths(home.path()), "test"),
        route,
        ..support::deps(Arc::new(fake))
    };
    (support::mount_on(support::dark_app(120, 40), deps, Args::default()), log, home)
}

fn sent(log: &Log, path: &str) -> Option<Seen> {
    let log = log.lock().unwrap();
    log.iter().find(|seen| seen.method != "GET" && seen.path.ends_with(path)).cloned()
}

fn wait_sent(kit: &Harness, log: &Log, path: &str) -> Seen {
    assert!(
        kit.app.wait_until(WAIT, || sent(log, path).is_some()),
        "nothing sent to {path}\n{}",
        kit.app.render().text()
    );
    sent(log, path).unwrap()
}

fn answer_with(kit: &Harness, text: &str) {
    kit.app.type_text(text);
    kit.app.press("return");
}

#[test]
fn every_command_opens_on_a_server_that_knows_nothing() {
    for route in [Route::Home, support::session_route("ses_1")] {
        let (kit, _log, _home) = mount(route);
        let ids: Vec<String> = kit
            .tui
            .keymap
            .commands()
            .into_iter()
            .filter(|command| command.group.as_deref() == Some("Harness"))
            .map(|command| command.id)
            .collect();
        assert!(ids.len() > 55, "{ids:?}");
        for id in ids {
            kit.tui.dialogs.clear();
            kit.tui.keymap.dispatch(&id, None);
            for _ in 0..3 {
                kit.app.render();
            }
        }
    }
}

#[test]
fn exporting_all_data_and_finding_extensions_are_offered_outside_a_session() {
    let offered = |route: Route| {
        let (kit, _log, _home) = mount(route);
        let commands = kit.tui.keymap.commands();
        ["system.export", "find.search.home"]
            .map(|id| commands.iter().any(|command| command.id == id && command.enabled))
    };
    assert_eq!(offered(Route::Home), [true, true]);
    assert_eq!(offered(support::session_route("ses_1")), [false, false]);
}

#[test]
fn authorizing_a_mission_takes_its_branch_name_and_the_revision_shown() {
    let (kit, log, _home) = mount(Route::Home);
    let open = || {
        kit.tui.keymap.dispatch("evolution.studio", None);
        kit.wait_for("evolve/faster");
        answer_with(&kit, "faster");
        kit.wait_for("Lets it write");
        answer_with(&kit, "authorize");
        kit.wait_for("Type evolve/faster to go on");
    };
    open();
    answer_with(&kit, "yes");
    kit.wait_for("nothing changed");
    assert!(sent(&log, "/mission/authorize").is_none());
    open();
    answer_with(&kit, "evolve/faster");
    let seen = wait_sent(&kit, &log, "/mission/authorize");
    assert_eq!(seen.body, json!({ "id": "evm_1", "confirmation": "evolve/faster", "revision": 3 }));
    assert_eq!(seen.header("x-opencode-client").as_deref(), Some("tui"));
}

#[test]
fn evolve_takes_a_description_and_refuses_an_unknown_word() {
    let (kit, log, _home) = mount(Route::Home);
    kit.tui.keymap.dispatch("evolution.studio", Some("explode"));
    kit.wait_for("Unknown /evolve option");
    kit.tui.keymap.dispatch("evolution.studio", Some("make the start faster"));
    kit.wait_for("Describe the upgrade");
    kit.app.press("return");
    assert_eq!(wait_sent(&kit, &log, "/evolve/mission").body, json!({ "request": "make the start faster" }));
}

#[test]
fn restoring_and_stopping_need_the_typed_words() {
    let (kit, log, _home) = mount(Route::Home);
    kit.tui.keymap.dispatch("system.restore", None);
    kit.wait_for("bak_1");
    kit.app.press("return");
    kit.wait_for("Type bak_1 to go on");
    answer_with(&kit, "bak_1");
    assert_eq!(wait_sent(&kit, &log, "/backup/restore").body, json!({ "id": "bak_1", "confirmation": "bak_1" }));
    kit.tui.keymap.dispatch("system.stop-all", None);
    kit.wait_for("Type stop all to go on");
    answer_with(&kit, "stop");
    kit.wait_for("That is not stop all");
    assert!(sent(&log, "/control/stop").is_none());
}

#[test]
fn a_project_plugin_is_approved_only_on_the_second_button() {
    let (kit, log, _home) = mount(Route::Home);
    let open = || {
        kit.tui.keymap.dispatch("plugins.project", None);
        kit.wait_for("/tmp/plugin.ts");
        kit.app.press("return");
        kit.wait_for("Load this plugin?");
    };
    open();
    kit.app.press("return");
    kit.wait_gone("Load this plugin?");
    assert!(sent(&log, "/admission/project").is_none());
    open();
    kit.app.press("right");
    kit.app.press("return");
    assert_eq!(wait_sent(&kit, &log, "/admission/project").body, json!({ "approve": "d1" }));
}

#[test]
fn an_endpoint_is_saved_after_its_change_is_shown() {
    let (kit, log, _home) = mount(Route::Home);
    kit.tui.keymap.dispatch("model.add", None);
    kit.wait_for("Add your own API endpoint");
    kit.app.press("return");
    kit.wait_for("Name for this endpoint");
    answer_with(&kit, "My Router");
    kit.wait_for("base URL");
    answer_with(&kit, "https://router.test/v1");
    kit.wait_for("model ids");
    answer_with(&kit, "small, large");
    kit.wait_for("API key");
    answer_with(&kit, "secret-key");
    let screen = kit.wait_for("This change is written");
    assert!(!screen.contains("secret-key"));
    kit.app.press("right");
    kit.app.press("return");
    let patch = wait_sent(&kit, &log, "/experimental/config").body;
    assert_eq!(patch["providers"]["my-router"]["models"], json!({ "small": {}, "large": {} }));
    assert!(!patch.to_string().contains("secret-key"));
    assert_eq!(wait_sent(&kit, &log, "/integration/my-router/connect/key").body, json!({ "key": "secret-key" }));
}

#[test]
fn a_found_server_is_reviewed_and_its_keys_asked_before_it_installs() {
    let (kit, log, _home) = mount(Route::Home);
    kit.tui.keymap.dispatch("find.search.home", Some("weather"));
    kit.wait_for("Forecasts");
    kit.app.press("return");
    kit.wait_for("Download it and set it up");
    assert!(sent(&log, "/find/install").is_none());
    kit.app.press("return");
    kit.wait_for("reads WEATHER_KEY");
    answer_with(&kit, "k1");
    assert_eq!(
        wait_sent(&kit, &log, "/find/install").body,
        json!({ "id": "card_1", "secrets": { "WEATHER_KEY": "k1" } })
    );
}

#[test]
fn study_and_steer_reach_the_open_session() {
    let (kit, log, _home) = mount(support::session_route("ses_1"));
    kit.tui.keymap.dispatch("study.toggle", None);
    assert_eq!(
        wait_sent(&kit, &log, "/instructions/entries/study-mode").body,
        json!({ "value": harness_local::STUDY })
    );
    assert!(kit.app.wait_until(WAIT, || kit.tui.data.read(|state| state.session("ses_1").is_some())));
    kit.tui.keymap.dispatch("agent.steer", Some("@one use zod"));
    assert_eq!(wait_sent(&kit, &log, "/session/ses_1/prompt").body, json!({ "text": "use zod" }));
}

#[test]
fn focus_mode_hides_the_sidebar_and_gives_it_back() {
    let (kit, _log, _home) = mount(support::session_route("ses_1"));
    if !kit.tui.frame.sidebar_shown() {
        kit.tui.keymap.dispatch("session.sidebar.toggle", None);
    }
    assert!(kit.app.wait_until(WAIT, || kit.tui.frame.sidebar_shown()));
    kit.tui.keymap.dispatch("session.focus.toggle", None);
    assert!(kit.app.wait_until(WAIT, || !kit.tui.frame.sidebar_shown()));
    kit.tui.keymap.dispatch("session.focus.toggle", None);
    assert!(kit.app.wait_until(WAIT, || kit.tui.frame.sidebar_shown()));
}

#[test]
fn a_blocked_card_offers_no_way_to_place_it() {
    let card = |blocked: bool, findings: Value| {
        let card = json!({ "blocked": blocked, "findings": findings, "plan": { "type": "plugin", "spec": "x" } });
        harness_acts::card_rows(&card).into_iter().map(|row| row.title).collect::<Vec<_>>()
    };
    let finding = json!([{ "severity": "warn", "kind": "network", "detail": "calls out" }]);
    assert_eq!(card(false, json!([]))[..2], ["Download it and set it up", "Cancel"]);
    assert_eq!(card(false, finding.clone())[..2], ["Cancel", "Download it and set it up"]);
    assert!(!card(true, finding).contains(&"Download it and set it up".to_owned()));
}

#[test]
fn text_is_read_as_the_terminal_app_reads_it() {
    use harness_acts::{config_name, endpoints, parse_price, skill_candidate};
    use harness_local::{expand_recipe, laptop_enabled, parse_recipe, recipe_name, steer_target};
    assert_eq!(expand_recipe("Fix $1 in $2", "bug a b"), "Fix bug in a b");
    assert_eq!(expand_recipe("Fix $1 in $2", ""), "Fix  in");
    assert_eq!(expand_recipe("Do $ARGUMENTS", "it now"), "Do it now");
    assert_eq!(expand_recipe("Do", "it"), "Do\n\nit");
    assert_eq!(expand_recipe("Zero $0", "it"), "Zero it");
    let recipe = parse_recipe("r".into(), "---\ndescription: \"a: b\"\nagent: build\n---\n\nGo $1\n");
    assert_eq!((recipe.description.as_str(), recipe.template.as_str()), ("a: b", "Go $1"));
    assert_eq!(recipe_name("My Recipe!").as_deref(), Some("my-recipe"));
    assert_eq!(recipe_name("../../x").as_deref(), Some("x"));
    assert_eq!(recipe_name("  "), None);
    assert_eq!(config_name("My  Router").as_deref(), Some("my-router"));
    assert_eq!(config_name("!!"), None);
    assert_eq!(parse_price("0.3, 1.2"), Some(json!({ "input": 0.3, "output": 1.2 })));
    assert_eq!(parse_price("1, 2, 0.5"), Some(json!({ "input": 1.0, "output": 2.0, "cache": { "read": 0.5 } })));
    assert!(["1", "1,,2", "-1, 2", "a, b", "1,2,3,4", "inf, 1"].iter().all(|text| parse_price(text).is_none()));
    assert_eq!(harness_evolve::split_args(r#"run "hello world" 'a b' --x"#), ["run", "hello world", "a b", "--x"]);
    assert_eq!(harness_evolve::split_args(r#"say "open"#), ["say", "\"open"]);
    assert_eq!(skill_candidate("https://github.com/a/b.git/").unwrap()["name"], "b");
    assert_eq!(skill_candidate("/home/me/skill").unwrap()["source"], "local");
    assert!(skill_candidate("http://github.com/a/b").is_none() && skill_candidate("/").is_none());
    let agents = [("ses_a".to_owned(), "Lead".to_owned()), ("ses_b".to_owned(), "Lead helper".to_owned())];
    assert_eq!(steer_target("@lead  go on", &agents), Some(("ses_a", "Lead", "go on")));
    assert_eq!(steer_target("@helper go", &agents).unwrap().0, "ses_b");
    assert_eq!(steer_target("lead go", &agents), None);
    let config = |laptop: Value| json!([{ "type": "document", "info": { "experimental": { "laptop": true } } }, { "type": "document", "info": { "experimental": { "laptop": laptop } } }]);
    assert!(
        laptop_enabled(&config(json!({}))) && !laptop_enabled(&config(json!(false))) && !laptop_enabled(&json!([]))
    );
    let merged = endpoints(&json!([
        { "type": "document", "info": { "providers": { "r": { "settings": { "baseURL": "https://r" }, "models": { "a": {} } } } } },
        { "type": "directory" },
        { "type": "document", "info": { "providers": { "r": { "name": "R", "models": { "a": {}, "b": {} } } } } },
    ]));
    assert_eq!(merged.len(), 1);
    assert_eq!((merged[0].name.as_str(), merged[0].url.as_str(), merged[0].models.len()), ("R", "https://r", 2));
}

#[test]
fn a_recipe_is_saved_once_and_read_back() {
    let home = opencode_util::temp::tempdir().unwrap();
    let steps = ["Run the tests".to_owned(), "Fix them".to_owned()];
    harness_local::save_recipe(home.path(), "fix", &steps).unwrap();
    let again = harness_local::save_recipe(home.path(), "fix", &["other".to_owned()]);
    assert!(again.unwrap_err().contains("already exists"));
    let found = harness_local::recipes(home.path());
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].name, "fix");
    assert_eq!(found[0].template, "1. Run the tests\n2. Fix them\n\nAdditional context: $ARGUMENTS");
}

#[test]
fn the_kill_switch_is_one_file() {
    let home = opencode_util::temp::tempdir().unwrap();
    let harness = home.path().join("harness");
    harness_local::set_kill(&harness, false).unwrap();
    harness_local::set_kill(&harness, true).unwrap();
    assert!(harness.join("KILL").is_file());
    harness_local::set_kill(&harness, false).unwrap();
    assert!(!harness.join("KILL").exists());
}

#[test]
fn a_replay_lists_agents_by_start() {
    let run = json!({
        "run": { "mission": "Ship", "timeCreated": 1000 },
        "nodes": [
            { "nodeID": "b", "template": "verifier", "timeCreated": 4500, "outcome": "passed", "summary": "good" },
            { "nodeID": "a", "template": "worker", "skill": "docx", "timeCreated": 1000 },
        ],
    });
    let lines = harness_local::replay_lines(&run);
    assert_eq!(lines[2..], ["+0.0s  a (worker, docx): running", "+3.5s  b (verifier): passed", "    good"]);
    assert_eq!(harness_studio::findings(&json!({ "items": [{ "scope": "run", "summary": "x" }] })).len(), 1);
    assert_eq!(
        harness_local::measured(&[1.0, 60.0], 2.0, 1048576.0)[0],
        "Screen loop delay: p95 60.0 ms, max 60.0 ms (✗ over the 50 ms budget)"
    );
}

#[test]
fn copied_texts_are_the_terminal_apps_own() {
    let system = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tui/src/feature-plugins/system");
    let read = |file: &str| std::fs::read_to_string(system.join(file)).unwrap();
    let study = read("study-mode.tsx");
    for line in harness_local::STUDY.lines() {
        assert!(study.contains(&serde_json::to_string(line).unwrap()), "{line}");
    }
    let how = read("how.tsx");
    let guide: Vec<Value> = serde_json::from_str(include_str!("../../src/dialogs/harness_guide.json")).unwrap();
    assert_eq!(guide.len(), how.matches("\n    keywords: [").count());
    for topic in &guide {
        for key in ["id", "title", "summary"] {
            assert!(how.contains(&topic[key].to_string()), "{key} of {}", topic["id"]);
        }
    }
    let ultimate = read("ultimate.tsx");
    let prompt = harness_local::ultimate_prompt("${input.profile}", "${input.watchMode}");
    assert!(prompt.lines().all(|line| ultimate.contains(line)), "{prompt}");
    assert_eq!(harness_local::guide_topic("how do I use the board")["id"], "board");
}
