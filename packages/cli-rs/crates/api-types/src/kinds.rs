//! Sets of event types, matched by [`EventKind`] rather than by name.

use crate::types::{EventKind, V2Event};

/// Words of the bit set: one bit per kind.
const WORDS: usize = EventKind::COUNT.div_ceil(128);

/// A set of [`V2Event`] types: a bit per kind, and the names asked for of the kinds whose events differ in their
/// `type` ([`EventKind::named`]: the `rpc.*` members and the types this client does not know).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct EventKinds {
    bits: [u128; WORDS],
    names: Vec<String>,
}

impl EventKinds {
    /// The types `tags` name as on the wire (`session.deleted`).
    pub fn named<S: AsRef<str>>(tags: impl IntoIterator<Item = S>) -> Self {
        let mut kinds = Self::default();
        for tag in tags {
            let kind = EventKind::from_tag(tag.as_ref());
            kinds.set(kind as usize);
            if kind.named() {
                kinds.names.push(tag.as_ref().to_owned());
            }
        }
        kinds
    }

    /// Whether `event` is of a type in the set.
    pub fn contains(&self, event: &V2Event) -> bool {
        let kind = event.kind();
        self.has(kind as usize) && (!kind.named() || self.names.iter().any(|name| name == event.tag()))
    }

    /// The indices of the kinds in the set, as `kind as usize`.
    pub fn indices(&self) -> impl Iterator<Item = usize> + '_ {
        (0..EventKind::COUNT).filter(|index| self.has(*index))
    }

    /// The names asked for of the [`EventKind::named`] kinds.
    pub fn names(&self) -> &[String] {
        &self.names
    }

    fn set(&mut self, index: usize) {
        self.bits[index / 128] |= 1 << (index % 128);
    }

    fn has(&self, index: usize) -> bool {
        self.bits[index / 128] >> (index % 128) & 1 == 1
    }
}

impl<const N: usize> From<[EventKind; N]> for EventKinds {
    fn from(kinds: [EventKind; N]) -> Self {
        let mut set = Self::default();
        kinds.iter().for_each(|kind| set.set(*kind as usize));
        set
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinds_past_the_first_word_are_kept_apart() {
        let last = EventKind::Unknown as usize;
        assert!(last >= 128, "this test needs a kind past bit 127");
        let kinds = EventKinds::from([EventKind::Unknown, EventKind::LocationShutdown]);
        assert_eq!(kinds.indices().collect::<Vec<_>>(), vec![EventKind::LocationShutdown as usize, last]);
        assert!(!EventKinds::from([EventKind::ServerConnected]).indices().any(|index| index == last));
    }
}
