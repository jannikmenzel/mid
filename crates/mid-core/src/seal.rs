use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, OsRng, Payload};
use chacha20poly1305::{AeadCore, XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};

use crate::error::{msg, AppError, AppResult};
use crate::tr;

const MAGIC: &[u8] = b"MIDSEAL1";
const NONCE: usize = 24;
const CHECK: &str = "check";
const MIN_PASSPHRASE: usize = 10;
const MEMORY_KIB: u32 = 64 * 1024;
const PASSES: u32 = 3;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Seal {
    pub salt: String,
    pub check: String,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct SealKey {
    seal: Seal,
    key: String,
}

impl std::fmt::Debug for SealKey {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("SealKey")
    }
}

pub fn is_sealed(body: &[u8]) -> bool {
    body.starts_with(MAGIC)
}

pub fn damaged() -> AppError {
    msg(tr!(
        "The synced data was changed or is damaged and was not used",
        "Die synchronisierten Daten wurden verändert oder sind beschädigt und wurden nicht übernommen"
    ))
}

fn failed(e: impl std::fmt::Display) -> AppError {
    msg(e.to_string())
}

fn encrypt(key: &[u8; 32], name: &str, body: &[u8]) -> AppResult<Vec<u8>> {
    let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
    let payload = Payload {
        msg: body,
        aad: name.as_bytes(),
    };
    let sealed = XChaCha20Poly1305::new(key.into())
        .encrypt(&nonce, payload)
        .map_err(failed)?;
    Ok([MAGIC, nonce.as_slice(), sealed.as_slice()].concat())
}

fn decrypt(key: &[u8; 32], name: &str, sealed: &[u8]) -> AppResult<Vec<u8>> {
    let rest = sealed.strip_prefix(MAGIC).ok_or_else(damaged)?;
    if rest.len() < NONCE {
        return Err(damaged());
    }
    let (nonce, body) = rest.split_at(NONCE);
    let payload = Payload {
        msg: body,
        aad: name.as_bytes(),
    };
    XChaCha20Poly1305::new(key.into())
        .decrypt(XNonce::from_slice(nonce), payload)
        .map_err(|_| damaged())
}

impl SealKey {
    pub fn new(passphrase: &str) -> AppResult<Self> {
        if passphrase.trim().chars().count() < MIN_PASSPHRASE {
            return Err(msg(tr!(
                "The passphrase needs at least {MIN_PASSPHRASE} characters",
                "Die Passphrase braucht mindestens {MIN_PASSPHRASE} Zeichen"
            )));
        }
        let salt = XChaCha20Poly1305::generate_nonce(&mut OsRng);
        Self::derive(passphrase, &STANDARD.encode(salt))
    }

    pub fn derive(passphrase: &str, salt: &str) -> AppResult<Self> {
        let raw = STANDARD
            .decode(salt)
            .ok()
            .filter(|raw| (16..=64).contains(&raw.len()))
            .ok_or_else(damaged)?;
        let params = Params::new(MEMORY_KIB, PASSES, 1, Some(32)).map_err(failed)?;
        let mut key = [0u8; 32];
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
            .hash_password_into(passphrase.trim().as_bytes(), &raw, &mut key)
            .map_err(failed)?;
        Ok(Self {
            seal: Seal {
                salt: salt.into(),
                check: STANDARD.encode(encrypt(&key, CHECK, &[])?),
            },
            key: STANDARD.encode(key),
        })
    }

    fn bytes(&self) -> AppResult<[u8; 32]> {
        STANDARD
            .decode(&self.key)
            .ok()
            .and_then(|raw| raw.try_into().ok())
            .ok_or_else(damaged)
    }

    pub fn public(&self) -> Seal {
        self.seal.clone()
    }

    pub fn fits(&self, seal: &Seal) -> bool {
        let opens = || {
            let check = STANDARD.decode(&seal.check).ok()?;
            decrypt(&self.bytes().ok()?, CHECK, &check).ok()
        };
        self.seal.salt == seal.salt && opens().is_some()
    }

    pub fn seal(&self, name: &str, body: &[u8]) -> AppResult<Vec<u8>> {
        encrypt(&self.bytes()?, name, body)
    }

    pub fn open(&self, name: &str, sealed: &[u8]) -> AppResult<Vec<u8>> {
        decrypt(&self.bytes()?, name, sealed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PASSPHRASE: &str = "three green pears";

    #[test]
    fn only_the_same_passphrase_opens_the_data() {
        let key = SealKey::new(PASSPHRASE).unwrap();
        let sealed = key.seal("a", b"notes").unwrap();
        assert!(!sealed.windows(5).any(|w| w == b"notes"));
        let salt = key.public().salt;
        let same = SealKey::derive(&format!(" {PASSPHRASE} "), &salt).unwrap();
        assert!(same.fits(&key.public()));
        assert_eq!(same.open("a", &sealed).unwrap(), b"notes");
        let other = SealKey::derive("three green apples", &salt).unwrap();
        assert!(!other.fits(&key.public()));
        assert!(other.open("a", &sealed).is_err());
    }

    #[test]
    fn altered_moved_and_cut_data_is_rejected() {
        let key = SealKey::new(PASSPHRASE).unwrap();
        let sealed = key.seal("a", b"notes").unwrap();
        assert!(key.open("b", &sealed).is_err());
        for at in 0..sealed.len() {
            let mut altered = sealed.clone();
            altered[at] ^= 1;
            assert!(key.open("a", &altered).is_err(), "{at}");
            assert!(key.open("a", &sealed[..at]).is_err(), "{at}");
        }
        assert!(key.open("a", b"notes").is_err());
        assert_ne!(sealed, key.seal("a", b"notes").unwrap());
    }

    #[test]
    fn short_passphrases_and_odd_salts_are_refused() {
        assert!(SealKey::new("  short    ").is_err());
        assert!(SealKey::derive(PASSPHRASE, "").is_err());
        assert!(SealKey::derive(PASSPHRASE, "%%%").is_err());
    }

    #[test]
    fn the_key_never_shows_up_in_debug_output() {
        let key = SealKey::new(PASSPHRASE).unwrap();
        assert_eq!(format!("{key:?}"), "SealKey");
    }
}
