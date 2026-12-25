//! Hardware probe and RAM watcher (O16): installed and free RAM, CPU cores, GPU / iGPU name and VRAM,
//! free disk, metered network. LM04 / LM06 / LM19 read it to pick a local model and a safe context
//! size. DXGI and the metered flag are Windows only; elsewhere those fields are empty / `None`.

use serde::{Deserialize, Serialize};
use std::path::Path;
use sysinfo::{Disks, ProcessesToUpdate, System};

const MB: u64 = 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub name: String,
    /// Dedicated video memory in bytes (0 for most iGPUs).
    pub dedicated_vram_bytes: u64,
    /// RAM the GPU can borrow from the system (the iGPU's usable pool).
    pub shared_memory_bytes: u64,
    /// Intel / AMD APU / Qualcomm GPU that shares system RAM (no dedicated VRAM).
    pub integrated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HardwareProbe {
    pub total_ram_bytes: u64,
    pub free_ram_bytes: u64,
    pub logical_cores: u32,
    pub physical_cores: u32,
    pub cpu_name: String,
    pub gpus: Vec<GpuInfo>,
    /// Free bytes on the disk that holds the checked folder (the app data folder by default).
    pub free_disk_bytes: Option<u64>,
    /// `Some(true)` on a metered connection (mobile data, capped plan); `None` when unknown.
    pub metered_network: Option<bool>,
    /// Working set of Revit.exe in bytes, when Revit runs (largest instance).
    pub revit_working_set_bytes: Option<u64>,
}

/// Free bytes on the disk whose mount point is the longest prefix of `path`.
pub(crate) fn free_disk_for(path: &Path) -> Option<u64> {
    let disks = Disks::new_with_refreshed_list();
    let path = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    disks
        .list()
        .iter()
        .filter(|d| path.starts_with(d.mount_point()) || strip_unc(&path).starts_with(d.mount_point()))
        .max_by_key(|d| d.mount_point().as_os_str().len())
        .map(|d| d.available_space())
}

/// `\\?\C:\x` (what canonicalize returns on Windows) to `C:\x`.
fn strip_unc(p: &Path) -> std::path::PathBuf {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) => std::path::PathBuf::from(rest),
        None => p.to_path_buf(),
    }
}

/// Largest working set among processes named Revit.exe / Revit (case-insensitive).
fn revit_working_set(sys: &System) -> Option<u64> {
    sys.processes()
        .values()
        .filter(|p| {
            let n = p.name().to_string_lossy().to_ascii_lowercase();
            n == "revit.exe" || n == "revit"
        })
        .map(|p| p.memory())
        .max()
}

pub fn probe(disk_path: Option<&Path>) -> HardwareProbe {
    let mut sys = System::new();
    sys.refresh_memory();
    sys.refresh_cpu_list(sysinfo::CpuRefreshKind::nothing());
    sys.refresh_processes(ProcessesToUpdate::All, true);
    let logical = std::thread::available_parallelism().map(|n| n.get() as u32).unwrap_or(1);
    let physical = System::physical_core_count().map(|n| n as u32).unwrap_or(logical);
    let default_path = std::env::current_dir().unwrap_or_default();
    HardwareProbe {
        total_ram_bytes: sys.total_memory(),
        free_ram_bytes: sys.available_memory(),
        logical_cores: logical,
        physical_cores: physical,
        cpu_name: sys.cpus().first().map(|c| c.brand().trim().to_string()).unwrap_or_default(),
        gpus: gpus(),
        free_disk_bytes: free_disk_for(disk_path.unwrap_or(&default_path)),
        metered_network: metered(),
        revit_working_set_bytes: revit_working_set(&sys),
    }
}

#[cfg(windows)]
fn gpus() -> Vec<GpuInfo> {
    use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE};
    let Ok(factory) = (unsafe { CreateDXGIFactory1::<IDXGIFactory1>() }) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut i = 0;
    while let Ok(adapter) = unsafe { factory.EnumAdapters1(i) } {
        i += 1;
        let Ok(desc) = (unsafe { adapter.GetDesc1() }) else { continue };
        if desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0 {
            continue; // "Microsoft Basic Render Driver"
        }
        let len = desc.Description.iter().position(|&c| c == 0).unwrap_or(desc.Description.len());
        let dedicated = desc.DedicatedVideoMemory as u64;
        let shared = desc.SharedSystemMemory as u64;
        out.push(GpuInfo { name: String::from_utf16_lossy(&desc.Description[..len]), dedicated_vram_bytes: dedicated, shared_memory_bytes: shared, integrated: dedicated < 512 * MB });
    }
    out
}

#[cfg(not(windows))]
fn gpus() -> Vec<GpuInfo> {
    Vec::new()
}

#[cfg(windows)]
fn metered() -> Option<bool> {
    use windows::Networking::Connectivity::{NetworkCostType, NetworkInformation};
    let profile = NetworkInformation::GetInternetConnectionProfile().ok()?;
    let cost = profile.GetConnectionCost().ok()?.NetworkCostType().ok()?;
    Some(cost == NetworkCostType::Fixed || cost == NetworkCostType::Variable)
}

#[cfg(not(windows))]
fn metered() -> Option<bool> {
    None
}

// ---- watcher ----------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WatchConfig {
    /// Alert when free RAM falls below this many MB.
    pub min_free_ram_mb: u64,
    /// Alert when Revit's working set grew by this many MB since the last alert / first sample.
    pub revit_growth_mb: u64,
}

impl Default for WatchConfig {
    fn default() -> Self {
        Self { min_free_ram_mb: 2048, revit_growth_mb: 1024 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum WatchEvent {
    #[serde(rename_all = "camelCase")]
    LowFreeRam { free_ram_bytes: u64, threshold_mb: u64 },
    #[serde(rename_all = "camelCase")]
    RevitGrowth { working_set_bytes: u64, baseline_bytes: u64 },
}

#[derive(Debug, Default)]
pub struct WatchState {
    low_ram: bool,
    revit_baseline: Option<u64>,
}

/// One tick. Low RAM fires once when crossing below the threshold and re-arms above it; Revit
/// growth fires each time the working set exceeds the baseline by the limit, then moves the
/// baseline up (and down when Revit shrinks or exits).
pub fn evaluate(state: &mut WatchState, cfg: &WatchConfig, free_ram: u64, revit_ws: Option<u64>) -> Vec<WatchEvent> {
    let mut out = Vec::new();
    let low = free_ram < cfg.min_free_ram_mb * MB;
    if low && !state.low_ram {
        out.push(WatchEvent::LowFreeRam { free_ram_bytes: free_ram, threshold_mb: cfg.min_free_ram_mb });
    }
    state.low_ram = low;
    match revit_ws {
        None => state.revit_baseline = None,
        Some(ws) => match state.revit_baseline {
            None => state.revit_baseline = Some(ws),
            Some(base) if ws >= base + cfg.revit_growth_mb * MB => {
                out.push(WatchEvent::RevitGrowth { working_set_bytes: ws, baseline_bytes: base });
                state.revit_baseline = Some(ws);
            }
            Some(base) if ws < base => state.revit_baseline = Some(ws),
            _ => {}
        },
    }
    out
}

pub const WATCH_EVENT: &str = "hw-watch";
static WATCHING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

// ---- commands ---------------------------------------------------------------------------------

/// All values at once (one call, ~50 ms). `path` picks the disk to measure (default: the working folder).
#[tauri::command]
pub async fn hw_probe(path: Option<String>) -> Result<HardwareProbe, String> {
    tauri::async_runtime::spawn_blocking(move || probe(path.as_deref().map(Path::new)))
        .await
        .map_err(|e| e.to_string())
}

/// Start the watcher (once; a second call only returns false). Emits `hw-watch` with a `WatchEvent`.
#[tauri::command]
pub fn hw_watch_start(app: tauri::AppHandle, config: Option<WatchConfig>) -> bool {
    use std::sync::atomic::Ordering;
    use tauri::Emitter;
    if WATCHING.swap(true, Ordering::SeqCst) {
        return false;
    }
    let cfg = config.unwrap_or_default();
    std::thread::spawn(move || {
        let mut sys = System::new();
        let mut state = WatchState::default();
        while WATCHING.load(Ordering::SeqCst) {
            sys.refresh_memory();
            sys.refresh_processes(ProcessesToUpdate::All, true);
            for ev in evaluate(&mut state, &cfg, sys.available_memory(), revit_working_set(&sys)) {
                let _ = app.emit(WATCH_EVENT, ev);
            }
            std::thread::sleep(std::time::Duration::from_secs(5));
        }
    });
    true
}

#[tauri::command]
pub fn hw_watch_stop() {
    WATCHING.store(false, std::sync::atomic::Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn probe_is_sane() {
        let p = probe(None);
        println!("PROBE {}", serde_json::to_string_pretty(&p).unwrap());
        assert!(p.total_ram_bytes > 0);
        assert!(p.free_ram_bytes <= p.total_ram_bytes);
        assert!(p.logical_cores >= 1 && p.physical_cores >= 1);
        if let Some(d) = p.free_disk_bytes {
            assert!(d > 0);
        }
    }

    #[test]
    fn low_ram_fires_once_and_rearms() {
        let cfg = WatchConfig { min_free_ram_mb: 1000, revit_growth_mb: 500 };
        let mut st = WatchState::default();
        assert!(evaluate(&mut st, &cfg, 2000 * MB, None).is_empty());
        assert_eq!(evaluate(&mut st, &cfg, 900 * MB, None).len(), 1);
        assert!(evaluate(&mut st, &cfg, 800 * MB, None).is_empty());
        assert!(evaluate(&mut st, &cfg, 1500 * MB, None).is_empty());
        assert_eq!(evaluate(&mut st, &cfg, 100 * MB, None).len(), 1);
    }

    #[test]
    fn revit_growth_moves_baseline() {
        let cfg = WatchConfig { min_free_ram_mb: 0, revit_growth_mb: 500 };
        let mut st = WatchState::default();
        assert!(evaluate(&mut st, &cfg, 9999 * MB, Some(2000 * MB)).is_empty());
        assert!(evaluate(&mut st, &cfg, 9999 * MB, Some(2400 * MB)).is_empty());
        let ev = evaluate(&mut st, &cfg, 9999 * MB, Some(2600 * MB));
        assert_eq!(ev, vec![WatchEvent::RevitGrowth { working_set_bytes: 2600 * MB, baseline_bytes: 2000 * MB }]);
        assert!(evaluate(&mut st, &cfg, 9999 * MB, Some(3000 * MB)).is_empty());
        assert!(evaluate(&mut st, &cfg, 9999 * MB, None).is_empty());
        assert!(evaluate(&mut st, &cfg, 9999 * MB, Some(1000 * MB)).is_empty());
    }
}
