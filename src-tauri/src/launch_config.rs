//! 启动配置：支持命令行参数、环境变量与程序本体旁可选的 `launch.local.json`。
//!
//! 优先级严格为：`CLI > Env > launch.local.json > 默认值`。
//! 所有显式传入的非法值一律当场报错拒绝启动，不静默回落默认值。

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

pub(crate) const LAUNCH_CONFIG_FILE: &str = "launch.local.json";
pub(crate) const WEBVIEW2_USER_DATA_FOLDER_ENV: &str = "WEBVIEW2_USER_DATA_FOLDER";
pub(crate) const ENV_INSTANCE: &str = "V5_REFERENCE_APP_GO_INSTANCE";
pub(crate) const ENV_DATA_DIR: &str = "V5_REFERENCE_APP_GO_DATA_DIR";
pub(crate) const ENV_BACKEND_PORT: &str = "V5_REFERENCE_APP_GO_BACKEND_PORT";
pub(crate) const ENV_CDP_PORT: &str = "V5_REFERENCE_APP_GO_CDP_PORT";
pub(crate) const MIN_USABLE_PORT: u16 = 1024;

/// 清除父进程可能继承的 WEBVIEW2_USER_DATA_FOLDER，防止污染窗口级数据目录绑定与子进程环境。
pub(crate) fn sanitize_webview_env() {
    std::env::remove_var(WEBVIEW2_USER_DATA_FOLDER_ENV);
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LaunchConfigFile {
    instance: Option<String>,
    data_dir: Option<String>,
    /// 只在开发期给前端开发服务器用；程序本身只校验它。
    dev_server_port: Option<u16>,
    /// 可选：固定 Go 侧车监听端口（0 为动态分配，或 1024-65535）。
    backend_port: Option<u16>,
    /// 可选：主窗口 WebView2 远程调试端口（1024-65535，通过 Host API 直接注入，兼容提权环境）。
    cdp_port: Option<u16>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum LaunchOverrideSource {
    Cli,
    Env,
    LaunchFile,
}

impl LaunchOverrideSource {
    pub(crate) fn display_label(self) -> &'static str {
        match self {
            Self::Cli => "CLI 参数",
            Self::Env => "环境变量",
            Self::LaunchFile => "launch.local.json",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LaunchOverrideEntry {
    pub(crate) key: &'static str,
    pub(crate) label: &'static str,
    pub(crate) value: String,
    pub(crate) source: LaunchOverrideSource,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct ResolvedOverride<T> {
    value: T,
    source: LaunchOverrideSource,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct LaunchConfig {
    instance: Option<ResolvedOverride<String>>,
    data_dir: Option<ResolvedOverride<PathBuf>>,
    backend_port: Option<ResolvedOverride<u16>>,
    cdp_port: Option<ResolvedOverride<u16>>,
}

#[derive(Debug, Default)]
struct CliOverrides {
    instance: Option<String>,
    data_dir: Option<PathBuf>,
    backend_port: Option<u16>,
    cdp_port: Option<u16>,
}

static CURRENT: OnceLock<LaunchConfig> = OnceLock::new();

/// 解析启动配置（CLI > Env > launch.local.json > 默认值），整个进程只初始化一次。
pub(crate) fn init() -> Result<&'static LaunchConfig, String> {
    let exe_dir = crate::app_layout::current_exe_dir()?;
    let file_cfg = load_from_dir(&exe_dir)?;
    let args: Vec<String> = std::env::args().skip(1).collect();
    let config = resolve_from(file_cfg, |key| std::env::var(key).ok(), &args)?;
    Ok(CURRENT.get_or_init(|| config))
}

/// 返回启动时解析到的配置；单元测试或未初始化场景返回空默认值。
pub(crate) fn current() -> &'static LaunchConfig {
    static EMPTY: LaunchConfig = LaunchConfig {
        instance: None,
        data_dir: None,
        backend_port: None,
        cdp_port: None,
    };
    CURRENT.get().unwrap_or(&EMPTY)
}

impl LaunchConfig {
    pub(crate) fn instance(&self) -> Option<&str> {
        self.instance.as_ref().map(|item| item.value.as_str())
    }

    /// 有实例名时在基础标识后追加实例名，单实例锁因此按实例区分。
    pub(crate) fn desktop_identifier(&self, base: &str) -> String {
        match self.instance() {
            Some(instance) => format!("{base}.{instance}"),
            None => base.to_string(),
        }
    }

    pub(crate) fn data_dir_override(&self) -> Option<&Path> {
        self.data_dir.as_ref().map(|item| item.value.as_path())
    }

    pub(crate) fn data_dir_override_source(&self) -> Option<LaunchOverrideSource> {
        self.data_dir.as_ref().map(|item| item.source)
    }

    pub(crate) fn backend_port(&self) -> Option<u16> {
        self.backend_port.as_ref().map(|item| item.value)
    }

    pub(crate) fn cdp_port(&self) -> Option<u16> {
        self.cdp_port.as_ref().map(|item| item.value)
    }

    /// 返回当前生效的全部非默认启动覆写项（按固定顺序，含取值与来源）。
    pub(crate) fn active_overrides(&self) -> Vec<LaunchOverrideEntry> {
        let mut entries = Vec::new();
        if let Some(item) = &self.instance {
            entries.push(LaunchOverrideEntry {
                key: "instance",
                label: "实例标识",
                value: item.value.clone(),
                source: item.source,
            });
        }
        if let Some(item) = &self.data_dir {
            entries.push(LaunchOverrideEntry {
                key: "dataDirOverride",
                label: "实例数据根目录",
                value: item.value.display().to_string(),
                source: item.source,
            });
        }
        if let Some(item) = &self.backend_port {
            entries.push(LaunchOverrideEntry {
                key: "backendPort",
                label: "侧车端口",
                value: item.value.to_string(),
                source: item.source,
            });
        }
        if let Some(item) = &self.cdp_port {
            entries.push(LaunchOverrideEntry {
                key: "cdpPort",
                label: "CDP 调试端口",
                value: item.value.to_string(),
                source: item.source,
            });
        }
        entries
    }

    #[cfg(test)]
    pub(crate) fn from_override_for_test(
        instance: Option<&str>,
        data_dir: Option<&Path>,
        backend_port: Option<u16>,
        cdp_port: Option<u16>,
        source: LaunchOverrideSource,
    ) -> Self {
        Self {
            instance: instance.map(|value| ResolvedOverride {
                value: value.to_string(),
                source,
            }),
            data_dir: data_dir.map(|value| ResolvedOverride {
                value: value.to_path_buf(),
                source,
            }),
            backend_port: backend_port.map(|value| ResolvedOverride { value, source }),
            cdp_port: cdp_port.map(|value| ResolvedOverride { value, source }),
        }
    }

    /// 实例根目录：指定了数据目录就用它，否则以程序本体为锚。
    pub(crate) fn instance_root(&self) -> Result<PathBuf, String> {
        match self.data_dir_override() {
            Some(dir) => Ok(dir.to_path_buf()),
            None => crate::app_layout::default_instance_root(),
        }
    }

    /// 实例级本地窗口位置与尺寸记忆文件，与 webview2/ 同属实例根，互不污染。
    pub(crate) fn window_bounds_path(&self) -> Result<PathBuf, String> {
        Ok(self.instance_root()?.join("window-bounds.json"))
    }

    /// 内嵌浏览器内核的数据始终放在实例根目录下，不落到系统盘；
    /// 仅创建并返回目录，不写进程级环境变量，交由主窗口显式绑定 `data_directory`。
    pub(crate) fn prepare_webview_data_dir(&self) -> Result<PathBuf, String> {
        let webview_dir = self.instance_root()?.join("webview2");
        fs::create_dir_all(&webview_dir)
            .map_err(|e| format!("创建浏览器内核数据目录 {} 失败: {e}", webview_dir.display()))?;
        Ok(webview_dir)
    }
}

fn load_from_dir(dir: &Path) -> Result<LaunchConfig, String> {
    let path = dir.join(LAUNCH_CONFIG_FILE);
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(LaunchConfig::default()),
        Err(error) => return Err(format!("读取启动配置 {} 失败: {error}", path.display())),
    };
    parse(&text).map_err(|error| format!("启动配置 {} 不合法: {error}", path.display()))
}

fn resolve_from<F>(
    file_cfg: LaunchConfig,
    env_lookup: F,
    cli_args: &[String],
) -> Result<LaunchConfig, String>
where
    F: Fn(&str) -> Option<String>,
{
    let env_instance = match env_lookup(ENV_INSTANCE) {
        Some(raw) if !raw.trim().is_empty() => Some(validate_instance(&raw, ENV_INSTANCE)?),
        _ => None,
    };
    let env_data_dir = match env_lookup(ENV_DATA_DIR) {
        Some(raw) if !raw.trim().is_empty() => Some(validate_data_dir(&raw, ENV_DATA_DIR)?),
        _ => None,
    };
    let env_backend_port = match env_lookup(ENV_BACKEND_PORT) {
        Some(raw) if !raw.trim().is_empty() => {
            Some(parse_backend_port_str(&raw, ENV_BACKEND_PORT)?)
        }
        _ => None,
    };
    let env_cdp_port = match env_lookup(ENV_CDP_PORT) {
        Some(raw) if !raw.trim().is_empty() => Some(parse_cdp_port_str(&raw, ENV_CDP_PORT)?),
        _ => None,
    };

    let cli = parse_cli_overrides(cli_args)?;

    Ok(LaunchConfig {
        instance: pick_override(cli.instance, env_instance, file_cfg.instance),
        data_dir: pick_override(cli.data_dir, env_data_dir, file_cfg.data_dir),
        backend_port: pick_override(cli.backend_port, env_backend_port, file_cfg.backend_port),
        cdp_port: pick_override(cli.cdp_port, env_cdp_port, file_cfg.cdp_port),
    })
}

fn pick_override<T>(
    cli: Option<T>,
    env: Option<T>,
    file: Option<ResolvedOverride<T>>,
) -> Option<ResolvedOverride<T>> {
    if let Some(value) = cli {
        return Some(ResolvedOverride {
            value,
            source: LaunchOverrideSource::Cli,
        });
    }
    if let Some(value) = env {
        return Some(ResolvedOverride {
            value,
            source: LaunchOverrideSource::Env,
        });
    }
    file
}

fn parse_cli_overrides(args: &[String]) -> Result<CliOverrides, String> {
    let mut out = CliOverrides::default();
    let mut i = 0;
    while i < args.len() {
        let token = args[i].as_str();
        if let Some(raw) = token.strip_prefix("--instance=") {
            out.instance = Some(validate_instance(raw, "--instance")?);
        } else if token == "--instance" {
            let raw = next_cli_value(args, &mut i, "--instance")?;
            out.instance = Some(validate_instance(raw, "--instance")?);
        } else if let Some(raw) = token.strip_prefix("--data-dir=") {
            out.data_dir = Some(validate_data_dir(raw, "--data-dir")?);
        } else if token == "--data-dir" {
            let raw = next_cli_value(args, &mut i, "--data-dir")?;
            out.data_dir = Some(validate_data_dir(raw, "--data-dir")?);
        } else if let Some(raw) = token.strip_prefix("--backend-port=") {
            out.backend_port = Some(parse_backend_port_str(raw, "--backend-port")?);
        } else if token == "--backend-port" {
            let raw = next_cli_value(args, &mut i, "--backend-port")?;
            out.backend_port = Some(parse_backend_port_str(raw, "--backend-port")?);
        } else if let Some(raw) = token.strip_prefix("--cdp-port=") {
            out.cdp_port = Some(parse_cdp_port_str(raw, "--cdp-port")?);
        } else if token == "--cdp-port" {
            let raw = next_cli_value(args, &mut i, "--cdp-port")?;
            out.cdp_port = Some(parse_cdp_port_str(raw, "--cdp-port")?);
        }
        i += 1;
    }
    Ok(out)
}

fn next_cli_value<'a>(args: &'a [String], index: &mut usize, flag: &str) -> Result<&'a str, String> {
    let next = *index + 1;
    if next >= args.len() {
        return Err(format!("参数 {flag} 缺少取值"));
    }
    *index = next;
    Ok(args[next].as_str())
}

fn parse(text: &str) -> Result<LaunchConfig, String> {
    let clean = text.strip_prefix('\u{feff}').unwrap_or(text);
    let file: LaunchConfigFile = serde_json::from_str(clean).map_err(|error| error.to_string())?;
    if file.dev_server_port == Some(0) {
        return Err("devServerPort 不能为 0".to_string());
    }
    let instance = match file.instance {
        None => None,
        Some(raw) => Some(ResolvedOverride {
            value: validate_instance(&raw, "instance")?,
            source: LaunchOverrideSource::LaunchFile,
        }),
    };
    let data_dir = match file.data_dir {
        None => None,
        Some(raw) => Some(ResolvedOverride {
            value: validate_data_dir(&raw, "dataDir")?,
            source: LaunchOverrideSource::LaunchFile,
        }),
    };
    let backend_port = match file.backend_port {
        None => None,
        Some(port) => Some(ResolvedOverride {
            value: validate_backend_port(port, "backendPort")?,
            source: LaunchOverrideSource::LaunchFile,
        }),
    };
    let cdp_port = match file.cdp_port {
        None => None,
        Some(port) => Some(ResolvedOverride {
            value: validate_cdp_port(port, "cdpPort")?,
            source: LaunchOverrideSource::LaunchFile,
        }),
    };
    Ok(LaunchConfig {
        instance,
        data_dir,
        backend_port,
        cdp_port,
    })
}

fn validate_instance(raw: &str, label: &str) -> Result<String, String> {
    let value = raw.trim();
    if !is_valid_instance(value) {
        return Err(format!(
            "{label} {raw:?} 不合法：只能以字母或数字开头，且只含字母、数字、点、下划线、连字符"
        ));
    }
    Ok(value.to_string())
}

fn validate_data_dir(raw: &str, label: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    let path = PathBuf::from(trimmed);
    if trimmed.is_empty() || !path.is_absolute() {
        return Err(format!("{label} {raw:?} 必须是绝对路径"));
    }
    Ok(path)
}

fn validate_backend_port(port: u16, label: &str) -> Result<u16, String> {
    if port != 0 && port < MIN_USABLE_PORT {
        return Err(format!(
            "{label} {port} 不合法：必须为 0 或 {MIN_USABLE_PORT}-65535"
        ));
    }
    Ok(port)
}

fn parse_backend_port_str(raw: &str, label: &str) -> Result<u16, String> {
    let trimmed = raw.trim();
    let port = trimmed
        .parse::<u16>()
        .map_err(|_| format!("{label} {raw:?} 不是合法端口（0 或 {MIN_USABLE_PORT}-65535）"))?;
    validate_backend_port(port, label)
}

fn validate_cdp_port(port: u16, label: &str) -> Result<u16, String> {
    if port < MIN_USABLE_PORT {
        return Err(format!(
            "{label} {port} 不合法：必须位于 {MIN_USABLE_PORT}-65535"
        ));
    }
    Ok(port)
}

fn parse_cdp_port_str(raw: &str, label: &str) -> Result<u16, String> {
    let trimmed = raw.trim();
    let port = trimmed
        .parse::<u16>()
        .map_err(|_| format!("{label} {raw:?} 不是合法端口（{MIN_USABLE_PORT}-65535）"))?;
    validate_cdp_port(port, label)
}

fn is_valid_instance(value: &str) -> bool {
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    first.is_ascii_alphanumeric()
        && chars.all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-'))
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: &str = "com.fastwindow.v5referenceappgo";

    fn sample_abs_path(leaf: &str) -> String {
        if cfg!(windows) {
            format!(r"C:\dev-data\{leaf}")
        } else {
            format!("/dev-data/{leaf}")
        }
    }

    #[test]
    fn missing_file_means_default_launch() {
        let dir = std::env::temp_dir().join("launch-config-missing-probe-ref");
        let config = load_from_dir(&dir).unwrap();
        assert_eq!(config, LaunchConfig::default());
        assert_eq!(config.desktop_identifier(BASE), BASE);
        assert_eq!(config.data_dir_override(), None);
        assert_eq!(config.backend_port(), None);
        assert_eq!(config.cdp_port(), None);
    }

    #[test]
    fn instance_extends_identifier() {
        let config = parse(r#"{ "instance": "012-fix", "devServerPort": 20001 }"#).unwrap();
        assert_eq!(
            config.desktop_identifier(BASE),
            "com.fastwindow.v5referenceappgo.012-fix"
        );
    }

    #[test]
    fn absolute_data_dir_is_used() {
        let dir = sample_abs_path("012-fix");
        let text = serde_json::json!({ "dataDir": dir }).to_string();
        let config = parse(&text).unwrap();
        assert_eq!(config.data_dir_override(), Some(Path::new(&dir)));
    }

    #[test]
    fn rejects_invalid_values() {
        assert!(parse(r#"{ "instance": "" }"#).is_err());
        assert!(parse(r#"{ "instance": "../prod" }"#).is_err());
        assert!(parse(r#"{ "dataDir": "relative/path" }"#).is_err());
        assert!(parse(r#"{ "devServerPort": 0 }"#).is_err());
        assert!(parse(r#"{ "backendPort": 80 }"#).is_err());
        assert!(parse(r#"{ "unknown": 1 }"#).is_err());
        assert!(parse("not json").is_err());
    }

    #[test]
    fn precedence_is_cli_over_env_over_launch_file() {
        let file_dir = sample_abs_path("from-file");
        let env_dir = sample_abs_path("from-env");
        let cli_dir = sample_abs_path("from-cli");

        let file_cfg = parse(
            &serde_json::json!({
                "instance": "file-inst",
                "dataDir": file_dir,
                "backendPort": 20010,
                "cdpPort": 20110,
            })
            .to_string(),
        )
        .unwrap();

        let env_map = |key: &str| match key {
            ENV_INSTANCE => Some("env-inst".to_string()),
            ENV_DATA_DIR => Some(env_dir.clone()),
            ENV_BACKEND_PORT => Some("20011".to_string()),
            ENV_CDP_PORT => Some("20111".to_string()),
            _ => None,
        };

        // Env beats launch.local.json
        let env_wins = resolve_from(file_cfg.clone(), env_map, &[]).unwrap();
        assert_eq!(env_wins.instance(), Some("env-inst"));
        assert_eq!(env_wins.data_dir_override(), Some(Path::new(&env_dir)));
        assert_eq!(env_wins.backend_port(), Some(20011));
        assert_eq!(env_wins.cdp_port(), Some(20111));

        // CLI beats Env and launch.local.json (both space-separated and = forms, ignoring --fw-*)
        let cli_wins = resolve_from(
            file_cfg,
            env_map,
            &[
                "--fw-launched".to_string(),
                "--fw-action".to_string(),
                "hide".to_string(),
                "--instance".to_string(),
                "cli-inst".to_string(),
                format!("--data-dir={cli_dir}"),
                "--backend-port=20012".to_string(),
                "--cdp-port".to_string(),
                "20112".to_string(),
            ],
        )
        .unwrap();
        assert_eq!(cli_wins.instance(), Some("cli-inst"));
        assert_eq!(cli_wins.data_dir_override(), Some(Path::new(&cli_dir)));
        assert_eq!(cli_wins.backend_port(), Some(20012));
        assert_eq!(cli_wins.cdp_port(), Some(20112));
    }

    #[test]
    fn active_overrides_tracks_each_winning_source_and_stays_empty_on_default() {
        assert!(LaunchConfig::default().active_overrides().is_empty());

        let file_dir = sample_abs_path("from-file");
        let env_dir = sample_abs_path("from-env");
        let file_cfg = parse(
            &serde_json::json!({
                "instance": "file-inst",
                "dataDir": file_dir,
                "backendPort": 20010,
                "cdpPort": 20110,
            })
            .to_string(),
        )
        .unwrap();

        let mixed = resolve_from(
            file_cfg,
            |key| match key {
                ENV_DATA_DIR => Some(env_dir.clone()),
                _ => None,
            },
            &["--instance".to_string(), "cli-inst".to_string()],
        )
        .unwrap();

        let overrides = mixed.active_overrides();
        assert_eq!(
            overrides,
            vec![
                LaunchOverrideEntry {
                    key: "instance",
                    label: "实例标识",
                    value: "cli-inst".to_string(),
                    source: LaunchOverrideSource::Cli,
                },
                LaunchOverrideEntry {
                    key: "dataDirOverride",
                    label: "实例数据根目录",
                    value: env_dir,
                    source: LaunchOverrideSource::Env,
                },
                LaunchOverrideEntry {
                    key: "backendPort",
                    label: "侧车端口",
                    value: "20010".to_string(),
                    source: LaunchOverrideSource::LaunchFile,
                },
                LaunchOverrideEntry {
                    key: "cdpPort",
                    label: "CDP 调试端口",
                    value: "20110".to_string(),
                    source: LaunchOverrideSource::LaunchFile,
                },
            ]
        );
    }

    #[test]
    fn rejects_invalid_cli_and_env_overrides() {
        assert!(resolve_from(
            LaunchConfig::default(),
            |_| None,
            &["--instance".to_string()],
        )
        .is_err());
        assert!(resolve_from(
            LaunchConfig::default(),
            |_| None,
            &["--data-dir=relative/path".to_string()],
        )
        .is_err());
        assert!(resolve_from(
            LaunchConfig::default(),
            |_| None,
            &["--backend-port".to_string(), "80".to_string()],
        )
        .is_err());
        assert!(resolve_from(
            LaunchConfig::default(),
            |k| (k == ENV_BACKEND_PORT).then(|| "abc".to_string()),
            &[],
        )
        .is_err());
    }

    static ENV_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    struct EnvVarGuard {
        key: &'static str,
        previous: Option<std::ffi::OsString>,
    }

    impl EnvVarGuard {
        fn capture(key: &'static str) -> Self {
            Self {
                key,
                previous: std::env::var_os(key),
            }
        }
    }

    impl Drop for EnvVarGuard {
        fn drop(&mut self) {
            match &self.previous {
                Some(value) => std::env::set_var(self.key, value),
                None => std::env::remove_var(self.key),
            }
        }
    }

    struct TempDirGuard(PathBuf);

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn collect_rs_files(dir: &Path, out: &mut Vec<PathBuf>) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                collect_rs_files(&path, out);
            } else if path.extension().and_then(|ext| ext.to_str()) == Some("rs") {
                out.push(path);
            }
        }
    }

    #[test]
    fn prepare_webview_data_dir_does_not_set_global_env_and_sanitize_clears_inherited_env() {
        let _lock = ENV_LOCK.lock().unwrap_or_else(|err| err.into_inner());
        let _env_guard = EnvVarGuard::capture(WEBVIEW2_USER_DATA_FOLDER_ENV);

        let temp_root = std::env::temp_dir().join(format!(
            "v5-ref-go-webview-isolation-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&temp_root);
        let _temp_guard = TempDirGuard(temp_root.clone());

        let poison = temp_root.join("poison-webview2-env");
        std::env::set_var(WEBVIEW2_USER_DATA_FOLDER_ENV, &poison);
        assert_eq!(
            std::env::var_os(WEBVIEW2_USER_DATA_FOLDER_ENV),
            Some(poison.into_os_string())
        );

        sanitize_webview_env();
        assert_eq!(std::env::var_os(WEBVIEW2_USER_DATA_FOLDER_ENV), None);

        let config = LaunchConfig::from_override_for_test(
            Some("001-test"),
            Some(&temp_root),
            None,
            None,
            LaunchOverrideSource::Cli,
        );
        let webview_dir = config.prepare_webview_data_dir().unwrap();
        assert_eq!(webview_dir, temp_root.join("webview2"));
        assert!(webview_dir.is_dir());
        assert_eq!(std::env::var_os(WEBVIEW2_USER_DATA_FOLDER_ENV), None);
    }

    #[test]
    fn production_rust_sources_never_set_webview2_user_data_folder_env() {
        let src_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut rs_files = Vec::new();
        collect_rs_files(&src_dir, &mut rs_files);
        assert!(!rs_files.is_empty(), "应至少扫描到一个 Rust 源文件");

        let mut offenders = Vec::new();
        for file in rs_files {
            let content = fs::read_to_string(&file).unwrap();
            let production_part = content.split("#[cfg(test)]").next().unwrap_or("");
            let stripped_lines: Vec<&str> = production_part
                .lines()
                .map(|line| line.split("//").next().unwrap_or(""))
                .collect();

            for (index, line) in stripped_lines.iter().enumerate() {
                if line.contains("set_var")
                    && (line.contains("WEBVIEW2_USER_DATA_FOLDER")
                        || line.contains("WEBVIEW2_USER_DATA_FOLDER_ENV"))
                {
                    offenders.push(format!("{}:{}", file.display(), index + 1));
                }
            }

            let joined = stripped_lines.join("\n");
            for statement in joined.split(';') {
                if statement.contains("set_var")
                    && (statement.contains("WEBVIEW2_USER_DATA_FOLDER")
                        || statement.contains("WEBVIEW2_USER_DATA_FOLDER_ENV"))
                {
                    let prefix = file.display().to_string();
                    if !offenders.iter().any(|item| item.starts_with(&prefix)) {
                        offenders.push(format!("{prefix} (statement)"));
                    }
                }
            }
        }

        assert!(
            offenders.is_empty(),
            "生产 Rust 源码禁止调用 set_var 写入 WEBVIEW2_USER_DATA_FOLDER: {:?}",
            offenders
        );
    }
}
