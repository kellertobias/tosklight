//! Compact, paired phone views of the desk. A request is one live gesture and is never replayed.
use super::preset_recording::PresetRecordingFamily;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use ts_rs::TS;
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct PhoneActionFrame {
    pub request_id: String,
    pub show_id: Uuid,
    #[serde(flatten)]
    pub action: PhoneAction,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PhoneAction {
    Command {
        text: String,
    },
    Key {
        key: String,
    },
    Fixture {
        id: u32,
        #[serde(default)]
        add: bool,
        #[serde(default)]
        remove: bool,
    },
    AddressHighlight(AddressHighlightRequest),
    PatchAddress(AddressUpdateRequest),
    Color {
        red: f32,
        green: f32,
        blue: f32,
    },
    Group {
        id: u32,
        #[serde(default)]
        add: bool,
    },
    Preset {
        id: u32,
        family: PresetRecordingFamily,
    },
    Value {
        attribute: PhoneAttribute,
        value: f32,
        #[serde(default)]
        relative: bool,
    },
    PlaybackButton {
        page: u8,
        slot: u16,
        number: u8,
        pressed: bool,
    },
    PlaybackFader {
        page: u8,
        slot: u16,
        number: u8,
        value: f32,
    },
    Playback {
        page: u8,
        slot: u16,
        action: PhonePlaybackAction,
    },
}

#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum PhonePlaybackAction {
    Go,
    On,
    Off,
}

#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum PhoneAttribute {
    Pan,
    Tilt,
    Focus,
    Zoom,
    Dimmer,
    WhiteBlend,
    Temperature,
    Duv,
    Fog,
    Fan,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct PhoneNumberedItem {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub members: Option<Vec<u32>>,
    pub id: u32,
    pub name: String,
}

/// One independently addressed DMX block. The number, physical instance and
/// split identify the row even when the block has no current DMX assignment.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct PhonePatchRow {
    pub id: u32,
    pub name: String,
    pub fixture_type: String,
    pub mode: String,
    /// Zero for the parent, then one-based in the desk's multi-patch order.
    pub instance: u32,
    pub split: u16,
    pub universe: Option<u16>,
    pub address: Option<u16>,
    pub footprint: u16,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct PhonePreset {
    pub id: u32,
    pub name: String,
    pub family: PresetRecordingFamily,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct PhoneButton {
    pub number: u8,
    pub label: String,
    pub momentary: bool,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct PhoneFader {
    pub number: u8,
    pub label: String,
    pub value: f32,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct PhonePlayback {
    pub page: u8,
    pub slot: u16,
    pub name: String,
    pub active: bool,
    pub actions: Vec<PhonePlaybackAction>,
    pub buttons: Vec<PhoneButton>,
    pub faders: Vec<PhoneFader>,
}

/// Compare the displayed row and portable patch revision before moving this block.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct AddressUpdateRequest {
    pub row: PhonePatchRow,
    #[ts(type = "number")]
    pub expected_patch_revision: u64,
    #[serde(deserialize_with = "Option::deserialize")]
    pub universe: Option<u16>,
    #[serde(deserialize_with = "Option::deserialize")]
    pub address: Option<u16>,
}

/// Identify the logical fixture only if its displayed DMX block still matches.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct AddressHighlightRequest {
    pub row: PhonePatchRow,
    pub active: bool,
}

/// Only an exact, whole-fixture HIGH selection can be released from its address page.
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct PhoneAddressHighlight {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub active: Option<bool>,
    pub fixture: Option<u32>,
    pub suppressed: bool,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PhoneServerMessage {
    Snapshot {
        show_id: Uuid,
        show_name: String,
        #[serde(default)]
        desk_name: String,
        fixtures: Vec<PhoneNumberedItem>,
        patch: Vec<PhonePatchRow>,
        #[ts(type = "number")]
        patch_revision: u64,
        groups: Vec<PhoneNumberedItem>,
        presets: Vec<PhonePreset>,
        playbacks: Vec<PhonePlayback>,
        selected: Vec<u32>,
        selected_groups: Vec<u32>,
        selected_fixture_count: u32,
        can_restore_selection: bool,
        address_highlight: PhoneAddressHighlight,
        command: String,
        values: BTreeMap<String, Option<f32>>,
        ranges: BTreeMap<String, [f32; 2]>,
        locked: bool,
        preload: bool,
    },
    /// Complete controls when the patch and pool lists are unchanged on this socket.
    State {
        show_id: Uuid,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional = nullable)]
        playbacks: Option<Vec<PhonePlayback>>,
        selected: Vec<u32>,
        selected_groups: Vec<u32>,
        selected_fixture_count: u32,
        can_restore_selection: bool,
        address_highlight: PhoneAddressHighlight,
        command: String,
        values: BTreeMap<String, Option<f32>>,
        ranges: BTreeMap<String, [f32; 2]>,
        locked: bool,
        preload: bool,
    },
    Result {
        request_id: String,
        ok: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional = nullable)]
        error: Option<String>,
    },
    Error {
        error: String,
    },
}
