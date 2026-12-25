//! The harness pages and the execution mode picker.

use crate::support::{self, Fake, Harness, Log, WAIT};

use std::sync::Arc;

use opencode_tui::dialogs::harness::{PAGES, lines};
use opencode_tui::{Args, Deps, Route};
use serde_json::json;

const DIRECTORY: &str = "/tmp/opencode/app";

fn mount(route: Route) -> (Harness, Log, opencode_util::temp::TempDir) {
    let home = opencode_util::temp::tempdir().unwrap();
    let fake = Fake::new(move |seen| match (seen.method.as_str(), seen.path.as_str()) {
        ("GET", "/api/experimental/control/health") => (
            200,
            support::list(DIRECTORY, json!({ "sandbox": { "available": true, "detail": "bwrap confines shells" } })),
        ),
        ("GET" | "POST", "/api/experimental/intelligence/mode") => {
            (200, support::list(DIRECTORY, json!({ "preference": "auto", "history": [] })))
        }
        ("GET", "/api/session/ses_1") => (200, json!({ "data": support::session("ses_1", "One") })),
        ("GET", "/api/session/ses_1/message") => (200, json!({ "data": [], "cursor": {} })),
        _ => support::base(seen, DIRECTORY),
    });
    let log = fake.log();
    let deps = Deps {
        directory: DIRECTORY.into(),
        config: support::config(support::decode(r#"{ "theme": { "name": "opencode", "mode": "dark" } }"#)),
        roots: support::roots(support::home_paths(home.path()), "test"),
        route,
        ..support::deps(Arc::new(fake))
    };
    (support::mount_on(support::dark_app(100, 30), deps, Args::default()), log, home)
}

#[test]
fn every_page_has_its_command_and_shows_what_the_server_says() {
    let (kit, log, _home) = mount(Route::Home);
    let commands = kit.tui.keymap.commands();
    for (id, name, ..) in PAGES.iter().copied().chain([("center.exec-mode", "exec-mode", "", "", true)]) {
        let command = commands.iter().find(|command| command.id == id).unwrap_or_else(|| panic!("{id} is missing"));
        assert_eq!(command.slash.as_ref().map(|slash| slash.name.as_str()), Some(name));
    }
    kit.tui.keymap.dispatch("harness.menu", None);
    kit.wait_for("Harness screens");
    kit.app.type_text("doctor");
    kit.wait_gone("Backups");
    kit.app.press("return");
    kit.wait_for("detail: bwrap confines shells");
    kit.wait_for("Read only.");
    kit.app.press("escape");
    kit.wait_gone("bwrap confines shells");
    kit.tui.keymap.dispatch("orchestration.why", None);
    kit.wait_for("Open a session first");
    assert!(!log.lock().unwrap().iter().any(|seen| seen.path.ends_with("/orchestration/why")));
}

#[test]
fn the_mode_picker_sends_the_chosen_mode_for_the_open_session() {
    let (kit, log, _home) = mount(support::session_route("ses_1"));
    kit.tui.keymap.dispatch("center.exec-mode", None);
    kit.wait_for("Mode 4 · Quality First");
    kit.app.type_text("quality");
    kit.wait_gone("Mode 1 · Direct");
    kit.app.press("return");
    let sent = || {
        log.lock()
            .unwrap()
            .iter()
            .find(|seen| seen.method == "POST" && seen.path.ends_with("/mode"))
            .map(|seen| seen.body.clone())
    };
    assert!(kit.app.wait_until(WAIT, || sent().is_some()));
    assert_eq!(sent(), Some(json!({ "sessionID": "ses_1", "mode": "quality_first" })));
}

#[test]
fn a_reply_becomes_readable_lines() {
    let reply = json!({ "location": {}, "data": {
        "runs": [{ "id": "orn_1", "nodes": ["worker", "verifier"], "error": null }, { "id": "orn_2", "nodes": [] }],
        "empty": [], "live": true, "note": "two\n  words",
    } });
    assert_eq!(
        lines(&reply),
        [
            "runs",
            "  - id: orn_1",
            "    nodes",
            "      - worker",
            "      - verifier",
            "  - id: orn_2",
            "live: yes",
            "note: two words"
        ]
    );
    assert_eq!(lines(&json!({ "data": [] })), ["Nothing here yet"]);
    assert_eq!(lines(&json!({ "data": (0..500).collect::<Vec<_>>() })).last().unwrap(), "… 100 more lines");
}
