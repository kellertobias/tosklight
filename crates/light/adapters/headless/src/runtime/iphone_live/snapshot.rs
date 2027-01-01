use super::*;
use light_programmer::PresetFamily;
use light_wire::v2::preset_recording::PresetRecordingFamily;

#[derive(Default)]
pub(super) struct Projection {
    catalog: Option<Catalog>,
    patch_revision: u64,
    presets: Option<(Uuid, Vec<PhonePreset>)>,
    playbacks: Vec<PhonePlayback>,
}

struct Catalog {
    source: std::sync::Weak<Vec<light_fixture::PatchedFixture>>,
    group_source: std::sync::Weak<Vec<light_programmer::GroupDefinition>>,
    limits: limits::Limits,
    show_id: Uuid,
    show_name: String,
    fixtures: Vec<PhoneNumberedItem>,
    patch: Vec<PhonePatchRow>,
    numbers: HashMap<FixtureId, u32>,
    groups: Vec<PhoneNumberedItem>,
}

impl Projection {
    pub(super) fn invalidate(&mut self, payload: wire::EventPayload) -> bool {
        use wire::EventPayload::*;
        match payload {
            ShowLibraryChanged { .. } | SelectiveImportApplied { .. } => self.presets = None,
            ShowObjectsChanged { change } => {
                if change
                    .changes
                    .iter()
                    .any(|change| matches!(change, wire::ShowObjectChange::Preset { .. }))
                {
                    self.presets = None;
                }
            }
            ServerConfigurationChanged { .. } => self.catalog = None,
            HighlightChanged { .. }
            | ProgrammingInteractionChanged { .. }
            | ProgrammingValuesChanged { .. }
            | ProgrammingCaptureModeChanged { .. }
            | ProgrammingPreloadValuesChanged { .. }
            | ProgrammingLifecycleChanged { .. }
            | PlaybackRuntimeChanged { .. }
            | PlaybackViewChanged { .. }
            | SpeedGroupsChanged { .. }
            | OutputRuntimeChanged { .. }
            | DynamicRuntimeChanged { .. }
            | TimecodeRuntimeChanged { .. } => (),
            ShowPatchChanged { .. } => self.catalog = None,
            _ => return false,
        }
        true
    }

    pub(super) async fn read(
        &mut self,
        state: &AppState,
        session: &Session,
    ) -> Result<PhoneServerMessage, String> {
        let (state, session) = (state.clone(), session.clone());
        let mut projection = std::mem::take(self);
        let (cache, snapshot) = tokio::task::spawn_blocking(move || {
            let _guard = state.active_show.acquire_shared_blocking();
            let snapshot = projection.capture(&state, &session);
            (projection, snapshot)
        })
        .await
        .map_err(|e| e.to_string())?;
        *self = cache;
        snapshot
    }

    fn capture(
        &mut self,
        state: &AppState,
        session: &Session,
    ) -> Result<PhoneServerMessage, String> {
        check_session(state, session)?;
        let show = current_show(state)?;
        let programmer = state
            .programming
            .get(session.id)
            .ok_or("No programmer at the desk.")?;
        let command = if programmer.command_line.trim().is_empty() {
            "FIXTURE".into()
        } else {
            programmer.command_line.clone()
        };
        let snapshot = state.output.snapshot();
        let mut full = self.presets.as_ref().is_none_or(|(id, _)| *id != show.id.0);
        if full {
            self.presets = Some((show.id.0, presets(state)?));
        }
        // A new playback or programmer revision can reuse the same patch and groups.
        if self.catalog.as_ref().is_none_or(|old| {
            old.source.as_ptr() != Arc::as_ptr(&snapshot.fixtures)
                || old.group_source.as_ptr() != Arc::as_ptr(&snapshot.groups)
                || old.show_id != show.id.0
                || old.show_name != show.name
        }) {
            let revision = address::revision(state)?;
            full |= revision != self.patch_revision;
            self.patch_revision = revision;
            let catalog = Catalog::new(
                &snapshot,
                &show,
                &state.installation.configuration().pool_presentation,
            );
            full |= self.catalog.as_ref().is_none_or(|old| {
                old.show_id != catalog.show_id
                    || old.show_name != catalog.show_name
                    || old.fixtures != catalog.fixtures
                    || old.patch != catalog.patch
                    || old.groups != catalog.groups
            });
            self.catalog = Some(catalog);
        }
        let catalog = self.catalog.as_mut().ok_or("Missing show data")?;
        let playbacks = playbacks(state, &snapshot);
        let playback_change = self.playbacks != playbacks;
        // Older phones only update their trigger list on a snapshot. Level changes
        // travel in a state frame and never require retransmitting the patch.
        full |= playback_change
            && (self.playbacks.len() != playbacks.len()
                || self.playbacks.iter().zip(&playbacks).any(|(old, new)| {
                    old.page != new.page
                        || old.slot != new.slot
                        || old.name != new.name
                        || old.actions != new.actions
                        || (!old.actions.is_empty() && old.active != new.active)
                }));
        self.playbacks = playbacks;
        let mut seen = HashSet::new();
        let selected = programmer
            .selected
            .iter()
            .filter_map(|fixture| catalog.numbers.get(fixture).copied())
            .filter(|number| seen.insert(*number))
            .collect();
        let (selected_groups, selected_fixture_count) =
            selection_summary(&programmer, &catalog.numbers);
        let (values, ranges) = readouts(state, &snapshot, &programmer, &mut catalog.limits);
        let locked = read_desk_lock(state).locked;
        let preload = programmer.blind;
        let can_restore_selection = state
            .programming
            .selection(session.id)
            .is_some_and(|selection| state.highlight.can_restore_selection(selection.revision));
        let (active, target) = state.highlight.highlight_target();
        let fixture = target
            .first()
            .and_then(|id| catalog.numbers.get(id))
            .copied()
            .filter(|id| {
                command_parse::fixture_by_number(&snapshot.fixtures, *id)
                    .is_some_and(|fixture| command_parse::selectable_fixture_ids(fixture) == target)
            });
        let address_highlight = PhoneAddressHighlight {
            active: Some(active),
            fixture,
            suppressed: programmer.blind || programmer.preview,
        };
        if !full {
            return Ok(PhoneServerMessage::State {
                show_id: show.id.0,
                selected,
                selected_groups,
                selected_fixture_count,
                can_restore_selection,
                playbacks: playback_change.then(|| self.playbacks.clone()),
                address_highlight,
                command,
                values,
                ranges,
                locked,
                preload,
            });
        }
        Ok(PhoneServerMessage::Snapshot {
            show_id: show.id.0,
            show_name: show.name,
            desk_name: state
                .installation
                .desk()
                .map(|d| d.name)
                .unwrap_or_else(|_| session.desk.name.clone()),
            fixtures: catalog.fixtures.clone(),
            patch: catalog.patch.clone(),
            patch_revision: self.patch_revision,
            groups: catalog.groups.clone(),
            presets: self
                .presets
                .as_ref()
                .map(|(_, list)| list.clone())
                .unwrap_or_default(),
            playbacks: self.playbacks.clone(),
            selected,
            selected_groups,
            selected_fixture_count,
            can_restore_selection,
            address_highlight,
            command,
            values,
            ranges,
            locked,
            preload,
        })
    }
}

// Count the operator's sources, not every resolved head of each selected group.
fn selection_summary(
    programmer: &light_programmer::ProgrammerState,
    numbers: &HashMap<FixtureId, u32>,
) -> (Vec<u32>, u32) {
    use light_programmer::{SelectionExpression as Expression, SelectionReference as Reference};
    let mut groups = Vec::new();
    let mut fixtures = HashSet::new();
    match &programmer.selection_expression {
        Some(Expression::LiveGroup { group_id, .. }) => groups.extend(group_id.parse::<u32>()),
        Some(Expression::Sources { items } | Expression::PlaybackContents { items }) => {
            for source in items {
                match source {
                    Reference::LiveGroup { group_id } => {
                        if let Ok(id) = group_id.parse::<u32>()
                            && !groups.contains(&id)
                        {
                            groups.push(id);
                        }
                    }
                    Reference::RemoveLiveGroup { group_id } => {
                        groups.retain(|id| Some(*id) != group_id.parse().ok())
                    }
                    Reference::Fixture { fixture_id } => {
                        fixtures.insert(*fixture_id);
                    }
                    Reference::RemoveFixture { fixture_id } => {
                        fixtures.remove(fixture_id);
                    }
                }
            }
        }
        _ => {}
    }
    let count = programmer
        .selected
        .iter()
        .filter(|id| groups.is_empty() || fixtures.contains(*id))
        .filter_map(|id| numbers.get(id))
        .collect::<HashSet<_>>()
        .len();
    (groups, count as u32)
}

impl Catalog {
    fn new(
        snapshot: &EngineSnapshot,
        show: &ShowEntry,
        presentation: &PoolPresentationConfiguration,
    ) -> Self {
        let surface = format!("show:{}:builtin:group", show.id.0);
        let individual = presentation.modes.get(&surface) == Some(&PoolColorMode::Individual);
        let mut fixtures = Vec::new();
        let mut patch = Vec::new();
        let mut numbers = HashMap::new();
        let legacy = snapshot
            .fixtures
            .iter()
            .all(|fixture| fixture.fixture_number.is_none());
        for (index, fixture) in snapshot.fixtures.iter().enumerate() {
            let Some(id) = fixture
                .fixture_number
                .or_else(|| legacy.then_some(index as u32 + 1))
            else {
                continue;
            };
            numbers.insert(fixture.fixture_id, id);
            for head in &fixture.logical_heads {
                numbers.insert(head.fixture_id, id);
            }
            fixtures.push(PhoneNumberedItem {
                id,
                name: fixture.name.clone(),
                members: None,
                color: None,
                icon: None,
            });
            patch::append_rows(&mut patch, id, fixture);
        }
        fixtures.sort_by_key(|item| item.id);
        patch.sort_by_key(|row| (row.id, row.instance, row.split));
        let definitions = snapshot
            .groups
            .iter()
            .map(|g| (g.id.clone(), g.clone()))
            .collect();
        let mut groups = snapshot
            .groups
            .iter()
            .filter_map(|group| {
                Some(PhoneNumberedItem {
                    id: group.id.parse().ok()?,
                    name: group.name.clone(),
                    color: Some(if individual {
                        presentation
                            .items
                            .get(&format!("show:{}:group:{}", show.id.0, group.id))
                            .and_then(|item| item.color.as_ref())
                            .or(group.color.as_ref())
                            .filter(|value| !value.trim().is_empty())
                            .cloned()
                            .unwrap_or_else(|| "#89939e".into())
                    } else {
                        presentation.palette.group.clone()
                    }),
                    icon: group.icon.clone(),
                    members: light_programmer::resolve_group(&group.id, &definitions)
                        .ok()
                        .map(|ids| {
                            let mut seen = HashSet::new();
                            ids.iter()
                                .filter_map(|id| numbers.get(id).copied())
                                .filter(|n| seen.insert(*n))
                                .collect()
                        }),
                })
            })
            .collect::<Vec<_>>();
        groups.sort_by_key(|item| item.id);
        Self {
            source: Arc::downgrade(&snapshot.fixtures),
            group_source: Arc::downgrade(&snapshot.groups),
            limits: limits::Limits::with_fixtures(snapshot),
            show_id: show.id.0,
            show_name: show.name.clone(),
            fixtures,
            patch,
            numbers,
            groups,
        }
    }
}

fn presets(state: &AppState) -> Result<Vec<PhonePreset>, String> {
    let (_, store) = active_show_store(state)?;
    let mut list = Vec::new();
    for object in store.objects("preset").map_err(|error| error.to_string())? {
        let (address, preset) = decode_preset_object(&object)?;
        let family = match address.family {
            PresetFamily::Mixed => PresetRecordingFamily::Mixed,
            PresetFamily::Intensity => PresetRecordingFamily::Intensity,
            PresetFamily::Color => PresetRecordingFamily::Color,
            PresetFamily::Position => PresetRecordingFamily::Position,
            PresetFamily::Beam => PresetRecordingFamily::Beam,
        };
        list.push(PhonePreset {
            id: address.number,
            name: preset.name,
            family,
        });
    }
    list.sort_by_key(|item| (item.family as u8, item.id));
    Ok(list)
}

fn playbacks(state: &AppState, snapshot: &EngineSnapshot) -> Vec<PhonePlayback> {
    let mut list = Vec::new();
    let runtime = state.output.playback_runtime_status();
    let speed_groups = state
        .output
        .speed_group_snapshots(application_millis(state));
    for page in snapshot.playback_pages.iter() {
        for (&slot, definition) in &page.assignments {
            let actions = action::playback_actions(&definition.target);
            let Ok(address) = light_playback::PlaybackAddress::new(page.number, slot) else {
                continue;
            };
            let running = runtime
                .iter()
                .find(|status| status.playback.playback_address == Some(address));
            let indicators =
                playback_indicators(state, address, definition, running, &speed_groups);
            let buttons: Vec<_> = (1..=6)
                .filter_map(|n| controls::button(definition, n))
                .collect();
            let faders: Vec<_> = (1..=2)
                .filter_map(|n| {
                    controls::fader_readout(definition, n, running, |mode| {
                        if mode == definition.fader {
                            return indicators.level;
                        }
                        let mut right = definition.clone();
                        right.fader = mode;
                        playback_indicators(state, address, &right, running, &speed_groups).level
                    })
                })
                .collect();
            if buttons.is_empty() && faders.is_empty() && actions.is_empty() {
                continue;
            }
            list.push(PhonePlayback {
                page: page.number,
                slot,
                name: definition.name.clone(),
                active: indicators.active,
                buttons,
                faders,
                actions: actions.to_vec(),
            });
        }
    }
    list.sort_by_key(|item| (item.page, item.slot));
    list
}

type Readouts = (BTreeMap<String, Option<f32>>, BTreeMap<String, [f32; 2]>);

use light_core::{
    AttributeKey, AttributeValue, FixtureId,
    programming::{PositionIntent, ProgrammingOwner, ScalarIntent},
};
use light_wire::v2::family_encoders::{FamilyEncoderEditKind, FamilyEncoderSlot};

fn group_dimmers(
    programmer: &light_programmer::ProgrammerState,
    pending: bool,
    intensity: &AttributeKey,
) -> Vec<Option<f32>> {
    programmer
        .selection_expression
        .as_ref()
        .map(light_programmer::SelectionExpression::live_group_owners)
        .unwrap_or_default()
        .iter()
        .map(|id| {
            pending
                .then(|| programmer.preload_group_pending.get(id)?.get(intensity))
                .flatten()
                .or_else(|| programmer.group_values.get(id)?.get(intensity))
                .and_then(|entry| entry.value.normalized())
                .map(|v| v * 100.)
        })
        .collect()
}

fn readouts(
    state: &AppState,
    snapshot: &EngineSnapshot,
    programmer: &light_programmer::ProgrammerState,
    limits: &mut limits::Limits,
) -> Readouts {
    let (mut values, mut ranges) = Readouts::default();
    if programmer.selected.is_empty() {
        return (values, ranges);
    }
    let engine = state.output.engine();
    let pages =
        family_encoder_pages::family_encoder_pages(&family_encoder_pages::FamilyEncoderInputs {
            fixtures: &snapshot.fixtures,
            position_controls: &|id| engine.position_has_native_controls(snapshot, id),
            requested: &programmer.selected,
            supported_contract: engine.supported_programming_contract(),
            presentation: state.installation.configuration().color_presentation,
            show_revision: snapshot.revision,
        });
    let pending = programmer.blind && programmer.preload_capture_programmer;
    let overlay: HashMap<_, _> = programmer
        .values
        .iter()
        .chain(programmer.preload_pending.iter().filter(|_| pending))
        .map(|entry| ((entry.fixture_id, &entry.attribute), &entry.value))
        .collect();
    // Read held parameters only when a value isn't directly in this programmer. This
    // uses the same observer as the Fixture Sheet, before masters and Dynamics.
    let held = std::cell::OnceCell::new();
    let value = |id, key: &AttributeKey| {
        overlay
            .get(&(id, key))
            .copied()
            .or_else(|| {
                held.get_or_init(|| engine.observe_held_parameter_values())
                    .value(id, key)
            })
            .or_else(|| snapshot.fixture_defaults.value(id, key))
    };
    let controls = focus::controls(snapshot, &programmer.selected);
    for (name, targets) in &controls.machines {
        let reading = common(targets.iter().map(|(id, key, default)| {
            let amount = value(*id, key).map_or(Some(*default), AttributeValue::normalized)?;
            Some(amount * 100.)
        }));
        values.insert((*name).into(), reading);
        ranges.insert((*name).into(), [0., 100.]);
    }
    if !controls.colors.is_empty() {
        let key = AttributeKey::color();
        let colors = controls
            .colors
            .iter()
            .map(|&id| {
                let default;
                let source = if let Some(current) = value(id, &key) {
                    current
                } else {
                    default =
                        engine.declared_default_family(snapshot, id, ProgrammingOwner::Color)?;
                    &default
                };
                focus::color_readouts(source)
            })
            .collect::<Vec<_>>();
        for (index, (name, range)) in focus::COLOR_FIELDS.iter().enumerate() {
            values.insert(
                (*name).into(),
                common(colors.iter().map(|rgb| Some(rgb.as_ref()?[index]))),
            );
            ranges.insert((*name).into(), *range);
        }
    }
    let intensity = AttributeKey::intensity();
    // A group-owned intensity does not create per-fixture programmer entries.
    // Read the same owner the command edits, before the group master scales it.
    let group_levels = group_dimmers(programmer, pending, &intensity);
    let dimmer = if group_levels.iter().any(Option::is_some) {
        common(group_levels.into_iter())
    } else {
        common(
            (if controls.machines.is_empty() {
                &programmer.selected
            } else {
                &controls.dimmers
            })
            .iter()
            .map(|&id| match value(id, &intensity) {
                Some(AttributeValue::Normalized(amount)) => Some(*amount * 100.),
                None => Some(0.),
                _ => None,
            }),
        )
    };
    if !controls.dimmers.is_empty() || controls.machines.is_empty() {
        values.insert("dimmer".into(), dimmer);
        ranges.insert("dimmer".into(), [0., 100.]);
    }
    for slot in pages
        .families
        .into_iter()
        .flat_map(|family| family.pages)
        .flat_map(|page| page.slots)
    {
        let Some(FamilyEncoderSlot::Component(slot)) = slot else {
            continue;
        };
        if slot.edit != FamilyEncoderEditKind::Scalar || slot.fixture_ids.is_empty() {
            continue;
        }
        let (name, owner) = match slot.id.as_str() {
            "position.pan" => ("pan", ProgrammingOwner::Position),
            "position.tilt" => ("tilt", ProgrammingOwner::Position),
            "focus" => ("focus", ProgrammingOwner::Focus),
            "zoom" if slot.convention.is_some() => ("zoom", ProgrammingOwner::Zoom),
            _ => continue,
        };
        let scale = slot.descriptor.display_scale;
        if let Some(bounds) = slot.limits {
            ranges.insert(name.into(), [bounds.min * scale, bounds.max * scale]);
        } else if let Some(range) = limits.range(snapshot, &slot.fixture_ids, name) {
            ranges.insert(name.into(), range);
        }
        let key = owner.key();
        let reading = common(slot.fixture_ids.into_iter().map(|uuid| {
            let id = FixtureId(uuid);
            let default;
            let source = if let Some(current) = value(id, &key) {
                current
            } else {
                default = engine.declared_default_family(snapshot, id, owner)?;
                &default
            };
            component(source, name).map(|amount| amount * scale)
        }));
        values.insert(name.into(), reading);
    }
    (values, ranges)
}

fn component(value: &AttributeValue, name: &str) -> Option<f32> {
    let scalar = match value {
        AttributeValue::Normalized(amount) => return Some(*amount),
        AttributeValue::Zoom(zoom) => &zoom.opening_degrees,
        AttributeValue::Position(position) => {
            let PositionIntent::Angles {
                pan_degrees,
                tilt_degrees,
            } = position.as_ref()
            else {
                return None;
            };
            if name == "pan" {
                pan_degrees
            } else {
                tilt_degrees
            }
        }
        _ => return None,
    };
    match scalar {
        ScalarIntent::Value(amount) => Some(*amount),
        _ => None,
    }
}

fn common(mut values: impl Iterator<Item = Option<f32>>) -> Option<f32> {
    let first = values.next()??;
    values
        .all(|other| other.is_some_and(|value| (first - value).abs() < 0.0001))
        .then_some(first)
}
