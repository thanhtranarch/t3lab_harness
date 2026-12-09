//! The state of the update flow, kept by the Shell and sent to the UI as the `update-state` event
//! (src/core/updates.ts), and the schedule of the automatic check (QV3, roadmap V02).
//!
//! Only pure parts live here, so they can be tested without a window or the network:
//! - `apply`: which state follows which event; an event that does not fit the state is refused.
//! - `scheduled_check`: whether the schedule (30 s after start, then each hour) checks now.
//!
//! Rules: a found update is downloaded and verified in the background when "Update automatically"
//! is on and this is not the portable build. Nothing is installed without the user's click on
//! Restart to update, and the UI first makes sure no agent run is in progress.

use crate::updates::{check_due, CheckResult, UpdateSettings};
use serde::Serialize;
use std::time::Duration;

/// The automatic check waits this long after start, so start-up is not slowed by it.
pub const START_DELAY: Duration = Duration::from_secs(30);
/// How often the schedule looks whether a day has passed since the last check.
pub const TICK: Duration = Duration::from_secs(60 * 60);
/// The UI is told about download progress at most this often (in bytes) when the size is unknown.
const PROGRESS_STEP: u64 = 1024 * 1024;

#[derive(Clone, Copy, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    #[default]
    Idle,
    Checking,
    Uptodate,
    /// A newer version was found and is not downloaded (portable build, automatic updates off, or the download failed).
    Available,
    Downloading,
    /// Downloaded and verified: Restart to update installs it.
    Ready,
    Installing,
    Error,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub phase: Phase,
    /// The update the last check found (the one being downloaded, or ready).
    pub result: Option<CheckResult>,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub error: Option<String>,
    /// The last check was started by the schedule, not by a click.
    pub automatic: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    CheckStarted { automatic: bool },
    Found(Box<CheckResult>),
    UpToDate,
    CheckFailed(String),
    DownloadStarted,
    Progress { downloaded: u64, total: Option<u64> },
    Downloaded,
    DownloadFailed(String),
    Installing,
    InstallFailed(String),
    /// The channel changed: what the last check found was for the other channel.
    Reset,
}

/// A check, a download or an install is running.
pub fn busy(s: &UpdateStatus) -> bool {
    matches!(s.phase, Phase::Checking | Phase::Downloading | Phase::Installing)
}

/// The state after `e`, or None when `e` does not fit the state (a second check while one runs,
/// an install before the download, …). The caller then does nothing.
pub fn apply(s: &UpdateStatus, e: Event) -> Option<UpdateStatus> {
    let mut n = s.clone();
    match e {
        Event::CheckStarted { automatic } => {
            // While a package is ready the check is skipped: Restart to update installs it.
            if busy(s) || s.phase == Phase::Ready {
                return None;
            }
            n.phase = Phase::Checking;
            n.error = None;
            n.automatic = automatic;
        }
        Event::Found(r) => {
            if s.phase != Phase::Checking {
                return None;
            }
            n.phase = Phase::Available;
            n.result = Some(*r);
            n.downloaded = 0;
            n.total = None;
        }
        Event::UpToDate => {
            if s.phase != Phase::Checking {
                return None;
            }
            n.phase = Phase::Uptodate;
            n.result = None;
            n.downloaded = 0;
            n.total = None;
        }
        Event::CheckFailed(m) => {
            if s.phase != Phase::Checking {
                return None;
            }
            n.phase = Phase::Error;
            n.result = None;
            n.error = Some(m);
        }
        Event::DownloadStarted => {
            // From a found update, or again after a failed download of it.
            let retry = s.phase == Phase::Error && s.result.as_ref().is_some_and(|r| r.available);
            if !(s.phase == Phase::Available || retry) {
                return None;
            }
            n.phase = Phase::Downloading;
            n.downloaded = 0;
            n.total = None;
            n.error = None;
        }
        Event::Progress { downloaded, total } => {
            if s.phase != Phase::Downloading {
                return None;
            }
            n.downloaded = downloaded;
            n.total = total;
        }
        Event::Downloaded => {
            if s.phase != Phase::Downloading {
                return None;
            }
            n.phase = Phase::Ready;
            if let Some(t) = n.total {
                n.downloaded = t;
            }
        }
        Event::DownloadFailed(m) => {
            if s.phase != Phase::Downloading {
                return None;
            }
            n.phase = Phase::Error;
            n.error = Some(m);
        }
        Event::Installing => {
            if s.phase != Phase::Ready {
                return None;
            }
            n.phase = Phase::Installing;
        }
        Event::InstallFailed(m) => {
            if s.phase != Phase::Installing {
                return None;
            }
            n.phase = Phase::Error;
            n.error = Some(m);
        }
        Event::Reset => {
            if busy(s) {
                return None;
            }
            n = UpdateStatus::default();
        }
    }
    Some(n)
}

/// The UI hears about a progress step only when it shows: a new percent, or another MB when the size is unknown.
pub fn progress_worth_telling(before: u64, now: u64, total: Option<u64>) -> bool {
    match total {
        Some(t) if t > 0 => before * 100 / t != now * 100 / t || now >= t,
        _ => before / PROGRESS_STEP != now / PROGRESS_STEP,
    }
}

/// Whether the schedule checks now. At start (after `START_DELAY`) it checks once; after that,
/// when a day has passed since the last check. Never with "Update automatically" off, in a build
/// that cannot update (no address or key, or the IT policy turned updates off: `enabled` false),
/// while a check or download runs, or while a package waits for Restart to update.
pub fn scheduled_check(settings: &UpdateSettings, enabled: bool, now_ms: u64, at_start: bool, status: &UpdateStatus) -> bool {
    if !enabled || !settings.auto_update || busy(status) || status.phase == Phase::Ready {
        return false;
    }
    at_start || check_due(settings, enabled, now_ms)
}

/// A found update is downloaded in the background with "Update automatically" on; never in the portable build.
pub fn auto_download(settings: &UpdateSettings, portable: bool) -> bool {
    settings.auto_update && !portable
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::updates::DAY_MS;

    fn found(v: &str) -> CheckResult {
        CheckResult {
            available: true,
            current_version: "0.1.0".into(),
            version: Some(v.into()),
            notes: Some("notes".into()),
            date: None,
            page_url: None,
            portable_url: None,
            portable_sha256: None,
            installer_url: None,
            installer_sha256: None,
            checked_ms: 1,
        }
    }

    fn run(events: Vec<Event>) -> UpdateStatus {
        events.into_iter().fold(UpdateStatus::default(), |s, e| apply(&s, e.clone()).unwrap_or_else(|| panic!("{e:?} refused in {:?}", s.phase)))
    }

    #[test]
    fn check_download_ready_install() {
        let s = run(vec![
            Event::CheckStarted { automatic: true },
            Event::Found(Box::new(found("0.2.0"))),
            Event::DownloadStarted,
            Event::Progress { downloaded: 10, total: Some(100) },
        ]);
        assert_eq!(s.phase, Phase::Downloading);
        assert_eq!((s.downloaded, s.total), (10, Some(100)));
        assert!(s.automatic);
        let ready = apply(&s, Event::Downloaded).unwrap();
        assert_eq!(ready.phase, Phase::Ready);
        assert_eq!(ready.downloaded, 100);
        assert_eq!(ready.result.as_ref().unwrap().version.as_deref(), Some("0.2.0"));
        assert_eq!(apply(&ready, Event::Installing).unwrap().phase, Phase::Installing);
    }

    #[test]
    fn no_install_before_the_download_and_no_second_check() {
        let available = run(vec![Event::CheckStarted { automatic: false }, Event::Found(Box::new(found("0.2.0")))]);
        assert_eq!(apply(&available, Event::Installing), None, "installing needs a verified package");
        assert_eq!(apply(&UpdateStatus::default(), Event::Installing), None);
        let checking = run(vec![Event::CheckStarted { automatic: false }]);
        assert_eq!(apply(&checking, Event::CheckStarted { automatic: true }), None);
        let downloading = apply(&available, Event::DownloadStarted).unwrap();
        assert_eq!(apply(&downloading, Event::CheckStarted { automatic: true }), None);
        assert_eq!(apply(&downloading, Event::DownloadStarted), None);
        assert_eq!(apply(&downloading, Event::Reset), None, "the channel does not change under a download");
        // A ready package is kept: no check replaces it.
        let ready = apply(&downloading, Event::Downloaded).unwrap();
        assert_eq!(apply(&ready, Event::CheckStarted { automatic: false }), None);
    }

    #[test]
    fn up_to_date_and_errors() {
        let s = run(vec![Event::CheckStarted { automatic: true }, Event::UpToDate]);
        assert_eq!(s.phase, Phase::Uptodate);
        assert_eq!(s.result, None);
        let failed = run(vec![Event::CheckStarted { automatic: true }, Event::CheckFailed("404".into())]);
        assert_eq!(failed.phase, Phase::Error);
        assert_eq!(failed.error.as_deref(), Some("404"));
        assert_eq!(apply(&failed, Event::DownloadStarted), None, "nothing to download after a failed check");
        // A check after an error clears it.
        let again = apply(&failed, Event::CheckStarted { automatic: false }).unwrap();
        assert_eq!(again.error, None);
        // A failed download can be tried again; the found update is kept.
        let dl_failed = run(vec![Event::CheckStarted { automatic: true }, Event::Found(Box::new(found("0.2.0"))), Event::DownloadStarted, Event::DownloadFailed("signature".into())]);
        assert_eq!(dl_failed.phase, Phase::Error);
        assert!(dl_failed.result.is_some());
        assert_eq!(apply(&dl_failed, Event::DownloadStarted).unwrap().phase, Phase::Downloading);
        // A failed install goes back to an error, never a loop.
        let inst = run(vec![Event::CheckStarted { automatic: true }, Event::Found(Box::new(found("0.2.0"))), Event::DownloadStarted, Event::Downloaded, Event::Installing, Event::InstallFailed("x".into())]);
        assert_eq!(inst.phase, Phase::Error);
        assert_eq!(apply(&inst, Event::Reset).unwrap(), UpdateStatus::default());
    }

    #[test]
    fn serialises_for_the_ui() {
        let s = run(vec![Event::CheckStarted { automatic: true }, Event::Found(Box::new(found("0.2.0"))), Event::DownloadStarted, Event::Downloaded]);
        let v = serde_json::to_value(&s).unwrap();
        assert_eq!(v["phase"], "ready");
        assert_eq!(v["result"]["version"], "0.2.0");
        assert_eq!(v["automatic"], true);
        assert_eq!(serde_json::to_value(UpdateStatus::default()).unwrap()["phase"], "idle");
    }

    #[test]
    fn the_schedule_checks_at_start_then_once_a_day() {
        let on = UpdateSettings { last_checked_ms: Some(DAY_MS), ..Default::default() };
        assert!(on.auto_update, "on by default");
        let idle = UpdateStatus::default();
        // At start: always (after the delay), even when the last check was an hour ago.
        assert!(scheduled_check(&on, true, DAY_MS + 1000, true, &idle));
        // Afterwards: once a day.
        assert!(!scheduled_check(&on, true, DAY_MS + 1000, false, &idle));
        assert!(scheduled_check(&on, true, 2 * DAY_MS, false, &idle));
        // Off: never.
        let off = UpdateSettings { auto_update: false, ..on.clone() };
        assert!(!scheduled_check(&off, true, 10 * DAY_MS, true, &idle));
        // A build without an address or key, or the IT policy off: never.
        assert!(!scheduled_check(&on, false, 10 * DAY_MS, true, &idle));
        // Not while busy, and not while a package waits for Restart to update.
        for phase in [Phase::Checking, Phase::Downloading, Phase::Installing, Phase::Ready] {
            let s = UpdateStatus { phase, ..Default::default() };
            assert!(!scheduled_check(&on, true, 10 * DAY_MS, true, &s), "{phase:?}");
        }
        for phase in [Phase::Uptodate, Phase::Available, Phase::Error] {
            let s = UpdateStatus { phase, ..Default::default() };
            assert!(scheduled_check(&on, true, 10 * DAY_MS, false, &s), "{phase:?}");
        }
    }

    #[test]
    fn downloads_by_itself_only_when_on_and_not_portable() {
        let on = UpdateSettings::default();
        assert!(auto_download(&on, false));
        assert!(!auto_download(&on, true), "the portable build only shows a link");
        assert!(!auto_download(&UpdateSettings { auto_update: false, ..Default::default() }, false));
    }

    #[test]
    fn progress_is_told_per_percent() {
        assert!(!progress_worth_telling(0, 5, Some(1000)));
        assert!(progress_worth_telling(5, 10, Some(1000)));
        assert!(progress_worth_telling(999, 1000, Some(1000)));
        assert!(!progress_worth_telling(0, 1000, None));
        assert!(progress_worth_telling(1000, 2 * 1024 * 1024, None));
    }
}
