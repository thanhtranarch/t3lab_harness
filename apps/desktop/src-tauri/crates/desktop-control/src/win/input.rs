//! Real input: SendInput records tagged with EVENT_TAG in dwExtraInfo, refused while the user
//! holds a modifier. What the agent holds is tracked and released. From Freefall
//! (LICENSE-freefall), its Drive mode only; the window check is ours (`crate::guard`).

use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetKeyboardLayout, HKL, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBD_EVENT_FLAGS,
    KEYBDINPUT, MOUSE_EVENT_FLAGS, MOUSEINPUT, SendInput, VIRTUAL_KEY, VkKeyScanExW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetForegroundWindow, GetSystemMetrics, GetWindowThreadProcessId, SM_CXVIRTUALSCREEN,
    SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, WindowFromPoint,
};

use super::{monitor, probe};
use crate::guard;
use crate::keys::{self, EXTRA_INFO, Record};
use crate::plan::{Held, PlannedEvent};

/// Holds what the agent holds down, so the modifier guard skips it and `release_all` lets go of it.
#[derive(Default)]
pub struct WinInput {
    held: Held,
    /// The layout the keys in `held` went down with.
    held_layout: keys::HeldLayout<HKL>,
}

fn input(r: &Record) -> Option<INPUT> {
    Some(match *r {
        Record::Mouse { dx, dy, data, flags } => INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx,
                    dy,
                    mouseData: data as u32,
                    dwFlags: MOUSE_EVENT_FLAGS(flags),
                    time: 0,
                    dwExtraInfo: EXTRA_INFO,
                },
            },
        },
        Record::Key { vk, scan, flags } => INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(vk),
                    wScan: scan,
                    dwFlags: KEYBD_EVENT_FLAGS(flags),
                    time: 0,
                    dwExtraInfo: EXTRA_INFO,
                },
            },
        },
        Record::Sleep { .. } => return None,
    })
}

/// One SendInput call; returns how many records Windows accepted.
fn send(records: &[Record]) -> usize {
    let inputs: Vec<INPUT> = records.iter().filter_map(input).collect();
    if inputs.is_empty() {
        return records.len();
    }
    // SAFETY: a slice of fully initialized INPUT records.
    unsafe { SendInput(&inputs, size_of::<INPUT>() as i32) as usize }
}

/// The virtual screen and the foreground thread's keyboard layout.
fn screen_and_layout() -> (keys::VirtualScreen, HKL) {
    // SAFETY: system metrics and the foreground thread's layout are plain reads.
    unsafe {
        let screen = [
            GetSystemMetrics(SM_XVIRTUALSCREEN),
            GetSystemMetrics(SM_YVIRTUALSCREEN),
            GetSystemMetrics(SM_CXVIRTUALSCREEN),
            GetSystemMetrics(SM_CYVIRTUALSCREEN),
        ];
        let thread = GetWindowThreadProcessId(GetForegroundWindow(), None);
        (screen, GetKeyboardLayout(thread))
    }
}

fn layout_fn(layout: HKL) -> impl Fn(char) -> Option<i16> {
    move |c| {
        let mut units = [0u16; 2];
        // SAFETY: VkKeyScanExW is a pure lookup in the layout.
        (c.encode_utf16(&mut units).len() == 1).then(|| unsafe { VkKeyScanExW(units[0], layout) })
    }
}

/// Why the window may not get the agent's input, or Ok.
fn check_window(h: HWND) -> Result<(), String> {
    guard::refuse(&probe::window(h), &probe::own_exe()).map_or(Ok(()), Err)
}

/// Every window the events would reach is allowed: the one under each point that is pressed or
/// scrolled at, and the one in front for keys and text. Letting go is always allowed.
fn check_targets(events: &[PlannedEvent]) -> Result<(), String> {
    let mut at = POINT::default();
    // SAFETY: a plain read into a valid out pointer.
    let _ = unsafe { GetCursorPos(&mut at) };
    let mut pressed = false;
    for e in events {
        let point = match e {
            PlannedEvent::MouseMove { x, y } => {
                at = POINT {
                    x: x.floor() as i32,
                    y: y.floor() as i32,
                };
                pressed // a drag also ends on an allowed window
            }
            PlannedEvent::MouseDown { .. } => {
                pressed = true;
                true
            }
            PlannedEvent::MouseUp { .. } => {
                pressed = false;
                false
            }
            PlannedEvent::Scroll { .. } => true,
            PlannedEvent::KeyDown { .. } | PlannedEvent::Unicode { .. } => {
                // SAFETY: a plain read.
                check_window(unsafe { GetForegroundWindow() })?;
                false
            }
            _ => false,
        };
        if point {
            // SAFETY: a plain query.
            check_window(unsafe { WindowFromPoint(at) })?;
        }
    }
    Ok(())
}

impl WinInput {
    /// Posts the events; `stopped` ends a typed line within one pause.
    pub fn drive(&mut self, events: &[PlannedEvent], stopped: &dyn Fn() -> bool) -> Result<(), String> {
        // SAFETY: GetAsyncKeyState only reads key state.
        keys::modifier_guard(
            &|vk| unsafe { GetAsyncKeyState(vk as i32) } < 0,
            &keys::held_vks(&self.held),
        )?;
        check_targets(events)?;
        let (screen, front_layout) = screen_and_layout();
        let layout = self.held_layout.for_batch(front_layout);
        // SAFETY: GetAsyncKeyState only reads key state.
        let modifiers =
            |held: &Held| keys::modifier_guard(&|vk| unsafe { GetAsyncKeyState(vk as i32) } < 0, &keys::held_vks(held));
        // SAFETY: a plain read.
        let front = || unsafe { GetForegroundWindow() }.0 as isize;
        let on_target = |w: isize| check_window(HWND(w as *mut _)).is_ok();
        let mut watch = keys::TypingWatch::new(&monitor::user_input_count, &modifiers, &front, &on_target);
        let driven = keys::drive(
            events,
            screen,
            &layout_fn(layout),
            &mut self.held,
            &mut send,
            &mut |ms| std::thread::sleep(std::time::Duration::from_millis(ms)),
            &mut |ms, held| {
                std::thread::sleep(std::time::Duration::from_millis(ms));
                if stopped() {
                    return Err("interrupted: stopped".into());
                }
                watch.check(held)
            },
        );
        self.held_layout.after_batch(&self.held, layout);
        driven
    }

    /// Lets go of every key and button the agent holds.
    pub fn release_all(&mut self) {
        if self.held.is_empty() {
            return;
        }
        let (screen, front_layout) = screen_and_layout();
        let layout = self.held_layout.for_release(front_layout);
        let records = keys::let_go_records(&self.held, screen, &layout_fn(layout));
        // Forget them either way: retrying a blocked release would only repeat.
        self.held.clear();
        send(&records);
    }
}
