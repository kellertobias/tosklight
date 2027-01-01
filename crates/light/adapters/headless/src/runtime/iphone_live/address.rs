//! A phone edits one displayed DMX block. Revert sends the same guarded intent,
//! with the newly displayed row as its base and the former address as its target.
use super::*;
use light_application::{
    ActionEnvelope, ActionSource, PatchFixtureCandidate, PatchFixturesCommand,
};
use light_fixture::{PatchedFixture, PatchedFixturePatch, SplitPatch};

const STALE: &str = "The patch has changed. Check the live address and try again.";

/// Called under the same show permit as the phone catalog. A description edit
/// can invalidate the document cache without installing new fixture data.
pub(super) fn revision(state: &AppState) -> Result<u64, String> {
    let show = current_show(state)?;
    if let Some(revision) = state.active_show.document_cache().patch_revision(show.id) {
        return Ok(revision);
    }
    ActiveShowRepository::open(&show.path)
        .and_then(|store| store.portable_patch_revision())
        .map(|revision| revision.value())
        .map_err(|error| error.to_string())
}

pub(super) fn apply(
    state: &AppState,
    session: &Session,
    request_id: &str,
    request: AddressUpdateRequest,
    active: capability_resources::ActiveShowPermit,
) -> Result<(), String> {
    let show_id = current_show(state)?.id;
    let context = programming_context(session, ActionSource::UserInterface, Some(request_id))
        .with_expected_revision(request.expected_patch_revision);
    let read = ServerShowPatchPorts::for_phone(state.clone(), session.id, true);
    let snapshot = state.output.snapshot();
    let row = &request.row;
    if row.id == 0 {
        return Err("Fixture numbers start at 1.".into());
    }
    let fixture = command_parse::fixture_by_number(&snapshot.fixtures, row.id).ok_or(STALE)?;
    let mut rows = Vec::new();
    patch::append_rows(&mut rows, row.id, fixture);
    if !rows.contains(row) {
        return Err(STALE.into());
    }
    match (request.universe, request.address) {
        (None, None) => {}
        (Some(1..), Some(start @ 1..=512))
            if row.footprint > 0 && row.footprint <= 513 - start => {}
        _ => return Err("Choose a universe from 1 to 65535 and a start address that fits the fixture in 512 slots.".into()),
    }
    let patch = state
        .active_show
        .patch_snapshot(&context, show_id, &read)
        .map_err(|error| error.message)?;
    if patch.patch_revision.value() != request.expected_patch_revision {
        return Err(STALE.into());
    }
    let stored = patch
        .fixtures
        .into_iter()
        .find(|f| f.patch.fixture_id == fixture.fixture_id)
        .ok_or(STALE)?;
    if fixture.definition.profile_id != Some(stored.profile.profile_id)
        || fixture.definition.mode_id != Some(stored.profile.mode_id)
        || u64::from(fixture.definition.revision) != stored.profile.profile_revision
    {
        return Err(STALE.into());
    }
    let mut candidate = PatchFixtureCandidate {
        profile: stored.profile,
        patch: stored.patch,
    };
    update_block(fixture, &mut candidate.patch, &request)?;

    // The normal patch service takes its replay lock before exclusive activation.
    // Release the read permit first. The service revalidates the show, patch
    // revision, session and lock under the commit gate before installing output.
    drop(active);
    let action = ActionEnvelope {
        context,
        command: PatchFixturesCommand {
            show_id,
            fixtures: vec![candidate],
            remove_fixture_ids: vec![],
            placements: vec![],
            vector_spreads: vec![],
            fixture_updates: vec![],
        },
    };
    let ports = ServerShowPatchPorts::for_phone(state.clone(), session.id, false);
    state
        .active_show
        .patch_fixtures(action, &ports)
        .map(|_| ())
        .map_err(|error| error.message)
}

fn update_block(
    fixture: &PatchedFixture,
    patch: &mut PatchedFixturePatch,
    request: &AddressUpdateRequest,
) -> Result<(), String> {
    let row = &request.row;
    if patch.fixture_number != fixture.fixture_number || patch.virtual_fixture_number.is_some() {
        return Err(STALE.into());
    }
    // A legacy single-block binding may live solely in universe/address. The
    // desk requires explicit split lists on every physical instance at commit.
    if fixture.definition.split_footprints().len() == 1 {
        if patch.split_patches.is_empty() {
            patch.split_patches.push(SplitPatch {
                split: row.split,
                universe: patch.universe,
                address: patch.address,
            });
        }
        for copy in &mut patch.multipatch {
            if copy.split_patches.is_empty() {
                copy.split_patches.push(SplitPatch {
                    split: row.split,
                    universe: copy.universe,
                    address: copy.address,
                });
            }
        }
    }
    let splits = if row.instance == 0 {
        &mut patch.split_patches
    } else {
        let index = (row.instance - 1) as usize;
        let copy = patch.multipatch.get_mut(index).ok_or(STALE)?;
        if fixture
            .multipatch
            .get(index)
            .is_none_or(|live| live.id != copy.id)
        {
            return Err(STALE.into());
        }
        &mut copy.split_patches
    };
    let binding = splits
        .iter_mut()
        .find(|p| p.split == row.split)
        .ok_or(STALE)?;
    if (binding.universe, binding.address) != (row.universe, row.address) {
        return Err(STALE.into());
    }
    binding.universe = request.universe;
    binding.address = request.address;
    Ok(())
}
