//! Desktop notifications and sounds obey separate focus rules and settings.

use std::cell::{Cell, RefCell};
use std::sync::LazyLock;

use opencode_local::cli_config::{AttentionSoundName, Info};
use opencode_util::time::{self, Zone};
use regex::Regex;

use super::focus::{self, Focus, Skip, When};
use crate::app::Tui;

const DEFAULT_TITLE: &str = "OpenCode";
const TITLE_LIMIT: usize = 80;
const MESSAGE_LIMIT: usize = 240;

#[derive(Default)]
pub struct Attention {
    pub(super) focus: Cell<Focus>,
    pub(super) program: RefCell<super::program_status::Sent>,
    pub sound: super::sound::Player,
}

impl Attention {
    pub fn focus(&self) -> Focus {
        self.focus.get()
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Request {
    pub title: Option<String>,
    pub message: String,
    pub notification: Option<When>,
    pub sound: Option<Sound>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Sound {
    pub name: AttentionSoundName,
    pub when: When,
    pub volume: Option<f64>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Outcome {
    pub ok: bool,
    pub notification: bool,
    pub sound: bool,
    pub skipped: Option<Skip>,
}

pub fn install(tui: &Tui) {
    focus::install(tui);
}

pub fn notify(tui: &Tui, request: &Request) -> Outcome {
    let destroyed = tui.app.is_quitting();
    let info = tui.settings.info();
    let overrides = info.attention.as_ref().and_then(|attention| attention.sounds.clone()).unwrap_or_default();
    decide(
        &info,
        now_minutes(),
        tui.attention.focus(),
        destroyed,
        request,
        |message, title| tui.app.notify(message, Some(title)),
        |name, volume| tui.attention.sound.play(tui.app.session().context(), name, &overrides, volume),
    )
}

/// Local time in minutes since midnight.
fn now_minutes() -> u32 {
    Zone::Local.at(time::now_ms()).map_or(0, |now| now.hour * 60 + now.minute)
}

/// `notify` without the terminal: `now` is the local time in minutes since midnight; `trigger` sends the notification and says whether the terminal took it; `play`
/// plays a sound at a volume and says whether it plays.
fn decide(
    info: &Info,
    now: u32,
    focus: Focus,
    destroyed: bool,
    request: &Request,
    trigger: impl FnOnce(&str, &str) -> bool,
    play: impl FnOnce(AttentionSoundName, f32) -> bool,
) -> Outcome {
    let config = info.attention.clone().unwrap_or_default();
    let notifications = config.notifications.unwrap_or(false);
    let sounds = config.sound.unwrap_or(false);
    if !notifications && !sounds {
        return skipped(Skip::AttentionDisabled);
    }
    if destroyed {
        return skipped(Skip::RendererDestroyed);
    }
    // The question still waits in the session; only the interruption is held back.
    if config.quiet_hours.as_ref().is_some_and(|quiet| quiet.contains(now)) {
        return skipped(Skip::QuietHours);
    }
    let message = normalize_text(Some(&request.message), "", MESSAGE_LIMIT);
    if message.is_empty() {
        return skipped(Skip::EmptyMessage);
    }

    let notification_skip = focus::skip(request.notification.unwrap_or(When::Blurred), focus);
    let requested = notifications && request.notification.is_some();
    let notification = requested
        && notification_skip.is_none()
        && trigger(&message, &normalize_text(request.title.as_deref(), DEFAULT_TITLE, TITLE_LIMIT));
    let requested_sound = request.sound.as_ref().filter(|_| sounds);
    let sound_skip = requested_sound.and_then(|sound| focus::skip(sound.when, focus));
    let volume = config.volume.map_or(0.4, |volume| volume.0);
    let sound = sound_skip.is_none()
        && requested_sound
            .is_some_and(|sound| play(sound.name, super::sound::clamp_volume(sound.volume.unwrap_or(volume))));

    if !notification && !sound {
        if let Some(skip) = notification_skip.filter(|_| requested) {
            return skipped(skip);
        }
        if let Some(skip) = sound_skip {
            return skipped(skip);
        }
    }
    Outcome { ok: notification || sound, notification, sound, skipped: None }
}

fn skipped(reason: Skip) -> Outcome {
    Outcome { skipped: Some(reason), ..Outcome::default() }
}

/// `normalizeText`: escape sequences and control characters removed, line breaks as one space, trimmed, at most
/// `limit` characters, else `fallback`.
fn normalize_text(input: Option<&str>, fallback: &str, limit: usize) -> String {
    static ANSI: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"\x1b\][^\x07\x1b\x{9c}]*(?:\x07|\x1b\\|\x{9c})",
            r"|[\x1b\x{9b}][\[\]()#;?]*(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]",
        ))
        .unwrap()
    });
    static BREAKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[ \t]*[\r\n]+[ \t]*").unwrap());
    static CONTROLS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x{9f}]").unwrap());
    let text = ANSI.replace_all(input.unwrap_or_default(), "");
    let text = BREAKS.replace_all(&text, " ");
    let text = CONTROLS.replace_all(&text, "");
    let text = text.trim();
    let text = if text.is_empty() { fallback } else { text };
    text.chars().take(limit).collect()
}

#[cfg(test)]
mod tests {
    use opencode_local::cli_config::Decode;

    use super::*;

    const NOON: u32 = 12 * 60;

    #[test]
    fn quiet_hours_hold_back_notifications_and_sounds() {
        let quiet = |start: &str, end: &str| {
            Info::decode(&serde_json::json!({ "attention": {
                "notifications": true, "sound": true, "quiet_hours": { "start": start, "end": end },
            } }))
        };
        // The same windows as `isQuietHours` in packages/util.
        let table = [
            ("22:00", "07:00", 23 * 60, true),
            ("22:00", "07:00", 6 * 60 + 59, true),
            ("22:00", "07:00", 7 * 60, false),
            ("22:00", "07:00", 21 * 60 + 59, false),
            ("9:00", "17:00", 9 * 60, true),
            ("9:00", "17:00", 17 * 60, false),
            ("12:00", "12:00", NOON, false),
        ];
        for (start, end, now, held) in table {
            let mut calls = 0;
            let outcome = decide(
                &quiet(start, end).unwrap(),
                now,
                Focus::Blurred,
                false,
                &request(Some(When::Always), Some(When::Always)),
                |_, _| {
                    calls += 1;
                    true
                },
                |_, _| true,
            );
            assert_eq!(outcome.skipped == Some(Skip::QuietHours), held, "{start} to {end} at {now}");
            assert_eq!((outcome.notification, outcome.sound, calls), (!held, !held, u32::from(!held)));
        }
        for bad in ["24:00", "7", "07:60", "007:00", " 07:00", "+7:00"] {
            assert_eq!(quiet(bad, "08:00"), None, "{bad:?}");
        }
    }

    fn info(notifications: bool, sound: bool) -> Info {
        Info {
            attention: Some(opencode_local::cli_config::Attention {
                notifications: Some(notifications),
                sound: Some(sound),
                ..Default::default()
            }),
            ..Default::default()
        }
    }

    fn request(notification: Option<When>, sound: Option<When>) -> Request {
        Request {
            title: Some("Demo session".to_owned()),
            message: "Session done".to_owned(),
            notification,
            sound: sound.map(|when| Sound { name: AttentionSoundName::Done, when, volume: None }),
        }
    }

    fn run(info: &Info, focus: Focus, request: &Request) -> (Outcome, Option<(String, String)>) {
        let (outcome, sent, _) = run_with_sound(info, focus, request);
        (outcome, sent)
    }

    #[allow(clippy::type_complexity)]
    fn run_with_sound(
        info: &Info,
        focus: Focus,
        request: &Request,
    ) -> (Outcome, Option<(String, String)>, Option<(AttentionSoundName, f32)>) {
        let (mut sent, mut played) = (None, None);
        let outcome = decide(
            info,
            NOON,
            focus,
            false,
            request,
            |message, title| {
                sent = Some((message.to_owned(), title.to_owned()));
                true
            },
            |name, volume| {
                played = Some((name, volume));
                true
            },
        );
        (outcome, sent, played)
    }

    #[test]
    fn requests_choose_their_own_rules() {
        let on = info(true, true);
        assert_eq!(
            run(&on, Focus::Focused, &request(None, None)),
            (Outcome::default(), None),
            "notification: false and sound: false send nothing and skip nothing"
        );
        assert_eq!(
            run(&on, Focus::Blurred, &request(None, Some(When::Focused))).0,
            skipped(Skip::Blurred),
            "the sound's rule reports when no notification was asked for"
        );
        assert!(run(&on, Focus::Focused, &request(Some(When::Focused), None)).0.notification);
        assert!(run(&on, Focus::Unknown, &request(Some(When::Always), None)).0.notification);
        let mut empty = request(Some(When::Always), None);
        empty.message = " \x1b[31m\n ".to_owned();
        assert_eq!(run(&on, Focus::Focused, &empty).0, skipped(Skip::EmptyMessage));
        let destroyed =
            decide(&on, NOON, Focus::Blurred, true, &request(Some(When::Always), None), |_, _| true, |_, _| true);
        assert_eq!(destroyed, skipped(Skip::RendererDestroyed));
        let refused =
            decide(&on, NOON, Focus::Blurred, false, &request(Some(When::Blurred), None), |_, _| false, |_, _| true);
        assert_eq!(refused, Outcome::default(), "a terminal without notifications");
    }

    #[test]
    fn sounds_follow_their_name_rule_and_volume() {
        let on = info(false, true);
        let sound = |name, when, volume| Request {
            sound: Some(Sound { name, when, volume }),
            ..request(Some(When::Blurred), None)
        };
        let table = [
            (sound(AttentionSoundName::Permission, When::Always, None), Some((AttentionSoundName::Permission, 0.4))),
            (sound(AttentionSoundName::Error, When::Always, Some(0.9)), Some((AttentionSoundName::Error, 0.9))),
            (sound(AttentionSoundName::Question, When::Always, Some(7.0)), Some((AttentionSoundName::Question, 1.0))),
            (sound(AttentionSoundName::Default, When::Always, Some(-1.0)), Some((AttentionSoundName::Default, 0.0))),
            (sound(AttentionSoundName::SubagentDone, When::Blurred, None), None),
        ];
        for (request, played) in table {
            assert_eq!(run_with_sound(&on, Focus::Focused, &request).2, played, "{:?}", request.sound);
        }
        let blurred = run_with_sound(&on, Focus::Focused, &sound(AttentionSoundName::Done, When::Blurred, None));
        assert_eq!(blurred.0, skipped(Skip::Focused), "the sound's rule held it back");
        let mut volume = info(false, true);
        volume.attention.as_mut().unwrap().volume = Some(opencode_local::cli_config::Bounded(0.7));
        let played = run_with_sound(&volume, Focus::Focused, &sound(AttentionSoundName::Done, When::Always, None)).2;
        assert_eq!(played, Some((AttentionSoundName::Done, 0.7)), "attention.volume");
        let failed = decide(
            &on,
            NOON,
            Focus::Focused,
            false,
            &sound(AttentionSoundName::Done, When::Always, None),
            |_, _| true,
            |_, _| false,
        );
        assert_eq!(failed, Outcome::default(), "no engine, no sound, no skip");
    }

    #[test]
    fn text_is_one_clean_line_within_the_limit() {
        let table = [
            ("\x1b[1mBold\x1b[0m text", "", 240, "Bold text"),
            ("one  \r\n\t two\nthree", "", 240, "one two three"),
            ("bell\x07 and\x7f\u{85} c1", "", 240, "bell and c1"),
            ("\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\", "", 240, "link"),
            ("   ", "OpenCode", 80, "OpenCode"),
            ("ééééé", "", 3, "ééé"),
        ];
        for (input, fallback, limit, expected) in table {
            assert_eq!(normalize_text(Some(input), fallback, limit), expected, "{input:?}");
        }
        assert_eq!(normalize_text(None, "OpenCode", 80), "OpenCode");
    }
}
