//! Job Object runner for Builder script tools (docs/architecture.md 9.4).
//!
//! The Core is Node and cannot make a Windows Job Object, so it starts this program (the Shell's
//! own exe, path in `T3_SANDBOX_HELPER`) as
//!
//! ```text
//! t3lab-harness.exe --t3-sandbox-run --memory-mb 1024 --cpu-seconds 60 --processes 64 --wall-ms 35000 -- <program> <args>…
//! ```
//!
//! It makes a Job Object with: a memory cap for all processes of the job together, a CPU time cap
//! (user time, all processes together), a cap on the number of processes, kill on close, no
//! breakaway, no Windows Error Reporting dialog, and UI limits (no clipboard, no other
//! processes' windows, no desktop or system settings). It starts the program suspended, puts it in
//! the job, resumes it, waits, and exits with its exit code. When a limit was hit it writes
//! `T3_SANDBOX_LIMIT memory|cpu|processes|wall` as the last line of stderr. When it ends (or is
//! killed), closing the job kills every process left in it.
//!
//! None of this needs admin rights. It does not block the network or files: the script still runs
//! as the user (no AppContainer or low-integrity token).
//!
//! The argument parser and the job settings are plain Rust and tested on every OS; only `run`
//! calls Windows.

/// First argument that turns the Shell's exe into the runner.
pub const FLAG: &str = "--t3-sandbox-run";
/// The stderr line the Core reads.
pub const LIMIT_LINE: &str = "T3_SANDBOX_LIMIT ";
/// Exit code when the runner itself could not start the program.
pub const EXIT_SETUP: i32 = 125;
/// Exit code of processes the runner stops at the CPU or wall limit.
pub const EXIT_LIMIT: u32 = 137;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Limits {
    pub memory_mb: u64,
    pub cpu_seconds: u64,
    pub processes: u32,
    pub wall_ms: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Request {
    pub limits: Limits,
    pub program: String,
    pub args: Vec<String>,
}

fn number<T: std::str::FromStr + PartialOrd + Copy + std::fmt::Display>(name: &str, v: Option<&String>, min: T, max: T) -> Result<T, String> {
    let v = v.ok_or_else(|| format!("{name} needs a value"))?;
    let n: T = v.parse().map_err(|_| format!("{name}: not a number: {v}"))?;
    if n < min || n > max {
        return Err(format!("{name} must be {min} to {max}, not {n}"));
    }
    Ok(n)
}

/// Parses the arguments after [`FLAG`]. Every limit must be given; `--` ends them.
pub fn parse_args(args: &[String]) -> Result<Request, String> {
    let (mut memory, mut cpu, mut processes, mut wall) = (None, None, None, None);
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        if a == "--" {
            break;
        }
        let v = args.get(i + 1);
        match a {
            "--memory-mb" => memory = Some(number(a, v, 16u64, 1 << 20)?),
            "--cpu-seconds" => cpu = Some(number(a, v, 1u64, 86_400)?),
            "--processes" => processes = Some(number(a, v, 1u32, 4096)?),
            "--wall-ms" => wall = Some(number(a, v, 100u64, 86_400_000)?),
            _ => return Err(format!("unknown argument {a}")),
        }
        i += 2;
    }
    if args.get(i).map(String::as_str) != Some("--") {
        return Err("missing -- before the program".into());
    }
    let program = args.get(i + 1).cloned().ok_or("missing the program")?;
    let limits = Limits {
        memory_mb: memory.ok_or("missing --memory-mb")?,
        cpu_seconds: cpu.ok_or("missing --cpu-seconds")?,
        processes: processes.ok_or("missing --processes")?,
        wall_ms: wall.ok_or("missing --wall-ms")?,
    };
    Ok(Request { limits, program, args: args[i + 2..].to_vec() })
}

/// Values from winnt.h, so the settings can be built and tested on any OS. A Windows-only test
/// checks them against windows-sys.
pub mod win {
    pub const JOB_OBJECT_LIMIT_JOB_TIME: u32 = 0x0000_0004;
    pub const JOB_OBJECT_LIMIT_ACTIVE_PROCESS: u32 = 0x0000_0008;
    pub const JOB_OBJECT_LIMIT_JOB_MEMORY: u32 = 0x0000_0200;
    pub const JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION: u32 = 0x0000_0400;
    pub const JOB_OBJECT_LIMIT_BREAKAWAY_OK: u32 = 0x0000_0800;
    pub const JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK: u32 = 0x0000_1000;
    pub const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x0000_2000;

    pub const JOB_OBJECT_UILIMIT_HANDLES: u32 = 0x01;
    pub const JOB_OBJECT_UILIMIT_READCLIPBOARD: u32 = 0x02;
    pub const JOB_OBJECT_UILIMIT_WRITECLIPBOARD: u32 = 0x04;
    pub const JOB_OBJECT_UILIMIT_SYSTEMPARAMETERS: u32 = 0x08;
    pub const JOB_OBJECT_UILIMIT_DISPLAYSETTINGS: u32 = 0x10;
    pub const JOB_OBJECT_UILIMIT_GLOBALATOMS: u32 = 0x20;
    pub const JOB_OBJECT_UILIMIT_DESKTOP: u32 = 0x40;
    pub const JOB_OBJECT_UILIMIT_EXITWINDOWS: u32 = 0x80;

    /// EndOfJobTimeAction: post a message instead of ending the processes, so the runner knows
    /// the CPU limit was the reason (it then ends the job itself).
    pub const JOB_OBJECT_POST_AT_END_OF_JOB: u32 = 1;

    pub const JOB_OBJECT_MSG_END_OF_JOB_TIME: u32 = 1;
    pub const JOB_OBJECT_MSG_END_OF_PROCESS_TIME: u32 = 2;
    pub const JOB_OBJECT_MSG_ACTIVE_PROCESS_LIMIT: u32 = 3;
    pub const JOB_OBJECT_MSG_ACTIVE_PROCESS_ZERO: u32 = 4;
    pub const JOB_OBJECT_MSG_PROCESS_MEMORY_LIMIT: u32 = 9;
    pub const JOB_OBJECT_MSG_JOB_MEMORY_LIMIT: u32 = 10;
}

/// What goes into the Job Object (JOBOBJECT_EXTENDED_LIMIT_INFORMATION and friends).
#[derive(Debug, PartialEq, Eq)]
pub struct JobConfig {
    pub limit_flags: u32,
    /// Bytes of committed memory for all processes of the job together.
    pub job_memory_limit: usize,
    /// User-mode CPU time for all processes of the job together, in 100 ns units.
    pub per_job_user_time_limit: i64,
    pub active_process_limit: u32,
    pub ui_restrictions: u32,
    pub end_of_job_time_action: u32,
}

pub fn job_config(l: &Limits) -> JobConfig {
    use win::*;
    let bytes = l.memory_mb.saturating_mul(1024 * 1024);
    JobConfig {
        // No BREAKAWAY_OK / SILENT_BREAKAWAY_OK: a process started by the script stays in the job.
        limit_flags: JOB_OBJECT_LIMIT_JOB_MEMORY
            | JOB_OBJECT_LIMIT_JOB_TIME
            | JOB_OBJECT_LIMIT_ACTIVE_PROCESS
            | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION,
        job_memory_limit: usize::try_from(bytes).unwrap_or(usize::MAX),
        per_job_user_time_limit: i64::try_from(l.cpu_seconds.saturating_mul(10_000_000)).unwrap_or(i64::MAX),
        active_process_limit: l.processes,
        ui_restrictions: JOB_OBJECT_UILIMIT_HANDLES
            | JOB_OBJECT_UILIMIT_READCLIPBOARD
            | JOB_OBJECT_UILIMIT_WRITECLIPBOARD
            | JOB_OBJECT_UILIMIT_SYSTEMPARAMETERS
            | JOB_OBJECT_UILIMIT_DISPLAYSETTINGS
            | JOB_OBJECT_UILIMIT_GLOBALATOMS
            | JOB_OBJECT_UILIMIT_DESKTOP
            | JOB_OBJECT_UILIMIT_EXITWINDOWS,
        end_of_job_time_action: JOB_OBJECT_POST_AT_END_OF_JOB,
    }
}

/// The limit a job message reports, if any.
pub fn limit_of_message(msg: u32) -> Option<&'static str> {
    use win::*;
    match msg {
        JOB_OBJECT_MSG_END_OF_JOB_TIME | JOB_OBJECT_MSG_END_OF_PROCESS_TIME => Some("cpu"),
        JOB_OBJECT_MSG_ACTIVE_PROCESS_LIMIT => Some("processes"),
        JOB_OBJECT_MSG_JOB_MEMORY_LIMIT | JOB_OBJECT_MSG_PROCESS_MEMORY_LIMIT => Some("memory"),
        _ => None,
    }
}

/// True when the job's user time (100 ns units, as Windows counts it) is past the CPU limit.
/// Windows checks the job time limit only now and then (seconds late); the runner also checks it
/// itself on every 100 ms turn of its wait loop.
pub fn cpu_over(total_user_time_100ns: i64, cpu_seconds: u64) -> bool {
    total_user_time_100ns > 0 && (total_user_time_100ns as u64) > cpu_seconds.saturating_mul(10_000_000)
}

/// When the exe was started with [`FLAG`]: runs the program in a job and returns the exit code.
pub fn main_if_requested() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) != Some(FLAG) {
        return None;
    }
    Some(match parse_args(&args[1..]) {
        Ok(req) => run(&req),
        Err(e) => {
            eprintln!("t3-sandbox: {e}");
            EXIT_SETUP
        }
    })
}

#[cfg(not(windows))]
pub fn run(_req: &Request) -> i32 {
    eprintln!("t3-sandbox: Job Objects exist only on Windows");
    EXIT_SETUP
}

#[cfg(windows)]
pub fn run(req: &Request) -> i32 {
    match imp::run(req) {
        Ok(code) => code,
        Err(e) => {
            eprintln!("t3-sandbox: {e}");
            EXIT_SETUP
        }
    }
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::os::windows::io::AsRawHandle;
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectAssociateCompletionPortInformation, JobObjectBasicAccountingInformation,
        JobObjectBasicUIRestrictions, JobObjectEndOfJobTimeInformation, JobObjectExtendedLimitInformation, QueryInformationJobObject,
        SetInformationJobObject, TerminateJobObject, JOBOBJECT_ASSOCIATE_COMPLETION_PORT, JOBOBJECT_BASIC_ACCOUNTING_INFORMATION,
        JOBOBJECT_BASIC_UI_RESTRICTIONS, JOBOBJECT_END_OF_JOB_TIME_INFORMATION, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    };
    use windows_sys::Win32::System::Threading::{OpenThread, ResumeThread, CREATE_NO_WINDOW, CREATE_SUSPENDED, THREAD_SUSPEND_RESUME};
    use windows_sys::Win32::System::IO::{CreateIoCompletionPort, GetQueuedCompletionStatus, OVERLAPPED};

    /// Closes the handle when dropped. Dropping the job handle kills what is left in the job.
    struct Owned(HANDLE);
    impl Drop for Owned {
        fn drop(&mut self) {
            if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
                unsafe { CloseHandle(self.0) };
            }
        }
    }

    fn last_error(what: &str) -> String {
        format!("{what}: {}", std::io::Error::last_os_error())
    }

    fn set<T>(job: HANDLE, class: i32, info: &T) -> Result<(), String> {
        let ok = unsafe { SetInformationJobObject(job, class, info as *const T as *const _, std::mem::size_of::<T>() as u32) };
        if ok == 0 { Err(last_error("SetInformationJobObject")) } else { Ok(()) }
    }

    /// The user time of all processes of the job so far, in 100 ns units; 0 when it cannot be read.
    fn job_user_time(job: HANDLE) -> i64 {
        let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = unsafe { std::mem::zeroed() };
        let ok = unsafe {
            QueryInformationJobObject(job, JobObjectBasicAccountingInformation, &mut info as *mut _ as *mut _, std::mem::size_of_val(&info) as u32, std::ptr::null_mut())
        };
        if ok == 0 { 0 } else { info.TotalUserTime }
    }

    /// Resumes the only thread of a process started suspended.
    fn resume(pid: u32) -> Result<(), String> {
        let snap = Owned(unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0) });
        if snap.0 == INVALID_HANDLE_VALUE {
            return Err(last_error("CreateToolhelp32Snapshot"));
        }
        let mut te: THREADENTRY32 = unsafe { std::mem::zeroed() };
        te.dwSize = std::mem::size_of::<THREADENTRY32>() as u32;
        let mut more = unsafe { Thread32First(snap.0, &mut te) } != 0;
        let mut resumed = 0;
        while more {
            if te.th32OwnerProcessID == pid {
                let t = Owned(unsafe { OpenThread(THREAD_SUSPEND_RESUME, 0, te.th32ThreadID) });
                if !t.0.is_null() && unsafe { ResumeThread(t.0) } != u32::MAX {
                    resumed += 1;
                }
            }
            more = unsafe { Thread32Next(snap.0, &mut te) } != 0;
        }
        if resumed == 0 { Err("could not resume the program".into()) } else { Ok(()) }
    }

    pub fn run(req: &Request) -> Result<i32, String> {
        let cfg = job_config(&req.limits);
        let job = Owned(unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) });
        if job.0.is_null() {
            return Err(last_error("CreateJobObjectW"));
        }
        let mut ext: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        ext.BasicLimitInformation.LimitFlags = cfg.limit_flags;
        ext.BasicLimitInformation.PerJobUserTimeLimit = cfg.per_job_user_time_limit;
        ext.BasicLimitInformation.ActiveProcessLimit = cfg.active_process_limit;
        ext.JobMemoryLimit = cfg.job_memory_limit;
        set(job.0, JobObjectEndOfJobTimeInformation, &JOBOBJECT_END_OF_JOB_TIME_INFORMATION { EndOfJobTimeAction: cfg.end_of_job_time_action })?;
        set(job.0, JobObjectExtendedLimitInformation, &ext)?;
        set(job.0, JobObjectBasicUIRestrictions, &JOBOBJECT_BASIC_UI_RESTRICTIONS { UIRestrictionsClass: cfg.ui_restrictions })?;
        let port = Owned(unsafe { CreateIoCompletionPort(INVALID_HANDLE_VALUE, std::ptr::null_mut(), 0, 1) });
        if port.0.is_null() {
            return Err(last_error("CreateIoCompletionPort"));
        }
        const KEY: usize = 1;
        set(job.0, JobObjectAssociateCompletionPortInformation, &JOBOBJECT_ASSOCIATE_COMPLETION_PORT { CompletionKey: KEY as *mut _, CompletionPort: port.0 })?;

        // stdin, stdout and stderr are the Core's pipes, passed on unchanged.
        let mut child = Command::new(&req.program)
            .args(&req.args)
            .creation_flags(CREATE_SUSPENDED | CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("could not start {}: {e}", req.program))?;
        if unsafe { AssignProcessToJobObject(job.0, child.as_raw_handle() as HANDLE) } == 0 {
            let e = last_error("AssignProcessToJobObject");
            let _ = child.kill();
            return Err(e);
        }
        if let Err(e) = resume(child.id()) {
            let _ = child.kill();
            return Err(e);
        }

        let start = Instant::now();
        let wall = Duration::from_millis(req.limits.wall_ms);
        let mut hit: Option<&'static str> = None;
        let note = |msg: u32, hit: &mut Option<&'static str>| {
            if let Some(l) = limit_of_message(msg) {
                hit.get_or_insert(l);
                if l == "cpu" {
                    unsafe { TerminateJobObject(job.0, EXIT_LIMIT) };
                }
            }
        };
        let code = loop {
            let (mut msg, mut key, mut ov): (u32, usize, *mut OVERLAPPED) = (0, 0, std::ptr::null_mut());
            if unsafe { GetQueuedCompletionStatus(port.0, &mut msg, &mut key, &mut ov, 100) } != 0 && key == KEY {
                note(msg, &mut hit);
            }
            if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                break status.code().unwrap_or(1);
            }
            if hit.is_none() && cpu_over(job_user_time(job.0), req.limits.cpu_seconds) {
                hit = Some("cpu");
                unsafe { TerminateJobObject(job.0, EXIT_LIMIT) };
            }
            if start.elapsed() > wall {
                hit.get_or_insert("wall");
                unsafe { TerminateJobObject(job.0, EXIT_LIMIT) };
            }
        };
        // Messages posted just before the exit (a memory limit, for example).
        loop {
            let (mut msg, mut key, mut ov): (u32, usize, *mut OVERLAPPED) = (0, 0, std::ptr::null_mut());
            if unsafe { GetQueuedCompletionStatus(port.0, &mut msg, &mut key, &mut ov, 0) } == 0 {
                break;
            }
            if key == KEY && msg != win::JOB_OBJECT_MSG_ACTIVE_PROCESS_ZERO {
                note(msg, &mut hit);
            }
        }
        if let Some(l) = hit {
            eprintln!("\n{LIMIT_LINE}{l}");
        }
        // Dropping `job` closes it: kill on close ends any process the script left behind.
        Ok(code)
    }
}

/// The Core's Job Object: kill on close and nothing else (no limits, no breakaway). The Core is put
/// in it right after it starts, so every process it starts later (agents, MCP servers, workers,
/// script runners) is in it too. Closing the handle, by `stop` or by the Shell exiting or
/// crashing, ends all of them: nothing the Core started outlives the app.
pub struct KillOnCloseJob {
    /// The job handle as a number (HANDLE is a raw pointer, which is not Send).
    #[cfg(windows)]
    handle: usize,
}

#[cfg(windows)]
impl KillOnCloseJob {
    pub fn new() -> Result<Self, String> {
        use windows_sys::Win32::System::JobObjects::{CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION};
        let h = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if h.is_null() {
            return Err(format!("CreateJobObjectW: {}", std::io::Error::last_os_error()));
        }
        let job = Self { handle: h as usize };
        let mut ext: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        ext.BasicLimitInformation.LimitFlags = win::JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok = unsafe { SetInformationJobObject(h, JobObjectExtendedLimitInformation, &ext as *const _ as *const _, std::mem::size_of_val(&ext) as u32) };
        if ok == 0 {
            return Err(format!("SetInformationJobObject: {}", std::io::Error::last_os_error()));
        }
        Ok(job)
    }

    /// Puts a started process in the job.
    pub fn assign(&self, child: &std::process::Child) -> Result<(), String> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::JobObjects::AssignProcessToJobObject;
        let ok = unsafe { AssignProcessToJobObject(self.handle as windows_sys::Win32::Foundation::HANDLE, child.as_raw_handle() as windows_sys::Win32::Foundation::HANDLE) };
        if ok == 0 { Err(format!("AssignProcessToJobObject: {}", std::io::Error::last_os_error())) } else { Ok(()) }
    }

    /// The ids of the processes in the job now.
    #[cfg(test)]
    pub fn pids(&self) -> Vec<usize> {
        use windows_sys::Win32::System::JobObjects::{JobObjectBasicProcessIdList, QueryInformationJobObject};
        // JOBOBJECT_BASIC_PROCESS_ID_LIST: two u32 counts, then the ids.
        let mut buf = vec![0usize; 2 + 256];
        let ok = unsafe {
            QueryInformationJobObject(self.handle as windows_sys::Win32::Foundation::HANDLE, JobObjectBasicProcessIdList, buf.as_mut_ptr() as *mut _, (buf.len() * std::mem::size_of::<usize>()) as u32, std::ptr::null_mut())
        };
        if ok == 0 {
            return Vec::new();
        }
        let listed = (buf[0] >> 32) as usize; // NumberOfProcessIdsInList, the second u32
        buf[1..1 + listed.min(256)].to_vec()
    }
}

#[cfg(windows)]
impl Drop for KillOnCloseJob {
    fn drop(&mut self) {
        unsafe { windows_sys::Win32::Foundation::CloseHandle(self.handle as windows_sys::Win32::Foundation::HANDLE) };
    }
}

/// Job Objects exist only on Windows. Elsewhere the Core runs its children in its own process
/// group and stops them itself.
#[cfg(not(windows))]
impl KillOnCloseJob {
    pub fn new() -> Result<Self, String> {
        Ok(Self {})
    }

    pub fn assign(&self, _child: &std::process::Child) -> Result<(), String> {
        Ok(())
    }
}

/// Whether a process is still running (Windows; tests).
#[cfg(all(windows, test))]
pub fn process_alive(pid: usize) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, STILL_ACTIVE};
    use windows_sys::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid as u32) };
    if h.is_null() {
        return false;
    }
    let mut code = 0u32;
    let ok = unsafe { GetExitCodeProcess(h, &mut code) };
    unsafe { CloseHandle(h) };
    ok != 0 && code == STILL_ACTIVE as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The Core's job: a process it starts and the process that one starts both end when the job closes.
    #[cfg(windows)]
    #[test]
    fn closing_the_core_job_ends_the_core_and_everything_it_started() {
        let job = KillOnCloseJob::new().unwrap();
        // cmd starts ping: a child and a grandchild, like the Core and an agent.
        let mut child = std::process::Command::new("cmd")
            .args(["/d", "/c", "ping -n 60 127.0.0.1 >nul"])
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        job.assign(&child).unwrap();
        let mut pids = Vec::new();
        for _ in 0..50 {
            pids = job.pids();
            if pids.len() >= 2 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        assert!(pids.len() >= 2, "cmd and ping are in the job: {pids:?}");
        assert!(pids.iter().all(|p| process_alive(*p)));
        drop(job);
        let start = std::time::Instant::now();
        while child.try_wait().unwrap().is_none() {
            assert!(start.elapsed() < std::time::Duration::from_secs(5), "cmd still runs after the job closed");
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
        for p in pids {
            assert!(!process_alive(p), "process {p} outlived the job");
        }
    }

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    const OK: &[&str] = &["--memory-mb", "512", "--cpu-seconds", "30", "--processes", "64", "--wall-ms", "35000", "--", "uv.exe", "run", "--", "x.py"];

    #[test]
    fn cpu_over_counts_100ns_units_against_whole_seconds() {
        assert!(!cpu_over(0, 2));
        assert!(!cpu_over(20_000_000, 2));
        assert!(cpu_over(20_000_001, 2));
        assert!(!cpu_over(-5, 2));
        assert!(!cpu_over(i64::MAX, u64::MAX));
    }

    #[test]
    fn parses_limits_and_keeps_the_program_arguments_as_given() {
        let r = parse_args(&s(OK)).unwrap();
        assert_eq!(r.limits, Limits { memory_mb: 512, cpu_seconds: 30, processes: 64, wall_ms: 35_000 });
        assert_eq!(r.program, "uv.exe");
        // A second "--" belongs to the program.
        assert_eq!(r.args, s(&["run", "--", "x.py"]));
    }

    #[test]
    fn refuses_missing_unknown_and_out_of_range_limits() {
        assert!(parse_args(&s(&["--memory-mb", "512", "--", "x"])).unwrap_err().contains("--cpu-seconds"));
        assert!(parse_args(&s(&["--memory-mb", "512", "--cpu-seconds", "30", "--processes", "4", "--wall-ms", "1000"])).unwrap_err().contains("--"));
        assert!(parse_args(&s(&["--memory-mb", "512", "--cpu-seconds", "30", "--processes", "4", "--wall-ms", "1000", "--"])).unwrap_err().contains("program"));
        assert!(parse_args(&s(&["--net", "none", "--", "x"])).unwrap_err().contains("unknown"));
        assert!(parse_args(&s(&["--memory-mb", "0", "--", "x"])).unwrap_err().contains("must be"));
        assert!(parse_args(&s(&["--processes", "lots", "--", "x"])).unwrap_err().contains("not a number"));
        assert!(parse_args(&s(&["--memory-mb"])).unwrap_err().contains("needs a value"));
    }

    #[test]
    fn job_caps_memory_cpu_and_processes_kills_on_close_and_never_lets_a_process_break_away() {
        let c = job_config(&Limits { memory_mb: 512, cpu_seconds: 30, processes: 64, wall_ms: 1000 });
        assert_eq!(c.job_memory_limit, 512 * 1024 * 1024);
        assert_eq!(c.per_job_user_time_limit, 300_000_000); // 30 s in 100 ns units
        assert_eq!(c.active_process_limit, 64);
        for f in [win::JOB_OBJECT_LIMIT_JOB_MEMORY, win::JOB_OBJECT_LIMIT_JOB_TIME, win::JOB_OBJECT_LIMIT_ACTIVE_PROCESS, win::JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, win::JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION] {
            assert_eq!(c.limit_flags & f, f, "flag {f:#x}");
        }
        assert_eq!(c.limit_flags & (win::JOB_OBJECT_LIMIT_BREAKAWAY_OK | win::JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK), 0);
        assert_eq!(c.ui_restrictions & win::JOB_OBJECT_UILIMIT_READCLIPBOARD, win::JOB_OBJECT_UILIMIT_READCLIPBOARD);
        assert_eq!(c.ui_restrictions & win::JOB_OBJECT_UILIMIT_WRITECLIPBOARD, win::JOB_OBJECT_UILIMIT_WRITECLIPBOARD);
        assert_eq!(c.ui_restrictions, 0xFF);
        assert_eq!(c.end_of_job_time_action, win::JOB_OBJECT_POST_AT_END_OF_JOB);
    }

    #[test]
    fn huge_limits_do_not_overflow() {
        let c = job_config(&Limits { memory_mb: u64::MAX, cpu_seconds: u64::MAX, processes: 1, wall_ms: 1000 });
        assert!(c.job_memory_limit > 0);
        assert_eq!(c.per_job_user_time_limit, i64::MAX);
    }

    #[test]
    fn names_the_limit_a_job_message_reports() {
        assert_eq!(limit_of_message(win::JOB_OBJECT_MSG_END_OF_JOB_TIME), Some("cpu"));
        assert_eq!(limit_of_message(win::JOB_OBJECT_MSG_ACTIVE_PROCESS_LIMIT), Some("processes"));
        assert_eq!(limit_of_message(win::JOB_OBJECT_MSG_JOB_MEMORY_LIMIT), Some("memory"));
        assert_eq!(limit_of_message(win::JOB_OBJECT_MSG_PROCESS_MEMORY_LIMIT), Some("memory"));
        assert_eq!(limit_of_message(win::JOB_OBJECT_MSG_ACTIVE_PROCESS_ZERO), None);
        assert_eq!(limit_of_message(7), None); // a process exited
    }

    #[cfg(not(windows))]
    #[test]
    fn outside_windows_the_runner_refuses() {
        let r = parse_args(&s(OK)).unwrap();
        assert_eq!(run(&r), EXIT_SETUP);
    }

    /// The local copies of the winnt.h values match windows-sys (runs on Windows only).
    #[cfg(windows)]
    #[test]
    fn constants_match_windows_sys() {
        use windows_sys::Win32::System::JobObjects as j;
        assert_eq!(win::JOB_OBJECT_LIMIT_JOB_TIME, j::JOB_OBJECT_LIMIT_JOB_TIME);
        assert_eq!(win::JOB_OBJECT_LIMIT_ACTIVE_PROCESS, j::JOB_OBJECT_LIMIT_ACTIVE_PROCESS);
        assert_eq!(win::JOB_OBJECT_LIMIT_JOB_MEMORY, j::JOB_OBJECT_LIMIT_JOB_MEMORY);
        assert_eq!(win::JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION, j::JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION);
        assert_eq!(win::JOB_OBJECT_LIMIT_BREAKAWAY_OK, j::JOB_OBJECT_LIMIT_BREAKAWAY_OK);
        assert_eq!(win::JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK, j::JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK);
        assert_eq!(win::JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, j::JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE);
        assert_eq!(win::JOB_OBJECT_UILIMIT_READCLIPBOARD, j::JOB_OBJECT_UILIMIT_READCLIPBOARD);
        assert_eq!(win::JOB_OBJECT_UILIMIT_EXITWINDOWS, j::JOB_OBJECT_UILIMIT_EXITWINDOWS);
        assert_eq!(win::JOB_OBJECT_POST_AT_END_OF_JOB, j::JOB_OBJECT_POST_AT_END_OF_JOB);
    }
}
