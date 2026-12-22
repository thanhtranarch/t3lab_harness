//! Desktop control helper (roadmap/ad-desktop-control.md). See README.md for what comes from Freefall.
//!
//! ```text
//! t3lab-harness.exe --t3-desktop-control --mode dry-run|live --max-edge 1280
//! ```

pub mod frame;
pub mod guard;
pub mod hooks;
pub mod keys;
pub mod lines;
pub mod plan;
pub mod safety;
pub mod server;
#[cfg(windows)]
pub mod win;

/// First argument that turns the Shell's exe into the helper.
pub const FLAG: &str = "--t3-desktop-control";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Options {
    pub live: bool,
    pub max_edge: u32,
}

/// The arguments after [`FLAG`]. No mode, or an unknown one, is an error: never live by accident.
pub fn parse_args(args: &[String]) -> Result<Options, String> {
    let (mut live, mut max_edge) = (None, 1280);
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let v = it.next().ok_or_else(|| format!("{a} needs a value"))?;
        match (a.as_str(), v.as_str()) {
            ("--mode", "dry-run") => live = Some(false),
            ("--mode", "live") => live = Some(true),
            ("--max-edge", n) => {
                max_edge = n.parse().ok().filter(|n| (320..=1920).contains(n)).ok_or("--max-edge must be 320 to 1920")?
            }
            _ => return Err(format!("unknown argument {a} {v}")),
        }
    }
    Ok(Options {
        live: live.ok_or("missing --mode")?,
        max_edge,
    })
}

/// Runs the helper when the exe was started with [`FLAG`]; the exit code.
pub fn main_if_requested() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) != Some(FLAG) {
        return None;
    }
    let run = parse_args(&args[1..]).and_then(run);
    Some(match run {
        Ok(()) => 0,
        Err(e) => {
            server::emit(&server::Event::Failed { error: e });
            1
        }
    })
}

#[cfg(windows)]
fn run(o: Options) -> Result<(), String> {
    server::run(win::WinBackend::new(o.live, o.max_edge)?, o.live);
    Ok(())
}

#[cfg(not(windows))]
fn run(_: Options) -> Result<(), String> {
    Err("desktop control works on Windows only".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mode_is_required_and_checked() {
        let p = |a: &[&str]| parse_args(&a.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        assert!(p(&[]).is_err());
        assert!(p(&["--mode", "drive"]).is_err());
        assert!(p(&["--mode"]).is_err());
        assert!(p(&["--mode", "live", "--max-edge", "9999"]).is_err());
        assert_eq!(p(&["--mode", "dry-run"]), Ok(Options { live: false, max_edge: 1280 }));
        assert_eq!(p(&["--mode", "live", "--max-edge", "1024"]), Ok(Options { live: true, max_edge: 1024 }));
    }
}
