//! Harness commands about this terminal and the open session: focus, view, keys, performance, the guide, recipes, study
//! mode, steering, replay and laptop mode.

use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::Instant;

use opencode_tui_ui::keymap::Slash;
use regex::Regex;

use super::harness_kit::{self as kit, Question, Row, command, list, need_session, question, row, text};
use super::settings::{self, set_path};
use crate::prelude::*;

pub fn commands(tui: &Rc<Tui>) -> Vec<TuiCommand> {
    let open =
        |id: &str, title: &str, slash: Slash, run: fn(&Tui, &str)| command(tui, id, title, "Harness", slash, run);
    let arguments = |name: &str| Slash::new(name).arguments();
    let in_session = Condition::when(bind!(tui, |tui| kit::session(&tui).is_some()));
    vec![
        open("session.focus.toggle", "Focus mode: hide the tabs and the sidebar", "focus".into(), |tui, _| focus(tui))
            .enabled(in_session),
        open("view.choose", "Choose the view: simple, normal or expert", "view".into(), |tui, _| view(tui)),
        open("keys.show", "Show the keyboard map", "keys".into(), |tui, _| keys(tui)),
        open("perf.show", "Performance of this terminal client", "perf".into(), |tui, _| perf(tui)),
        open("opencode.mode", "Permission mode: ask or auto accept", "mode".into(), |tui, _| {
            settings::show(tui, Some("session.permissions"));
        }),
        open("help.how", "Ask the harness guide", arguments("how"), how),
        open("recipe.manage", "Save, list or run recipes", arguments("recipe"), recipe),
        open("study.toggle", "Study mode (teach while you work)", "study".into(), |tui, _| study(tui)),
        open("agent.steer", "Steer an agent of this session", arguments("steer"), steer),
        open("orchestration.replay", "Replay a finished run", "replay".into(), |tui, _| replay(tui)),
        open("ultimate.open", "Ultimate / Laptop Mode", "ultimate".into(), |tui, _| ultimate(tui)),
    ]
}

fn focus(tui: &Tui) {
    let Some(session) = need_session(tui) else { return };
    tui.dialogs.clear();
    crate::frame::toggle_focused(tui, session);
}

/// Title, description, then `verbosity`, `thinking`, `sidebar` and `tps`.
const LEVELS: [(&str, &str, &str, &str, &str, bool); 3] = [
    ("Simple", "Short summaries of the work, no sidebar", "low", "hide", "hide", false),
    ("Normal", "Summaries of the work, with the sidebar", "low", "hide", "auto", true),
    ("Expert", "Every step opened, with the model's thinking", "high", "show", "auto", true),
];

fn view(tui: &Tui) {
    let mut rows: Vec<Row> = LEVELS
        .iter()
        .map(|&(title, about, verbosity, thinking, sidebar, tps)| {
            row(title, about, move |tui| {
                let change = move |draft: &mut Value| {
                    set_path(draft, &["session", "verbosity"], json!(verbosity));
                    set_path(draft, &["session", "thinking"], json!(thinking));
                    set_path(draft, &["session", "sidebar"], json!(sidebar));
                    set_path(draft, &["session", "tps"], json!(tps));
                };
                settings::update(tui, change);
                tui.dialogs.clear();
                kit::say(tui, format!("{title} view on"));
            })
        })
        .collect();
    let moving = tui.config().info.animations.unwrap_or(true);
    rows.push(row(format!("Animations: {}", if moving { "on" } else { "off" }), "At any level", move |tui| {
        settings::update(tui, move |draft| set_path(draft, &["animations"], json!(!moving)));
        tui.dialogs.clear();
        kit::say(tui, format!("Animations {}", if moving { "off" } else { "on" }));
    }));
    kit::menu(tui, "View", rows);
}

fn keys(tui: &Tui) {
    let rows = tui
        .keymap
        .commands()
        .into_iter()
        .filter_map(|command| {
            let mut keys = tui.keymap.shortcuts(&command.id);
            let mut seen = std::collections::HashSet::new();
            keys.retain(|key| seen.insert(key.clone()));
            let title = command.title.unwrap_or_else(|| command.id.clone());
            (!keys.is_empty()).then(|| row(title, keys.join(" · "), |tui| tui.dialogs.clear()))
        })
        .collect();
    kit::menu(tui, "Keys", rows);
}

const TICK: Duration = Duration::from_millis(10);
const TICKS: usize = 200;
const LOOP_BUDGET_MS: f64 = 50.0;

struct Measure {
    started: Instant,
    cpu: f64,
    last: Cell<Instant>,
    delays: RefCell<Vec<f64>>,
}

fn perf(tui: &Tui) {
    let now = Instant::now();
    kit::text_page(tui, "Performance", vec!["Measuring for two seconds…".to_owned()]);
    tick(
        tui,
        Rc::new(Measure {
            started: now,
            cpu: crate::features::devtools::cpu_time(),
            last: Cell::new(now),
            delays: RefCell::default(),
        }),
    );
}

fn tick(tui: &Tui, measure: Rc<Measure>) {
    tui.app.spawn(
        async { tokio::time::sleep(TICK).await },
        bind!(tui, |tui, _, _| {
            let now = Instant::now();
            let late = now.duration_since(measure.last.replace(now)).saturating_sub(TICK);
            measure.delays.borrow_mut().push(late.as_secs_f64() * 1000.0);
            if !tui.dialogs.is_open() {
                return;
            }
            if measure.delays.borrow().len() < TICKS {
                return tick(&tui, measure);
            }
            let cpu = (crate::features::devtools::cpu_time() - measure.cpu) / measure.started.elapsed().as_secs_f64();
            let lines = measured(&measure.delays.borrow(), cpu * 100.0, crate::features::devtools::memory());
            kit::text_page(&tui, "Performance", lines);
        }),
    );
}

/// The screen loop's delay against the terminal app's input budget, with what the process uses.
pub fn measured(delays: &[f64], cpu: f64, memory: f64) -> Vec<String> {
    let mut sorted = delays.to_vec();
    sorted.sort_by(f64::total_cmp);
    let p95 = sorted.get(sorted.len() * 95 / 100).copied().unwrap_or_default();
    let max = sorted.last().copied().unwrap_or_default();
    let verdict = if p95 < LOOP_BUDGET_MS { "✓ within" } else { "✗ over" };
    vec![
        format!("Screen loop delay: p95 {p95:.1} ms, max {max:.1} ms ({verdict} the {LOOP_BUDGET_MS} ms budget)"),
        format!("CPU: {cpu:.1}%"),
        format!("Memory: {:.0} MB", memory / 1024.0 / 1024.0),
    ]
}

static GUIDE: LazyLock<Vec<Value>> =
    LazyLock::new(|| serde_json::from_str(include_str!("harness_guide.json")).expect("the guide is JSON"));

/// The guide's topic that answers a question best, scored as the terminal app scores it.
pub fn guide_topic(question: &str) -> &'static Value {
    let question = question.to_lowercase();
    let tokens: Vec<&str> = question
        .split(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '_' | '/' | '-')))
        .filter(|token| token.len() > 1)
        .collect();
    let score = |topic: &Value| -> usize {
        let (title, summary) = (text(topic, "title").to_lowercase(), text(topic, "summary").to_lowercase());
        let known = |token: &str| {
            list(topic, "keywords")
                .iter()
                .filter_map(Value::as_str)
                .any(|word| word == token || token.len() >= 4 && word.starts_with(token))
        };
        tokens
            .iter()
            .map(|token| {
                4 * usize::from(known(token))
                    + 3 * usize::from(title.contains(token))
                    + usize::from(summary.contains(token))
            })
            .sum()
    };
    GUIDE.iter().rev().max_by_key(|topic| score(topic)).expect("the guide has topics")
}

fn how(tui: &Tui, input: &str) {
    if input.is_empty() {
        return kit::ask(
            tui,
            question("Ask the harness guide", "e.g. how do I toggle safety switches?"),
            |tui, text| {
                how(tui, &text);
            },
        );
    }
    let topic = guide_topic(input);
    let mut rows = Vec::new();
    if let Some(command) = topic["commandId"].as_str() {
        rows.push(row(format!("Open {}", text(topic, "commandLabel")), text(topic, "title"), move |tui| {
            tui.dialogs.clear();
            tui.keymap.dispatch(command, None);
        }));
    }
    rows.push(row("Read the answer", text(topic, "summary"), move |tui| {
        kit::text_page(tui, text(topic, "title"), vec![text(topic, "summary").to_owned()]);
    }));
    rows.push(row("Ask another question", "", |tui| how(tui, "")));
    kit::menu(tui, text(topic, "title"), rows);
}

static PLACEHOLDER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\$(\d+|ARGUMENTS)\b").expect("a pattern"));

#[derive(Clone, Debug, PartialEq)]
pub struct Recipe {
    pub name: String,
    pub description: String,
    pub template: String,
}

pub fn parse_recipe(name: String, content: &str) -> Recipe {
    let content = content.replace("\r\n", "\n");
    let parts = content.strip_prefix("---\n").and_then(|rest| rest.split_once("\n---\n"));
    let (head, template) = parts.unwrap_or(("", &content));
    let description = head.lines().find_map(|line| line.strip_prefix("description:")).unwrap_or_default().trim();
    let description = serde_json::from_str(description).unwrap_or_else(|_| description.to_owned());
    Recipe { name, description, template: template.trim().to_owned() }
}

/// `$1` and `$ARGUMENTS` filled in: the last number takes every argument left, and a recipe without either gets them at its end.
pub fn expand_recipe(template: &str, arguments: &str) -> String {
    let words: Vec<&str> = arguments.split_whitespace().collect();
    let joined = words.join(" ");
    let number = |found: &regex::Captures| found[1].parse::<usize>().ok();
    let last = PLACEHOLDER.captures_iter(template).filter_map(|found| number(&found)).max();
    let filled = PLACEHOLDER.replace_all(template, |found: &regex::Captures| match number(found) {
        None => joined.clone(),
        Some(at) if Some(at) == last => words.get(at.saturating_sub(1)..).unwrap_or_default().join(" "),
        Some(at) => at.checked_sub(1).and_then(|at| words.get(at)).copied().unwrap_or_default().to_owned(),
    });
    if !PLACEHOLDER.is_match(template) && !joined.is_empty() {
        return format!("{filled}\n\n{joined}").trim().to_owned();
    }
    filled.trim().to_owned()
}

pub fn recipe_name(raw: &str) -> Option<String> {
    let name: String = raw
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '_' | '-') { c } else { '-' })
        .collect();
    let name = name.trim_matches('-').to_owned();
    (name.len() <= 64 && name.starts_with(|c: char| c.is_ascii_alphanumeric())).then_some(name)
}

pub fn render_recipe(name: &str, steps: &[String]) -> String {
    let steps: Vec<String> = steps.iter().enumerate().map(|(at, step)| format!("{}. {step}", at + 1)).collect();
    let mut body = steps.join("\n");
    if !body.contains("$ARGUMENTS") {
        body.push_str("\n\nAdditional context: $ARGUMENTS");
    }
    format!("---\ndescription: Saved recipe from session ({name})\n---\n\n{body}\n")
}

pub fn recipes(root: &Path) -> Vec<Recipe> {
    fn walk(base: &Path, dir: &Path, found: &mut Vec<Recipe>) {
        for path in std::fs::read_dir(dir).into_iter().flatten().flatten().map(|entry| entry.path()) {
            if path.is_dir() && !path.is_symlink() {
                walk(base, &path, found);
            } else if path.extension().is_some_and(|extension| extension == "md")
                && let (Ok(name), Ok(content)) = (path.strip_prefix(base), std::fs::read_to_string(&path))
            {
                found.push(parse_recipe(name.with_extension("").to_string_lossy().replace('\\', "/"), &content));
            }
        }
    }
    let mut found = Vec::new();
    for folder in ["command", "commands"] {
        let base = root.join(".opencode").join(folder);
        walk(&base, &base, &mut found);
    }
    found.sort_by(|a, b| a.name.cmp(&b.name));
    found
}

/// Never writes over a recipe that is there.
pub fn save_recipe(root: &Path, name: &str, steps: &[String]) -> Result<PathBuf, String> {
    let dir = root.join(".opencode").join("commands");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let path = dir.join(format!("{name}.md"));
    let mut file = std::fs::File::create_new(&path).map_err(|error| match error.kind() {
        std::io::ErrorKind::AlreadyExists => format!("/{name} already exists; choose another name"),
        _ => error.to_string(),
    })?;
    std::io::Write::write_all(&mut file, render_recipe(name, steps).as_bytes()).map_err(|error| error.to_string())?;
    Ok(path)
}

fn recipe(tui: &Tui, input: &str) {
    let mut words = input.splitn(2, char::is_whitespace);
    let (head, rest) =
        (words.next().unwrap_or_default().to_owned(), words.next().unwrap_or_default().trim().to_owned());
    if head == "save" {
        return save_session(tui, rest);
    }
    let (name, arguments) = match head.as_str() {
        "" | "list" => (String::new(), String::new()),
        "run" => {
            let (name, arguments) = rest.split_once(char::is_whitespace).unwrap_or((&rest, ""));
            (name.to_owned(), arguments.to_owned())
        }
        _ => (head, rest),
    };
    let root = PathBuf::from(kit::directory(tui));
    tui.app.spawn(
        async move { tokio::task::spawn_blocking(move || recipes(&root)).await },
        bind!(tui, |tui, _, found| {
            let found = found.unwrap_or_default();
            if name.is_empty() {
                return recipe_menu(&tui, found);
            }
            match found.into_iter().find(|recipe| recipe.name == name) {
                Some(recipe) => run_recipe(&tui, &recipe, &arguments),
                None => tui.toasts.error(format!("Recipe \"{name}\" not found")),
            }
        }),
    );
}

fn recipe_menu(tui: &Tui, found: Vec<Recipe>) {
    let about = "Writes a command file under .opencode/commands/";
    let mut rows = vec![row("Save this session as a recipe", about, |tui| save_session(tui, String::new()))];
    rows.extend(found.into_iter().map(|recipe| {
        row(format!("/{}", recipe.name), recipe.description.clone(), move |tui| {
            if !PLACEHOLDER.is_match(&recipe.template) {
                return run_recipe(tui, &recipe, "");
            }
            let recipe = recipe.clone();
            let title = format!("Run /{}", recipe.name);
            let question = Question { may_be_empty: true, ..question(title, "Arguments") };
            kit::ask(tui, question, move |tui, arguments| run_recipe(tui, &recipe, &arguments));
        })
        .under("Saved recipes")
    }));
    kit::menu(tui, "Recipes", rows);
}

fn run_recipe(tui: &Tui, recipe: &Recipe, arguments: &str) {
    let Some(session) = need_session(tui) else { return };
    let text = expand_recipe(&recipe.template, arguments);
    kit::send_prompt(tui, &session, &text, format!("Running recipe /{}", recipe.name));
}

fn save_session(tui: &Tui, name: String) {
    let Some(session) = need_session(tui) else { return };
    let question = Question { value: Some(name), ..question("Save session as recipe", "recipe-name") };
    kit::ask(tui, question, move |tui, name| {
        let Some(name) = recipe_name(&name) else {
            return tui.toasts.error("Use letters, digits, hyphens or underscores");
        };
        let steps: Vec<String> = tui.data.read(|state| {
            let user = state.messages(&SessionID(session.clone())).iter().filter_map(|message| match message {
                SessionMessageInfo::User(message) => Some(message.text.trim().to_owned()),
                _ => None,
            });
            user.filter(|text| !text.is_empty()).collect()
        });
        if steps.is_empty() {
            return tui.toasts.error("This session has no prompts to save");
        }
        let root = PathBuf::from(kit::directory(tui));
        tui.dialogs.clear();
        tui.app.spawn(
            async move { tokio::task::spawn_blocking(move || save_recipe(&root, &name, &steps)).await },
            bind!(tui, |tui, _, saved| match saved.unwrap_or_else(|error| Err(error.to_string())) {
                Ok(path) => kit::say(&tui, format!("Saved to {}", path.display())),
                Err(error) => tui.toasts.error(error),
            }),
        );
    });
}

pub const STUDY: &str = "Study mode is on. The person is learning, so teach while you work instead of only delivering.
Before any edit, state the plan and why, and ask what they expect it to do. Wait for their guess before you continue.
Before running a test or command, ask what they expect it to print, then compare it with the real output.
For an exercise or a bug they are working on, give help in steps: a nudge first, then a hint, then a partial answer, and the full answer only when they ask for it.
After a change they accept, ask three short questions about it that the diff itself can answer, and check their answers against the diff.
If the project has scripts/learn.ts, save each of those questions with `bun scripts/learn.ts add \"<question>\" \"<answer>\"` so it comes back for review, and offer `bun scripts/learn.ts drill <dir> \"<test command>\"` when they want practice finding a bug.
If they say a file is theirs to write, explain and review it but do not write the code.";

fn study(tui: &Tui) {
    let Some(session) = need_session(tui) else { return };
    let entries = format!("/api/experimental/session/{}/instructions/entries", kit::part(&session));
    kit::get(tui, entries.clone(), move |tui, found| {
        let on = found.as_array().is_some_and(|found| found.iter().any(|entry| entry["key"] == "study-mode"));
        let (method, body, done) = match on {
            true => ("DELETE", None, "Study mode off for this session"),
            false => {
                ("PUT", Some(json!({ "value": STUDY })), "Study mode on for this session. /study again to turn it off")
            }
        };
        kit::act(tui, method, format!("{entries}/study-mode"), body, "Not switched", |_| Ok(done.to_owned()));
    });
}

/// The session's agents, the one that leads first: session, then name.
fn agents(tui: &Tui, session: &str) -> Vec<(String, String)> {
    tui.data.read(|state| {
        let family = state.family(&SessionID(session.to_owned())).iter().enumerate();
        family
            .map(|(at, id)| {
                let title =
                    state.session(id).and_then(|info| info.title.clone()).filter(|title| !title.trim().is_empty());
                (id.to_string(), title.unwrap_or_else(|| if at == 0 { "lead".into() } else { format!("worker-{at}") }))
            })
            .collect()
    })
}

/// `@name message`: exact names and ids first, then a part of the name or the start of the id.
pub fn steer_target<'a>(input: &'a str, agents: &'a [(String, String)]) -> Option<(&'a str, &'a str, &'a str)> {
    let (target, message) = input.strip_prefix('@')?.split_once(char::is_whitespace)?;
    let target = target.to_lowercase();
    let lower = |(id, name): &(String, String)| (id.to_lowercase(), name.to_lowercase());
    let exact = |agent: &&(String, String)| {
        let (id, name) = lower(agent);
        id == target || name == target
    };
    let near = |agent: &&(String, String)| {
        let (id, name) = lower(agent);
        name.contains(&target) || id.starts_with(&target)
    };
    let (id, name) = agents.iter().find(exact).or_else(|| agents.iter().find(near))?;
    Some((id, name, message.trim()))
}

fn steer(tui: &Tui, input: &str) {
    let Some(session) = need_session(tui) else { return };
    let agents = agents(tui, &session);
    if let Some((id, name, message)) = steer_target(input, &agents) {
        return kit::send_prompt(tui, id, message, format!("Steered {name}"));
    }
    if !input.is_empty() {
        tui.toasts.error("No agent matched. Write @name and then the message, or pick one here");
    }
    let rows = agents
        .into_iter()
        .map(|(id, name)| {
            row(name.clone(), id.clone(), move |tui| {
                let (id, name) = (id.clone(), name.clone());
                kit::ask(
                    tui,
                    question(format!("Steer {name}"), "e.g. use zod for schema validation"),
                    move |tui, text| {
                        kit::send_prompt(tui, &id, &text, format!("Steered {name}"));
                    },
                );
            })
        })
        .collect();
    kit::menu(tui, "Steer an agent", rows);
}

fn replay(tui: &Tui) {
    let Some(session) = need_session(tui) else { return };
    kit::get_with(tui, "/api/experimental/orchestration/runs", vec![("sessionID", session)], |tui, runs| {
        let runs = runs.as_array().cloned().unwrap_or_default();
        if runs.is_empty() {
            return kit::text_page(tui, "Replay", vec!["No orchestrated run in this session yet".to_owned()]);
        }
        let rows = runs
            .into_iter()
            .map(|run| {
                let outcome = run["run"]["outcome"].as_str().unwrap_or("running").to_owned();
                row(text(&run["run"], "mission").to_owned(), outcome, move |tui| {
                    kit::text_page(tui, "Replay", replay_lines(&run));
                })
            })
            .collect();
        kit::menu(tui, "Replay a run", rows);
    });
}

/// A run's agents in the order they started, with the time since the run began and how each ended.
pub fn replay_lines(run: &Value) -> Vec<String> {
    let at = |value: &Value| value["timeCreated"].as_i64().unwrap_or_default();
    let origin = at(&run["run"]);
    let mut nodes: Vec<&Value> = list(run, "nodes").iter().collect();
    nodes.sort_by_key(|node| at(node));
    let mut lines = vec![text(&run["run"], "mission").to_owned(), String::new()];
    for node in nodes {
        let seconds = (at(node) - origin).max(0) as f64 / 1000.0;
        let kind = ["template", "skill", "model"].map(|key| text(node, key));
        let kind = kind.into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(", ");
        let outcome = node["outcome"].as_str().unwrap_or("running");
        lines.push(format!("+{seconds:.1}s  {} ({kind}): {outcome}", text(node, "nodeID")));
        if let Some(summary) = node["summary"].as_str() {
            lines.push(format!("    {summary}"));
        }
    }
    lines
}

const DOCTOR: &str = "Run laptop_doctor (read-only) and summarize readiness, missing tools, and exact owner commands if anything needs setup.";
const LIVE: &str = "Live mode: control my REAL desktop, my actual pointer and keyboard, in real time, doing what I tell you.
1. Run laptop_doctor and confirm a real-seat input driver (portal or uinput) works. Do not start a workspace; if one exists, run laptop_virtual stop first.
2. Prefer commands over screenshots: shell tools (D-Bus, wpctl, nmcli, xdg-open, ydotool), laptop_system for windows, and laptop_desktop for apps by element name. Use laptop_input and laptop_screen only when those cannot do it. Check what exists with `command -v` first. Say what you are about to do before pointer or key actions.
3. Ask me what to do now, then do it. Stop and ask before anything irreversible (sending, deleting, buying, submitting). Never type into password fields.
I can stop you at any moment with Ctrl+Alt+Esc.";

pub fn ultimate_prompt(profile: &str, watch: &str) -> String {
    format!(
        "Start Ultimate / Laptop Mode with access profile \"{profile}\" and watch mode \"{watch}\".
1. Run laptop_doctor first to confirm the desktop, capture, and input drivers are ready.
2. Start an isolated nested workspace (laptop_virtual action=\"start\", persistent=true).
3. Create a structured plan with laptop_plan before taking actions, verify every step with laptop_verify, and report status."
    )
}

/// Whether the last config document that sets `experimental.laptop` turns it on.
pub fn laptop_enabled(config: &Value) -> bool {
    let documents = config.as_array().map_or(&[][..], Vec::as_slice).iter();
    let set = documents.filter_map(|entry| entry["info"]["experimental"].get("laptop")).next_back();
    set.is_some_and(|value| *value == true || value.is_object())
}

fn ultimate(tui: &Tui) {
    kit::get(tui, "/api/config", |tui, config| {
        let mut rows = Vec::new();
        if laptop_enabled(&config) {
            let start = |title: &str, about: &str, prompt: String| row(title, about, move |tui| laptop(tui, &prompt));
            rows.extend([
                start(
                    "Start · workspace profile (hidden desktop)",
                    "The safest: an isolated workspace",
                    ultimate_prompt("workspace", "hidden"),
                ),
                start(
                    "Start · workspace profile (windowed watch)",
                    "The same, in a window you can watch and take over",
                    ultimate_prompt("workspace", "windowed"),
                ),
                start(
                    "Start · home-ro profile",
                    "Reads home except secrets, writes only inside the workspace",
                    ultimate_prompt("home-ro", "hidden"),
                ),
                start(
                    "Start · full profile",
                    "Broad access, with a snapshot first and a pause before risks",
                    ultimate_prompt("full", "windowed"),
                ),
                start(
                    "Live · control my real desktop",
                    "No isolation: it moves your real mouse and types. Ctrl+Alt+Esc stops it",
                    LIVE.to_owned(),
                ),
                start("Run laptop doctor (read-only)", "Checks what laptop mode needs", DOCTOR.to_owned()),
            ]);
        } else {
            rows.push(row(
                "Laptop mode is off",
                "Set experimental.laptop: true in the config, or start with OPENCODE_FLAGS=laptop",
                |tui| {
                    tui.dialogs.clear();
                },
            ));
        }
        rows.push(row("Stop now (kill switch)", "Stops every laptop action, same as Ctrl+Alt+Esc", |tui| {
            kill(tui, true)
        }));
        rows.push(row("Resume after a stop", "Clears the kill switch", |tui| kill(tui, false)));
        kit::menu(tui, "Ultimate / Laptop Mode", rows);
    });
}

/// The laptop tools exist only for the laptop agent, so the session switches to it first.
fn laptop(tui: &Tui, prompt: &str) {
    let Some(session) = need_session(tui) else { return };
    let (path, prompt) = (format!("/api/session/{}/agent", kit::part(&session)), prompt.to_owned());
    kit::ask_server(tui, "POST", path, vec![], Some(json!({ "agent": "laptop" })), move |tui, reply| match reply {
        Ok(_) => kit::send_prompt(tui, &session, &prompt, "Laptop mode started".to_owned()),
        Err(error) => tui.toasts.error(error),
    });
}

/// The kill switch is one file that the laptop plugin and its watchdog both watch.
fn kill(tui: &Tui, stop: bool) {
    let home = std::env::var_os("OPENCODE_HARNESS_HOME")
        .map(PathBuf::from)
        .or_else(|| Some(std::env::home_dir()?.join(".opencode-harness")));
    let done = home.ok_or_else(|| "no home folder".to_owned()).and_then(|home| set_kill(&home, stop));
    tui.dialogs.clear();
    match done {
        Ok(()) if stop => kit::say(tui, "Kill switch engaged: laptop tools are stopped"),
        Ok(()) => kit::say(tui, "Kill switch cleared: the agent may act again"),
        Err(error) => tui.toasts.error(format!("The kill switch did not change: {error}")),
    }
}

pub fn set_kill(home: &Path, stop: bool) -> Result<(), String> {
    let file = home.join("KILL");
    let result = match stop {
        true => std::fs::create_dir_all(home).and_then(|()| std::fs::write(&file, "stopped from /ultimate\n")),
        false => std::fs::remove_file(&file),
    };
    match result {
        Err(error) if stop || error.kind() != std::io::ErrorKind::NotFound => Err(error.to_string()),
        _ => Ok(()),
    }
}
