//! The real Windows backend. Compiled on Windows only; what it decides lives in the OS-neutral
//! modules next to this one, tested on any OS.

pub mod capture;
pub mod input;
pub mod jpeg;
pub mod monitor;
pub mod probe;

use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};
use windows::Win32::UI::HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext};

use crate::plan::PlannedEvent;
use crate::safety::UserEvent;
use crate::server::{Backend, Frame};

pub struct WinBackend {
    capture: capture::WinCapture,
    monitor: monitor::Monitor,
    /// None in a dry run: there is nothing that could post input.
    input: Option<input::WinInput>,
}

impl WinBackend {
    /// Fails when the input hooks cannot be installed: no session without Esc twice.
    pub fn new(live: bool, max_edge: u32) -> Result<WinBackend, String> {
        // SAFETY: process-wide settings, called before any window or COM object.
        unsafe {
            // Fails when already set (by a manifest): fine either way.
            let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
            if hr.is_err() {
                return Err(format!("COM: {}", windows::core::Error::from(hr)));
            }
        }
        Ok(WinBackend {
            capture: capture::WinCapture::new(max_edge)?,
            monitor: monitor::Monitor::start()?,
            input: live.then(input::WinInput::default),
        })
    }
}

impl Backend for WinBackend {
    fn displays(&mut self) -> Vec<[i32; 4]> {
        self.capture.displays()
    }
    fn grab(&mut self, display: u32) -> Result<Frame, String> {
        self.capture.grab(display)
    }
    fn post(&mut self, events: &[PlannedEvent], stopped: &dyn Fn() -> bool) -> Result<(), String> {
        self.input.as_mut().ok_or("dry run: nothing is posted")?.drive(events, stopped)
    }
    fn release_all(&mut self) {
        if let Some(i) = self.input.as_mut() {
            i.release_all();
        }
    }
    fn user_events(&mut self) -> Vec<UserEvent> {
        self.monitor.drain()
    }
}
