use super::{
    PlaybackTopologyAddress, PlaybackTopologyCommand, PlaybackTopologyResolution,
    candidate::validate_assignment,
    change::{PreparedTopology, changed_present},
    page_actions::validated_page,
    stored::{conflict, invalid, not_found, page_object_id},
};
use crate::active_show::PreparedActiveShowTransaction;
use crate::{ActionError, ActiveShowObjectKind};
use light_playback::PlaybackPage;
use light_show::PortableShowDocument;

pub(super) fn prepare_transfer(
    document: &PortableShowDocument,
    command: &PlaybackTopologyCommand,
    source: &PlaybackTopologyAddress,
    destination: &PlaybackTopologyAddress,
    copy: bool,
) -> Result<PreparedActiveShowTransaction<PreparedTopology>, ActionError> {
    let read = |endpoint: &PlaybackTopologyAddress| {
        validated_page(
            document,
            endpoint.address.page(),
            endpoint.expected_page_revision,
            endpoint.expected_page_object_id.as_deref(),
        )
    };
    let mut from = read(source)?.ok_or_else(|| not_found("Source Playback Page does not exist"))?;
    let src = source.address.position();
    let dst = destination.address.position();
    let page = destination.address.page();
    let same_page = source.address.page() == page;
    // Both endpoints must agree on the revision and storage identity.
    // Reuse the validated page instead of decoding every page twice.
    let other_page = if same_page {
        if source.expected_page_revision != destination.expected_page_revision
            || source.expected_page_object_id != destination.expected_page_object_id
        {
            return Err(conflict("Playback Page changed between selections")
                .at_revision(document.revision().value())
                .at_related_revision(from.object_revision));
        }
        None
    } else {
        read(destination)?
    };
    let to = if same_page {
        Some(&from)
    } else {
        other_page.as_ref()
    };
    let definition = from
        .typed
        .assignments
        .get(&src)
        .ok_or_else(|| not_found("Source Playback is not assigned"))?;
    if to.is_some_and(|p| p.typed.assignments.contains_key(&dst)) {
        return Err(conflict(
            "Destination Playback position is already assigned",
        ));
    }
    validate_assignment(document, definition)?;
    let id = page_object_id(document, to, page)?;
    // Preserve the original portable payload, including follow_defaults, its
    // absence on older shows, and any fields unknown to PlaybackDefinition.
    let assignments = from.raw_body["assignments"]
        .as_object_mut()
        .ok_or_else(|| invalid("Source Playback assignments are missing"))?;
    let key = src.to_string();
    let assignment = if copy {
        assignments.get(&key).cloned()
    } else {
        assignments.remove(&key)
    }
    .ok_or_else(|| invalid("Source Playback assignment is missing"))?;
    let kind = ActiveShowObjectKind::PlaybackPage;
    let mut writes = Vec::new();
    let mut body = if same_page {
        from.raw_body
    } else {
        if !copy {
            writes.push((kind, from.object_id, from.raw_body));
        }
        match other_page {
            Some(existing) => existing.raw_body,
            None => serde_json::to_value(PlaybackPage {
                number: page,
                name: format!("Page {page}"),
                assignments: Default::default(),
            })
            .map_err(invalid)?,
        }
    };
    body["assignments"][dst.to_string()] = assignment;
    writes.push((kind, id, body));
    changed_present(
        document,
        command,
        PlaybackTopologyResolution::Playback {
            address: destination.address,
        },
        writes,
        Vec::new(),
    )
}
