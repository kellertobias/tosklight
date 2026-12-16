//! Record explicit Programmer values as per-head show defaults.
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct FixtureDefaultsPreviewRequest {
    pub family: String,
}
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct FixtureDefaultsPreview {
    pub capture_id: Uuid,
    pub family: String,
    pub head_count: u32,
    pub value_count: u32,
    pub default_count: u32,
    pub show_id: Uuid,
}
#[derive(Clone, Copy, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum FixtureDefaultsOperation {
    Overwrite,
    Reset,
}
#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct FixtureDefaultsUpdateRequest {
    pub request_id: String,
    pub capture_id: Uuid,
    pub operation: FixtureDefaultsOperation,
}
