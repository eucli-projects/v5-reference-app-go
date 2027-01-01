use std::path::{Path, PathBuf};

const DATA_DIR_NAME: &str = "data";

/// 默认的实例根目录：始终以程序本体所在目录为锚，采用扁平自包含便携包布局。
pub(crate) fn default_instance_root() -> Result<PathBuf, String> {
    let exe_dir = current_exe_dir()?;
    Ok(instance_root_from_exe_dir(&exe_dir))
}

/// 默认的数据目录：恒为默认实例根目录下的 `data/`。
pub(crate) fn default_data_dir() -> Result<PathBuf, String> {
    let exe_dir = current_exe_dir()?;
    Ok(data_dir_from_exe_dir(&exe_dir))
}

pub(crate) fn current_exe_dir() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| format!("读取当前程序路径失败: {e}"))?;
    exe.parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| "当前程序路径没有父目录".to_string())
}

fn instance_root_from_exe_dir(exe_dir: &Path) -> PathBuf {
    exe_dir.to_path_buf()
}

fn data_dir_from_exe_dir(exe_dir: &Path) -> PathBuf {
    instance_root_from_exe_dir(exe_dir).join(DATA_DIR_NAME)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn instance_root_stays_in_exe_dir_even_when_named_package() {
        assert_eq!(
            instance_root_from_exe_dir(Path::new("app/package")),
            PathBuf::from("app/package")
        );
        assert_eq!(
            instance_root_from_exe_dir(Path::new("workspace/package/nested")),
            PathBuf::from("workspace/package/nested")
        );
        assert_eq!(
            instance_root_from_exe_dir(Path::new("dist-app/v5-windows")),
            PathBuf::from("dist-app/v5-windows")
        );
    }

    #[test]
    fn data_dir_stays_under_exe_dir_even_when_named_package() {
        assert_eq!(
            data_dir_from_exe_dir(Path::new("app/package")),
            PathBuf::from("app/package/data")
        );
        assert_eq!(
            data_dir_from_exe_dir(Path::new("dist-app/v5-windows")),
            PathBuf::from("dist-app/v5-windows/data")
        );
    }

    #[test]
    fn default_paths_follow_current_exe_dir() {
        let exe_dir = current_exe_dir().unwrap();
        assert_eq!(default_instance_root().unwrap(), exe_dir);
        assert_eq!(default_data_dir().unwrap(), exe_dir.join(DATA_DIR_NAME));
    }
}
