//! `/evolve`: describe, authorize and follow upgrades of the harness. What grants authority or cannot be taken back asks
//! the person to type the branch or the release first, as the terminal app does.

use opencode_tui_ui::keymap::Slash;

use super::harness::lines;
use super::harness_kit::{self as kit, Question, Row, command, joined, list, question, row, text};
use crate::prelude::*;

const EVOLVE: &str = "/api/experimental/evolve";
const DISCARDABLE: [&str; 9] = [
    "draft",
    "authorized",
    "snapshotting",
    "preparing",
    "candidate_ready",
    "developing",
    "paused",
    "blocked",
    "failed",
];
const ABANDONABLE: [&str; 4] = ["approved", "blocked", "pending_restart", "activated"];

pub fn commands(tui: &Rc<Tui>) -> Vec<TuiCommand> {
    let title = "Evolution: describe, authorize and follow harness upgrades";
    vec![command(tui, "evolution.studio", title, "Harness", Slash::new("evolve").arguments(), evolve)]
}

fn evolve(tui: &Tui, input: &str) {
    match input.to_lowercase().as_str() {
        "" | "status" | "test" => missions(tui),
        "history" | "rollback" => history(tui),
        "abort" => with_missions(tui, |tui, missions| {
            let rows: Vec<Row> = missions
                .into_iter()
                .filter(|mission| DISCARDABLE.contains(&text(mission, "status")))
                .map(|mission| {
                    row(text(&mission, "branch").to_owned(), status(&mission), move |tui| discard(tui, &mission))
                })
                .collect();
            match rows.is_empty() {
                true => tui.toasts.error("No evolution mission to abort"),
                false => kit::menu(tui, "Discard which mission?", rows),
            }
        }),
        _ if input.contains(char::is_whitespace) => request(tui, Some(input.to_owned())),
        _ => tui.toasts.error(format!(
            "Unknown /evolve option \"{input}\": describe the upgrade in a few words, or use status, test, history, rollback or abort"
        )),
    }
}

fn status(mission: &Value) -> String {
    let reason = text(mission, "reason");
    let status = text(mission, "status").replace('_', " ");
    if reason.is_empty() { status } else { format!("{status}: {reason}") }
}

/// A discarded mission is gone for the person; only its record stays on the server.
fn with_missions(tui: &Tui, then: impl FnOnce(&Tui, Vec<Value>) + 'static) {
    kit::get(tui, format!("{EVOLVE}/missions"), |tui, found| {
        let mut found = found.as_array().cloned().unwrap_or_default();
        found.retain(|mission| mission["status"] != "cancelled");
        then(tui, found);
    });
}

fn missions(tui: &Tui) {
    with_missions(tui, |tui, found| {
        let mut rows = vec![
            row("Describe a new upgrade", "Makes a contract to review; it grants nothing", |tui| request(tui, None)),
            row("Release history and rollback", "", history),
        ];
        rows.extend(found.into_iter().map(|mission| {
            let title = format!("{} · {}", text(&mission, "branch"), text(&mission["contract"], "objective"));
            row(title, status(&mission), move |tui| open(tui, &mission)).under("Missions")
        }));
        kit::menu(tui, "Evolution", rows);
    });
}

fn request(tui: &Tui, value: Option<String>) {
    let question = Question { value, ..question("Describe the upgrade", "a fix, a feature, a better command…") };
    kit::ask(tui, question, |tui, request| {
        kit::post(tui, format!("{EVOLVE}/mission"), json!({ "request": request }), "Not opened", |mission| {
            format!("Mission drafted on {}. Open it with /evolve to review and authorize it", text(mission, "branch"))
        });
    });
}

/// A row that sends `{ id }` to one of the mission's routes.
fn send(mission: &Value, title: &str, about: &str, path: &'static str) -> Row {
    let (id, name) = (mission["id"].clone(), title.to_owned());
    row(title, about, move |tui| {
        let name = name.clone();
        kit::say(tui, format!("{name}: working…"));
        kit::post(tui, format!("{EVOLVE}/mission/{path}"), json!({ "id": id }), "Not done", move |done| {
            let state = ["status", "outcome", "verdict"].map(|key| text(done, key).replace('_', " "));
            let state = state.into_iter().find(|state| !state.is_empty()).unwrap_or_else(|| "done".to_owned());
            format!("{name}: {state}")
        });
    })
}

fn view(mission: &Value, title: &'static str, path: &'static str) -> Row {
    let path = format!("{EVOLVE}/mission/{}/{path}", kit::part(text(mission, "id")));
    row(title, "", move |tui| kit::get(tui, path.clone(), move |tui, found| kit::text_page(tui, title, lines(&found))))
        .under("Look")
}

fn open(tui: &Tui, mission: &Value) {
    let state = text(mission, "status");
    let mut rows = Vec::new();
    let with = |title: &str, about: &str, run: fn(&Tui, &Value)| {
        let mission = mission.clone();
        row(title, about, move |tui| run(tui, &mission))
    };
    let prepared = !mission["candidate"].is_null();
    match state {
        "draft" => rows.push(with("Authorize", "Lets it write to its own candidate copy", authorize)),
        "candidate_ready" | "paused" => rows.push(send(mission, "Start or resume development", "", "start")),
        "blocked" => {
            rows.push(send(mission, "Resume development", "", "start"));
            rows.push(with("Authorize again", "After a restart or an expiry", reauthorize));
        }
        "developing" => rows.push(send(mission, "Pause", "Stops at the next step", "pause")),
        "awaiting_approval" => {
            rows.push(with("Approve the release", "Merges, rebuilds, re-verifies and activates", approve))
        }
        _ => {}
    }
    if !matches!(state, "draft" | "cancelled" | "quarantined" | "failed") {
        rows.push(with("Add a requirement", "What it affects is redone", steer));
    }
    if prepared {
        rows.extend([
            send(mission, "Build the candidate", "", "build"),
            send(mission, "Verify the candidate", "Runs every gate again", "verify"),
            with("Launch the candidate", "In a terminal of this session", launch),
            with("Run one candidate command", "e.g. --version", run_command),
            send(mission, "Stop the candidate", "", "runtime/stop"),
            send(mission, "Save a checkpoint", "", "checkpoint"),
            with("Restore a checkpoint", "The state now is saved first", restore),
            send(mission, "Repair the candidate", "", "repair"),
            with("Reset & pull latest", "Merge, rebase or reset onto the stable branch", sync),
        ]);
    }
    rows.push(with("Releases of this mission", "Resume or abandon one", releases));
    if DISCARDABLE.contains(&state) {
        rows.push(with("Discard the mission", "Its authority is revoked; the stable harness is not touched", discard));
    }
    let contract = mission["contract"].clone();
    rows.push(row("Contract", "", move |tui| kit::text_page(tui, "Contract", lines(&contract))).under("Look"));
    rows.extend([view(mission, "Development steps", "steps")]);
    if prepared {
        rows.extend([
            view(mission, "Changed files and diff", "changes"),
            view(mission, "Verification report", "verification"),
            view(mission, "Diagnostics", "diagnostics"),
            view(mission, "Candidate runtime and logs", "runtime"),
        ]);
    }
    kit::menu(tui, format!("{} · {}", text(mission, "branch"), status(mission)), rows);
}

fn authorize(tui: &Tui, mission: &Value) {
    let (id, revision) = (mission["id"].clone(), mission["revision"].clone());
    let branch = text(mission, "branch").to_owned();
    let contract = &mission["contract"];
    let about = format!(
        "{}\nRequirements: {}\nIt may write to its own candidate copy. The stable installation is snapshotted first.",
        text(contract, "objective"),
        joined(contract, "requirements")
    );
    kit::typed(tui, format!("Authorize {branch}"), about, branch.clone(), move |tui| {
        let body = json!({ "id": id, "confirmation": branch, "revision": revision });
        kit::post(tui, format!("{EVOLVE}/mission/authorize"), body, "Not authorized", |mission| {
            format!("Authorized {}: snapshotting and preparing the candidate", text(mission, "branch"))
        });
    });
}

fn reauthorize(tui: &Tui, mission: &Value) {
    let (id, branch) = (mission["id"].clone(), text(mission, "branch").to_owned());
    let about = "Gives this mission its authority back.".to_owned();
    kit::typed(tui, format!("Authorize {branch} again"), about, branch.clone(), move |tui| {
        let body = json!({ "id": id, "confirmation": branch });
        kit::post(tui, format!("{EVOLVE}/mission/reauthorize"), body, "Not authorized", |mission| {
            format!("{} is authorized again; resume its development", text(mission, "branch"))
        });
    });
}

/// Reads the contract as it stands now, so a requirement added elsewhere meanwhile is kept.
fn steer(tui: &Tui, mission: &Value) {
    let id = text(mission, "id").to_owned();
    kit::ask(tui, question("Add a requirement", "what it must also do"), move |tui, requirement| {
        let id = id.clone();
        with_missions(tui, move |tui, missions| {
            let Some(mission) = missions.into_iter().find(|mission| text(mission, "id") == id) else {
                return tui.toasts.error("That mission is gone");
            };
            let mut requirements = list(&mission["contract"], "requirements").to_vec();
            requirements.push(json!(requirement));
            let body = json!({ "id": id, "requirements": requirements });
            kit::post(tui, format!("{EVOLVE}/mission/steer"), body, "Not steered", |_| {
                "Requirement added; affected evidence will be redone".to_owned()
            });
        });
    });
}

/// Approves exactly the commit and the base shown here; the server refuses when either moved since.
fn approve(tui: &Tui, mission: &Value) {
    let (id, branch) = (text(mission, "id").to_owned(), text(mission, "branch").to_owned());
    kit::get(tui, format!("{EVOLVE}/mission/{}/release-preview", kit::part(&id)), move |tui, preview| {
        let refusals = joined(&preview, "refusals");
        if !refusals.is_empty() {
            return kit::text_page(tui, "Not approvable yet", vec![refusals]);
        }
        let (commit, base) = (text(&preview, "candidateCommit").to_owned(), text(&preview, "expectedBase").to_owned());
        let short = |commit: &str| commit.chars().take(10).collect::<String>();
        let migrations = joined(&preview, "migrationPlan");
        let about = format!(
            "Candidate {} onto {} at {}. {} changed files, {}.\nIt is merged, rebuilt and re-verified, then activated at a safe point; a failed gate restores the version before.",
            short(&commit),
            text(&preview, "targetBranch"),
            short(&base),
            list(&preview, "changedFiles").len(),
            if migrations.is_empty() { "no new migrations".to_owned() } else { format!("migrations {migrations}") }
        );
        kit::typed(tui, format!("Approve {branch}"), about, branch.clone(), move |tui| {
            let body = json!({ "id": id, "confirmation": branch, "candidateCommit": commit, "expectedBase": base });
            kit::post(tui, format!("{EVOLVE}/mission/approve"), body, "Not approved", |release| {
                format!("Approved: release {} is under way", text(release, "id"))
            });
        });
    });
}

fn launch(tui: &Tui, mission: &Value) {
    let Some(session) = kit::need_session(tui) else { return };
    let id = mission["id"].clone();
    let question = Question {
        about: Some("Environment variables to share with it, by name. Nothing else of yours reaches it.".to_owned()),
        may_be_empty: true,
        ..question("Launch the candidate", "leave empty for none")
    };
    kit::ask(tui, question, move |tui, names| {
        let names: Vec<&str> = names.split([',', ' ']).filter(|name| !name.is_empty()).collect();
        let body = json!({ "id": id, "sessionID": session, "credentials": names });
        kit::post(tui, format!("{EVOLVE}/mission/launch"), body, "The candidate did not start", |mission| {
            format!("{} runs in a terminal of this session", text(mission, "branch"))
        });
    });
}

/// Splits a command line into arguments, honouring single and double quotes. No shell runs it.
pub fn split_args(line: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut rest = line.trim_start();
    while let Some(first) = rest.chars().next() {
        let quoted = matches!(first, '"' | '\'').then(|| rest[1..].split_once(first)).flatten();
        let (arg, after) = quoted.unwrap_or_else(|| rest.split_once(char::is_whitespace).unwrap_or((rest, "")));
        args.push(arg.to_owned());
        rest = after.trim_start();
    }
    args
}

fn run_command(tui: &Tui, mission: &Value) {
    let id = mission["id"].clone();
    kit::ask(tui, question("Arguments for the candidate", "run \"hello\", or --version"), move |tui, line| {
        let body = json!({ "id": id, "args": split_args(&line), "credentials": [] });
        kit::text_page(tui, "Candidate", vec!["Running…".to_owned()]);
        kit::ask_server(tui, "POST", format!("{EVOLVE}/mission/run"), vec![], Some(body), |tui, reply| {
            let shown = match reply {
                Ok(ran) => {
                    let mut shown =
                        vec![format!("$ {} (exit {}, {} ms)", text(&ran, "command"), ran["exit"], ran["durationMs"])];
                    shown.extend(text(&ran, "output").lines().map(str::to_owned));
                    shown
                }
                Err(error) => vec![format!("The candidate did not run: {error}")],
            };
            kit::text_page(tui, "Candidate", shown);
        });
    });
}

fn restore(tui: &Tui, mission: &Value) {
    let (id, branch) = (text(mission, "id").to_owned(), text(mission, "branch").to_owned());
    kit::get(tui, format!("{EVOLVE}/mission/{}/checkpoints", kit::part(&id)), move |tui, found| {
        let rows: Vec<Row> = found
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .map(|checkpoint| {
                let (id, branch, at) = (id.clone(), branch.clone(), text(&checkpoint, "id").to_owned());
                row(at.clone(), text(&checkpoint, "label"), move |tui| {
                    let (id, at, branch) = (id.clone(), at.clone(), branch.clone());
                    let about = "The candidate goes back to this checkpoint. Its state now is saved first.".to_owned();
                    kit::typed(tui, format!("Restore {at}"), about, branch.clone(), move |tui| {
                        let body = json!({ "id": id, "checkpoint": at, "confirmation": branch });
                        let done = format!("Restored {at}");
                        kit::post(tui, format!("{EVOLVE}/mission/restore"), body, "Not restored", move |_| done);
                    });
                })
            })
            .collect();
        match rows.is_empty() {
            true => tui.toasts.error("No checkpoint to restore yet"),
            false => kit::menu(tui, "Restore which checkpoint?", rows),
        }
    });
}

fn sync(tui: &Tui, mission: &Value) {
    let (id, branch) = (text(mission, "id").to_owned(), text(mission, "branch").to_owned());
    kit::get(tui, format!("{EVOLVE}/mission/{}/sync", kit::part(&id)), move |tui, preview| {
        let send = |strategy: &'static str, confirmation: Option<String>| {
            let mut body = json!({ "id": id, "strategy": strategy, "proposed": preview["proposed"] });
            if let Some(confirmation) = confirmation {
                body["confirmation"] = json!(confirmation);
            }
            move |tui: &Tui| {
                kit::act(
                    tui,
                    "POST",
                    format!("{EVOLVE}/mission/sync"),
                    Some(body.clone()),
                    "Not synchronized",
                    |done| {
                        let conflicts = joined(done, "conflicts");
                        match conflicts.is_empty() {
                            true => Ok(text(done, "message").to_owned()),
                            false => Err(format!("conflicts, nothing changed: {conflicts}")),
                        }
                    },
                );
            }
        };
        let effect = |strategy: &str| text(&preview["effects"], strategy).to_owned();
        let reset = Rc::new(send("reset", Some(branch.clone())));
        let (about, branch) = (effect("reset"), branch.clone());
        kit::menu(
            tui,
            format!("{} new commits, {} of its own", preview["behind"], preview["ahead"]),
            vec![
                row("Merge", effect("merge"), send("merge", None)),
                row("Rebase", effect("rebase"), send("rebase", None)),
                row("Reset", about.clone(), move |tui| {
                    let reset = reset.clone();
                    kit::typed(tui, format!("Reset {branch}"), about.clone(), branch.clone(), move |tui| reset(tui));
                }),
            ],
        );
    });
}

fn discard(tui: &Tui, mission: &Value) {
    let (id, branch) = (mission["id"].clone(), text(mission, "branch").to_owned());
    let about =
        "It stops developing and its authority is revoked. Its worktree is kept; the stable harness is not touched.";
    kit::typed(tui, format!("Discard {branch}"), about.to_owned(), branch, move |tui| {
        kit::act(
            tui,
            "POST",
            format!("{EVOLVE}/mission/cancel"),
            Some(json!({ "id": id })),
            "Not discarded",
            |mission| match mission["status"] == "cancelled" {
                true => Ok(format!("Discarded {}", text(mission, "branch"))),
                false => Err(status(mission)),
            },
        );
    });
}

fn releases(tui: &Tui, mission: &Value) {
    kit::get(tui, format!("{EVOLVE}/mission/{}/releases", kit::part(text(mission, "id"))), |tui, found| {
        let rows: Vec<Row> = found
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .map(|release| {
                let about = format!("{} {}", status(&release), joined(&release, "blockers"));
                row(text(&release, "id").to_owned(), about, move |tui| open_release(tui, &release))
            })
            .collect();
        match rows.is_empty() {
            true => kit::text_page(tui, "Releases", vec!["No release yet".to_owned()]),
            false => kit::menu(tui, "Releases", rows),
        }
    });
}

fn open_release(tui: &Tui, release: &Value) {
    let (id, state, shown) = (text(release, "id").to_owned(), text(release, "status").to_owned(), release.clone());
    let mut rows = Vec::new();
    if state == "blocked" {
        let id = id.clone();
        rows.push(row("Resume", "Goes on from where it was blocked", move |tui| {
            kit::post(tui, format!("{EVOLVE}/release/resume"), json!({ "id": id }), "Not resumed", |release| {
                format!("Release {} is {}", text(release, "id"), status(release))
            });
        }));
    }
    if ABANDONABLE.contains(&state.as_str()) {
        let id = id.clone();
        let about = if state == "activated" { "Rolls the activated release back" } else { "It is not activated" };
        rows.push(row("Abandon", about, move |tui| {
            let id = id.clone();
            kit::typed(tui, format!("Abandon {id}"), about.to_owned(), id.clone(), move |tui| {
                kit::post(tui, format!("{EVOLVE}/release/abandon"), json!({ "id": id }), "Not abandoned", |release| {
                    format!("Release {} is {}", text(release, "id"), status(release))
                });
            });
        }));
    }
    rows.push(row("Details", "", move |tui| kit::text_page(tui, "Release", lines(&shown))));
    kit::menu(tui, id, rows);
}

fn history(tui: &Tui) {
    kit::get(tui, format!("{EVOLVE}/history"), |tui, found| {
        let kept = |entry: &Value| entry["intact"] == true && entry["manifest"]["status"] != "pruned";
        let rows: Vec<Row> = found
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .map(|entry| {
                let manifest = entry["manifest"].clone();
                let id = text(&manifest, "id").to_owned();
                let kept = kept(&entry);
                let about = format!("{}{}", text(&manifest, "status"), if kept { "" } else { ", cannot be restored" });
                row(id.clone(), about, move |tui| {
                    let (id, shown) = (id.clone(), manifest.clone());
                    let mut rows = vec![row("Details", "", move |tui| kit::text_page(tui, "Release", lines(&shown)))];
                    if kept && manifest["status"] != "current" {
                        let id = id.clone();
                        rows.push(row("Roll back to it", "Checked against today's data first", move |tui| {
                            rollback(tui, &id)
                        }));
                    }
                    kit::menu(tui, id, rows);
                })
            })
            .collect();
        match rows.is_empty() {
            true => kit::text_page(tui, "Release history", vec!["No release has been made yet".to_owned()]),
            false => kit::menu(tui, "Release history", rows),
        }
    });
}

fn rollback(tui: &Tui, id: &str) {
    let id = id.to_owned();
    kit::get(tui, format!("{EVOLVE}/release/{}/rollback-preview", kit::part(&id)), move |tui, preview| {
        let problems = joined(&preview, "problems");
        if !problems.is_empty() {
            return kit::text_page(tui, "Cannot roll back", vec![problems]);
        }
        let conflicts = list(&preview, "configConflicts").len();
        let choice = |title: &str, about: String, config: bool| {
            let id = id.clone();
            row(title, about.clone(), move |tui| {
                let (id, about) = (id.clone(), format!("{about} The database is never replaced."));
                kit::typed(tui, format!("Roll back to {id}"), about, id.clone(), move |tui| {
                    let body = json!({ "releaseID": id, "confirmation": id, "restoreConfig": config });
                    kit::post(tui, format!("{EVOLVE}/rollback"), body, "Not rolled back", |release| {
                        format!("Rolling back through release {}", text(release, "id"))
                    });
                });
            })
        };
        kit::menu(
            tui,
            format!("Roll back to {id}"),
            vec![
                choice("Keep today's configuration", format!("{conflicts} files differ and stay as they are."), false),
                choice(
                    "Restore its configuration too",
                    format!("{conflicts} files differ; today's are kept beside them."),
                    true,
                ),
            ],
        );
    });
}
