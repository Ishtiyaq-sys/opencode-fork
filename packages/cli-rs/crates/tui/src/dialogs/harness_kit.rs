//! What the harness commands are made of: menus, questions, confirmations, and requests to the server.

use std::future::Future;
use std::pin::Pin;

use opencode_api::client::{Call, Client};
use opencode_api::error::Error;
use opencode_tui_ui::confirm::{ConfirmProps, confirm as confirm_view};
use opencode_tui_ui::dialog::{DialogCx, layout};
use opencode_tui_ui::prompt::{Description, PromptProps, prompt};

use crate::prelude::*;

pub type Run = Rc<dyn Fn(&Tui)>;
pub type Lines = Pin<Box<dyn Future<Output = Result<Vec<String>, Error>> + Send>>;

#[derive(Clone)]
pub struct Row {
    pub title: String,
    pub description: String,
    pub category: &'static str,
    pub run: Run,
}

pub fn row(title: impl Into<String>, description: impl Into<String>, run: impl Fn(&Tui) + 'static) -> Row {
    Row { title: title.into(), description: description.into(), category: "", run: Rc::new(run) }
}

impl Row {
    pub fn under(mut self, category: &'static str) -> Self {
        self.category = category;
        self
    }
}

pub fn command(
    tui: &Rc<Tui>,
    id: &str,
    title: &str,
    group: &str,
    slash: impl Into<opencode_tui_ui::keymap::Slash>,
    run: impl Fn(&Tui, &str) + 'static,
) -> TuiCommand {
    TuiCommand::new(id, bind!(tui, |tui, input: Option<&str>, _| run(&tui, input.unwrap_or_default().trim())))
        .bind(Bind::Off)
        .title(title)
        .group(group)
        .palette()
        .slash(slash)
}

pub fn session(tui: &Tui) -> Option<String> {
    match &*tui.route() {
        Route::Session { id } => Some(id.to_string()),
        _ => None,
    }
}

pub fn need_session(tui: &Tui) -> Option<String> {
    let session = session(tui);
    if session.is_none() {
        tui.toasts.error("Open a session first");
    }
    session
}

pub fn directory(tui: &Tui) -> String {
    crate::features::location::current(tui)
        .map(|location| location.directory.to_string())
        .unwrap_or_else(|| tui.data.read(|state| state.default_location().directory.to_string()))
}

pub fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

pub fn list<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value[key].as_array().map_or(&[], Vec::as_slice)
}

pub fn joined(value: &Value, key: &str) -> String {
    list(value, key).iter().filter_map(Value::as_str).collect::<Vec<_>>().join("; ")
}

pub fn part(value: &str) -> String {
    opencode_api::client::path_param(value).unwrap_or_default()
}

/// The server takes the acts of a person only from a client that names itself as their terminal.
pub async fn request(
    client: Client,
    method: &'static str,
    path: String,
    query: Vec<(&'static str, String)>,
    directory: String,
    body: Option<Value>,
) -> Result<Value, Error> {
    let mut call = Call::new(method, path, 200, &[]);
    call.header("x-opencode-client", "tui")?;
    call.query("location", &json!({ "directory": directory }))?;
    for (key, value) in query {
        call.query(key, &value)?;
    }
    if let Some(body) = body {
        call.json(&body)?;
    }
    let mut reply = client.reply(call).await?;
    Ok(match reply.get_mut("data") {
        Some(data) => data.take(),
        None => reply,
    })
}

pub fn ask_server(
    tui: &Tui,
    method: &'static str,
    path: impl Into<String>,
    query: Vec<(&'static str, String)>,
    body: Option<Value>,
    then: impl FnOnce(&Tui, Result<Value, String>) + 'static,
) {
    let request = request(tui.data.client().clone(), method, path.into(), query, directory(tui), body);
    tui.app.spawn(
        request,
        bind!(tui, |tui, _, reply: Result<Value, Error>| then(&tui, reply.map_err(|error| error.tui_message()))),
    );
}

pub fn get(tui: &Tui, path: impl Into<String>, then: impl FnOnce(&Tui, Value) + 'static) {
    get_with(tui, path, vec![], then);
}

pub fn get_with(
    tui: &Tui,
    path: impl Into<String>,
    query: Vec<(&'static str, String)>,
    then: impl FnOnce(&Tui, Value) + 'static,
) {
    ask_server(tui, "GET", path, query, None, move |tui, reply| match reply {
        Ok(value) => then(tui, value),
        Err(error) => tui.toasts.error(error),
    });
}

/// Sends an act and says how it went. `done` makes the message; `Err` in it is a refusal the server explained.
pub fn act(
    tui: &Tui,
    method: &'static str,
    path: impl Into<String>,
    body: Option<Value>,
    failed: &'static str,
    done: impl FnOnce(&Value) -> Result<String, String> + 'static,
) {
    tui.dialogs.clear();
    ask_server(tui, method, path, vec![], body, move |tui, reply| match reply.and_then(|value| done(&value)) {
        Ok(message) => say(tui, message),
        Err(error) => tui.toasts.error(format!("{failed}: {error}")),
    });
}

pub fn post(
    tui: &Tui,
    path: impl Into<String>,
    body: Value,
    failed: &'static str,
    done: impl FnOnce(&Value) -> String + 'static,
) {
    act(tui, "POST", path, Some(body), failed, |value| Ok(done(value)));
}

/// For routes that answer `{ ok, message }`.
pub fn report(value: &Value) -> Result<String, String> {
    let message = text(value, "message").to_owned();
    if value["ok"] == true { Ok(message) } else { Err(message) }
}

pub fn say(tui: &Tui, message: impl Into<String>) {
    tui.toasts.show(ToastOptions::new(Variant::Success, message));
}

pub fn send_prompt(tui: &Tui, session: &str, text: &str, done: String) {
    let path = format!("/api/session/{}/prompt", part(session));
    post(tui, path, json!({ "text": text }), "Not sent", move |_| done);
}

pub fn menu(tui: &Tui, title: impl Into<String>, rows: Vec<Row>) {
    let title = title.into();
    tui.dialogs.replace(
        bind!(tui, |tui, cx| {
            let options = rows
                .iter()
                .enumerate()
                .map(|(index, row)| {
                    let option = SelectOption::new(row.title.clone(), index).description(row.description.clone());
                    if row.category.is_empty() { option } else { option.category(row.category) }
                })
                .collect();
            let mut props = SelectProps::new(title.clone(), options);
            let rows = rows.clone();
            props.on_select =
                Some(Rc::new(bind!(tui, |tui, option: &SelectOption<usize>| (rows[option.value].run)(&tui))));
            select::select(cx, props).0
        }, else View::new(&cx.app)),
        None,
        DialogOptions::new(DialogSize::Large),
    );
}

#[derive(Clone, Default)]
pub struct Question {
    pub title: String,
    pub about: Option<String>,
    pub placeholder: &'static str,
    pub value: Option<String>,
    pub may_be_empty: bool,
}

pub fn question(title: impl Into<String>, placeholder: &'static str) -> Question {
    Question { title: title.into(), placeholder, ..Question::default() }
}

/// Asks for one line. An empty answer closes the dialog and does nothing, unless the question allows it.
pub fn ask(tui: &Tui, question: Question, then: impl Fn(&Tui, String) + 'static) {
    let then = Rc::new(then);
    tui.dialogs.replace(
        bind!(tui, |tui, cx| {
            let (then, dialogs, may_be_empty) = (then.clone(), tui.dialogs.clone(), question.may_be_empty);
            let props = PromptProps {
                title: question.title.clone(),
                description: question.about.clone().map(|about| {
                    Rc::new(move |cx: &DialogCx| {
                        Text::new(&cx.app, about.as_str()).fg(cx.theme.text.muted).wrap(WrapMode::Word).as_any()
                    }) as Description
                }),
                placeholder: Some(question.placeholder.to_owned()),
                value: question.value.clone(),
                on_confirm: Some(Rc::new(bind!(tui, |tui, value: &str| {
                    let value = value.trim().to_owned();
                    if value.is_empty() && !may_be_empty {
                        tui.dialogs.clear();
                        return;
                    }
                    then(&tui, value);
                }))),
                on_cancel: Some(Rc::new(move || dialogs.clear())),
                ..PromptProps::default()
            };
            prompt(cx, props).0
        }, else View::new(&cx.app)),
        None,
        DialogOptions::default(),
    );
}

/// Asks the person to type `expected` before `then` runs, as the terminal app does for what cannot be taken back.
pub fn typed(tui: &Tui, title: String, about: String, expected: String, then: impl Fn(&Tui) + 'static) {
    let question =
        Question { title, about: Some(format!("{about}\n\nType {expected} to go on")), ..Question::default() };
    ask(tui, question, move |tui, answer| {
        tui.dialogs.clear();
        if answer == expected {
            then(tui);
        } else {
            tui.toasts.error(format!("That is not {expected}; nothing changed"));
        }
    });
}

pub fn confirm(
    tui: &Tui,
    title: impl Into<String>,
    message: impl Into<String>,
    label: &str,
    then: impl Fn(&Tui) + 'static,
) {
    let (title, message, label, then) = (title.into(), message.into(), label.to_owned(), Rc::new(then));
    tui.dialogs.replace(
        bind!(tui, |tui, cx| {
            let then = then.clone();
            let run = bind!(tui, |tui| {
                let then = then.clone();
                // The dialog closes after this returns, and would take a dialog opened here with it.
                tui.app.defer(bind!(tui, |tui, _| then(&tui)));
            });
            confirm_view(cx, ConfirmProps {
                title: title.clone(),
                message: message.clone(),
                on_confirm: Some(Rc::new(run)),
                confirm_label: Some(label.clone()),
                cancel_first: true,
                ..ConfirmProps::default()
            })
        }, else View::new(&cx.app)),
        None,
        DialogOptions::default(),
    );
}

/// Shows the exact change to the global config, and saves it only after the person agrees.
pub fn save_config(tui: &Tui, title: String, patch: Value, done: String, after: impl Fn(&Tui) + 'static) {
    let shown = serde_json::to_string_pretty(&patch).unwrap_or_default();
    let message = format!("This change is written to your global opencode config:\n\n{shown}");
    let after = Rc::new(after);
    confirm(tui, title, message, "save", move |tui| {
        let (done, after) = (done.clone(), after.clone());
        ask_server(
            tui,
            "PATCH",
            "/api/experimental/config",
            vec![],
            Some(patch.clone()),
            move |tui, reply| match reply {
                Ok(_) => {
                    say(tui, done);
                    after(tui);
                }
                Err(error) => tui.toasts.error(format!("Not saved: {error}")),
            },
        );
    });
}

pub fn text_page(tui: &Tui, title: impl Into<String>, lines: Vec<String>) {
    page(tui, title, "", Box::pin(async move { Ok(lines) }));
}

/// A page of text that scrolls, filled when `request` answers.
pub fn page(tui: &Tui, title: impl Into<String>, note: &'static str, request: Lines) {
    let title = title.into();
    let request = Rc::new(RefCell::new(Some(request)));
    let shown: Rc<RefCell<String>> = Rc::new(RefCell::new("Loading…".to_owned()));
    tui.dialogs.replace(
        bind!(tui, |tui, cx| {
            let app = &cx.app;
            let scroll = cx.scroll_box().max_height(24);
            scroll.content_view().min_height(0);
            let text = Text::new(app, shown.borrow().as_str()).fg(cx.theme.text.base).wrap(WrapMode::Word);
            scroll.add(&text);
            cx.keep_scroll(&scroll);
            let by = |rows: f64| {
                let scroll = scroll.clone();
                move |_: Option<&str>, _: Option<&KeyEvent>| {
                    scroll.scroll_by(0.0, rows);
                }
            };
            cx.layer(KeymapLayer::new(vec![
                TuiCommand::inline("up", by(-1.0)).group("Dialog"),
                TuiCommand::inline("down", by(1.0)).group("Dialog"),
                TuiCommand::inline("pageup", by(-20.0)).group("Dialog"),
                TuiCommand::inline("pagedown", by(20.0)).group("Dialog"),
            ]));
            if let Some(request) = request.borrow_mut().take() {
                let (cx, shown) = (Rc::downgrade(cx), shown.clone());
                tui.app.spawn(request, move |_, reply| {
                    *shown.borrow_mut() = match reply {
                        Ok(lines) => lines.join("\n"),
                        Err(error) => error.tui_message(),
                    };
                    if cx.upgrade().is_some() {
                        text.set_text(shown.borrow().as_str());
                    }
                });
            }
            let body = View::new(app).gap(1).child(&scroll);
            if !note.is_empty() {
                body.add(&Text::new(app, note).fg(cx.theme.text.muted));
            }
            layout(cx, &header(cx, HeaderProps::new(title.clone())), &body, None)
        }, else View::new(&cx.app)),
        None,
        DialogOptions::new(DialogSize::Large),
    );
}
