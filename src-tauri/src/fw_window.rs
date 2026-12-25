use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{
    Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};

const FOCUS_HIDE_DELAY_MS: u64 = 120;
const BOUNDS_REPORT_DELAY_MS: u64 = 350;
const HIDDEN_POSITION_THRESHOLD: i32 = -9000;
const MIN_WINDOW_WIDTH: u32 = 320;
const MIN_WINDOW_HEIGHT: u32 = 220;
const MIN_VISIBLE_OVERLAP_WIDTH: i32 = 80;
const MIN_VISIBLE_OVERLAP_HEIGHT: i32 = 48;
const RUNTIME_COMMAND_EVENT: &str = "fw-app-command";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeCommandPayload {
    command: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FwLaunchInfo {
    pub(crate) launched: bool,
    pub(crate) standalone: bool,
    pub(crate) mode: String,
    pub(crate) overrides: Vec<crate::launch_config::LaunchOverrideEntry>,
}

#[derive(Clone)]
pub(crate) struct FwArgs {
    pub(crate) launched: bool,
    pub(crate) action: String,
    pub(crate) command: Option<String>,
    pub(crate) mode: String,
    pub(crate) x: Option<i32>,
    pub(crate) y: Option<i32>,
    pub(crate) width: Option<u32>,
    pub(crate) height: Option<u32>,
}

#[derive(Default)]
pub(crate) struct FwWindowState {
    bounds_file: Option<PathBuf>,
    last_window_bounds: Mutex<Option<WindowBounds>>,
    last_persisted_bounds: Mutex<Option<PersistedWindowBounds>>,
    is_maximized: Mutex<bool>,
    pending_restore_maximized: Mutex<bool>,
    initial_action: Mutex<Option<String>>,
    initial_command: Mutex<Option<String>>,
    launch_info: Mutex<Option<FwLaunchInfo>>,
    bounds_report_seq: AtomicU64,
    requested_shutdown: Mutex<bool>,
}

impl FwWindowState {
    pub(crate) fn new(bounds_file: Option<PathBuf>) -> Self {
        Self {
            bounds_file,
            ..Self::default()
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct WindowBounds {
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedWindowBounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    #[serde(default)]
    maximized: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct MonitorRect {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct StartupBoundsPlan {
    position: Option<PhysicalPosition<i32>>,
    size: Option<PhysicalSize<u32>>,
    maximize: bool,
}

pub(crate) fn create_main_window(
    app: &tauri::AppHandle,
    data_directory: Option<&Path>,
    cdp_port: Option<u16>,
) -> Result<WebviewWindow, String> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .ok_or_else(|| "主窗口配置缺失（缺少 label=\"main\"）".to_string())?;
    let mut builder = WebviewWindowBuilder::from_config(app, config)
        .map_err(|e| format!("初始化主窗口构建器失败: {e}"))?;
    if let Some(dir) = data_directory {
        builder = builder.data_directory(dir.to_path_buf());
    }
    #[cfg(windows)]
    if let Some(port) = cdp_port {
        builder = builder.additional_browser_args(&format!("--remote-debugging-port={port}"));
    }
    #[cfg(not(windows))]
    let _ = cdp_port;
    builder
        .build()
        .map_err(|e| format!("创建主窗口失败: {e}"))
}

pub(crate) fn parse_fw_args() -> FwArgs {
    let args: Vec<String> = std::env::args().collect();
    let mut fw = FwArgs {
        launched: false,
        action: "toggle".into(),
        command: None,
        mode: "default".into(),
        x: None,
        y: None,
        width: None,
        height: None,
    };

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--fw-launched" => fw.launched = true,
            "--fw-action" => {
                if i + 1 < args.len()
                    && matches!(args[i + 1].as_str(), "toggle" | "show" | "hide" | "close")
                {
                    fw.action = args[i + 1].clone();
                    i += 1;
                }
            }
            "--fw-mode" => {
                if i + 1 < args.len()
                    && matches!(args[i + 1].as_str(), "default" | "window" | "top")
                {
                    fw.mode = args[i + 1].clone();
                    i += 1;
                }
            }
            "--fw-command" if i + 1 < args.len() => {
                let command = args[i + 1].trim();
                if !command.is_empty() && !command.starts_with("--") {
                    fw.command = Some(command.to_string());
                }
                i += 1;
            }
            "--fw-x" if i + 1 < args.len() => {
                if let Ok(v) = args[i + 1].parse::<i32>() {
                    fw.x = Some(v);
                }
                i += 1;
            }
            "--fw-y" if i + 1 < args.len() => {
                if let Ok(v) = args[i + 1].parse::<i32>() {
                    fw.y = Some(v);
                }
                i += 1;
            }
            "--fw-width" if i + 1 < args.len() => {
                if let Ok(v) = args[i + 1].parse::<u32>() {
                    if v > 0 {
                        fw.width = Some(v);
                    }
                }
                i += 1;
            }
            "--fw-height" if i + 1 < args.len() => {
                if let Ok(v) = args[i + 1].parse::<u32>() {
                    if v > 0 {
                        fw.height = Some(v);
                    }
                }
                i += 1;
            }
            _ => {}
        }
        i += 1;
    }

    fw
}

pub(crate) fn apply_fw_args(window: &WebviewWindow, args: &FwArgs, state: &FwWindowState) {
    if args.launched {
        let _ = window.set_skip_taskbar(true);
        if args.mode == "default" || args.mode == "top" {
            let _ = window.set_always_on_top(true);
        }
    } else {
        let _ = window.set_skip_taskbar(false);
        let _ = window.set_always_on_top(false);
    }

    let persisted = state
        .bounds_file
        .as_deref()
        .and_then(load_persisted_bounds);
    if let Ok(mut saved) = state.last_persisted_bounds.lock() {
        *saved = persisted;
    }

    let monitors = collect_monitor_rects(window);
    let plan = resolve_startup_bounds(args, persisted, &monitors);
    if let Some(size) = plan.size {
        let _ = window.set_size(size);
    }
    if let Some(position) = plan.position {
        let _ = window.set_position(position);
    }
    if let (Some(position), Some(size)) = (plan.position, plan.size) {
        remember_window_bounds(state, WindowBounds { position, size });
    } else if plan.position.is_some() || plan.size.is_some() {
        remember_window_bounds_from_window(window, state);
    }
    if let Ok(mut pending) = state.pending_restore_maximized.lock() {
        *pending = plan.maximize;
    }
    if let Ok(mut maximized) = state.is_maximized.lock() {
        *maximized = plan.maximize;
    }

    if let Ok(mut initial_action) = state.initial_action.lock() {
        *initial_action = Some(args.action.clone());
    }
    if let Ok(mut initial_command) = state.initial_command.lock() {
        *initial_command = args.command.clone();
    }
    if let Ok(mut launch_info) = state.launch_info.lock() {
        *launch_info = Some(FwLaunchInfo {
            launched: args.launched,
            standalone: !args.launched,
            mode: if args.launched {
                args.mode.clone()
            } else {
                "standalone".to_string()
            },
            overrides: crate::launch_config::current().active_overrides(),
        });
    }

    match args.action.as_str() {
        "hide" => hide_without_animation(window, state),
        "close" => request_shutdown(window, state),
        _ => stage_initial_show(window, state),
    }
}

pub(crate) fn install_window_policy(
    window: &WebviewWindow,
    args: &FwArgs,
    state: Arc<FwWindowState>,
) {
    let auto_hide_on_blur = args.launched && args.mode == "default";
    let report_bounds = args.launched;
    let window_for_event = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Focused(false) => {
            if auto_hide_on_blur && !crate::native_dialog::has_native_dialog() {
                schedule_hide_if_unfocused(window_for_event.clone(), state.clone());
            }
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            remember_window_bounds_from_window(&window_for_event, &state);
            schedule_window_bounds_sync(window_for_event.clone(), state.clone(), report_bounds);
        }
        WindowEvent::CloseRequested { .. } => {
            remember_window_bounds_from_window(&window_for_event, &state);
            persist_remembered_window_bounds(&state);
            report_remembered_window_bounds(&state);
        }
        _ => {}
    });
}

pub(crate) fn apply_control_action(
    app: &tauri::AppHandle,
    state: &FwWindowState,
    action: &str,
    command: Option<&str>,
) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;

    match action {
        "show" => {
            show_and_focus(&window, state);
            emit_runtime_command(&window, command)?;
            Ok(())
        }
        "hide" => {
            hide_without_animation(&window, state);
            Ok(())
        }
        "toggle" => {
            if window.is_visible().unwrap_or(false) {
                hide_without_animation(&window, state);
            } else {
                show_and_focus(&window, state);
                emit_runtime_command(&window, command)?;
            }
            Ok(())
        }
        "close" => {
            request_shutdown(&window, state);
            Ok(())
        }
        _ => Err(format!("未知窗口指令: {action}")),
    }
}

pub(crate) fn report_available_commands(commands: serde_json::Value) {
    write_stdout_json_line(serde_json::json!({
        "type": "fw-app-commands",
        "commands": commands
    }));
}

#[tauri::command]
pub(crate) fn app_ready(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<FwWindowState>>,
) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口不存在".to_string())?;
    let action = state
        .initial_action
        .lock()
        .ok()
        .and_then(|value| value.clone())
        .unwrap_or_else(|| "show".to_string());

    match action.as_str() {
        "hide" => Ok(()),
        "close" => {
            request_shutdown(&window, &state);
            Ok(())
        }
        _ => {
            show_and_focus(&window, &state);
            Ok(())
        }
    }
}

#[tauri::command]
pub(crate) fn fw_initial_command(
    state: tauri::State<'_, Arc<FwWindowState>>,
) -> Result<Option<String>, String> {
    Ok(state
        .initial_command
        .lock()
        .ok()
        .and_then(|value| value.clone()))
}

#[tauri::command]
pub(crate) fn fw_launch_info(
    state: tauri::State<'_, Arc<FwWindowState>>,
) -> Result<FwLaunchInfo, String> {
    state
        .launch_info
        .lock()
        .ok()
        .and_then(|value| value.clone())
        .ok_or_else(|| "启动信息尚未就绪".to_string())
}

pub(crate) fn hide_to_tray(window: &WebviewWindow, state: &FwWindowState) -> tauri::Result<()> {
    remember_window_bounds_from_window(window, state);
    persist_remembered_window_bounds(state);
    let _ = window.set_position(PhysicalPosition::new(-10000, -10000));
    window.hide()
}

pub(crate) fn show_and_focus(window: &WebviewWindow, state: &FwWindowState) {
    restore_window_bounds(window, state);
    let _ = window.unminimize();
    let _ = window.show();
    if take_pending_restore_maximized(state) {
        let _ = window.maximize();
    }
    let _ = window.set_focus();
}

pub(crate) fn request_shutdown(window: &WebviewWindow, state: &FwWindowState) {
    remember_window_bounds_from_window(window, state);
    persist_remembered_window_bounds(state);
    report_remembered_window_bounds(state);
    if let Ok(mut requested) = state.requested_shutdown.lock() {
        *requested = true;
    }
    let _ = window.close();
}

pub(crate) fn take_shutdown_requested(state: &FwWindowState) -> bool {
    state
        .requested_shutdown
        .lock()
        .map(|mut requested| {
            let value = *requested;
            *requested = false;
            value
        })
        .unwrap_or(false)
}

pub(crate) fn report_current_window_bounds(window: &WebviewWindow, state: &FwWindowState) {
    remember_window_bounds_from_window(window, state);
    persist_remembered_window_bounds(state);
    report_remembered_window_bounds(state);
}

fn emit_runtime_command(window: &WebviewWindow, command: Option<&str>) -> Result<(), String> {
    let Some(command) = command.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(());
    };
    window
        .emit(
            RUNTIME_COMMAND_EVENT,
            RuntimeCommandPayload {
                command: command.to_string(),
            },
        )
        .map_err(|e| format!("投递运行中命令失败: {e}"))
}

fn schedule_hide_if_unfocused(window: WebviewWindow, state: Arc<FwWindowState>) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(FOCUS_HIDE_DELAY_MS)).await;
        if !window.is_visible().unwrap_or(false)
            || crate::native_dialog::has_native_dialog()
            || window.is_focused().unwrap_or(false)
        {
            return;
        }
        hide_without_animation(&window, &state);
    });
}

fn remember_window_bounds_from_window(window: &WebviewWindow, state: &FwWindowState) {
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    if let Ok(mut flag) = state.is_maximized.lock() {
        *flag = maximized;
    }
    if maximized {
        return;
    }
    let Ok(position) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.inner_size() else {
        return;
    };
    remember_window_bounds(state, WindowBounds { position, size });
}

fn remember_window_bounds(state: &FwWindowState, bounds: WindowBounds) {
    if !is_valid_window_bounds(bounds) {
        return;
    }
    if let Ok(mut last) = state.last_window_bounds.lock() {
        *last = Some(bounds);
    }
}

fn restore_window_bounds(window: &WebviewWindow, state: &FwWindowState) {
    let bounds = state.last_window_bounds.lock().ok().and_then(|last| *last);
    if let Some(bounds) = bounds {
        let _ = window.set_size(bounds.size);
        let _ = window.set_position(bounds.position);
    }
}

fn take_pending_restore_maximized(state: &FwWindowState) -> bool {
    state
        .pending_restore_maximized
        .lock()
        .map(|mut pending| {
            let value = *pending;
            *pending = false;
            value
        })
        .unwrap_or(false)
}

fn hide_without_animation(window: &WebviewWindow, state: &FwWindowState) {
    remember_window_bounds_from_window(window, state);
    persist_remembered_window_bounds(state);
    report_remembered_window_bounds(state);
    let _ = window.set_position(PhysicalPosition::new(-10000, -10000));
    let _ = window.hide();
}

fn stage_initial_show(window: &WebviewWindow, state: &FwWindowState) {
    if state
        .last_window_bounds
        .lock()
        .ok()
        .and_then(|last| *last)
        .is_none()
    {
        remember_window_bounds_from_window(window, state);
    }
    let _ = window.set_position(PhysicalPosition::new(-10000, -10000));
    let _ = window.hide();
}

fn schedule_window_bounds_sync(
    window: WebviewWindow,
    state: Arc<FwWindowState>,
    report_to_host: bool,
) {
    let seq = state
        .bounds_report_seq
        .fetch_add(1, Ordering::Relaxed)
        .saturating_add(1);
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(BOUNDS_REPORT_DELAY_MS)).await;
        if state.bounds_report_seq.load(Ordering::Relaxed) != seq {
            return;
        }
        remember_window_bounds_from_window(&window, &state);
        persist_remembered_window_bounds(&state);
        if report_to_host {
            report_remembered_window_bounds(&state);
        }
    });
}

fn current_persisted_snapshot(state: &FwWindowState) -> Option<PersistedWindowBounds> {
    let bounds = state.last_window_bounds.lock().ok().and_then(|last| *last)?;
    if !is_valid_window_bounds(bounds) {
        return None;
    }
    let maximized = state
        .is_maximized
        .lock()
        .map(|flag| *flag)
        .unwrap_or(false);
    Some(PersistedWindowBounds {
        x: bounds.position.x,
        y: bounds.position.y,
        width: bounds.size.width,
        height: bounds.size.height,
        maximized,
    })
}

fn persist_remembered_window_bounds(state: &FwWindowState) {
    let Some(path) = state.bounds_file.as_deref() else {
        return;
    };
    let Some(snapshot) = current_persisted_snapshot(state) else {
        return;
    };
    if state
        .last_persisted_bounds
        .lock()
        .ok()
        .is_some_and(|saved| *saved == Some(snapshot))
    {
        return;
    }
    if save_persisted_bounds(path, snapshot).is_ok() {
        if let Ok(mut saved) = state.last_persisted_bounds.lock() {
            *saved = Some(snapshot);
        }
    }
}

fn report_remembered_window_bounds(state: &FwWindowState) {
    let bounds = state.last_window_bounds.lock().ok().and_then(|last| *last);
    let Some(bounds) = bounds else {
        return;
    };
    if !is_valid_window_bounds(bounds) {
        return;
    }
    write_stdout_json_line(serde_json::json!({
        "type": "fw-app-window-bounds",
        "windowBounds": {
            "x": bounds.position.x,
            "y": bounds.position.y,
            "width": bounds.size.width,
            "height": bounds.size.height,
        }
    }));
}

fn collect_monitor_rects(window: &WebviewWindow) -> Vec<MonitorRect> {
    let Ok(monitors) = window.available_monitors() else {
        return Vec::new();
    };
    monitors
        .into_iter()
        .filter_map(|monitor| {
            let pos = monitor.position();
            let size = monitor.size();
            if size.width == 0 || size.height == 0 {
                return None;
            }
            Some(MonitorRect {
                x: pos.x,
                y: pos.y,
                width: size.width,
                height: size.height,
            })
        })
        .collect()
}

fn resolve_startup_bounds(
    args: &FwArgs,
    persisted: Option<PersistedWindowBounds>,
    monitors: &[MonitorRect],
) -> StartupBoundsPlan {
    let ext_pos = match (args.x, args.y) {
        (Some(x), Some(y)) => Some(PhysicalPosition::new(x, y)),
        _ => None,
    };
    let ext_size = match (args.width, args.height) {
        (Some(w), Some(h)) => Some(PhysicalSize::new(w, h)),
        _ => None,
    };
    if ext_pos.is_some() && ext_size.is_some() {
        return StartupBoundsPlan {
            position: ext_pos,
            size: ext_size,
            maximize: false,
        };
    }

    let sanitized = persisted.map(|bounds| sanitize_bounds_for_monitors(bounds, monitors));
    StartupBoundsPlan {
        position: ext_pos.or_else(|| sanitized.map(|b| PhysicalPosition::new(b.x, b.y))),
        size: ext_size.or_else(|| sanitized.map(|b| PhysicalSize::new(b.width, b.height))),
        maximize: ext_pos.is_none()
            && ext_size.is_none()
            && sanitized.is_some_and(|b| b.maximized),
    }
}

fn sanitize_bounds_for_monitors(
    bounds: PersistedWindowBounds,
    monitors: &[MonitorRect],
) -> PersistedWindowBounds {
    let mut width = bounds.width.max(MIN_WINDOW_WIDTH);
    let mut height = bounds.height.max(MIN_WINDOW_HEIGHT);
    let Some(primary) = monitors.first().copied() else {
        return PersistedWindowBounds {
            width,
            height,
            ..bounds
        };
    };

    if let Some(target) = best_overlapping_monitor(bounds.x, bounds.y, width, height, monitors) {
        width = width.min(target.width.max(MIN_WINDOW_WIDTH));
        height = height.min(target.height.max(MIN_WINDOW_HEIGHT));
        let max_y = target.y.saturating_add(
            i32::try_from(target.height)
                .unwrap_or(i32::MAX)
                .saturating_sub(MIN_VISIBLE_OVERLAP_HEIGHT),
        );
        let y = bounds.y.clamp(target.y, max_y.max(target.y));
        return PersistedWindowBounds {
            x: bounds.x,
            y,
            width,
            height,
            maximized: bounds.maximized,
        };
    }

    width = width.min(primary.width.max(MIN_WINDOW_WIDTH));
    height = height.min(primary.height.max(MIN_WINDOW_HEIGHT));
    let offset_x = i32::try_from(primary.width.saturating_sub(width) / 2).unwrap_or(0);
    let offset_y = i32::try_from(primary.height.saturating_sub(height) / 2).unwrap_or(0);
    PersistedWindowBounds {
        x: primary.x.saturating_add(offset_x),
        y: primary.y.saturating_add(offset_y),
        width,
        height,
        maximized: bounds.maximized,
    }
}

fn best_overlapping_monitor(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    monitors: &[MonitorRect],
) -> Option<MonitorRect> {
    let win_right = x.saturating_add(i32::try_from(width).unwrap_or(i32::MAX));
    let win_bottom = y.saturating_add(i32::try_from(height).unwrap_or(i32::MAX));
    let mut best: Option<(i64, MonitorRect)> = None;
    for &monitor in monitors {
        let mon_right = monitor
            .x
            .saturating_add(i32::try_from(monitor.width).unwrap_or(i32::MAX));
        let mon_bottom = monitor
            .y
            .saturating_add(i32::try_from(monitor.height).unwrap_or(i32::MAX));
        let overlap_w = win_right.min(mon_right).saturating_sub(x.max(monitor.x));
        let overlap_h = win_bottom.min(mon_bottom).saturating_sub(y.max(monitor.y));
        if overlap_w >= MIN_VISIBLE_OVERLAP_WIDTH && overlap_h >= MIN_VISIBLE_OVERLAP_HEIGHT {
            let area = i64::from(overlap_w) * i64::from(overlap_h);
            if best.is_none_or(|(best_area, _)| area > best_area) {
                best = Some((area, monitor));
            }
        }
    }
    best.map(|(_, monitor)| monitor)
}

fn load_persisted_bounds(path: &Path) -> Option<PersistedWindowBounds> {
    let text = fs::read_to_string(path).ok()?;
    let parsed: PersistedWindowBounds = serde_json::from_str(&text).ok()?;
    let bounds = WindowBounds {
        position: PhysicalPosition::new(parsed.x, parsed.y),
        size: PhysicalSize::new(parsed.width, parsed.height),
    };
    is_valid_window_bounds(bounds).then_some(parsed)
}

fn save_persisted_bounds(path: &Path, bounds: PersistedWindowBounds) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建窗口记忆目录失败: {e}"))?;
    }
    let payload =
        serde_json::to_string_pretty(&bounds).map_err(|e| format!("序列化窗口记忆失败: {e}"))?;
    let tmp_name = format!(".window-bounds.{}.tmp", std::process::id());
    let tmp_path = path.with_file_name(tmp_name);
    fs::write(&tmp_path, format!("{payload}\n"))
        .map_err(|e| format!("写入临时窗口记忆失败: {e}"))?;
    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("替换窗口记忆文件失败: {err}"));
    }
    Ok(())
}

fn is_valid_window_bounds(bounds: WindowBounds) -> bool {
    if bounds.position.x <= HIDDEN_POSITION_THRESHOLD
        || bounds.position.y <= HIDDEN_POSITION_THRESHOLD
    {
        return false;
    }
    bounds.size.width >= MIN_WINDOW_WIDTH && bounds.size.height >= MIN_WINDOW_HEIGHT
}

fn write_stdout_json_line(value: serde_json::Value) {
    let mut out = std::io::stdout();
    let _ = writeln!(out, "{}", value);
    let _ = out.flush();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn empty_args() -> FwArgs {
        FwArgs {
            launched: false,
            action: "toggle".into(),
            command: None,
            mode: "default".into(),
            x: None,
            y: None,
            width: None,
            height: None,
        }
    }

    fn primary_monitor() -> MonitorRect {
        MonitorRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        }
    }

    #[test]
    fn external_args_always_override_persisted_bounds() {
        let mut args = empty_args();
        args.launched = true;
        args.x = Some(100);
        args.y = Some(80);
        args.width = Some(1024);
        args.height = Some(700);

        let persisted = Some(PersistedWindowBounds {
            x: 400,
            y: 300,
            width: 1200,
            height: 820,
            maximized: true,
        });
        let plan = resolve_startup_bounds(&args, persisted, &[primary_monitor()]);
        assert_eq!(plan.position, Some(PhysicalPosition::new(100, 80)));
        assert_eq!(plan.size, Some(PhysicalSize::new(1024, 700)));
        assert!(!plan.maximize);
    }

    #[test]
    fn standalone_restores_persisted_bounds_when_external_args_absent() {
        let persisted = Some(PersistedWindowBounds {
            x: 240,
            y: 160,
            width: 1180,
            height: 760,
            maximized: true,
        });
        let plan = resolve_startup_bounds(&empty_args(), persisted, &[primary_monitor()]);
        assert_eq!(plan.position, Some(PhysicalPosition::new(240, 160)));
        assert_eq!(plan.size, Some(PhysicalSize::new(1180, 760)));
        assert!(plan.maximize);
    }

    #[test]
    fn first_launch_without_external_or_persisted_bounds_uses_default_window_config() {
        let plan = resolve_startup_bounds(&empty_args(), None, &[primary_monitor()]);
        assert_eq!(
            plan,
            StartupBoundsPlan {
                position: None,
                size: None,
                maximize: false,
            }
        );
    }

    #[test]
    fn partial_external_size_falls_back_to_persisted_position() {
        let mut args = empty_args();
        args.width = Some(1000);
        args.height = Some(680);
        let persisted = Some(PersistedWindowBounds {
            x: 220,
            y: 140,
            width: 1280,
            height: 840,
            maximized: true,
        });
        let plan = resolve_startup_bounds(&args, persisted, &[primary_monitor()]);
        assert_eq!(plan.position, Some(PhysicalPosition::new(220, 140)));
        assert_eq!(plan.size, Some(PhysicalSize::new(1000, 680)));
        assert!(!plan.maximize);
    }

    #[test]
    fn offscreen_persisted_bounds_recenter_on_primary_monitor() {
        let offscreen = PersistedWindowBounds {
            x: 3200,
            y: 120,
            width: 1100,
            height: 720,
            maximized: false,
        };
        let sanitized = sanitize_bounds_for_monitors(offscreen, &[primary_monitor()]);
        assert_eq!(sanitized.x, 410);
        assert_eq!(sanitized.y, 180);
        assert_eq!(sanitized.width, 1100);
        assert_eq!(sanitized.height, 720);
    }

    #[test]
    fn oversized_and_top_clipped_bounds_are_clamped_within_monitor() {
        let monitor = MonitorRect {
            x: 0,
            y: 0,
            width: 1280,
            height: 720,
        };
        let bounds = PersistedWindowBounds {
            x: 100,
            y: -40,
            width: 1800,
            height: 1000,
            maximized: false,
        };
        let sanitized = sanitize_bounds_for_monitors(bounds, &[monitor]);
        assert_eq!(sanitized.y, 0);
        assert_eq!(sanitized.width, 1280);
        assert_eq!(sanitized.height, 720);
    }

    #[test]
    fn persisted_bounds_file_roundtrips_and_rejects_corrupt_or_hidden_values() {
        let temp_root = std::env::temp_dir().join(format!(
            "v5-ref-go-window-bounds-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&temp_root);
        let file = temp_root.join("window-bounds.json");

        assert_eq!(load_persisted_bounds(&file), None);

        let expected = PersistedWindowBounds {
            x: 180,
            y: 120,
            width: 1120,
            height: 760,
            maximized: false,
        };
        save_persisted_bounds(&file, expected).unwrap();
        assert_eq!(load_persisted_bounds(&file), Some(expected));

        // 隐藏态离屏坐标会被拒绝，不污染下次启动
        let hidden = PersistedWindowBounds {
            x: -10000,
            y: -10000,
            width: 1120,
            height: 760,
            maximized: false,
        };
        save_persisted_bounds(&file, hidden).unwrap();
        assert_eq!(load_persisted_bounds(&file), None);

        // 损坏 JSON 静默回退 None，不阻塞启动
        fs::write(&file, "{broken-json").unwrap();
        assert_eq!(load_persisted_bounds(&file), None);

        let _ = fs::remove_dir_all(&temp_root);
    }
}
