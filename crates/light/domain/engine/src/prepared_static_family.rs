//! One static resolution followed by complete-family composition. The immutable baseline and
//! candidate continuity belong to the same capture; projection never re-enters LTP arbitration.

use std::sync::Arc;

use chrono::{DateTime, Utc};
use light_core::{AttributeKey, AttributeValue, FixtureId, programming::*};

use crate::{
    ContributionBatch, ContributionFamilyEvidence, ContributionOrigin, Engine, EngineError,
    OutputContinuityState, PreparedOutputFrame, RenderResult,
};

/// Source metadata is independent of the family value. Mixed provenance
/// which the adapter retains separately must use an explicit unknown replacement here.
#[derive(Clone, Debug)]
pub enum FamilyProjectionEvidence {
    PreserveBaseline,
    Replace {
        origin: Option<Arc<ContributionOrigin>>,
        family_evidence: Option<Arc<ContributionFamilyEvidence>>,
    },
}

#[derive(Clone, Debug)]
pub struct FamilyProjectionMetadata {
    /// The producer's actual output change time, if known. None reports an unknown timestamp;
    /// it does not borrow the static source's edit time or manufacture an arbitration vote.
    pub changed_at: Option<DateTime<Utc>>,
    pub evidence: FamilyProjectionEvidence,
}

impl FamilyProjectionMetadata {
    pub(crate) fn apply(self, winner: &mut crate::SlotWinner, value: AttributeValue) {
        winner.value = value;
        winner.pre_master = None;
        winner.projected_changed_at = Some(self.changed_at);
        if let FamilyProjectionEvidence::Replace {
            origin,
            family_evidence,
        } = self.evidence
        {
            winner.origin = origin;
            winner.family_evidence = family_evidence;
        }
    }
}

/// Resolved pre-Freeze static values and speculative continuity from one exact capture.
///
/// Attribute queries always read the immutable static baseline, including after `project_family`.
/// Queued writes become visible only when this token is consumed for rendering or preview.
/// Dropping the token commits nothing. No named frame map is constructed by this API.
pub struct PreparedStaticFamilyFrame {
    pub(crate) capture_identity: Arc<()>,
    pub(crate) preload: Option<crate::preload_frame::PreloadTokenIdentity>,
    pub(crate) resolved: crate::ResolvedAttributes,
    pub(crate) continuity: OutputContinuityState,
    pub(crate) geometry: Option<crate::PreparedFrameGeometry>,
    pub(crate) position_native: crate::native_position_projection::NativePositionProjection,
    pub(crate) projections: rustc_hash::FxHashMap<
        (FixtureId, ProgrammingOwner),
        (AttributeValue, FamilyProjectionMetadata),
    >,
    /// TL-553: native raw values already captured from this token's immutable resolution, by
    /// physical root and Position instance. Every head of a multi-head root reads the same root
    /// vector; capturing it once per frame instead of once per head yields identical values.
    pub(crate) native_raw: crate::native_raw::NativeRawCache,
}

/// Typed family values present in this exact resolved static frame.
/// False proves absence; true may include targets outside the captured fixture list.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct StaticFamilyPresence {
    pub position: bool,
    pub color: bool,
    pub zoom: bool,
    pub focus: bool,
}

#[cfg(test)]
mod presence_tests;

/// One resolved static winner, answering the same queries as [`PreparedStaticFamilyFrame`].
#[derive(Clone, Copy)]
pub struct StaticWinner<'a>(&'a crate::SlotWinner);

impl<'a> StaticWinner<'a> {
    pub fn value(self) -> &'a AttributeValue {
        &self.0.value
    }

    pub fn changed_at(self) -> Option<DateTime<Utc>> {
        self.0.output_changed_at()
    }

    pub fn contribution_origin(self) -> Option<&'a ContributionOrigin> {
        self.0.origin.as_deref()
    }

    pub fn contribution_family_evidence(self) -> Option<&'a Arc<ContributionFamilyEvidence>> {
        self.0.family_evidence.as_ref()
    }

    /// The live Position crossing behind this held static value (TL-544 G1). Runtime only.
    pub fn pending_transition(self) -> Option<&'a Arc<PendingFamilyTransition>> {
        self.0.pending_transition.as_ref()
    }
}

/// One attribute's static values, read by number. See
/// [`PreparedStaticFamilyFrame::attribute_values`].
#[derive(Clone, Copy)]
pub struct StaticAttributeValues<'a> {
    frame: Option<&'a crate::contribution::ResolvedFrame>,
    id: Option<light_core::AttributeId>,
    attribute: &'a AttributeKey,
}

impl<'a> StaticAttributeValues<'a> {
    /// Exactly `PreparedStaticFamilyFrame::value(target, attribute)`.
    pub fn value(&self, target: FixtureId) -> Option<&'a AttributeValue> {
        self.frame?
            .winner_numbered(target, self.id, self.attribute)
            .map(|winner| &winner.value)
    }
}

impl PreparedStaticFamilyFrame {
    /// Inspect current resolved winners without materializing a named map or reading raw values.
    pub fn static_family_presence(&self) -> StaticFamilyPresence {
        let mut presence = StaticFamilyPresence::default();
        let Some(frame) = &self.resolved.frame else {
            return presence;
        };
        let mut observe = |key: &AttributeKey, value: &AttributeValue| match value {
            AttributeValue::Position(_) => {
                presence.position |= key == ProgrammingOwner::Position.key_ref()
            }
            AttributeValue::ColorProgram(_) => {
                presence.color |= key == ProgrammingOwner::Color.key_ref()
            }
            AttributeValue::Zoom(_) => presence.zoom |= key == ProgrammingOwner::Zoom.key_ref(),
            AttributeValue::Normalized(_) => {
                presence.focus |= key == ProgrammingOwner::Focus.key_ref()
            }
            _ => (),
        };
        for (slot, winner) in frame.occupied() {
            observe(frame.slots().pair(slot).1, &winner.value);
        }
        for (_, key, winner) in frame.overflowed() {
            observe(key, &winner.value);
        }
        presence
    }

    fn winner(&self, target: FixtureId, attribute: &AttributeKey) -> Option<&crate::SlotWinner> {
        self.resolved.frame.as_ref()?.winner(target, attribute)
    }

    pub fn value(&self, target: FixtureId, attribute: &AttributeKey) -> Option<&AttributeValue> {
        self.winner(target, attribute).map(|winner| &winner.value)
    }

    /// [`Self::value`] for many targets of one attribute, hashing the name once (TL-842).
    pub fn attribute_values<'a>(
        &'a self,
        attribute: &'a AttributeKey,
    ) -> StaticAttributeValues<'a> {
        let frame = self.resolved.frame.as_ref();
        StaticAttributeValues {
            id: frame.and_then(|frame| frame.attribute_id(attribute)),
            frame,
            attribute,
        }
    }

    /// The raw parameter of the static baseline, before the output-parameter masters (Freeze
    /// included). A Dynamic reading Current feeds its result back into a resolution that is
    /// finalized once later, so it must read this rather than [`Self::value`].
    pub fn raw_value(
        &self,
        target: FixtureId,
        attribute: &AttributeKey,
    ) -> Option<&AttributeValue> {
        self.winner(target, attribute)?.raw_value()
    }

    pub fn changed_at(&self, target: FixtureId, attribute: &AttributeKey) -> Option<DateTime<Utc>> {
        self.winner(target, attribute)
            .and_then(crate::SlotWinner::output_changed_at)
    }

    pub fn contribution_origin(
        &self,
        target: FixtureId,
        attribute: &AttributeKey,
    ) -> Option<&ContributionOrigin> {
        self.winner(target, attribute)?.origin.as_deref()
    }

    pub fn contribution_family_evidence(
        &self,
        target: FixtureId,
        attribute: &AttributeKey,
    ) -> Option<&Arc<ContributionFamilyEvidence>> {
        self.winner(target, attribute)?.family_evidence.as_ref()
    }

    /// The live Position crossing behind the held static value (TL-544 G1). Runtime only.
    pub fn pending_transition(
        &self,
        target: FixtureId,
        attribute: &AttributeKey,
    ) -> Option<&Arc<PendingFamilyTransition>> {
        self.winner(target, attribute)?.pending_transition.as_ref()
    }

    /// Every query above for one target and attribute, from one lookup (TL-639 round 2).
    pub fn static_winner(
        &self,
        target: FixtureId,
        attribute: &AttributeKey,
    ) -> Option<StaticWinner<'_>> {
        self.winner(target, attribute).map(StaticWinner)
    }

    /// Queue a complete materialized family. At most one result may address each target/owner;
    /// compose all its writers first. A missing static base stays an upstream frame requirement.
    /// Room for `additional` more [`Self::project_family`] rows (TL-639 round 4). Projections
    /// are applied per row, so their storage order is not observable.
    pub fn reserve_family_projections(&mut self, additional: usize) {
        self.projections.reserve(additional);
    }

    pub fn project_family(
        &mut self,
        target: FixtureId,
        owner: ProgrammingOwner,
        value: AttributeValue,
        metadata: FamilyProjectionMetadata,
    ) -> Result<(), EngineError> {
        let invalid = |message: &str| EngineError::Invalid(message.into());
        if self.value(target, owner.key_ref()).is_none() {
            return Err(invalid(
                "family projection requires a captured static baseline",
            ));
        }
        ProgrammingFieldScope::for_value(owner, &value)
            .map_err(|error| EngineError::Invalid(error.to_string()))?;
        if let FamilyProjectionEvidence::Replace {
            family_evidence: Some(evidence),
            ..
        } = &metadata.evidence
        {
            for entry in evidence.entries() {
                if let crate::ContributionFamilyFootprint::Component(component) = entry.footprint()
                    && component.owner() != owner
                {
                    return Err(invalid("family projection evidence has a different owner"));
                }
                if entry.fields_for_value(owner, &value).is_none() {
                    return Err(invalid(
                        "family projection evidence has an unproven field scope",
                    ));
                }
            }
        }
        if self.projections.contains_key(&(target, owner)) {
            return Err(invalid(
                "family projection already contains this target and owner",
            ));
        }
        self.projections.insert((target, owner), (value, metadata));
        Ok(())
    }

    /// Keep a displaced ordinary input only when a Dynamic contributes to the final
    /// owner. A fixed override is itself the edit base, even on a projected frame.
    pub fn retain_edit_base(&mut self, target: FixtureId, owner: ProgrammingOwner) {
        if let Some(frame) = self.resolved.frame.as_mut()
            && let Some(base) = frame
                .winner(target, owner.key_ref())
                .map(|winner| winner.value.clone())
        {
            frame.edit_bases.insert((target, owner), base);
        }
    }

    /// Attach already fitted Current joints to the frame that owns them. This is
    /// readout evidence only and cannot affect the physical writes or continuity.
    pub fn retain_position_center(&mut self, target: FixtureId, angles: JointAngles) {
        if let Some(frame) = self.resolved.frame.as_mut() {
            frame.position_centers.insert(target, angles);
        }
    }

    pub(crate) fn into_projected(
        mut self,
        capture: &PreparedOutputFrame,
    ) -> Result<
        (
            crate::ResolvedAttributes,
            OutputContinuityState,
            Option<crate::PreparedFrameGeometry>,
            crate::native_position_projection::NativePositionProjection,
        ),
        EngineError,
    > {
        if !Arc::ptr_eq(&self.capture_identity, &capture.identity) {
            return Err(EngineError::StalePreparedFrame);
        }
        let frame = self
            .resolved
            .frame
            .as_mut()
            .expect("prepared static resolution retains its dense frame");
        for ((target, owner), (value, metadata)) in self.projections {
            let applied = frame.project_family(target, owner.key_ref(), value, metadata);
            debug_assert!(applied, "validated immutable baseline remains present");
        }
        Ok((
            self.resolved,
            self.continuity,
            self.geometry,
            self.position_native,
        ))
    }
}

impl Engine {
    /// Resolve ordinary static inputs and legacy batches exactly once. This is a speculative
    /// pre-Freeze lane; neither source inspection nor later family writes mutate Live history.
    pub fn prepare_static_family_frame(
        &self,
        capture: &PreparedOutputFrame,
        sampled: &[ContributionBatch],
    ) -> PreparedStaticFamilyFrame {
        self.prepare_static_family_frame_with_trace(capture, sampled, true)
    }

    pub(crate) fn prepare_static_family_frame_with_trace(
        &self,
        capture: &PreparedOutputFrame,
        sampled: &[ContributionBatch],
        trace_sources: bool,
    ) -> PreparedStaticFamilyFrame {
        let mut continuity = capture.continuity.clone();
        let mut resolved = crate::timed(crate::RenderPhase::ResolveTotal, || {
            self.resolve_prepared_attributes(capture, sampled, &mut continuity, trace_sources)
        });
        // The output parameters (2026-10-05): masters on the level parameters, then Freeze.
        // Family adapters (Color, Zoom, Focus) read this baseline, so a frozen owner's adapter
        // renders its frozen value. Reapplying the Freeze in the final projection is idempotent.
        crate::timed(crate::RenderPhase::FixtureFreezes, || {
            capture.finalize_output_parameters(&mut resolved)
        });
        PreparedStaticFamilyFrame {
            capture_identity: Arc::clone(&capture.identity),
            preload: None,
            resolved,
            continuity,
            geometry: None,
            projections: Default::default(),
            position_native: Default::default(),
            native_raw: Default::default(),
        }
    }

    /// Consume a composed lane, then commit its saved continuity only after final projection.
    /// Freeze and all captured output overlays still run in their ordinary final position.
    pub fn render_static_family_frame(
        &self,
        capture: &PreparedOutputFrame,
        frame: PreparedStaticFamilyFrame,
    ) -> Result<RenderResult, EngineError> {
        crate::timed(crate::RenderPhase::RenderTotal, || {
            self.finish_static_family_frame(capture, frame)
        })
    }

    pub(crate) fn finish_static_family_frame(
        &self,
        capture: &PreparedOutputFrame,
        frame: PreparedStaticFamilyFrame,
    ) -> Result<RenderResult, EngineError> {
        if frame.preload.is_some() {
            return Err(EngineError::Invalid(
                "a Preload family token requires isolated Preload finalization".into(),
            ));
        }
        let (resolved, mut continuity, geometry, native) = frame.into_projected(capture)?;
        let result = self.project_resolved_frame(
            &capture.generation,
            capture.sampled_at,
            resolved,
            &capture.overlays,
            Arc::clone(&capture.tracked),
            &mut continuity.mounts,
            geometry,
            &native,
        )?;
        if !self.commit_output_continuity_if_unchanged(capture.continuity_revision, continuity) {
            return Err(EngineError::StalePreparedFrame);
        }
        Ok(result)
    }

    /// Consume and project an isolated lane with no Live continuity commit or source resampling.
    pub fn preview_static_family_frame(
        &self,
        capture: &PreparedOutputFrame,
        frame: PreparedStaticFamilyFrame,
    ) -> Result<RenderResult, EngineError> {
        if frame.preload.is_some() {
            return Err(EngineError::Invalid(
                "a Preload family token requires isolated Preload finalization".into(),
            ));
        }
        let (resolved, mut continuity, geometry, native) = frame.into_projected(capture)?;
        self.project_resolved_frame(
            &capture.generation,
            capture.sampled_at,
            resolved,
            &capture.overlays,
            Arc::clone(&capture.tracked),
            &mut continuity.mounts,
            geometry,
            &native,
        )
    }
}
