use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::{Deserialize, Serialize};

use super::{
    keeps_changing, read_manifest, sync, upload, Fetched, Local, Manifest, Mode, Outcome, Remote,
    State, FILE_PREFIX, MANIFEST,
};
use crate::error::{msg, AppError, AppResult};
use crate::seal::{damaged, is_sealed, Seal, SealKey};
use crate::tr;

pub(super) struct Sealed<R> {
    pub(super) remote: R,
    pub(super) key: SealKey,
    pub(super) open_folder: bool,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Envelope {
    seal: Seal,
    manifest: String,
}

pub(super) fn envelope(body: &[u8]) -> Option<Envelope> {
    serde_json::from_slice(body).ok()
}

fn other_passphrase() -> AppError {
    msg(tr!(
        "The sync folder uses another passphrase. Enter it in the sync settings.",
        "Der Sync-Ordner nutzt eine andere Passphrase. Gib sie in den Sync-Einstellungen ein."
    ))
}

fn unsealed() -> AppError {
    msg(tr!(
        "The sync folder contains unencrypted data. Set the passphrase on a device that already syncs first, or choose an empty folder.",
        "Der Sync-Ordner enthält unverschlüsselte Daten. Lege die Passphrase zuerst auf einem Gerät fest, das schon synchronisiert, oder wähle einen leeren Ordner."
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
            return self.open_manifest(found).map(Some);
        }
        if self.open_folder && !is_sealed(&found.body) {
            return Ok(Some(found));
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
    fn open_manifest(&self, found: Fetched) -> AppResult<Fetched> {
        let Some(envelope) = envelope(&found.body) else {
            let readable = serde_json::from_slice::<Manifest>(&found.body).is_ok();
            return if self.open_folder || !readable {
                Ok(found)
            } else {
                Err(unsealed())
            };
        };
        if !self.key.fits(&envelope.seal) {
            return Err(other_passphrase());
        }
        let sealed = STANDARD.decode(&envelope.manifest).map_err(|_| damaged())?;
        Ok(Fetched {
            body: self.key.open(MANIFEST, &sealed)?,
            etag: found.etag,
        })
    }

    fn drop_previous(&self) -> AppResult<()> {
        let (manifest, _) = read_manifest(self)?;
        match manifest.and_then(|m| m.previous) {
            Some(previous) => self.delete(&previous),
            None => Ok(()),
        }
    }

    fn holds_open_data(&self) -> AppResult<bool> {
        let found = self.remote.get(MANIFEST)?;
        Ok(found.is_some_and(|f| envelope(&f.body).is_none()))
    }
}

pub(super) fn sync_sealed<R: Remote>(
    local: &dyn Local,
    remote: &Sealed<R>,
    state: &mut State,
    mode: Mode,
) -> AppResult<Outcome> {
    if !remote.open_folder {
        state.sealed = true;
        return sync(local, remote, state, mode);
    }
    remote.drop_previous()?;
    let outcome = sync(local, remote, state, mode)?;
    if outcome == Outcome::Conflict {
        return Ok(outcome);
    }
    if remote.holds_open_data()? {
        let (manifest, etag) = read_manifest(remote)?;
        let manifest = manifest
            .filter(|m| m.version == state.version)
            .ok_or_else(keeps_changing)?;
        let prints = local.prints()?;
        if upload(local, remote, state, prints, Some(&manifest), etag)? == Outcome::Conflict {
            return Err(keeps_changing());
        }
    }
    remote.drop_previous()?;
    state.sealed = true;
    Ok(outcome)
}

pub(super) fn unlock(
    remote: &dyn Remote,
    current: Option<&SealKey>,
    state: &State,
    passphrase: &str,
) -> AppResult<(SealKey, bool)> {
    let Some(found) = remote.get(MANIFEST)? else {
        return Ok((SealKey::new(passphrase)?, true));
    };
    let Some(Envelope { seal, .. }) = envelope(&found.body) else {
        if state.uses_open_folder() {
            return Ok((SealKey::new(passphrase)?, false));
        }
        return Err(unsealed());
    };
    let key = SealKey::derive(passphrase, &seal.salt)?;
    if !key.fits(&seal) {
        return Err(msg(tr!(
            "This is not the passphrase of the sync folder",
            "Das ist nicht die Passphrase des Sync-Ordners"
        )));
    }
    let moved = !state.uses_open_folder() && current.is_none_or(|k| k.public().salt != seal.salt);
    Ok((key, moved))
}
