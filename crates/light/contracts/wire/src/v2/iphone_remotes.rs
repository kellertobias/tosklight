//! Phone credentials are installation-scoped. Only the opening response carries a QR secret.
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct IPhoneRemoteDevice {
    pub id: Uuid,
    pub name: String,
}

#[derive(Clone, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct IPhoneRemotesSnapshot {
    pub desk_id: Uuid,
    pub port: u16,
    pub addresses: Vec<String>,
    pub fingerprint: String,
    pub devices: Vec<IPhoneRemoteDevice>,
    pub invitation_id: Option<Uuid>,
    pub invitation: Option<String>,
    #[ts(type = "number | null")]
    pub expires_at: Option<i64>,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct IPhoneRemotesUpdate {
    pub request_id: Uuid,
    pub action: IPhoneRemotesAction,
}

#[derive(Clone, Debug, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum IPhoneRemotesAction {
    Open,
    Cancel { id: Uuid },
    Revoke { id: Uuid },
}

#[derive(Clone, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct IPhonePairRequest {
    pub request_id: Uuid,
    pub invitation: String,
    pub name: String,
}

#[derive(Clone, Deserialize, JsonSchema, PartialEq, Serialize, TS)]
pub struct IPhonePairResponse {
    pub token: String,
    pub desk_id: Uuid,
}
