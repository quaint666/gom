//! Keys on their way from one of a person's devices to another: HPKE (RFC 9180) with X25519, HKDF-SHA-256 and AES-256-GCM, the
//! web's `link/seal.ts`. Android has X25519 itself only from API 33.

use crate::handover::{config, hpke_seal, open};
use crate::{Result, invalid};
use openmls_rust_crypto::RustCrypto;
use openmls_traits::crypto::OpenMlsCrypto;

/// A one-time pair for one linking request.
#[derive(uniffi::Record)]
pub struct LinkPair {
    pub public_key: Vec<u8>,
    pub secret_key: Vec<u8>,
}

/// The pair of `seed`, 32 random bytes of the app's (RFC 9180, DeriveKeyPair).
#[uniffi::export]
pub fn link_pair(seed: Vec<u8>) -> Result<LinkPair> {
    let pair = RustCrypto::default().derive_hpke_keypair(config(), &seed).map_err(invalid)?;
    Ok(LinkPair {
        public_key: pair.public.clone(),
        secret_key: pair.private.to_vec(),
    })
}

/// `plain` sealed to `public_key`, bound to `info`.
#[uniffi::export]
pub fn link_seal(public_key: Vec<u8>, info: Vec<u8>, plain: Vec<u8>) -> Result<Vec<u8>> {
    hpke_seal(public_key, info, plain)
}

/// None when it was not sealed to this key with this `info`, or was altered.
#[uniffi::export]
pub fn link_open(secret_key: Vec<u8>, info: Vec<u8>, sealed: Vec<u8>) -> Option<Vec<u8>> {
    open(&secret_key, &info, &sealed).ok()
}
