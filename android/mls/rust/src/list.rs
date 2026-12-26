//! A group's member list, the group context extension that says who the group's keys are for, under which account key each, and
//! from which key number each may read (docs/encryption.md §4; the web's `list.ts`). The bytes are the same in every client
//! (tests/vectors/group-keys.json): 0x01, base (u32), count (u16), then for each person by ascending id: id (16 bytes), key
//! length (0 or 32), key, first number (u32).

use crate::{MlsError, Result};

/// Private use. In every device's capabilities and in a group's `required_capabilities`.
pub(crate) const LIST: u16 = 0xF0A0;
const VERSION: u8 = 1;
const KEY: usize = 32;

#[derive(uniffi::Record, Clone, Debug, PartialEq)]
pub struct Listed {
    pub user_id: String,
    /// None for a person who has set none up yet.
    pub account_key: Option<Vec<u8>>,
    /// The first key number they may read.
    pub first: u32,
}

#[derive(uniffi::Record, Clone, Debug, PartialEq)]
pub struct MemberList {
    /// What the epoch counts on from: 0 until the keys are started again.
    pub base: u32,
    pub people: Vec<Listed>,
}

impl MemberList {
    pub(crate) fn of(&self, user_id: &str) -> Option<&Listed> {
        self.people.iter().find(|p| p.user_id == user_id)
    }
}

/// An id's 16 bytes, when it is written as Gom writes one: lowercase, with hyphens.
fn id_bytes(id: &str) -> Option<[u8; 16]> {
    let mut out = [0; 16];
    let mut digits = 0;
    for (at, c) in id.bytes().enumerate() {
        if matches!(at, 8 | 13 | 18 | 23) {
            if c != b'-' {
                return None;
            }
            continue;
        }
        let digit = match c {
            b'0'..=b'9' => c - b'0',
            b'a'..=b'f' => c - b'a' + 10,
            _ => return None,
        };
        *out.get_mut(digits / 2)? |= digit << (4 * (1 - digits % 2));
        digits += 1;
    }
    (id.len() == 36 && digits == 32).then_some(out)
}

fn id_text(bytes: &[u8]) -> String {
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..])
}

#[uniffi::export]
pub fn encode_list(list: MemberList) -> Result<Vec<u8>> {
    let bad = || MlsError::Invalid {
        why: "not a member list".into(),
    };
    let mut people: Vec<&Listed> = list.people.iter().collect();
    people.sort_by(|a, b| a.user_id.cmp(&b.user_id));
    if people.windows(2).any(|pair| pair[0].user_id == pair[1].user_id) {
        return Err(bad());
    }
    let mut out = vec![VERSION];
    out.extend_from_slice(&list.base.to_be_bytes());
    out.extend_from_slice(&u16::try_from(people.len()).map_err(|_| bad())?.to_be_bytes());
    for person in people {
        out.extend_from_slice(&id_bytes(&person.user_id).ok_or_else(bad)?);
        let key = person.account_key.as_deref().unwrap_or_default();
        if person.account_key.is_some() && key.len() != KEY {
            return Err(bad());
        }
        out.push(key.len() as u8);
        out.extend_from_slice(key);
        out.extend_from_slice(&person.first.to_be_bytes());
    }
    Ok(out)
}

fn take<'a>(rest: &mut &'a [u8], n: usize) -> Option<&'a [u8]> {
    let (part, after) = rest.split_at_checked(n)?;
    *rest = after;
    Some(part)
}

fn u32_of(rest: &mut &[u8]) -> Option<u32> {
    Some(u32::from_be_bytes(take(rest, 4)?.try_into().ok()?))
}

fn read(mut rest: &[u8]) -> Option<MemberList> {
    let rest = &mut rest;
    if take(rest, 1)? != [VERSION] {
        return None;
    }
    let base = u32_of(rest)?;
    let count = u16::from_be_bytes(take(rest, 2)?.try_into().ok()?);
    let mut people: Vec<Listed> = Vec::new();
    for _ in 0..count {
        let user_id = id_text(take(rest, 16)?);
        if people.last().is_some_and(|last| last.user_id >= user_id) {
            return None;
        }
        let length = usize::from(take(rest, 1)?[0]);
        if length != 0 && length != KEY {
            return None;
        }
        let key = take(rest, length)?;
        people.push(Listed {
            user_id,
            account_key: (length == KEY).then(|| key.to_vec()),
            first: u32_of(rest)?,
        });
    }
    rest.is_empty().then_some(MemberList { base, people })
}

/// Strict: anything but exactly what `encode_list` writes is refused.
#[uniffi::export]
pub fn decode_list(bytes: Vec<u8>) -> Result<MemberList> {
    read(&bytes).ok_or(MlsError::Refused)
}
