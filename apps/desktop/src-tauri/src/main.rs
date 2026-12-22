// Hide the console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `--t3-sandbox-run`: the Core starts this exe to run a Builder script tool in a Job Object.
    if let Some(code) = t3lab_harness_lib::sandbox::main_if_requested() {
        std::process::exit(code);
    }
    // `--t3-desktop-control`: the Core starts this exe as the desktop control helper of one session.
    if let Some(code) = t3_desktop_control::main_if_requested() {
        std::process::exit(code);
    }
    t3lab_harness_lib::run()
}
