//! Knowledge, learning, research and the session's context files.

use super::harness_kit::{self as kit, Row, command, list, need_session, question, row, text};
use crate::prelude::*;

const KNOWLEDGE: &str = "/api/experimental/knowledge";
const LEARNING: &str = "/api/experimental/learning";
const CONTEXT: &str = "/api/experimental/context";

pub fn commands(tui: &Rc<Tui>) -> Vec<TuiCommand> {
    let open = |id: &str, title: &str, slash: &str, run: fn(&Tui)| {
        command(tui, id, title, "Harness", slash, move |tui, _| run(tui))
    };
    vec![
        open("intelligence.studio", "Intelligence: knowledge, sources and procedures", "intelligence", studio),
        open("intelligence.research", "Research findings and their sources", "research", research),
        open("learning.teach", "Teach the harness something", "learn", learn),
        open("context.explorer", "Context files of this session", "explore", explore),
    ]
}

fn studio(tui: &Tui) {
    let page = |title: &str, about: &str, id: &'static str| {
        row(title, about, move |tui| {
            tui.dialogs.clear();
            tui.keymap.dispatch(id, None);
        })
    };
    kit::menu(
        tui,
        "Intelligence",
        vec![
            row("Search project knowledge", "Files, artifacts, lessons and decisions", search),
            row("Indexed sources", "Reindex, pause or remove", sources),
            row("Learned procedures", "Approve, disable, correct or roll back", procedures),
            row("Background learning", "Pause or resume", learning),
            page("Teach", "/learn", "learning.teach"),
            page("Research", "/research", "intelligence.research"),
            page("Learned entries", "/patterns", "intelligence.patterns"),
            page("Memory", "/memory", "orchestration.memory"),
        ],
    );
}

fn search(tui: &Tui) {
    kit::ask(tui, question("Search project knowledge", "words, a symbol or a path"), |tui, query| {
        let title = format!("Knowledge: {query}");
        kit::get_with(tui, format!("{KNOWLEDGE}/search"), vec![("query", query)], move |tui, found| {
            let rows: Vec<Row> = list(&found, "hits")
                .iter()
                .cloned()
                .map(|hit| {
                    let (path, snippet) = (text(&hit, "path").to_owned(), text(&hit, "snippet").to_owned());
                    row(path, snippet, move |tui| knowledge_hit(tui, &hit))
                })
                .collect();
            match rows.is_empty() {
                true => kit::text_page(tui, title, vec!["Nothing found".to_owned(), text(&found, "notice").to_owned()]),
                false => kit::menu(tui, title, rows),
            }
        });
    });
}

fn knowledge_hit(tui: &Tui, hit: &Value) {
    let path = text(hit, "path").to_owned();
    let (read, attach, forget) = (hit.clone(), hit.clone(), hit.clone());
    kit::menu(
        tui,
        path.clone(),
        vec![
            row("Read", text(hit, "label"), move |tui| {
                let title = text(&read, "path").to_owned();
                let handle = text(&read, "handle").to_owned();
                kit::get_with(tui, format!("{KNOWLEDGE}/read"), vec![("handle", handle)], move |tui, found| {
                    kit::text_page(tui, title, super::harness::lines(&found));
                });
            }),
            row("Attach to this session", "It stays in the prompt", move |tui| {
                let Some(session) = need_session(tui) else { return };
                let note = format!("{} — {}", text(&attach, "label"), text(&attach, "path"));
                let body = json!({ "sessionID": session, "handle": attach["handle"], "pinned": true, "note": note });
                kit::post(tui, format!("{CONTEXT}/pin"), body, "Not attached", |_| {
                    "Attached to this session".to_owned()
                });
            }),
            row("Forget it", "Removes it from the index for good", move |tui| {
                let body =
                    json!({ "documentID": forget["documentID"], "reason": "forgotten in the native terminal client" });
                let message = format!("{path} leaves the index and is never indexed again. The file itself stays.");
                kit::confirm(tui, "Forget this document", message, "forget", move |tui| {
                    kit::post(tui, format!("{KNOWLEDGE}/forget"), body.clone(), "Not forgotten", |done| {
                        format!("Forgot it: {} indexed pieces removed", done["removed"])
                    });
                });
            }),
        ],
    );
}

fn sources(tui: &Tui) {
    kit::get(tui, format!("{KNOWLEDGE}/status"), |tui, status| {
        let rows: Vec<Row> = list(&status, "sources")
            .iter()
            .map(|source| {
                let (id, root) = (text(source, "id").to_owned(), text(source, "root").to_owned());
                let state = if source["active"] == true { "indexed" } else { "paused" };
                row(root.clone(), state, move |tui| {
                    let send = |action: &'static str, done: &'static str| {
                        let id = id.clone();
                        move |tui: &Tui| {
                            let body = json!({ "sourceID": id, "action": action });
                            kit::post(tui, format!("{KNOWLEDGE}/source"), body, "Not changed", move |_| {
                                done.to_owned()
                            });
                        }
                    };
                    let revoke = Rc::new(send("revoke", "Removed from the index"));
                    let message = format!("Everything indexed from {root} is removed. The files stay.");
                    kit::menu(
                        tui,
                        root.clone(),
                        vec![
                            row("Reindex", "In the background", send("reindex", "Reindexing in the background")),
                            row("Pause", "Keeps what is indexed", send("pause", "Paused")),
                            row("Remove from the index", "", move |tui| {
                                let revoke = revoke.clone();
                                kit::confirm(tui, "Remove this source", message.clone(), "remove", move |tui| {
                                    revoke(tui)
                                });
                            }),
                        ],
                    );
                })
            })
            .collect();
        match rows.is_empty() {
            true => kit::text_page(
                tui,
                "Indexed sources",
                vec!["Nothing is indexed yet".to_owned(), text(&status, "reason").to_owned()],
            ),
            false => kit::menu(tui, "Indexed sources", rows),
        }
    });
}

fn procedures(tui: &Tui) {
    kit::get(tui, format!("{LEARNING}/procedures"), |tui, found| {
        let rows: Vec<Row> = found
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .map(|item| {
                let about = format!("{} · {}", text(&item, "status"), text(&item, "purpose"));
                row(text(&item, "name").to_owned(), about, move |tui| procedure(tui, &item))
            })
            .collect();
        match rows.is_empty() {
            true => kit::text_page(tui, "Learned procedures", vec!["None learned yet".to_owned()]),
            false => kit::menu(tui, "Learned procedures", rows),
        }
    });
}

fn change_procedure(tui: &Tui, item: &Value, action: &'static str, more: Value) {
    let mut body = json!({ "id": item["id"], "action": action, "reason": "from the native terminal client" });
    for (key, value) in more.as_object().into_iter().flatten() {
        body[key.as_str()] = value.clone();
    }
    let done = format!("{}: {action} done", text(item, "name"));
    kit::post(tui, format!("{LEARNING}/procedure"), body, "Not changed", move |_| done);
}

fn procedure(tui: &Tui, item: &Value) {
    let act = |title: &str, about: &str, action: &'static str, more: Value| {
        let item = item.clone();
        row(title, about, move |tui| change_procedure(tui, &item, action, more.clone()))
    };
    let (shown, retired, corrected) = (item.clone(), item.clone(), item.clone());
    let mut rows = vec![
        row("Read it", text(item, "purpose"), move |tui| {
            kit::text_page(tui, text(&shown, "name"), super::harness::lines(&shown));
        }),
        act("Approve", "Counts as verified", "approve", json!({})),
        act("Disable", "No longer offered to agents", "quarantine", json!({})),
        act("Enable again", "", "restore", json!({})),
        row("Correct it", "Adds a limit, as a new version", move |tui| {
            let item = corrected.clone();
            kit::ask(tui, question("What is wrong or missing?", "e.g. not for Windows paths"), move |tui, limit| {
                let mut limits = list(&item, "limitations").to_vec();
                limits.push(json!(limit));
                change_procedure(tui, &item, "correct", json!({ "changes": { "limitations": limits } }));
            });
        }),
    ];
    if !item["parentVersion"].is_null() {
        rows.push(act("Roll back", "To the version before", "rollback", json!({ "version": item["parentVersion"] })));
    }
    rows.push(row("Retire", "It is no longer used", move |tui| {
        let item = retired.clone();
        kit::confirm(tui, "Retire this procedure", text(&retired, "name"), "retire", move |tui| {
            change_procedure(tui, &item, "retire", json!({}));
        });
    }));
    kit::menu(tui, text(item, "name"), rows);
}

fn learning(tui: &Tui) {
    kit::get(tui, format!("{LEARNING}/status"), |tui, status| {
        let paused = status["paused"] == true;
        kit::post(
            tui,
            format!("{LEARNING}/pause"),
            json!({ "paused": !paused }),
            "Not changed",
            move |_| match paused {
                true => "Background learning resumed".to_owned(),
                false => "Background learning paused; nothing new is learned until you resume".to_owned(),
            },
        );
    });
}

fn learn(tui: &Tui) {
    kit::ask(tui, question("Teach the harness", "an explanation, a procedure or an example"), |tui, text| {
        let mut body = json!({ "text": text });
        if let Some(session) = kit::session(tui) {
            body["sessionID"] = json!(session);
        }
        kit::post(tui, format!("{LEARNING}/teach"), body, "Not queued", |_| {
            "Queued: the harness will learn it as confirmed knowledge".to_owned()
        });
    });
}

/// What research and subagents reported to the Blackboard.
pub fn findings(board: &Value) -> Vec<String> {
    let found = list(board, "items").iter().filter(|item| {
        let scope = text(item, "scope");
        scope == "subagents" || scope.starts_with("research")
    });
    let lines: Vec<String> = found
        .flat_map(|item| {
            [format!("• {}", text(item, "summary")), format!("  {} · {}", text(item, "status"), text(item, "handle"))]
        })
        .collect();
    if lines.is_empty() {
        return vec![
            "No research yet. Ask for deep research, or start a subagent: what they find is listed here".to_owned(),
        ];
    }
    lines
}

fn research(tui: &Tui) {
    kit::get(tui, "/api/experimental/orchestration/blackboard", |tui, board| {
        kit::text_page(tui, "Research", findings(&board));
    });
}

fn explore(tui: &Tui) {
    let Some(session) = need_session(tui) else { return };
    kit::get_with(tui, format!("{CONTEXT}/inspector"), vec![("sessionID", session.clone())], move |tui, found| {
        let rows: Vec<Row> = list(&found, "files")
            .iter()
            .map(|file| {
                let (name, session) = (text(file, "name").to_owned(), session.clone());
                let about = format!("{} entries · {} tokens", file["entries"], file["tokens"]);
                row(name.clone(), about, move |tui| context_file(tui, &session, &name, None))
            })
            .collect();
        match rows.is_empty() {
            true => kit::text_page(tui, "Context files", vec!["No context files in this session yet".to_owned()]),
            false => kit::menu(tui, "Context files", rows),
        }
    });
}

fn context_file(tui: &Tui, session: &str, name: &str, cursor: Option<String>) {
    let (session, name) = (session.to_owned(), name.to_owned());
    let mut query = vec![("sessionID", session.clone()), ("file", name.clone())];
    query.extend(cursor.map(|cursor| ("cursor", cursor)));
    kit::get_with(tui, format!("{CONTEXT}/read"), query, move |tui, found| {
        let whole = text(&found, "content").lines().map(str::to_owned).collect::<Vec<_>>();
        let title = name.clone();
        let mut rows =
            vec![row("Read this part whole", "", move |tui| kit::text_page(tui, title.clone(), whole.clone()))];
        rows.extend(list(&found, "entries").iter().cloned().map(|entry| {
            let session = session.clone();
            let pinned = if entry["pinned"] == true { "pinned · " } else { "" };
            let about = format!("{pinned}{} · {}", text(&entry, "validity"), text(&entry, "section"));
            row(text(&entry, "text").to_owned(), about, move |tui| context_entry(tui, &session, &entry))
                .under("Entries")
        }));
        if let Some(next) = found["nextCursor"].as_str().map(str::to_owned) {
            let (session, name) = (session.clone(), name.clone());
            rows.push(
                row("Next part", "", move |tui| context_file(tui, &session, &name, Some(next.clone()))).under("More"),
            );
        }
        kit::menu(tui, name, rows);
    });
}

fn context_entry(tui: &Tui, session: &str, entry: &Value) {
    let pinned = entry["pinned"] == true;
    let (shown, handle) = (entry.clone(), entry["handle"].clone());
    let pin = json!({ "sessionID": session, "handle": handle, "pinned": !pinned });
    let session = session.to_owned();
    kit::menu(
        tui,
        text(entry, "handle"),
        vec![
            row("Read it", text(entry, "provenance"), move |tui| {
                kit::text_page(tui, text(&shown, "handle"), super::harness::lines(&shown));
            }),
            row(if pinned { "Unpin" } else { "Pin" }, "A pinned entry stays in the prompt", move |tui| {
                kit::post(tui, format!("{CONTEXT}/pin"), pin.clone(), "Not changed", move |_| match pinned {
                    true => "Unpinned: it may leave the prompt when space runs short".to_owned(),
                    false => "Pinned: it stays in the prompt".to_owned(),
                });
            }),
            row("Correct it", "The file is rebuilt from your words", move |tui| {
                let (session, handle) = (session.clone(), handle.clone());
                kit::ask(tui, question("What should it say?", ""), move |tui, text| {
                    let reason = "corrected in the native terminal client";
                    let body = json!({ "sessionID": session, "handle": handle, "text": text, "reason": reason });
                    kit::act(tui, "POST", format!("{CONTEXT}/correct"), Some(body), "Not corrected", |done| {
                        match done["ok"] == true {
                            true => Ok("Corrected; the file is rebuilt from it".to_owned()),
                            false => Err(done["conflict"].as_str().unwrap_or("the record was not changed").to_owned()),
                        }
                    });
                });
            }),
        ],
    );
}
