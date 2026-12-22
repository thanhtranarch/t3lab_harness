//! One desktop session over stdin and stdout, a JSON object per line.
//!
//! ```text
//! -> {"id":1,"op":"screenshot","display":1}
//! -> {"id":2,"op":"act","lines":["click 640 360","type \"hello\""]}
//! -> {"op":"stop"}                          (also: stdin closed)
//! <- {"event":"ready","displays":2}
//! <- {"id":1,"ok":true,"jpeg":"…","width":1280,"height":720}
//! <- {"id":2,"ok":false,"steps":["mouse_move 640.5 360.5, …"],"error":"…"}
//! <- {"event":"stopped","reason":"esc"}
//! ```
//!
//! The user always wins: Esc twice ends the session and the process, and any other key, click or
//! mouse move while lines run ends that call. Held keys are let go after every call.

use std::io::{BufRead, Write};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::lines::{Line, parse};
use crate::plan::{Mapping, PlannedEvent, plan};
use crate::safety::{Decision, InputArbiter, UserEvent};
use crate::guard;

pub const MAX_LINES: usize = 20;
/// 15 s at the paced typing speed (`keys::TYPE_GAP_MS`).
pub const MAX_LIVE_TYPE_CHARS: usize = 1_000;
const TICK: Duration = Duration::from_millis(40);

pub struct Frame {
    pub jpeg: Vec<u8>,
    pub width: u32,
    pub height: u32,
    /// `[x, y, w, h]` of the display in global pixels.
    pub region: [f64; 4],
}

/// The OS seam; `tests` has a fake one.
pub trait Backend {
    fn displays(&mut self) -> Vec<[i32; 4]>;
    fn grab(&mut self, display: u32) -> Result<Frame, String>;
    fn post(&mut self, events: &[PlannedEvent], stopped: &dyn Fn() -> bool) -> Result<(), String>;
    fn release_all(&mut self);
    /// What the user did since the last call.
    fn user_events(&mut self) -> Vec<UserEvent>;
}

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum Request {
    Screenshot { id: u64, display: u32 },
    Act { id: u64, lines: Vec<String> },
    Stop,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "event", rename_all = "lowercase")]
pub enum Event {
    Ready { displays: usize },
    Failed { error: String },
    Stopped { reason: &'static str },
}

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct Reply {
    pub id: u64,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub jpeg: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// What each finished line did (or would do). Never the typed text, only its length.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub steps: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub fn emit(v: &impl Serialize) {
    let mut out = std::io::stdout().lock();
    if let Ok(s) = serde_json::to_string(v) {
        let _ = writeln!(out, "{s}");
        let _ = out.flush();
    }
}

pub struct Session<B: Backend> {
    backend: B,
    live: bool,
    arbiter: InputArbiter,
    /// How the pixels of the last screenshot map to the screen: every point is in that picture.
    map: Option<Mapping>,
    stop: Arc<AtomicBool>,
}

impl<B: Backend> Session<B> {
    pub fn new(backend: B, live: bool, stop: Arc<AtomicBool>) -> Self {
        Session {
            backend,
            live,
            arbiter: InputArbiter::new(),
            map: None,
            stop,
        }
    }

    pub fn killed(&self) -> bool {
        self.arbiter.kill.stopped()
    }

    /// Looks at what the user did; Err when it ends the running call.
    pub fn watch(&mut self, busy: bool) -> Result<(), String> {
        let mut interrupted = false;
        for e in self.backend.user_events() {
            interrupted |= self.arbiter.observe(e, busy) != Decision::Ignore;
        }
        if self.killed() {
            return Err("stopped: the user pressed Esc twice".into());
        }
        if self.stop.load(Ordering::SeqCst) {
            return Err("stopped: the session was ended".into());
        }
        if interrupted {
            return Err("interrupted: the user took over the mouse or keyboard; ask before you go on".into());
        }
        Ok(())
    }

    pub fn screenshot(&mut self, id: u64, display: u32) -> Reply {
        match self.backend.grab(display) {
            Ok(f) => {
                self.map = Some(Mapping {
                    region: f.region,
                    frame: [f.width, f.height],
                });
                Reply {
                    id,
                    ok: true,
                    jpeg: Some(base64::engine::general_purpose::STANDARD.encode(&f.jpeg)),
                    width: Some(f.width),
                    height: Some(f.height),
                    ..Default::default()
                }
            }
            Err(e) => Reply {
                id,
                error: Some(e),
                ..Default::default()
            },
        }
    }

    /// Checks every line before the first one runs, then runs them until one fails or the user steps in.
    pub fn act(&mut self, id: u64, lines: &[String]) -> Reply {
        let mut steps = Vec::new();
        let r = self.plan_all(lines).and_then(|planned| {
            // What the user did before this call is not a takeover of it; Esc twice still counts.
            if self.live {
                let _ = self.watch(false);
            }
            self.run_lines(&planned, &mut steps)
        });
        self.backend.release_all();
        Reply {
            id,
            ok: r.is_ok(),
            steps: Some(steps),
            error: r.err(),
            ..Default::default()
        }
    }

    fn plan_all(&self, lines: &[String]) -> Result<Vec<Vec<PlannedEvent>>, String> {
        if lines.is_empty() || lines.len() > MAX_LINES {
            return Err(format!("bad_command: give 1 to {MAX_LINES} lines"));
        }
        let map = self.map.as_ref().ok_or("bad_command: take a screenshot first")?;
        lines
            .iter()
            .enumerate()
            .map(|(i, text)| {
                let at = |e: String| format!("line {}: {e}", i + 1);
                let line = parse(text).map_err(|e| at(format!("bad_command: {e}")))?;
                if let Some(why) = guard::refuse_line(&line) {
                    return Err(at(why));
                }
                match &line {
                    Line::Type { text } if text.chars().count() > MAX_LIVE_TYPE_CHARS => {
                        return Err(at(format!("bad_command: type at most {MAX_LIVE_TYPE_CHARS} characters a line")));
                    }
                    Line::NoInput { verb } => return Err(at(format!("bad_command: {verb} does nothing here"))),
                    _ => {}
                }
                let events = plan(&line, map).map_err(at)?;
                // An unknown key fails here, in a dry run too, not half way through.
                crate::keys::check_keys(&events).map_err(at)?;
                Ok(events)
            })
            .collect()
    }

    fn run_lines(&mut self, planned: &[Vec<PlannedEvent>], steps: &mut Vec<String>) -> Result<(), String> {
        for events in planned {
            self.watch(self.live)?;
            if self.live {
                if let [PlannedEvent::Sleep { ms }] = events[..] {
                    self.wait(Duration::from_millis(ms))?;
                } else {
                    let stop = self.stop.clone();
                    self.backend.post(events, &|| stop.load(Ordering::SeqCst))?;
                    // Let the app react before the next line looks at what is in front.
                    self.wait(TICK)?;
                }
            }
            steps.push(events.iter().map(ToString::to_string).collect::<Vec<_>>().join(", "));
        }
        Ok(())
    }

    fn wait(&mut self, d: Duration) -> Result<(), String> {
        let end = Instant::now() + d;
        loop {
            self.watch(true)?;
            let left = end.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Ok(());
            }
            std::thread::sleep(left.min(TICK));
        }
    }

    /// Serves requests until the user or the Core ends the session. Returns why it ended.
    pub fn serve(&mut self, rx: &Receiver<Request>, out: &mut dyn FnMut(&Reply)) -> &'static str {
        loop {
            match rx.recv_timeout(TICK) {
                Ok(Request::Screenshot { id, display }) => out(&self.screenshot(id, display)),
                Ok(Request::Act { id, lines }) => out(&self.act(id, &lines)),
                Ok(Request::Stop) | Err(RecvTimeoutError::Disconnected) => break "ended",
                Err(RecvTimeoutError::Timeout) => {
                    let _ = self.watch(false);
                }
            }
            if self.killed() {
                break "esc";
            }
        }
    }
}

/// Reads requests from stdin until the session ends.
pub fn run(mut backend: impl Backend, live: bool) {
    let displays = backend.displays().len();
    let stop = Arc::new(AtomicBool::new(false));
    let (tx, rx) = channel();
    let flag = stop.clone();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            match serde_json::from_str::<Request>(&line) {
                Ok(Request::Stop) => break,
                Ok(r) => {
                    if tx.send(r).is_err() {
                        return;
                    }
                }
                // A line we cannot read has no id to answer: end rather than let the Core wait.
                Err(_) => break,
            }
        }
        // Reaches a call that is running; the session loop ends when `tx` drops.
        flag.store(true, Ordering::SeqCst);
    });
    let mut s = Session::new(backend, live, stop);
    emit(&Event::Ready { displays });
    let reason = s.serve(&rx, &mut |r| emit(r));
    s.backend.release_all();
    emit(&Event::Stopped { reason });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::safety::UserEventKind;
    use std::cell::RefCell;
    use std::rc::Rc;

    #[derive(Default)]
    struct Log {
        posted: Vec<String>,
        released: usize,
        /// User events handed out after this many posts.
        user: Vec<(usize, UserEvent)>,
    }
    struct Fake(Rc<RefCell<Log>>);
    impl Backend for Fake {
        fn displays(&mut self) -> Vec<[i32; 4]> {
            vec![[0, 0, 2560, 1440]]
        }
        fn grab(&mut self, display: u32) -> Result<Frame, String> {
            if display != 1 {
                return Err("capture: unknown display".into());
            }
            Ok(Frame {
                jpeg: vec![0xFF, 0xD8],
                width: 1280,
                height: 720,
                region: [0.0, 0.0, 2560.0, 1440.0],
            })
        }
        fn post(&mut self, events: &[PlannedEvent], _: &dyn Fn() -> bool) -> Result<(), String> {
            let mut l = self.0.borrow_mut();
            l.posted.push(events.iter().map(ToString::to_string).collect::<Vec<_>>().join(", "));
            Ok(())
        }
        fn release_all(&mut self) {
            self.0.borrow_mut().released += 1;
        }
        fn user_events(&mut self) -> Vec<UserEvent> {
            let mut l = self.0.borrow_mut();
            let n = l.posted.len();
            let (now, later) = std::mem::take(&mut l.user).into_iter().partition(|(at, _)| *at <= n);
            l.user = later;
            now.into_iter().map(|(_, e): (usize, UserEvent)| e).collect()
        }
    }

    fn session(live: bool) -> (Session<Fake>, Rc<RefCell<Log>>) {
        let log = Rc::new(RefCell::new(Log::default()));
        (Session::new(Fake(log.clone()), live, Arc::new(AtomicBool::new(false))), log)
    }
    fn lines(l: &[&str]) -> Vec<String> {
        l.iter().map(|s| s.to_string()).collect()
    }
    fn key(escape: bool, t: f64) -> UserEvent {
        UserEvent {
            kind: UserEventKind::KeyDown { escape },
            tag: 0,
            t,
        }
    }

    #[test]
    fn a_dry_run_plans_and_posts_nothing() {
        let (mut s, log) = session(false);
        assert!(s.act(1, &lines(&["click 1 1"])).error.unwrap().contains("screenshot first"));
        assert!(s.screenshot(2, 1).ok);
        let r = s.act(3, &lines(&["click 640 360", "type \"secret\"", "wait 5000"]));
        assert!(r.ok, "{r:?}");
        assert_eq!(
            r.steps.unwrap(),
            ["mouse_move 1281.0 721.0, mouse_down left, mouse_up left", "unicode 6 chars", "sleep 5000"]
        );
        assert!(log.borrow().posted.is_empty());
    }

    #[test]
    fn one_bad_line_stops_the_batch_before_anything_is_posted() {
        let (mut s, log) = session(true);
        s.screenshot(1, 1);
        for bad in ["press win+r", "click 5000 1", "press hyper", "fly 1 2", "open \"cmd\"", "say hi"] {
            let r = s.act(2, &lines(&["click 1 1", bad]));
            assert!(!r.ok && r.error.as_ref().unwrap().starts_with("line 2:"), "{bad}: {r:?}");
        }
        assert!(!s.act(3, &lines(&["wait 1"; 21])).ok);
        assert!(log.borrow().posted.is_empty());
    }

    #[test]
    fn the_user_takes_over_between_lines() {
        let (mut s, log) = session(true);
        s.screenshot(1, 1);
        // Typing before the call does not stop it; a key while it runs does.
        log.borrow_mut().user = vec![(0, key(false, 0.0)), (1, key(false, 1.0))];
        let r = s.act(2, &lines(&["click 1 1", "click 2 2", "click 3 3"]));
        assert!(r.error.unwrap().starts_with("interrupted"));
        assert_eq!(log.borrow().posted.len(), 1);
        assert_eq!(log.borrow().released, 1, "held keys go up");
        assert!(!s.killed());
        assert!(s.act(3, &lines(&["click 1 1"])).ok, "the session goes on");
    }

    #[test]
    fn esc_twice_ends_the_session_busy_or_idle() {
        let (mut s, log) = session(true);
        s.screenshot(1, 1);
        log.borrow_mut().user = vec![(1, key(true, 1.0)), (1, key(true, 1.4))];
        assert!(s.act(2, &lines(&["click 1 1", "click 2 2"])).error.unwrap().contains("Esc twice"));
        assert!(s.killed());
        assert!(!s.act(3, &lines(&["click 1 1"])).ok, "nothing runs after it");
        assert_eq!(log.borrow().posted.len(), 1);

        let (mut s, log) = session(false);
        log.borrow_mut().user = vec![(0, key(true, 1.0)), (0, key(true, 1.4))];
        let (_tx, rx) = channel();
        assert_eq!(s.serve(&rx, &mut |_| {}), "esc");
    }

    #[test]
    fn a_stop_from_the_core_ends_a_wait_and_the_loop() {
        let (mut s, _) = session(true);
        s.screenshot(1, 1);
        let stop = s.stop.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(100));
            stop.store(true, Ordering::SeqCst);
        });
        let t = Instant::now();
        assert!(s.act(2, &lines(&["wait 10000"])).error.unwrap().starts_with("stopped"));
        assert!(t.elapsed() < Duration::from_secs(3));
        let (tx, rx) = channel();
        tx.send(Request::Stop).unwrap();
        assert_eq!(s.serve(&rx, &mut |_| {}), "ended");
    }

    #[test]
    fn requests_and_replies_are_the_documented_json() {
        let r: Request = serde_json::from_str(r#"{"id":2,"op":"act","lines":["wait 1"]}"#).unwrap();
        assert!(matches!(r, Request::Act { id: 2, .. }));
        assert!(matches!(serde_json::from_str(r#"{"op":"stop"}"#).unwrap(), Request::Stop));
        assert_eq!(serde_json::to_string(&Event::Stopped { reason: "esc" }).unwrap(), r#"{"event":"stopped","reason":"esc"}"#);
        let (mut s, _) = session(false);
        assert_eq!(serde_json::to_string(&s.screenshot(1, 1)).unwrap(), r#"{"id":1,"ok":true,"jpeg":"/9g=","width":1280,"height":720}"#);
        assert_eq!(serde_json::to_string(&s.screenshot(2, 9)).unwrap(), r#"{"id":2,"ok":false,"error":"capture: unknown display"}"#);
    }
}
