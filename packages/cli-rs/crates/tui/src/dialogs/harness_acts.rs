//! Harness commands that change the server's own state: models, setup, GitHub, backups, transfers, project plugins, and
//! what is installed.

use opencode_tui_ui::keymap::Slash;

use super::harness_kit::{self as kit, Question, Row, command, joined, list, question, row, text};
use crate::prelude::*;

const CONTROL: &str = "/api/experimental/control";
const SETUP: &str = "/api/experimental/intelligence/setup";
const GITHUB: &str = "/api/experimental/intelligence/github";
const PROJECT_PLUGINS: &str = "/api/experimental/admission/project";

pub fn commands(tui: &Rc<Tui>) -> Vec<TuiCommand> {
    let open =
        |id: &str, title: &str, slash: Slash, run: fn(&Tui, &str)| command(tui, id, title, "Harness", slash, run);
    let at_home = || Condition::when(bind!(tui, |tui| kit::session(&tui).is_none()));
    vec![
        open(
            "model.add",
            "Models: endpoints, keys and prices",
            Slash::new("add-model").aliases(["endpoints"]),
            |tui, _| {
                models(tui);
            },
        ),
        open("system.setup", "Setup: machine scan and proposals", "setup".into(), |tui, _| setup(tui)),
        open("center.github", "GitHub: sign-in, issues, pull requests, CI", "github".into(), |tui, _| github(tui)),
        open("system.backup", "Backups", "backup".into(), |tui, _| backups(tui)),
        open("system.restore", "Restore a backup", "restore".into(), |tui, _| restore(tui)),
        open("system.export", "Export all harness data", "export".into(), |tui, _| export(tui)).enabled(at_home()),
        open("system.import", "Import an exported archive", "import".into(), |tui, _| import(tui)),
        open("system.forget", "Forget this project and everything kept about it", "forget".into(), |tui, _| {
            forget(tui)
        }),
        open("system.offline", "Connectivity and offline mode", "offline".into(), |tui, _| offline(tui)),
        open("system.stop-all", "Emergency stop and resume", "stop-all".into(), |tui, _| stop_all(tui)),
        open("plugins.project", "Project plugins", "project-plugins".into(), |tui, _| project_plugins(tui)),
        open("skills.install", "Install a skill, or manage the ones here", Slash::new("skill").arguments(), skill),
        open("find.search.home", "Find skills, MCP servers and plugins", Slash::new("search").arguments(), search)
            .enabled(at_home()),
    ]
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Endpoint {
    pub id: String,
    pub name: String,
    pub url: String,
    pub models: Vec<String>,
}

/// The providers the config files define, merged across documents as the server reads them.
pub fn endpoints(config: &Value) -> Vec<Endpoint> {
    let mut found: Vec<Endpoint> = Vec::new();
    for entry in config.as_array().into_iter().flatten().filter(|entry| entry["type"] == "document") {
        for (id, provider) in entry["info"]["providers"].as_object().into_iter().flatten() {
            let at = found.iter().position(|endpoint| endpoint.id == *id).unwrap_or_else(|| {
                found.push(Endpoint { id: id.clone(), name: id.clone(), ..Endpoint::default() });
                found.len() - 1
            });
            let endpoint = &mut found[at];
            if let Some(name) = provider["name"].as_str() {
                endpoint.name = name.to_owned();
            }
            if let Some(url) = provider["settings"]["baseURL"].as_str() {
                endpoint.url = url.to_owned();
            }
            for model in provider["models"].as_object().into_iter().flatten().map(|(model, _)| model) {
                if !endpoint.models.contains(model) {
                    endpoint.models.push(model.clone());
                }
            }
        }
    }
    found
}

/// A display name such as "My Router" as a config key such as "my-router".
pub fn config_name(text: &str) -> Option<String> {
    let mut name = String::new();
    for c in text.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() || matches!(c, '_' | '-') {
            name.push(c);
        } else if !name.ends_with('-') {
            name.push('-');
        }
    }
    let name: String = name.trim_matches('-').chars().take(63).collect();
    name.starts_with(|c: char| c.is_ascii_alphanumeric()).then_some(name)
}

/// `input, output[, cache read]` in dollars per million tokens, as a config price.
pub fn parse_price(text: &str) -> Option<Value> {
    let parts =
        text.split(',').map(|part| part.trim().parse::<f64>().ok().filter(|price| price.is_finite() && *price >= 0.0));
    match parts.collect::<Option<Vec<f64>>>()?[..] {
        [input, output] => Some(json!({ "input": input, "output": output })),
        [input, output, read] => Some(json!({ "input": input, "output": output, "cache": { "read": read } })),
        _ => None,
    }
}

fn split_models(text: &str) -> Vec<String> {
    text.split(',').map(str::trim).filter(|model| !model.is_empty()).map(str::to_owned).collect()
}

fn endpoint_patch(endpoint: &Endpoint) -> Value {
    let models: serde_json::Map<String, Value> =
        endpoint.models.iter().map(|model| (model.clone(), json!({}))).collect();
    json!({ "providers": { endpoint.id.clone(): {
        "name": endpoint.name,
        "package": "aisdk:@ai-sdk/openai-compatible",
        "settings": { "baseURL": endpoint.url },
        "models": models,
    } } })
}

fn models(tui: &Tui) {
    kit::get(tui, "/api/config", |tui, config| {
        let mut rows = vec![
            row("Add your own API endpoint", "Any OpenAI-compatible URL", add_endpoint).under("Add"),
            row("Add a key for a known provider", "Opens /connect", |tui| {
                tui.dialogs.clear();
                tui.keymap.dispatch("provider.connect", None);
            })
            .under("Add"),
            row("Local model servers", "Found by /setup", setup).under("Add"),
        ];
        rows.extend(endpoints(&config).into_iter().map(|endpoint| {
            let about = format!("{} · {} models", endpoint.url, endpoint.models.len());
            row(endpoint.name.clone(), about, move |tui| manage_endpoint(tui, &endpoint)).under("Your endpoints")
        }));
        let documents =
            config.as_array().map_or(&[][..], Vec::as_slice).iter().map(|entry| &entry["info"]["experimental"]);
        let documents: Vec<&Value> = documents.collect();
        let active =
            documents.iter().filter_map(|entry| entry["model_profile"].as_str()).next_back().map(str::to_owned);
        let mut profiles: Vec<String> = documents
            .iter()
            .filter_map(|entry| entry["model_profiles"].as_object())
            .flatten()
            .map(|(name, _)| name.clone())
            .collect();
        profiles.sort();
        profiles.dedup();
        rows.extend(profiles.into_iter().map(|name| {
            let used = active.as_ref() == Some(&name);
            row(name.clone(), if used { "In use; choose to stop" } else { "Use these models" }, move |tui| {
                let (title, profile, done) = match used {
                    true => (
                        "Stop using a model profile".to_owned(),
                        Value::Null,
                        "The configured models apply again".to_owned(),
                    ),
                    false => {
                        (format!("Use the {name} models"), json!(name), format!("New sessions and runs use {name}"))
                    }
                };
                kit::save_config(tui, title, json!({ "experimental": { "model_profile": profile } }), done, |_| {});
            })
            .under("Model profiles")
        }));
        kit::menu(tui, "Models and API keys", rows);
    });
}

fn add_endpoint(tui: &Tui) {
    kit::ask(tui, question("Name for this endpoint", "e.g. OmniRoute"), |tui, name| {
        let Some(id) = config_name(&name) else { return tui.toasts.error("Use letters or digits in the name") };
        kit::ask(tui, question(format!("{name}: base URL"), "https://host/v1"), move |tui, url| {
            if let Err(error) = opencode_tui_ui::open::web_url(&url) {
                return tui.toasts.error(error);
            }
            let (id, name) = (id.clone(), name.clone());
            kit::ask(tui, question(format!("{name}: model ids"), "separated by commas"), move |tui, models| {
                let models = split_models(&models);
                let endpoint = Endpoint { id: id.clone(), name: name.clone(), url: url.clone(), models };
                let key = Question {
                    may_be_empty: true,
                    ..question(format!("{name}: API key"), "leave empty if it needs none")
                };
                kit::ask(tui, key, move |tui, key| {
                    let id = endpoint.id.clone();
                    let done = format!("Added {}. Pick a model with /models", endpoint.name);
                    kit::save_config(
                        tui,
                        format!("Add {}", endpoint.name),
                        endpoint_patch(&endpoint),
                        done,
                        move |tui| {
                            if !key.is_empty() {
                                store_key(tui, id.clone(), key.clone());
                            }
                        },
                    );
                });
            });
        });
    });
}

fn manage_endpoint(tui: &Tui, endpoint: &Endpoint) {
    let (keyed, listed, priced, removed) = (endpoint.clone(), endpoint.clone(), endpoint.clone(), endpoint.clone());
    kit::menu(
        tui,
        endpoint.name.clone(),
        vec![
            row("Set or change the API key", "Kept in the credential store", move |tui| {
                let id = keyed.id.clone();
                kit::ask(tui, question(format!("{}: API key", keyed.name), "paste the key"), move |tui, key| {
                    tui.dialogs.clear();
                    store_key(tui, id.clone(), key);
                });
            }),
            row("Change the model list", endpoint.models.join(", "), move |tui| {
                let endpoint = listed.clone();
                let question = Question {
                    value: Some(endpoint.models.join(", ")),
                    ..question(format!("{}: model ids", endpoint.name), "separated by commas")
                };
                kit::ask(tui, question, move |tui, models| {
                    let endpoint = Endpoint { models: split_models(&models), ..endpoint.clone() };
                    if endpoint.url.is_empty() {
                        return tui
                            .toasts
                            .error("This provider has no base URL in the config, so it cannot be changed here");
                    }
                    let done = format!("Updated {}", endpoint.name);
                    kit::save_config(tui, format!("Update {}", endpoint.name), endpoint_patch(&endpoint), done, |_| {});
                });
            }),
            row("Set a model's price", "So its spend shows in dollars", move |tui| {
                let id = priced.id.clone();
                let rows = priced.models.iter().cloned().map(|model| {
                    let id = id.clone();
                    row(model.clone(), "", move |tui| price(tui, id.clone(), model.clone()))
                });
                kit::menu(tui, format!("{}: which model?", priced.name), rows.collect());
            }),
            row("Remove this endpoint", "Deletes it from your global config", move |tui| {
                let done = format!("Removed {}. Its stored key stays until you delete it in /connect", removed.name);
                let patch = json!({ "providers": { removed.id.clone(): null } });
                kit::save_config(tui, format!("Remove {}", removed.name), patch, done, |_| {});
            }),
        ],
    );
}

fn price(tui: &Tui, id: String, model: String) {
    kit::ask(
        tui,
        question(format!("{model}: dollars per million tokens"), "input, output[, cache read]"),
        move |tui, text| {
            let Some(cost) = parse_price(&text) else {
                return tui.toasts.error("Give two or three numbers: input, output, cache read");
            };
            let patch = json!({ "providers": { id.clone(): { "models": { model.clone(): { "cost": cost } } } } });
            kit::save_config(
                tui,
                format!("Price {model}"),
                patch,
                format!("New steps use this price for {model}"),
                |_| {},
            );
        },
    );
}

/// The provider appears a moment after its config reloads, so the key is offered again for a few seconds.
fn store_key(tui: &Tui, id: String, key: String) {
    let (client, directory) = (tui.data.client().clone(), kit::directory(tui));
    let path = format!("/api/integration/{}/connect/key", kit::part(&id));
    tui.app.spawn(
        async move {
            for delay in [0, 300, 700, 1500, 3000] {
                tokio::time::sleep(Duration::from_millis(delay)).await;
                let body = Some(json!({ "key": key }));
                if kit::request(client.clone(), "POST", path.clone(), vec![], directory.clone(), body).await.is_ok() {
                    return true;
                }
            }
            false
        },
        bind!(tui, |tui, _, stored| match stored {
            true => kit::say(&tui, format!("Saved the API key for {id}")),
            false => tui.toasts.error("Could not save the API key; add it from /add-model or /connect"),
        }),
    );
}

fn apply_setup(tui: &Tui, title: String, ids: Vec<String>, message: String) {
    kit::confirm(tui, title, message, "apply", move |tui| {
        kit::act(tui, "POST", format!("{SETUP}/apply"), Some(json!({ "ids": ids })), "Not applied", kit::report);
    });
}

fn setup(tui: &Tui) {
    kit::get(tui, SETUP, |tui, plan| {
        let mut rows = Vec::new();
        let patches: Vec<&Value> =
            list(&plan, "proposals").iter().filter(|proposal| !proposal["patch"].is_null()).collect();
        if patches.len() > 1 {
            let ids: Vec<String> = patches.iter().map(|proposal| text(proposal, "id").to_owned()).collect();
            let titles = patches.iter().map(|proposal| text(proposal, "title")).collect::<Vec<_>>().join("\n");
            rows.push(row("Apply all", format!("{} changes", ids.len()), move |tui| {
                apply_setup(tui, "Apply all proposals".into(), ids.clone(), titles.clone());
            }));
        }
        for proposal in list(&plan, "proposals").iter().cloned() {
            let (title, reason) = (text(&proposal, "title").to_owned(), text(&proposal, "reason").to_owned());
            rows.push(
                row(title.clone(), reason.clone(), move |tui| match proposal["patch"].is_null() {
                    true => {
                        kit::text_page(tui, title.clone(), vec![reason.clone(), text(&proposal, "command").to_owned()])
                    }
                    false => {
                        let shown = serde_json::to_string_pretty(&proposal["patch"]).unwrap_or_default();
                        apply_setup(
                            tui,
                            title.clone(),
                            vec![text(&proposal, "id").to_owned()],
                            format!("{reason}\n\n{shown}"),
                        );
                    }
                })
                .under("Proposals"),
            );
        }
        let machine = plan["machine"].clone();
        rows.push(
            row("This machine", "Tools, local model servers and keys found", move |tui| {
                kit::text_page(tui, "This machine", super::harness::lines(&machine));
            })
            .under("More"),
        );
        rows.push(row("Theme", "Pick the colours", |tui| super::theme_list::show(tui, None)).under("More"));
        for (name, on) in [("Hardened", true), ("Standard", false)] {
            let about = if on { "Pins and tracking on" } else { "Pins and tracking off" };
            rows.push(
                row(format!("{name} safety preset"), about, move |tui| {
                    let patch = json!({ "experimental": { "mission_state": on, "mcp_pin": on, "skill_pin": on } });
                    kit::save_config(
                        tui,
                        format!("{name} safety preset"),
                        patch,
                        format!("Applied the {name} preset"),
                        |_| {},
                    );
                })
                .under("More"),
            );
        }
        kit::menu(tui, "Setup", rows);
    });
}

fn github(tui: &Tui) {
    kit::get(tui, GITHUB, |tui, found| {
        let mut rows = Vec::new();
        let login = text(&found["auth"], "login").to_owned();
        if found["auth"]["ok"] == true {
            rows.push(
                row(format!("Sign out of {login}"), "", |tui| {
                    kit::confirm(tui, "Sign out of GitHub", "The stored sign-in is removed.", "sign out", |tui| {
                        kit::act(tui, "POST", format!("{GITHUB}/logout"), None, "Not signed out", kit::report);
                    });
                })
                .under("Account"),
            );
        } else {
            rows.push(row("Sign in with GitHub", text(&found["auth"], "error"), github_login).under("Account"));
            rows.push(
                row("Sign in with a token", "A personal access token", |tui| {
                    kit::ask(tui, question("GitHub personal access token", "ghp_…"), |tui, token| {
                        kit::act(
                            tui,
                            "POST",
                            format!("{GITHUB}/login"),
                            Some(json!({ "token": token })),
                            "Not signed in",
                            kit::report,
                        );
                    });
                })
                .under("Account"),
            );
        }
        for issue in list(&found, "issues") {
            let (number, url) = (issue["number"].to_string(), text(issue, "url").to_owned());
            rows.push(
                row(format!("#{number} {}", text(issue, "title")), joined(issue, "labels"), move |tui| {
                    let (number, url) = (number.clone(), url.clone());
                    kit::menu(
                        tui,
                        format!("Issue #{number}"),
                        vec![
                            row("Work on it in this session", "Sends it as a task contract", move |tui| {
                                work_on(tui, &number)
                            }),
                            row("Open on GitHub", url.clone(), move |tui| browse(tui, &url)),
                        ],
                    );
                })
                .under("Issues"),
            );
        }
        for pull in list(&found, "pulls") {
            let url = text(pull, "url").to_owned();
            let about = format!("{} {}", text(pull, "verdict").replace('_', " "), joined(pull, "failing"));
            rows.push(
                row(format!("#{} {}", pull["number"], text(pull, "title")), about, move |tui| browse(tui, &url))
                    .under("Pull requests"),
            );
        }
        for run in list(&found, "runs") {
            let url = text(run, "url").to_owned();
            let state = run["conclusion"].as_str().unwrap_or(text(run, "status"));
            rows.push(
                row(text(run, "name"), format!("{state} {}", text(run, "branch")), move |tui| browse(tui, &url))
                    .under("CI runs"),
            );
        }
        for error in list(&found, "errors").iter().filter_map(Value::as_str) {
            rows.push(row(error, "", |tui| tui.dialogs.clear()).under("Not read"));
        }
        kit::menu(tui, "GitHub", rows);
    });
}

fn browse(tui: &Tui, url: &str) {
    tui.dialogs.clear();
    let open = tui.local.open_url.borrow().clone();
    if let Err(error) = open(url) {
        tui.toasts.error(error);
    }
}

fn work_on(tui: &Tui, issue: &str) {
    let Some(session) = kit::need_session(tui) else { return };
    let done = format!("Sent issue #{issue} as a task contract");
    kit::get_with(tui, format!("{GITHUB}/contract"), vec![("issue", issue.to_owned())], move |tui, found| {
        kit::send_prompt(tui, &session, text(&found, "contract"), done);
    });
}

fn github_login(tui: &Tui) {
    tui.dialogs.clear();
    kit::ask_server(tui, "POST", format!("{GITHUB}/login"), vec![], Some(json!({})), |tui, reply| {
        let started = match reply {
            Ok(started) => started,
            Err(error) => return tui.toasts.error(error),
        };
        if started["status"] != "pending" {
            return match kit::report(&started) {
                Ok(message) => kit::say(tui, message),
                Err(message) => tui.toasts.error(message),
            };
        }
        let (code, url) = (text(&started, "deviceCode").to_owned(), text(&started, "verificationUri").to_owned());
        let shown =
            vec![text(&started, "message").to_owned(), format!("Code: {}", text(&started, "userCode")), url.clone()];
        kit::text_page(tui, "Sign in with GitHub", shown);
        let open = tui.local.open_url.borrow().clone();
        // The page shows the address too, so a browser that does not open loses nothing.
        drop(open(&url));
        let (client, directory) = (tui.data.client().clone(), kit::directory(tui));
        let seconds = |value: &Value, key: &str, other: f64| value[key].as_f64().unwrap_or(other);
        let expires = seconds(&started, "expiresIn", 900.0).clamp(0.0, 3600.0);
        let mut wait = seconds(&started, "interval", 5.0).clamp(5.0, 60.0);
        tui.app.spawn(
            async move {
                let deadline = tokio::time::Instant::now() + Duration::from_secs_f64(expires);
                while tokio::time::Instant::now() < deadline {
                    tokio::time::sleep(Duration::from_secs_f64(wait)).await;
                    let body = Some(json!({ "deviceCode": code }));
                    let path = format!("{GITHUB}/login/poll");
                    let poll = kit::request(client.clone(), "POST", path, vec![], directory.clone(), body);
                    let poll = poll.await.map_err(|error| error.tui_message())?;
                    if poll["status"] != "pending" || poll["ok"] != true {
                        return kit::report(&poll);
                    }
                    wait = seconds(&poll, "interval", wait).clamp(5.0, 60.0);
                }
                Err("GitHub sign-in timed out".to_owned())
            },
            bind!(tui, |tui, _, ended: Result<String, String>| match ended {
                Ok(message) => kit::say(&tui, message),
                Err(message) => tui.toasts.error(message),
            }),
        );
    });
}

fn backup_rows(backups: &Value, run: impl Fn(&Tui, &Value) + 'static) -> Vec<Row> {
    let run = Rc::new(run);
    let backups = backups.as_array().cloned().unwrap_or_default().into_iter();
    backups
        .map(|backup| {
            let megabytes = backup["bytes"].as_f64().unwrap_or_default() / 1024.0 / 1024.0;
            let about = format!("{} · {} · {megabytes:.1} MB", text(&backup, "status"), text(&backup, "kind"));
            let run = run.clone();
            row(text(&backup, "id").to_owned(), about, move |tui| run(tui, &backup)).under("Backups")
        })
        .collect()
}

fn backups(tui: &Tui) {
    kit::get(tui, format!("{CONTROL}/backups"), |tui, found| {
        let mut rows = vec![row("Back up now", "", |tui| {
            kit::post(tui, format!("{CONTROL}/backup"), json!({ "kind": "manual" }), "No backup", |backup| {
                format!("Backup {} is {}", text(backup, "id"), text(backup, "status"))
            });
        })];
        rows.extend(backup_rows(&found, |tui, backup| {
            let id = text(backup, "id").to_owned();
            let act = |title: &str, about: &str, path: &'static str, failed: &'static str| {
                let id = id.clone();
                row(title, about, move |tui| {
                    let body = Some(json!({ "id": id }));
                    kit::act(tui, "POST", format!("{CONTROL}/backup/{path}"), body, failed, move |backup| {
                        let mut problems = joined(backup, "problems");
                        if path == "rehearse" && backup["rehearsal"]["ok"] != true {
                            problems = format!("{problems} {}", joined(&backup["rehearsal"], "details"));
                        }
                        match problems.trim() {
                            "" => Ok(format!("Backup {} passed", text(backup, "id"))),
                            problems => Err(problems.to_owned()),
                        }
                    });
                })
            };
            kit::menu(
                tui,
                id.clone(),
                vec![
                    act("Verify", "Checks every file against its record", "verify", "Not verified"),
                    act(
                        "Rehearse",
                        "Restores it in isolation, without touching your data",
                        "rehearse",
                        "Rehearsal failed",
                    ),
                    row("Restore…", "Replaces the current data", {
                        let id = id.clone();
                        move |tui| restore_backup(tui, &id)
                    }),
                ],
            );
        }));
        kit::menu(tui, "Backups", rows);
    });
}

fn restore(tui: &Tui) {
    kit::get(tui, format!("{CONTROL}/backups"), |tui, found| {
        let rows = backup_rows(&found, |tui, backup| restore_backup(tui, text(backup, "id")));
        if rows.is_empty() {
            return kit::text_page(tui, "Restore", vec!["No backups yet. Make one with /backup".to_owned()]);
        }
        kit::menu(tui, "Restore which backup?", rows);
    });
}

fn restore_backup(tui: &Tui, id: &str) {
    let id = id.to_owned();
    kit::get(tui, format!("{CONTROL}/backup/{}/restore-preview", kit::part(&id)), move |tui, plan| {
        let about = format!("Replaces: {}. A safety backup is taken first.", joined(&plan, "parts"));
        kit::typed(tui, format!("Restore {id}"), about, id.clone(), move |tui| {
            let body = json!({ "id": id, "confirmation": id });
            kit::post(tui, format!("{CONTROL}/backup/restore"), body, "Not restored", |plan| {
                match plan["pending"] == true {
                    true => format!("Restore of {} is staged; it completes at the next start", text(plan, "id")),
                    false => format!("Restored {}", text(plan, "id")),
                }
            });
        });
    });
}

fn export(tui: &Tui) {
    let message = "Writes your sessions, memory and settings to an archive on the server's machine.";
    kit::confirm(tui, "Export all harness data", message, "export", |tui| {
        kit::post(tui, format!("{CONTROL}/export"), json!({}), "Not exported", |info| {
            format!("Exported {} rows and {} files to {}", info["rows"], info["files"], text(info, "path"))
        });
    });
}

fn import(tui: &Tui) {
    kit::ask(tui, question("Import an archive", "full path of the exported folder"), |tui, path| {
        tui.dialogs.clear();
        let stage = format!("{CONTROL}/import/stage");
        kit::ask_server(tui, "POST", stage, vec![], Some(json!({ "path": path })), |tui, reply| {
            let staged = match reply {
                Ok(staged) => staged,
                Err(error) => return tui.toasts.error(format!("Not staged: {error}")),
            };
            let problems = joined(&staged, "problems");
            if !problems.is_empty() {
                return tui.toasts.error(format!("Not imported: {problems}"));
            }
            let conflicts = list(&staged, "conflicts").len();
            let apply = |title: &str, about: String, on_conflict: &'static str| {
                let staging = text(&staged, "staging").to_owned();
                row(title, about, move |tui| {
                    let body = json!({ "staging": staging, "onConflict": on_conflict });
                    kit::post(tui, format!("{CONTROL}/import/apply"), body, "Not imported", |done| {
                        format!(
                            "Imported: {} new, {} replaced, {} skipped",
                            done["inserted"], done["replaced"], done["skipped"]
                        )
                    });
                })
            };
            kit::menu(
                tui,
                format!("Import {} new rows, {conflicts} conflicts", staged["newRows"]),
                vec![
                    row("Cancel", "Nothing is imported", |tui| tui.dialogs.clear()),
                    apply("Import, keep what is here", format!("Skips the {conflicts} conflicts"), "skip"),
                    apply("Import, take the archive's version", format!("Replaces {conflicts} rows here"), "replace"),
                ],
            );
        });
    });
}

fn forget(tui: &Tui) {
    kit::get(tui, "/api/location", |tui, location| {
        let Some(project) = location["project"]["id"].as_str().map(str::to_owned) else {
            return tui.toasts.error("This folder has no project to forget");
        };
        kit::get(tui, format!("{CONTROL}/forget/{}", kit::part(&project)), move |tui, plan| {
            let rows: f64 = list(&plan, "tables").iter().filter_map(|table| table["rows"].as_f64()).sum();
            let about = format!(
                "Deletes {rows} rows and {} files kept about this project. Its own source files stay. This cannot be undone.",
                list(&plan, "files").len()
            );
            kit::typed(tui, "Forget this project".into(), about, project.clone(), move |tui| {
                let body = json!({ "projectID": project, "confirmation": project });
                kit::post(tui, format!("{CONTROL}/forget"), body, "Not forgotten", |done| {
                    format!("Forgot project {}", text(done, "projectID"))
                });
            });
        });
    });
}

fn offline(tui: &Tui) {
    kit::get(tui, format!("{CONTROL}/connectivity"), |tui, now| {
        let off = now["offlineMode"] == true;
        let title = if off { "Leave offline mode" } else { "Go offline" };
        let shown = now.clone();
        kit::menu(
            tui,
            "Connectivity",
            vec![
                row(title, "Offline, network work waits for you", move |tui| {
                    let body = json!({ "offline": !off });
                    kit::post(tui, format!("{CONTROL}/connectivity/offline"), body, "Not changed", |now| {
                        match now["offlineMode"] == true {
                            true => "Offline mode is on: network work waits for you".to_owned(),
                            false => "Offline mode is off".to_owned(),
                        }
                    });
                }),
                row("Check the network now", "", |tui| {
                    kit::act(tui, "POST", format!("{CONTROL}/connectivity/check"), None, "Checked", |now| {
                        if now["online"] == true {
                            Ok("Online".to_owned())
                        } else {
                            Err("the network does not answer".to_owned())
                        }
                    });
                }),
                row("Details", "", move |tui| kit::text_page(tui, "Connectivity", super::harness::lines(&shown))),
            ],
        );
    });
}

fn stop_all(tui: &Tui) {
    kit::get(tui, format!("{CONTROL}/halt"), |tui, halt| {
        if halt["halted"] == true {
            return kit::confirm(
                tui,
                "Everything is stopped",
                "Resume, and new work may start again.",
                "resume",
                |tui| {
                    kit::act(tui, "POST", format!("{CONTROL}/resume"), None, "Not resumed", |_| {
                        Ok("Resumed: new work may start again".to_owned())
                    });
                },
            );
        }
        let about = "Stops every session, job and runtime on this server until you resume.".to_owned();
        kit::typed(tui, "Emergency stop".into(), about, "stop all".into(), |tui| {
            let body = json!({ "scope": "global", "reason": "Stop-All from the native terminal client" });
            kit::act(tui, "POST", format!("{CONTROL}/stop"), Some(body), "Not fully stopped", |report| {
                let left = joined(report, "residual");
                match left.is_empty() {
                    true => Ok(format!("Stopped {} items. /stop-all again to resume", list(report, "items").len())),
                    false => Err(format!("still running: {left}")),
                }
            });
        });
    });
}

fn project_plugins(tui: &Tui) {
    let query = vec![("directory", kit::directory(tui))];
    kit::get_with(tui, PROJECT_PLUGINS, query, |tui, state| {
        let ask = state["ask"] != false;
        let mut rows: Vec<Row> = list(&state, "waiting")
            .iter()
            .map(|item| {
                let (target, digest) = (text(item, "target").to_owned(), text(item, "digest").to_owned());
                row(target.clone(), "Not loaded. It would run with your rights", move |tui| {
                    let (message, digest) = (
                        format!("{target}\n\nIt runs its code with your rights, until its files change."),
                        digest.clone(),
                    );
                    kit::confirm(tui, "Load this plugin?", message, "approve", move |tui| {
                        let body = Some(json!({ "approve": digest }));
                        kit::act(tui, "POST", PROJECT_PLUGINS, body, "Not approved", |reply| {
                            match reply["approved"] == true {
                                true => Ok("Approved; it loads now".to_owned()),
                                false => Err("it changed while you were looking; look at it again".to_owned()),
                            }
                        });
                    });
                })
                .under("Waiting for you")
            })
            .collect();
        let title = format!("Ask before loading: {}", if ask { "on" } else { "off" });
        let about = if ask { "A new or changed plugin waits" } else { "A project's plugins run when you open it" };
        rows.push(
            row(title, about, move |tui| {
                kit::post(tui, PROJECT_PLUGINS, json!({ "ask": !ask }), "Not changed", move |_| match ask {
                    true => "Project plugins load without asking".to_owned(),
                    false => "Project plugins wait for your approval".to_owned(),
                });
            })
            .under("Every project"),
        );
        kit::menu(tui, "Plugins that come with a project", rows);
    });
}

/// What `/skill <address>` names: a GitHub repository or folder, or a full path on the server's machine.
pub fn skill_candidate(address: &str) -> Option<Value> {
    let target = address.trim().trim_end_matches('/');
    let local = target.starts_with('/');
    if !local && !target.starts_with("https://github.com/") {
        return None;
    }
    let name = target.rsplit('/').next().map(|name| name.trim_end_matches(".git")).filter(|name| !name.is_empty())?;
    Some(json!({
        "kind": "skill", "name": name, "description": "", "source": if local { "local" } else { "github" },
        "sourceUrl": target, "archived": false, "installSpec": "",
    }))
}

fn skill(tui: &Tui, input: &str) {
    if input.is_empty() {
        return pool(tui);
    }
    match skill_candidate(input) {
        Some(candidate) => prepare(tui, &candidate),
        None => tui.toasts.error("Give a https://github.com/... address or a folder's full path"),
    }
}

fn pool(tui: &Tui) {
    kit::get(tui, "/api/experimental/skillpool", |tui, skills| {
        let rows =
            skills.as_array().cloned().unwrap_or_default().into_iter().map(|skill| {
                let (name, hash) = (text(&skill, "name").to_owned(), text(&skill, "hash").to_owned());
                let pinned = if skill["chosen"] == true { " · pinned" } else { "" };
                let about = format!("{}{pinned} · {} loads", text(&skill, "state"), skill["loads"]);
                let title = format!("{name} {}", hash.chars().take(8).collect::<String>());
                row(title, about, move |tui| {
                    let base = format!("/api/experimental/skillpool/{}/{}", kit::part(&name), kit::part(&hash));
                    let (pin, restored) = (base.clone(), name.clone());
                    let state = |title: &str, about: &str, state: &'static str| {
                        let (path, name) = (format!("{base}/state"), name.clone());
                        row(title, about, move |tui| {
                            let done = format!("{name} is {state}");
                            kit::post(tui, path.clone(), json!({ "state": state }), "Not changed", move |_| done);
                        })
                    };
                    kit::menu(
                        tui,
                        name.clone(),
                        vec![
                            row("Pin this version", "", move |tui| {
                                kit::act(tui, "POST", format!("{pin}/pin"), None, "Not pinned", |_| {
                                    Ok("Pinned".to_owned())
                                });
                            }),
                            state("Active", "Offered to agents", "active"),
                            state("Library", "Kept, and loaded only when asked for", "library"),
                            state("Disable", "Never loaded", "disabled"),
                            row("Roll back the last install", "", move |tui| {
                                let body = json!({ "name": restored });
                                kit::post(tui, "/api/experimental/find/rollback", body, "Not rolled back", |done| {
                                    match done["restored"] == true {
                                        true => "Back to the earlier version".to_owned(),
                                        false => format!(
                                            "No earlier version, so it was removed; a copy is at {}",
                                            text(done, "archive")
                                        ),
                                    }
                                });
                            }),
                        ],
                    );
                })
            });
        kit::menu(tui, "Skills", rows.collect());
    });
}

fn search(tui: &Tui, input: &str) {
    if input.chars().count() < 2 {
        return kit::ask(tui, question("Find skills, MCP servers and plugins", "What do you need?"), |tui, text| {
            if text.chars().count() >= 2 {
                search(tui, &text);
            }
        });
    }
    let title = format!("Found for \"{input}\"");
    kit::text_page(tui, "Searching…", vec![input.to_owned()]);
    kit::get_with(tui, "/api/experimental/find", vec![("query", input.to_owned())], move |tui, found| {
        let rows: Vec<Row> = list(&found, "candidates")
            .iter()
            .cloned()
            .map(|candidate| {
                let about = format!("{} · {}", text(&candidate, "source"), text(&candidate, "description"));
                let category = match text(&candidate, "kind") {
                    "skill" => "Skills",
                    "mcp" => "MCP servers",
                    "plugin" => "Plugins",
                    _ => "Has only a page",
                };
                row(text(&candidate, "name").to_owned(), about, move |tui| match category {
                    "Has only a page" => browse(tui, text(&candidate, "sourceUrl")),
                    _ => prepare(tui, &candidate),
                })
                .under(category)
            })
            .collect();
        match rows.is_empty() {
            true => kit::text_page(tui, title, vec!["Nothing found".to_owned()]),
            false => kit::menu(tui, title, rows),
        }
    });
}

/// Reads a candidate into quarantine and shows what the scan found. Nothing is placed until the person chooses it.
fn prepare(tui: &Tui, candidate: &Value) {
    let name = text(candidate, "name").to_owned();
    kit::text_page(tui, "Reading it into quarantine…", vec![name.clone()]);
    let body = Some(json!({ "candidate": candidate }));
    kit::ask_server(tui, "POST", "/api/experimental/find/prepare", vec![], body, move |tui, reply| match reply {
        Ok(card) => kit::menu(tui, format!("Review {name}"), card_rows(&card)),
        Err(error) => kit::text_page(tui, "Cannot install this", vec![error]),
    });
}

/// A blocked card has no way to place it, and a card with any finding does not open on placing it.
pub fn card_rows(card: &Value) -> Vec<Row> {
    let findings = list(card, "findings");
    let mut rows = vec![row("Cancel", "Nothing is placed", |tui| tui.dialogs.clear())];
    if card["blocked"] != true {
        let about =
            format!("{} {} · about {} tokens a session", text(card, "kind"), text(card, "name"), card["tokens"]);
        let chosen = card.clone();
        let place = row("Download it and set it up", about, move |tui| install(tui, &chosen, wanted(&chosen), json!({})));
        rows.insert(if findings.is_empty() { 0 } else { 1 }, place);
    }
    let plan = &card["plan"];
    let what = match text(plan, "type") {
        "skill" => format!("{} files at commit {}", list(plan, "files").len(), text(plan, "commit")),
        "plugin" => format!("npm package {}", text(plan, "spec")),
        _ => format!("config: {}", plan["config"]),
    };
    let page = |title: String, detail: String| {
        row(title.clone(), detail.clone(), move |tui| kit::text_page(tui, title.clone(), vec![detail.clone()]))
    };
    rows.push(page("What it places".to_owned(), what).under("What"));
    rows.extend(findings.iter().map(|finding| {
        let severity = if finding["severity"] == "block" { "Blocked" } else { "Warning" };
        page(format!("{severity}: {}", text(finding, "kind")), text(finding, "detail").to_owned()).under("Findings")
    }));
    rows.extend(
        list(card, "notes")
            .iter()
            .filter_map(Value::as_str)
            .map(|note| page(note.to_owned(), String::new()).under("Notes")),
    );
    rows
}

fn wanted(card: &Value) -> Vec<String> {
    let local = card["plan"]["type"] == "mcp" && card["plan"]["config"]["type"] == "local";
    let names = list(&card["plan"], "environment").iter().filter(|_| local).filter_map(Value::as_str);
    names.map(str::to_owned).collect()
}

/// Asks for each key the server reads, then installs. A key goes to the server's own key file, never to the config.
fn install(tui: &Tui, card: &Value, mut left: Vec<String>, secrets: Value) {
    if left.is_empty() {
        let mut body = json!({ "id": card["id"] });
        if secrets.as_object().is_some_and(|secrets| !secrets.is_empty()) {
            body["secrets"] = secrets;
        }
        return kit::post(tui, "/api/experimental/find/install", body, "Not installed", |placed| {
            format!("Installed {} {}. It is ready to use", text(placed, "kind"), text(placed, "name"))
        });
    }
    let variable = left.remove(0);
    let title = format!("{} reads {variable}", text(card, "name"));
    let card = card.clone();
    let question = Question { may_be_empty: true, ..question(title, "Paste the value, or leave empty to skip") };
    kit::ask(tui, question, move |tui, value| {
        let mut secrets = secrets.clone();
        if !value.is_empty() {
            secrets[variable.as_str()] = json!(value);
        }
        install(tui, &card, left.clone(), secrets);
    });
}
