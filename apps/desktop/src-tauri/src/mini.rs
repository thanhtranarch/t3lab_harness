//! The mini chat window (roadmap/tasks.md MW1): one chat shrunk to a small window that the user can
//! move anywhere on the screen. The page is the same UI (index.html); the window label
//! (`mini-<chat id>`) tells it which chat to show (apps/desktop/src/core/miniWindow.ts).
//!
//! - **Shrink** (`mini_open`, from the main window): opens the chat's mini window, or brings it up
//!   when it is open, and minimises the main window.
//! - **Expand** (`mini_expand`, from the mini window): shows the main window, tells it which chat to
//!   open (`mini-expand` event) and closes the mini window.
//! - The mini window has no close button. A close the OS asks for (Alt+F4, the taskbar's "Close
//!   window") does the same as Expand, so the chat always ends up back in the main window.
//!
//! It has no title bar at all (the owner's call, 2026-12-12): no system one and no header in the
//! page, whose left pane (progress and tasks) drags the window. The window is see-through glass
//! (`glass`), and it stays on top of other windows by default (`ALWAYS_ON_TOP`), so it can be
//! watched while working in Revit.

use tauri::utils::config::WindowEffectsConfig;
use tauri::utils::WindowEffect;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WebviewWindowBuilder};

/// Prefix of a mini window's label; the rest is the chat id.
pub const LABEL_PREFIX: &str = "mini-";
/// The event the main window gets on Expand; its payload is the chat id.
pub const EXPAND_EVENT: &str = "mini-expand";
/// Size of a new mini window (logical px) and the smallest it can be made.
pub const WIDTH: f64 = 720.0;
pub const HEIGHT: f64 = 440.0;
pub const MIN_WIDTH: f64 = 520.0;
pub const MIN_HEIGHT: f64 = 320.0;
/// Gap to the screen's bottom-right corner where a new mini window opens (logical px).
pub const MARGIN: f64 = 24.0;
/// Over other windows (Revit, AutoCAD) by default.
pub const ALWAYS_ON_TOP: bool = true;
/// Corner radius of the glass on macOS (the page rounds its own corners to match).
pub const RADIUS: f64 = 14.0;

/// A chat id a window label can carry: letters, digits, `_` and `-` (`conv_<ULID>`), at most 128.
pub fn valid_chat_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

pub fn label_for(chat_id: &str) -> Option<String> {
    valid_chat_id(chat_id).then(|| format!("{LABEL_PREFIX}{chat_id}"))
}

/// The chat a window label is the mini window of.
pub fn chat_of_label(label: &str) -> Option<&str> {
    label.strip_prefix(LABEL_PREFIX).filter(|id| valid_chat_id(id))
}

pub fn is_mini(label: &str) -> bool {
    chat_of_label(label).is_some()
}

/// Where a new mini window opens (logical px): the bottom-right corner of the work area (the
/// screen without the taskbar), given in physical px with the monitor's scale factor.
pub fn corner_position(work_x: i32, work_y: i32, work_w: u32, work_h: u32, scale: f64) -> (f64, f64) {
    let scale = if scale > 0.0 { scale } else { 1.0 };
    let (x, y) = (f64::from(work_x) / scale, f64::from(work_y) / scale);
    let (w, h) = (f64::from(work_w) / scale, f64::from(work_h) / scale);
    ((x + w - WIDTH - MARGIN).max(x), (y + h - HEIGHT - MARGIN).max(y))
}

/// Shrink: the chat's mini window, opened or brought up, and the main window minimised.
/// Async on purpose: on Windows a window built inside a synchronous command deadlocks its webview
/// (Tauri's own warning), which left a white window that never loaded the page.
#[tauri::command]
pub async fn mini_open(app: AppHandle, conversation_id: String) -> Result<(), String> {
    let label = label_for(&conversation_id).ok_or("not a chat id")?;
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    } else {
        build(&app, &label).map_err(|e| e.to_string())?;
        crate::diagnostics::info(&format!("mini window opened for {conversation_id}"));
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.minimize();
    }
    Ok(())
}

/// The window, from the main window's config so it gets the same page, browser arguments (the
/// loopback Core, see lib.rs tests) and background colour.
fn build(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    let mut config = app.config().app.windows.iter().find(|w| w.label == "main").cloned().ok_or(tauri::Error::WindowNotFound)?;
    config.label = label.to_string();
    config.title = "T3Lab Harness".into();
    config.width = WIDTH;
    config.height = HEIGHT;
    config.min_width = Some(MIN_WIDTH);
    config.min_height = Some(MIN_HEIGHT);
    // Glass (the owner's call, 2026-12-12): no title bar, a see-through window that blurs what is
    // behind it. The page paints a translucent tint over it (app.css `.mini`).
    config.decorations = false;
    config.transparent = true;
    config.background_color = None;
    config.shadow = true;
    config.window_effects = Some(glass());
    let devtools = app.try_state::<crate::diagnostics::DevtoolsState>().map(|s| s.0).unwrap_or(false);
    let mut builder = WebviewWindowBuilder::from_config(app, &config)?
        .devtools(devtools)
        .decorations(false)
        .always_on_top(ALWAYS_ON_TOP)
        .maximizable(false)
        .closable(false)
        .resizable(true)
        .focused(true);
    let monitor = app.get_webview_window("main").and_then(|m| m.current_monitor().ok().flatten()).or_else(|| app.primary_monitor().ok().flatten());
    if let Some(m) = monitor {
        let area = m.work_area();
        let (x, y) = corner_position(area.position.x, area.position.y, area.size.width, area.size.height, m.scale_factor());
        builder = builder.position(x, y);
    } else {
        builder = builder.center();
    }
    builder.build()
}

/// The glass behind the page: Liquid Glass on macOS 26 (Popover vibrancy before it), Acrylic on
/// Windows 10/11. Each platform takes the first effect it supports and ignores the others.
fn glass() -> WindowEffectsConfig {
    WindowEffectsConfig {
        effects: vec![WindowEffect::LiquidGlassRegular, WindowEffect::Popover, WindowEffect::Acrylic],
        state: None,
        radius: Some(RADIUS),
        color: None,
        interactive: false,
    }
}

/// Expand: the main window shows the chat; the mini window closes.
#[tauri::command]
pub fn mini_expand(window: WebviewWindow) -> Result<(), String> {
    let chat = chat_of_label(window.label()).ok_or("not a mini window")?.to_string();
    expand(window.app_handle(), &chat);
    window.destroy().map_err(|e| e.to_string())
}

/// The OS asked to close a mini window: Expand instead (the window has no close of its own).
pub fn on_close_requested(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    let Some(chat) = chat_of_label(window.label()).map(str::to_string) else { return };
    api.prevent_close();
    expand(window.app_handle(), &chat);
    let _ = window.destroy();
}

fn expand(app: &AppHandle, chat: &str) {
    crate::show_main_window(app);
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
    }
    let _ = app.emit_to("main", EXPAND_EVENT, chat);
}

/// Whether any mini window is open (closing the main window to quit closes them too).
pub fn any_open(app: &AppHandle) -> bool {
    app.webview_windows().keys().any(|l| is_mini(l))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chat_id_becomes_a_window_label_and_back() {
        assert_eq!(label_for("conv_01HZX3Y9K2").as_deref(), Some("mini-conv_01HZX3Y9K2"));
        assert_eq!(chat_of_label("mini-conv_01HZX3Y9K2"), Some("conv_01HZX3Y9K2"));
        assert!(is_mini("mini-conv_1"));
        assert!(!is_mini("main"));
    }

    #[test]
    fn only_plain_chat_ids_make_a_label() {
        for bad in ["", "conv/1", "conv:1", "conv 1", "../x", "conv_1?x", "конв"] {
            assert_eq!(label_for(bad), None, "{bad}");
        }
        assert_eq!(label_for(&"a".repeat(129)), None);
        assert!(label_for(&"a".repeat(128)).is_some());
        assert_eq!(chat_of_label("main"), None);
        assert_eq!(chat_of_label("mini-"), None);
        assert_eq!(chat_of_label("mini-a/b"), None);
    }

    #[test]
    fn a_new_mini_window_opens_in_the_bottom_right_corner_of_the_work_area() {
        // 1920×1040 work area (taskbar below) at 100 %.
        assert_eq!(corner_position(0, 0, 1920, 1040, 1.0), (1920.0 - WIDTH - MARGIN, 1040.0 - HEIGHT - MARGIN));
        // The same screen at 150 %: 1280×693.3 logical.
        let (x, y) = corner_position(0, 0, 1920, 1040, 1.5);
        assert!((x - (1280.0 - WIDTH - MARGIN)).abs() < 1e-9 && (y - (1040.0 / 1.5 - HEIGHT - MARGIN)).abs() < 1e-9);
        // A second monitor to the right.
        assert_eq!(corner_position(1920, 0, 2560, 1400, 1.0).0, 1920.0 + 2560.0 - WIDTH - MARGIN);
        // A screen smaller than the window: never off its top-left corner.
        assert_eq!(corner_position(100, 50, 400, 300, 1.0), (100.0, 50.0));
        assert_eq!(corner_position(0, 0, 1920, 1040, 0.0).0, 1920.0 - WIDTH - MARGIN);
    }

    #[test]
    fn the_mini_window_may_drag_itself_but_not_close_or_use_the_dialog_plugin() {
        let caps: serde_json::Value = serde_json::from_str(include_str!("../capabilities/mini.json")).unwrap();
        assert_eq!(caps["windows"], serde_json::json!(["mini-*"]));
        let perms: Vec<&str> = caps["permissions"].as_array().unwrap().iter().filter_map(|p| p.as_str()).collect();
        assert!(perms.contains(&"core:window:allow-start-dragging"), "{perms:?}");
        for no in ["core:window:allow-close", "core:window:allow-destroy", "dialog:allow-open", "dialog:default"] {
            assert!(!perms.contains(&no), "{no} in {perms:?}");
        }
        assert!(!perms.iter().any(|p| p.starts_with("deep-link")), "{perms:?}");
    }
}
