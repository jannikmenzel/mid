use crate::error::{msg, AppResult};

pub fn copy_checked(
    mut reader: impl std::io::Read,
    mut writer: impl std::io::Write,
    sha256: Option<&str>,
) -> AppResult<()> {
    use sha2::{Digest, Sha256};
    let mut hash = Sha256::new();
    let mut buf = vec![0; 64 * 1024];
    loop {
        let n = reader.read(&mut buf).map_err(|e| msg(e.to_string()))?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
        writer
            .write_all(&buf[..n])
            .map_err(|e| msg(e.to_string()))?;
    }
    writer.flush().map_err(|e| msg(e.to_string()))?;
    match sha256 {
        Some(expected) if format!("{:x}", hash.finalize()) != expected => Err(msg(crate::tr!(
            "The download is damaged. Please try again.",
            "Der Download ist beschädigt. Bitte versuch es noch mal."
        ))),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HELLO_SHA256: &str = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";

    #[test]
    fn a_download_is_checked() {
        let mut out = Vec::new();
        copy_checked(&b"hello"[..], &mut out, Some(HELLO_SHA256)).unwrap();
        assert_eq!(out, b"hello");

        let mut out = Vec::new();
        copy_checked(&b"hello"[..], &mut out, None).unwrap();
        assert_eq!(out, b"hello");
    }

    #[test]
    fn a_broken_download_is_refused() {
        let mut out = Vec::new();
        assert!(copy_checked(&b"hellO"[..], &mut out, Some(HELLO_SHA256)).is_err());
    }
}
