//! The harness screens: one read-only page per command over the server's own data, the execution mode picker, and the
//! menu of every harness command.

use opencode_tui_ui::keymap::Slash;

use super::harness_kit::{self as kit, directory, need_session, session};
use crate::prelude::*;

/// Command, slash name, title, path, and whether the page belongs to the open session. Commands keep the terminal app's names.
type Page = (&'static str, &'static str, &'static str, &'static str, bool);

pub const PAGES: &[Page] = &[
    ("admission.admit", "admit", "Extensions waiting for review", "/api/experimental/admission", false),
    ("app.connect", "apps", "Apps and capabilities", "/api/experimental/orchestration/capabilities", false),
    ("artifacts.open", "artifacts", "Artifacts", "/api/experimental/orchestration/artifacts", true),
    ("blackboard.open", "blackboard", "Blackboard", "/api/experimental/orchestration/blackboard", true),
    ("blocks.answer", "blocks", "Blocked calls", "/api/experimental/block", false),
    ("orchestration.board", "board", "Orchestration board", "/api/experimental/harness/snapshot", true),
    ("center.center", "center", "Harness center", "/api/experimental/control/system", false),
    ("session.changes", "changes", "Changes of this session", "/api/experimental/change/{sessionID}", true),
    ("center.connections", "connections", "Connections", "/api/integration", false),
    ("orchestration.context", "context", "Context of this session", "/api/experimental/orchestration/context", true),
    ("system.doctor", "doctor", "Doctor", "/api/experimental/control/health", false),
    ("orchestration.floor", "floor", "Agents at work", "/api/experimental/harness/snapshot", true),
    ("intelligence.search", "knowledge", "Knowledge index", "/api/experimental/knowledge/status", false),
    ("learning.studio", "learning", "Learning", "/api/experimental/learning/status", false),
    ("orchestration.memory", "memory", "Memory", "/api/experimental/memory", false),
    ("home.needs-you", "needs", "Sessions that need you", "/api/experimental/harness/asks", false),
    ("nexus.open", "nexus", "Workflow of this session", "/api/experimental/harness/snapshot", true),
    ("packs.pick", "packs", "Workload packs", "/api/experimental/packs", false),
    ("intelligence.patterns", "patterns", "Learned entries", "/api/experimental/learning/entries", false),
    ("skills.pool", "pool", "Skill pool", "/api/experimental/skillpool", false),
    ("recovery.view", "recovery", "Recovery", "/api/experimental/orchestration/recovery/history", false),
    ("run.report", "report", "Report of this session", "/api/experimental/session/{sessionID}/report", true),
    ("runtime.view", "runtime", "Background work", "/api/experimental/job", false),
    ("safety.switches", "safety", "Switches", "/api/experimental/flag/state", false),
    ("system.security", "security", "Security log", "/api/experimental/control/audit", false),
    ("system.center", "system", "System", "/api/experimental/control/system", false),
    ("harness.versions", "versions", "Versions", "/api/experimental/versions", false),
    ("orchestration.why", "why", "Why it was handled this way", "/api/experimental/orchestration/why", true),
];

const MODES: [(&str, &str); 5] = [
    ("auto", "Auto: chosen for each request"),
    ("direct", "Mode 1 · Direct"),
    ("specialized", "Mode 2 · Specialized"),
    ("orchestrated", "Mode 3 · Orchestrated"),
    ("quality_first", "Mode 4 · Quality First"),
];
const GROUP: &str = "Harness";
const MENU: &str = "harness.menu";
const MODE_PATH: &str = "/api/experimental/intelligence/mode";
const MAX_LINES: usize = 400;
const MAX_TEXT: usize = 240;
const NOTE: &str = "Read only. Use the opencode terminal app to act on it.";

pub fn install(tui: &Rc<Tui>) {
    let mut commands: Vec<TuiCommand> = PAGES
        .iter()
        .map(|page| {
            let slash = if page.1 == "apps" { Slash::new(page.1).aliases(["connect-app"]) } else { page.1.into() };
            kit::command(tui, page.0, page.2, GROUP, slash, |tui, _| show(tui, page))
        })
        .collect();
    commands.push(kit::command(tui, "center.exec-mode", "Execution mode", GROUP, "exec-mode", |tui, _| pick_mode(tui)));
    let menu_slash = Slash::new("harness").aliases(["menu"]);
    commands.push(kit::command(tui, MENU, "Harness screens", GROUP, menu_slash, |tui, _| menu(tui)));
    commands.extend(super::harness_acts::commands(tui));
    commands.extend(super::harness_evolve::commands(tui));
    commands.extend(super::harness_local::commands(tui));
    commands.extend(super::harness_studio::commands(tui));
    tui.keymap.install("harness", [KeymapLayer::global(commands)]);
}

pub(super) fn show(tui: &Tui, page: &'static Page) {
    let (_, _, title, path, scoped) = *page;
    let session = session(tui);
    if scoped && need_session(tui).is_none() {
        return;
    }
    let path = path.replace("{sessionID}", session.as_deref().unwrap_or_default());
    let query = session.filter(|_| scoped).map(|session| ("sessionID", session)).into_iter().collect();
    let request = kit::request(tui.data.client().clone(), "GET", path, query, directory(tui), None);
    kit::page(tui, title, NOTE, Box::pin(async move { request.await.map(|value| lines(&value)) }));
}

fn menu(tui: &Tui) {
    let commands = tui.keymap.commands().into_iter();
    let commands = commands.filter(|command| command.group.as_deref() == Some(GROUP) && command.enabled);
    let rows = commands
        .filter(|command| command.id != MENU)
        .map(|command| {
            let slash = command.slash.map(|slash| format!("/{}", slash.name)).unwrap_or_default();
            kit::row(command.title.unwrap_or_default(), slash, move |tui| {
                tui.dialogs.clear();
                tui.keymap.dispatch(&command.id, None);
            })
        })
        .collect();
    kit::menu(tui, "Harness screens", rows);
}

fn pick_mode(tui: &Tui) {
    let Some(session) = need_session(tui) else { return };
    kit::get_with(tui, MODE_PATH, vec![("sessionID", session.clone())], move |tui, state| {
        mode_dialog(tui, session, state["preference"].as_str().unwrap_or("auto").to_owned());
    });
}

fn mode_dialog(tui: &Tui, session: String, current: String) {
    tui.dialogs.replace(
        bind!(tui, |tui, cx| {
            let options =
                MODES.iter().map(|(id, title)| SelectOption::new((*title).to_owned(), (*id).to_owned())).collect();
            let mut props = SelectProps::new("Execution mode", options);
            props.current = Some(current.clone());
            let session = session.clone();
            props.on_select = Some(Rc::new(bind!(tui, |tui, option: &SelectOption<String>| {
                set_mode(&tui, session.clone(), option.value.clone());
                tui.dialogs.clear();
            })));
            select::select(cx, props).0
        }, else View::new(&cx.app)),
        None,
        DialogOptions::default(),
    );
}

fn set_mode(tui: &Tui, session: String, mode: String) {
    let body = json!({ "sessionID": session, "mode": mode });
    kit::ask_server(tui, "POST", MODE_PATH, vec![], Some(body), |tui, reply| {
        if let Err(error) = reply {
            tui.toasts.error(error);
        }
    });
}

/// A reply as indented text: names and values, lists with dashes, empty parts left out.
pub fn lines(reply: &Value) -> Vec<String> {
    let mut out = Vec::new();
    write(&mut out, reply.get("data").unwrap_or(reply), 0);
    if out.is_empty() {
        out.push("Nothing here yet".to_owned());
    }
    if out.len() > MAX_LINES {
        let more = out.len() - MAX_LINES;
        out.truncate(MAX_LINES);
        out.push(format!("… {more} more lines"));
    }
    out
}

fn scalar(value: &Value) -> Option<String> {
    match value {
        Value::Bool(value) => Some(if *value { "yes" } else { "no" }.to_owned()),
        Value::Number(value) => Some(value.to_string()),
        Value::String(value) if !value.is_empty() => {
            let line = value.split_whitespace().collect::<Vec<_>>().join(" ");
            Some(if line.chars().count() > MAX_TEXT {
                line.chars().take(MAX_TEXT).chain(['…']).collect()
            } else {
                line
            })
        }
        _ => None,
    }
}

fn write(out: &mut Vec<String>, value: &Value, depth: usize) {
    let pad = "  ".repeat(depth);
    match value {
        Value::Object(map) => {
            for (key, value) in map {
                if let Some(text) = scalar(value) {
                    out.push(format!("{pad}{key}: {text}"));
                    continue;
                }
                let at = out.len();
                write(out, value, depth + 1);
                if out.len() > at {
                    out.insert(at, format!("{pad}{key}"));
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                if let Some(text) = scalar(item) {
                    out.push(format!("{pad}- {text}"));
                    continue;
                }
                let at = out.len();
                write(out, item, depth + 1);
                if let Some(first) = out.get_mut(at) {
                    *first = format!("{pad}- {}", first.trim_start());
                }
            }
        }
        value => out.extend(scalar(value).map(|text| format!("{pad}{text}"))),
    }
}
