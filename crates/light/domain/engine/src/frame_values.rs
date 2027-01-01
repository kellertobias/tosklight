//! One frame's values, as everything outside the engine sees them.
//!
//! The render resolves into slots. Persistence, the HTTP and WebSocket boundary, OSC, and the
//! operator all speak in names, so a map has to exist somewhere — but it does not have to exist
//! every frame. Most frames are never asked for one: the output scheduler point-queries a handful
//! of values, and the visualization publisher only stores a handle that a client may or may not
//! ever read.
//!
//! So the map is built on the first ask and never rebuilt, and a caller who wants one value asks
//! for one value and no map is built at all.

use std::ops::Deref;
use std::sync::{Arc, OnceLock};

use chrono::{DateTime, Utc};
use light_core::{AttributeKey, AttributeValue, FixtureId};

use crate::contribution::ResolvedFrame;
use crate::{ResolvedChangedAt, ResolvedValues};

struct FrameShared {
    /// The dense frame, when it holds everything the show resolved. Absent when something the
    /// compiled patch could not number overflowed, or when the values were handed in from outside
    /// rather than resolved here.
    frame: Option<ResolvedFrame>,
    /// Everything, when there is no frame to read.
    fallback_values: ResolvedValues,
    fallback_changed_at: ResolvedChangedAt,
    values: OnceLock<ResolvedValues>,
    raw_values: OnceLock<ResolvedValues>,
    changed_at: OnceLock<ResolvedChangedAt>,
}

/// A frame's values by name, materialised only if someone asks for all of them.
///
/// Cheap to clone: a clone shares the frame and whatever map has already been built, so handing
/// this to a consumer costs a reference count rather than a copy of the show.
#[derive(Clone)]
pub struct FrameValues {
    shared: Arc<FrameShared>,
}

impl FrameValues {
    pub(crate) fn from_frame(frame: ResolvedFrame) -> Self {
        Self {
            shared: Arc::new(FrameShared {
                frame: Some(frame),
                fallback_values: ResolvedValues::default(),
                fallback_changed_at: ResolvedChangedAt::default(),
                values: OnceLock::new(),
                raw_values: OnceLock::new(),
                changed_at: OnceLock::new(),
            }),
        }
    }

    /// Values that were not resolved into a frame, or could not all be held by one.
    pub fn from_maps(values: ResolvedValues, changed_at: ResolvedChangedAt) -> Self {
        Self {
            shared: Arc::new(FrameShared {
                frame: None,
                fallback_values: values,
                fallback_changed_at: changed_at,
                values: OnceLock::new(),
                raw_values: OnceLock::new(),
                changed_at: OnceLock::new(),
            }),
        }
    }

    /// An empty frame, for a boundary that has to name one before a render has happened.
    pub fn empty() -> Self {
        Self::from_maps(ResolvedValues::default(), ResolvedChangedAt::default())
    }

    /// The dense frame behind these values, when there is one.
    pub(crate) fn frame(&self) -> Option<&ResolvedFrame> {
        self.shared.frame.as_ref()
    }

    /// The parameter before a Dynamic displaced it. Never substitutes the moving sample.
    pub fn edit_base(
        &self,
        fixture: FixtureId,
        owner: light_core::programming::ProgrammingOwner,
    ) -> Option<&AttributeValue> {
        self.frame()?.edit_bases.get(&(fixture, owner))
    }

    /// The common solved Current pose used to compose a Dynamic about a Target.
    pub fn position_center(
        &self,
        fixture: FixtureId,
    ) -> Option<light_core::programming::JointAngles> {
        self.frame()?.position_centers.get(&fixture).copied()
    }

    /// Available only on an explicitly traced observer frame. Equal payloads do not imply the
    /// same source; overrides and Freeze deliberately clear their underlying source identity.
    pub fn contribution_origin(
        &self,
        fixture: FixtureId,
        attribute: &AttributeKey,
    ) -> Option<&crate::ContributionOrigin> {
        self.frame()?.origin(fixture, attribute)
    }

    /// Exact producer-supplied authorship and dependency trace for a winning composed sample.
    /// Available only on an observer frame. Equal values do not imply equal ownership.
    pub fn contribution_family_evidence(
        &self,
        fixture: FixtureId,
        attribute: &AttributeKey,
    ) -> Option<&Arc<crate::ContributionFamilyEvidence>> {
        self.frame()?.family_evidence(fixture, attribute)
    }

    /// One value by name, without building a map to find it.
    ///
    /// This is the call for anything on the frame path. Reaching for [`Self::values`] to look up a
    /// single attribute materialises the whole show to answer one question.
    pub fn value(
        &self,
        fixture_id: FixtureId,
        attribute: &AttributeKey,
    ) -> Option<&AttributeValue> {
        match &self.shared.frame {
            Some(frame) => match frame.slots().slot(fixture_id, attribute) {
                Some(slot) => frame.value(slot),
                // A name the compiled patch never numbered still answers, from the short list of
                // this fixture's unnumbered values rather than from the whole show.
                None => frame
                    .overflow(fixture_id)
                    .iter()
                    .find(|(candidate, _)| candidate == attribute)
                    .map(|(_, winner)| &winner.value),
            },
            None => self
                .shared
                .fallback_values
                .get(&(fixture_id, attribute.clone())),
        }
    }

    /// One programmed parameter by name, BEFORE the output-parameter masters: what a source (or a
    /// Freeze) holds, not what the masters made of it. A level only the masters' default fill
    /// holds reads as absent. Values handed in by name are returned as they are.
    ///
    /// This is the read for anything that feeds a value back into a resolution (a Dynamic's
    /// Current) or shows the programmed parameter (the Fixture Sheet): the resolution is finalized
    /// once later, so reading a finalized level would master it twice.
    pub fn raw_value(
        &self,
        fixture_id: FixtureId,
        attribute: &AttributeKey,
    ) -> Option<&AttributeValue> {
        match &self.shared.frame {
            Some(frame) => frame.raw_value(fixture_id, attribute),
            None => self
                .shared
                .fallback_values
                .get(&(fixture_id, attribute.clone())),
        }
    }

    /// Every programmed parameter by name, before the masters (see [`Self::raw_value`]). Built
    /// once, on the first ask.
    pub fn raw_values(&self) -> &ResolvedValues {
        let Some(frame) = self.shared.frame.as_ref() else {
            return &self.shared.fallback_values;
        };
        self.shared.raw_values.get_or_init(|| {
            let mut values =
                ResolvedValues::with_capacity_and_hasher(frame.occupied_len(), Default::default());
            for (slot, winner) in frame.occupied() {
                if let Some(value) = winner.raw_value() {
                    let (fixture_id, attribute) = frame.slots().pair(slot);
                    values.insert((fixture_id, attribute.clone()), value.clone());
                }
            }
            for (fixture_id, attribute, winner) in frame.overflowed() {
                if let Some(value) = winner.raw_value() {
                    values.insert((fixture_id, attribute.clone()), value.clone());
                }
            }
            values
        })
    }

    /// When one value last changed, without building a map to find out.
    pub fn changed_at(
        &self,
        fixture_id: FixtureId,
        attribute: &AttributeKey,
    ) -> Option<DateTime<Utc>> {
        match &self.shared.frame {
            Some(frame) => match frame.slots().slot(fixture_id, attribute) {
                Some(slot) => frame.changed_at(slot),
                None => frame
                    .overflow(fixture_id)
                    .iter()
                    .find(|(candidate, _)| candidate == attribute)
                    .and_then(|(_, winner)| winner.output_changed_at()),
            },
            None => self
                .shared
                .fallback_changed_at
                .get(&(fixture_id, attribute.clone()))
                .copied(),
        }
    }

    /// Every value in the frame, by name. Built once, on the first ask.
    pub fn values(&self) -> &ResolvedValues {
        let Some(frame) = self.shared.frame.as_ref() else {
            return &self.shared.fallback_values;
        };
        self.shared.values.get_or_init(|| {
            let mut values =
                ResolvedValues::with_capacity_and_hasher(frame.occupied_len(), Default::default());
            for (slot, winner) in frame.occupied() {
                let (fixture_id, attribute) = frame.slots().pair(slot);
                values.insert((fixture_id, attribute.clone()), winner.value.clone());
            }
            for (fixture_id, attribute, winner) in frame.overflowed() {
                values.insert((fixture_id, attribute.clone()), winner.value.clone());
            }
            values
        })
    }

    /// Every winning timestamp in the frame, by name. Built once, on the first ask.
    pub fn changed_at_map(&self) -> &ResolvedChangedAt {
        let Some(frame) = self.shared.frame.as_ref() else {
            return &self.shared.fallback_changed_at;
        };
        self.shared.changed_at.get_or_init(|| {
            let mut changed_at = ResolvedChangedAt::with_capacity_and_hasher(
                frame.occupied_len(),
                Default::default(),
            );
            for (slot, winner) in frame.occupied() {
                let (fixture_id, attribute) = frame.slots().pair(slot);
                if let Some(at) = winner.output_changed_at() {
                    changed_at.insert((fixture_id, attribute.clone()), at);
                }
            }
            for (fixture_id, attribute, winner) in frame.overflowed() {
                if let Some(at) = winner.output_changed_at() {
                    changed_at.insert((fixture_id, attribute.clone()), at);
                }
            }
            changed_at
        })
    }

    /// How many values the frame holds, without building a map to count them.
    pub fn len(&self) -> usize {
        match &self.shared.frame {
            Some(frame) => frame.occupied_len(),
            None => self.shared.fallback_values.len(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Whether anything has asked for the whole frame by name yet.
    ///
    /// The output path must not: it point-queries what it needs, and building the map would put a
    /// pass over the show back into every frame. Tests assert this so that cannot come back
    /// quietly.
    /// Whether anything this frame resolved could not be numbered by the compiled patch.
    ///
    /// Always false for a show whose sources only name attributes their fixtures declare. A true
    /// here says something reached the desk under a name the patch does not know.
    pub fn has_unnumbered_values(&self) -> bool {
        self.shared
            .frame
            .as_ref()
            .is_some_and(crate::contribution::ResolvedFrame::has_overflow)
    }

    pub fn materialised_by_name(&self) -> bool {
        self.shared.values.get().is_some()
            || self.shared.raw_values.get().is_some()
            || self.shared.changed_at.get().is_some()
    }

    /// Whether these values are backed by the dense frame rather than a map.
    pub fn is_dense(&self) -> bool {
        self.shared.frame.is_some()
    }
}

/// Reading a `FrameValues` as the map it stands for. Convenient, and expensive the first time: this
/// is what builds the map. Prefer [`FrameValues::value`] when one value is the question.
impl Deref for FrameValues {
    type Target = ResolvedValues;

    fn deref(&self) -> &Self::Target {
        self.values()
    }
}

impl std::fmt::Debug for FrameValues {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("FrameValues")
            .field("len", &self.len())
            .field("dense", &self.shared.frame.is_some())
            .finish()
    }
}
