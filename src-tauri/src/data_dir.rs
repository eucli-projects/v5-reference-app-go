use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::Manager;

use crate::launch_config::{LaunchConfig, LaunchOverrideSource};

const CONFIG_FILE: &str = "v5-reference-app-go-settings.json";
const WRITE_TEST_FILE: &str = ".fw-reference-write-test";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DataDirStatus {
    pub(crate) data_dir: String,
    pub(crate) default_data_dir: String,
    pub(crate) configured_data_dir: Option<String>,
    pub(crate) data_dir_override: Option<String>,
    pub(crate) data_dir_override_source: Option<LaunchOverrideSource>,
    pub(crate) writable: bool,
    pub(crate) error: Option<String>,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReferenceSettings {
    data_dir: Option<String>,
}

pub(crate) fn default_data_dir() -> Result<PathBuf, String> {
    crate::app_layout::default_data_dir()
}

pub(crate) fn resolve_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(overridden) = crate::launch_config::current().data_dir_override() {
        return Ok(overridden.join("data"));
    }
    if let Some(configured) = load_settings(app)?
        .data_dir
        .map(PathBuf::from)
        .filter(|path| !path.as_os_str().is_empty())
    {
        return Ok(configured);
    }
    default_data_dir()
}

pub(crate) fn data_dir_status(
    app: &tauri::AppHandle,
    runtime_error: Option<String>,
) -> Result<DataDirStatus, String> {
    let launch = crate::launch_config::current();
    let default_dir = default_data_dir()?;
    let configured = if launch.data_dir_override().is_some() {
        None
    } else {
        load_settings(app)?
            .data_dir
            .map(PathBuf::from)
            .filter(|path| !path.as_os_str().is_empty())
    };
    Ok(build_data_dir_status(
        &default_dir,
        launch,
        configured,
        runtime_error,
    ))
}

pub(crate) fn build_data_dir_status(
    default_dir: &Path,
    launch: &LaunchConfig,
    configured: Option<PathBuf>,
    runtime_error: Option<String>,
) -> DataDirStatus {
    if let Some(overridden) = launch.data_dir_override() {
        let data_dir = overridden.join("data");
        let writable_result = ensure_writable_dir(&data_dir);
        let writable_error = writable_result.as_ref().err().cloned();
        return DataDirStatus {
            data_dir: data_dir.display().to_string(),
            default_data_dir: default_dir.display().to_string(),
            configured_data_dir: configured.map(|path| path.display().to_string()),
            data_dir_override: Some(overridden.display().to_string()),
            data_dir_override_source: launch.data_dir_override_source(),
            writable: writable_result.is_ok() && runtime_error.is_none(),
            error: runtime_error.or(writable_error),
        };
    }

    let data_dir = configured
        .clone()
        .unwrap_or_else(|| default_dir.to_path_buf());
    let writable_result = ensure_writable_dir(&data_dir);
    let writable_error = writable_result.as_ref().err().cloned();
    DataDirStatus {
        data_dir: data_dir.display().to_string(),
        default_data_dir: default_dir.display().to_string(),
        configured_data_dir: configured.map(|path| path.display().to_string()),
        data_dir_override: None,
        data_dir_override_source: None,
        writable: writable_result.is_ok() && runtime_error.is_none(),
        error: runtime_error.or(writable_error),
    }
}

pub(crate) fn ensure_data_dir_mutable(launch: &LaunchConfig) -> Result<(), String> {
    if let Some(overridden) = launch.data_dir_override() {
        let source = launch
            .data_dir_override_source()
            .map(LaunchOverrideSource::display_label)
            .unwrap_or("启动覆写");
        return Err(format!(
            "当前数据目录受{source}覆写锁定（{}），禁止在运行中修改宿主数据目录配置",
            overridden.display()
        ));
    }
    Ok(())
}

pub(crate) fn save_data_dir(app: &tauri::AppHandle, data_dir: &Path) -> Result<(), String> {
    let launch = crate::launch_config::current();
    ensure_data_dir_mutable(launch)?;
    let config_path = settings_path(app)?;
    save_data_dir_to_path(&config_path, launch, data_dir)
}

pub(crate) fn save_data_dir_to_path(
    config_path: &Path,
    launch: &LaunchConfig,
    data_dir: &Path,
) -> Result<(), String> {
    ensure_data_dir_mutable(launch)?;
    ensure_writable_dir(data_dir)?;
    let settings = ReferenceSettings {
        data_dir: Some(data_dir.display().to_string()),
    };
    if let Some(parent) = config_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建配置目录失败: {e}"))?;
    }
    let payload =
        serde_json::to_string_pretty(&settings).map_err(|e| format!("序列化配置失败: {e}"))?;
    std::fs::write(config_path, format!("{payload}\n"))
        .map_err(|e| format!("保存数据目录配置失败: {e}"))
}

pub(crate) fn ensure_writable_dir(path: &Path) -> Result<(), String> {
    std::fs::create_dir_all(path)
        .map_err(|e| format!("数据目录不可创建: {} ({e})", path.display()))?;
    let test_path = path.join(WRITE_TEST_FILE);
    std::fs::write(&test_path, b"ok")
        .map_err(|e| format!("数据目录不可写: {} ({e})", path.display()))?;
    let _ = std::fs::remove_file(test_path);
    Ok(())
}

fn load_settings(app: &tauri::AppHandle) -> Result<ReferenceSettings, String> {
    let path = settings_path(app)?;
    if !path.is_file() {
        return Ok(ReferenceSettings::default());
    }
    let text = std::fs::read_to_string(&path).map_err(|e| format!("读取数据目录配置失败: {e}"))?;
    serde_json::from_str(&text).map_err(|e| format!("解析数据目录配置失败: {e}"))
}

fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join(CONFIG_FILE))
        .map_err(|e| format!("读取 App 配置目录失败: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::launch_config::{LaunchConfig, LaunchOverrideSource};

    #[test]
    fn override_preserves_real_default_data_dir_and_exposes_override_source() {
        let base = std::env::temp_dir().join(format!(
            "v5-ref-data-dir-status-test-{}",
            std::process::id()
        ));
        let default_dir = base.join("app-default").join("data");
        let override_root = base.join("isolated-root");
        let _ = std::fs::remove_dir_all(&base);

        let launch = LaunchConfig::from_override_for_test(
            Some("iso-a"),
            Some(&override_root),
            Some(20010),
            Some(20110),
            LaunchOverrideSource::Cli,
        );
        let status = build_data_dir_status(&default_dir, &launch, None, None);

        assert_eq!(status.data_dir, override_root.join("data").display().to_string());
        assert_eq!(status.default_data_dir, default_dir.display().to_string());
        assert_ne!(status.data_dir, status.default_data_dir);
        assert_eq!(status.configured_data_dir, None);
        assert_eq!(status.data_dir_override, Some(override_root.display().to_string()));
        assert_eq!(status.data_dir_override_source, Some(LaunchOverrideSource::Cli));
        assert!(status.writable);
        assert_eq!(status.error, None);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn default_launch_has_no_override_and_uses_default_data_dir() {
        let base = std::env::temp_dir().join(format!(
            "v5-ref-data-dir-default-test-{}",
            std::process::id()
        ));
        let default_dir = base.join("data");
        let _ = std::fs::remove_dir_all(&base);

        let launch = LaunchConfig::default();
        let status = build_data_dir_status(&default_dir, &launch, None, None);

        assert_eq!(status.data_dir, default_dir.display().to_string());
        assert_eq!(status.default_data_dir, default_dir.display().to_string());
        assert_eq!(status.configured_data_dir, None);
        assert_eq!(status.data_dir_override, None);
        assert_eq!(status.data_dir_override_source, None);
        assert!(status.writable);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn save_data_dir_rejects_override_without_touching_host_config() {
        let base = std::env::temp_dir().join(format!(
            "v5-ref-data-dir-lock-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&base);
        let override_root = base.join("isolated-root");
        let host_cfg = base.join("host-appdata").join(CONFIG_FILE);
        let target_dir = base.join("picked-data");

        let overridden_launch = LaunchConfig::from_override_for_test(
            Some("iso-lock"),
            Some(&override_root),
            None,
            None,
            LaunchOverrideSource::Env,
        );
        let err = save_data_dir_to_path(&host_cfg, &overridden_launch, &target_dir).unwrap_err();
        assert!(err.contains("环境变量"), "expected source in error: {err}");
        assert!(err.contains("覆写锁定"), "expected lock hint in error: {err}");
        assert!(
            !host_cfg.exists(),
            "host config file must NOT be created when dataDir is overridden"
        );
        assert!(
            !target_dir.exists(),
            "target dir must NOT be touched when rejected by override lock"
        );

        let default_launch = LaunchConfig::default();
        save_data_dir_to_path(&host_cfg, &default_launch, &target_dir).unwrap();
        assert!(host_cfg.is_file(), "default launch should persist config file");

        let _ = std::fs::remove_dir_all(&base);
    }
}
