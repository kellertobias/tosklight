//! Compact, paired iPhone views of the desk. A request is one live gesture and is never replayed.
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
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct PhoneNumberedItem {
    pub id: u32,
    pub name: String,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct PhonePreset {
    pub id: u32,
    pub name: String,
    pub family: PresetRecordingFamily,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct PhonePlayback {
    pub page: u8,
    pub slot: u16,
    pub name: String,
    pub active: bool,
    pub actions: Vec<PhonePlaybackAction>,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PhoneServerMessage {
    Snapshot {
        show_id: Uuid,
        show_name: String,
        fixtures: Vec<PhoneNumberedItem>,
        groups: Vec<PhoneNumberedItem>,
        presets: Vec<PhonePreset>,
        playbacks: Vec<PhonePlayback>,
        selected: Vec<u32>,
        command: String,
        values: BTreeMap<String, Option<f32>>,
        ranges: BTreeMap<String, [f32; 2]>,
        locked: bool,
        preload: bool,
    },
    /// Complete controls when the four pool lists are unchanged on this socket.
    State {
        show_id: Uuid,
        selected: Vec<u32>,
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
