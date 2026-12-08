use std::path::Path;

use crate::error::{msg, AppResult};
use crate::i18n::tr;

const BOM: [u8; 3] = [0xEF, 0xBB, 0xBF];

pub async fn save_csv(path: String, content: String) -> AppResult<usize> {
    if !Path::new(&path).is_absolute() {
        return Err(msg(tr!(
            "The file path must be absolute",
            "Der Dateipfad muss absolut sein"
        )));
    }
    let mut bytes = BOM.to_vec();
    bytes.extend(content.as_bytes());
    std::fs::write(&path, &bytes)?;
    Ok(bytes.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_the_file_with_a_byte_order_mark() {
        let dir = std::env::temp_dir().join(format!("midas-export-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("buchungen.csv");
        let content = "Datum;Betrag\n01.05.2026;-12,50\n".to_string();
        tauri::async_runtime::block_on(save_csv(path.to_string_lossy().into(), content.clone()))
            .unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(&bytes[..3], &BOM);
        assert_eq!(&bytes[3..], content.as_bytes());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn refuses_a_relative_path() {
        let result =
            tauri::async_runtime::block_on(save_csv("buchungen.csv".into(), String::new()));
        assert!(result.is_err());
    }
}
