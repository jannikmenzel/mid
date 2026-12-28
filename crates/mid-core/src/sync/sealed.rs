use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::{Deserialize, Serialize};

use super::{unreadable, Fetched, Manifest, Remote, FILE_PREFIX, MANIFEST};
use crate::error::{msg, AppError, AppResult};
use crate::seal::{damaged, Seal, SealKey};
use crate::tr;

pub(super) struct Sealed<R> {
    pub(super) remote: R,
    pub(super) key: SealKey,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Envelope {
    seal: Seal,
    manifest: String,
}

fn envelope(body: &[u8]) -> AppResult<Option<Envelope>> {
    if serde_json::from_slice::<Manifest>(body).is_ok() {
        return Ok(None);
    }
    serde_json::from_slice(body)
        .map(Some)
        .map_err(|_| unreadable())
}

fn other_passphrase() -> AppError {
    msg(tr!(
        "The sync folder uses another passphrase. Enter it in the sync settings.",
        "Der Sync-Ordner nutzt eine andere Passphrase. Gib sie in den Sync-Einstellungen ein."
    ))
}

impl<R: Remote> Remote for Sealed<R> {
    fn prepare(&self) {
        self.remote.prepare();
    }

    fn get(&self, name: &str) -> AppResult<Option<Fetched>> {
        let Some(found) = self.remote.get(name)? else {
            return Ok(None);
        };
        if name == MANIFEST {
            return self.open_manifest(found);
        }
        if name.starts_with(FILE_PREFIX) {
            return Ok(self.key.open(name, &found.body).ok().map(|body| Fetched {
                body,
                etag: found.etag,
            }));
        }
        Ok(Some(Fetched {
            body: self.key.open(name, &found.body)?,
            etag: found.etag,
        }))
    }

    fn put(&self, name: &str, body: &[u8], if_match: Option<&str>) -> AppResult<bool> {
        let sealed = self.key.seal(name, body)?;
        if name != MANIFEST {
            return self.remote.put(name, &sealed, if_match);
        }
        let envelope = Envelope {
            seal: self.key.public(),
            manifest: STANDARD.encode(sealed),
        };
        self.remote
            .put(name, &serde_json::to_vec(&envelope)?, if_match)
    }

    fn delete(&self, name: &str) -> AppResult<()> {
        self.remote.delete(name)
    }
}

impl<R: Remote> Sealed<R> {
    fn open_manifest(&self, found: Fetched) -> AppResult<Option<Fetched>> {
        let Some(envelope) = envelope(&found.body)? else {
            return Ok(None);
        };
        if !self.key.fits(&envelope.seal) {
            return Err(other_passphrase());
        }
        let sealed = STANDARD.decode(&envelope.manifest).map_err(|_| damaged())?;
        Ok(Some(Fetched {
            body: self.key.open(MANIFEST, &sealed)?,
            etag: found.etag,
        }))
    }
}

pub(super) fn unlock(
    remote: &dyn Remote,
    current: Option<&SealKey>,
    passphrase: &str,
) -> AppResult<(SealKey, bool)> {
    let found = remote.get(MANIFEST)?;
    let Some(Envelope { seal, .. }) = found.map(|f| envelope(&f.body)).transpose()?.flatten()
    else {
        return Ok((SealKey::new(passphrase)?, true));
    };
    let key = SealKey::derive(passphrase, &seal.salt)?;
    if !key.fits(&seal) {
        return Err(msg(tr!(
            "This is not the passphrase of the sync folder",
            "Das ist nicht die Passphrase des Sync-Ordners"
        )));
    }
    let moved = current.is_none_or(|k| k.public().salt != seal.salt);
    Ok((key, moved))
}
