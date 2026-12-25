//! What OpenMLS keeps, as one value the app stores. It holds private keys: the app seals it before it reaches the disk.

use crate::{MlsError, Result, invalid};
use openmls::prelude::{GroupId, MlsGroup};
use openmls_memory_storage::MemoryStorage;
use openmls_rust_crypto::RustCrypto;
use openmls_traits::OpenMlsProvider;

/// The first byte of saved bytes; a later layout gets another, and this one stays readable (E2E-7).
const LAYOUT: u8 = 1;

#[derive(Default)]
pub(crate) struct Provider {
    crypto: RustCrypto,
    storage: MemoryStorage,
}

impl OpenMlsProvider for Provider {
    type CryptoProvider = RustCrypto;
    type RandProvider = RustCrypto;
    type StorageProvider = MemoryStorage;

    fn storage(&self) -> &MemoryStorage {
        &self.storage
    }

    fn crypto(&self) -> &RustCrypto {
        &self.crypto
    }

    fn rand(&self) -> &RustCrypto {
        &self.crypto
    }
}

fn put(out: &mut Vec<u8>, part: &[u8]) {
    out.extend_from_slice(&(part.len() as u32).to_be_bytes());
    out.extend_from_slice(part);
}

fn take<'a>(rest: &mut &'a [u8]) -> Result<&'a [u8]> {
    let damaged = || MlsError::Invalid {
        why: "the saved keys cannot be read".into(),
    };
    let (length, after) = rest.split_first_chunk::<4>().ok_or_else(damaged)?;
    let (part, after) = after.split_at_checked(u32::from_be_bytes(*length) as usize).ok_or_else(damaged)?;
    *rest = after;
    Ok(part)
}

impl Provider {
    /// The layout, the group's id (empty for a key package's secret), then every key and value.
    pub(crate) fn save(&self, group: Option<&MlsGroup>) -> Result<Vec<u8>> {
        let mut out = vec![LAYOUT];
        put(&mut out, group.map_or(&[][..], |g| g.group_id().as_slice()));
        for (key, value) in self.storage.values.read().map_err(invalid)?.iter() {
            put(&mut out, key);
            put(&mut out, value);
        }
        Ok(out)
    }

    pub(crate) fn load(saved: &[u8]) -> Result<(Provider, &[u8])> {
        let Some((&LAYOUT, mut rest)) = saved.split_first() else {
            return Err(invalid("saved in a layout this version does not know"));
        };
        let id = take(&mut rest)?;
        let provider = Provider::default();
        {
            let mut values = provider.storage.values.write().map_err(invalid)?;
            while !rest.is_empty() {
                let key = take(&mut rest)?.to_vec();
                values.insert(key, take(&mut rest)?.to_vec());
            }
        }
        Ok((provider, id))
    }
}

pub(crate) fn open(saved: &[u8]) -> Result<(Provider, MlsGroup)> {
    let (provider, id) = Provider::load(saved)?;
    let group = MlsGroup::load(provider.storage(), &GroupId::from_slice(id)).map_err(invalid)?;
    Ok((provider, group.ok_or_else(|| invalid("no group is saved here"))?))
}
