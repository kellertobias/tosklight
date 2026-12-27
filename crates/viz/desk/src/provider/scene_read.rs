//! A desk read is one document and cursor. Architect and older desks still expose
//! separate collections, so only a missing endpoint selects the compatibility path.
use super::{DeskClient, DeskReadModels, ProviderError};
use crate::wire::{ObjectRecord, PatchSnapshot, StageLayoutBody};
use light_wire::v2::patch::STAGE_SCENE_KINDS;
use std::collections::BTreeMap;

#[derive(serde::Deserialize)]
pub(crate) struct SceneRead {
    patch: PatchSnapshot,
    collections: BTreeMap<String, Vec<ObjectRecord>>,
}

pub(super) struct SceneInputs {
    pub models: DeskReadModels,
    pub routes: Vec<ObjectRecord>,
    pub inputs: Vec<ObjectRecord>,
}

pub(super) async fn read(
    client: &DeskClient,
    endpoint: &str,
    network: bool,
) -> Result<SceneInputs, ProviderError> {
    let source = match client.stage_scene().await? {
        Some(snapshot) => snapshot,
        None => legacy_scene(client, network).await?,
    };
    source.into_inputs(endpoint)
}

async fn legacy_scene(client: &DeskClient, network: bool) -> Result<SceneRead, ProviderError> {
    let patch = client.patch().await?;
    let mut collections = BTreeMap::new();
    for kind in STAGE_SCENE_KINDS {
        let optional = kind != "stage_layout" && kind != "route";
        let records = if !network && matches!(kind, "route" | viz_document::LIVE_DMX_INPUT_KIND) {
            Vec::new()
        } else {
            match client.objects(kind, optional).await? {
                Some(collection) => {
                    // Older planning sources omit the identity and revision altogether.
                    if let Some(id) = collection.show_id
                        && (id != patch.show_id || collection.show_revision != patch.show_revision)
                    {
                        return Err(ProviderError::new(
                            "scene snapshot",
                            "show changed during scene read",
                            true,
                        ));
                    }
                    collection.objects
                }
                None => Vec::new(),
            }
        };
        collections.insert(kind.to_owned(), records);
    }
    Ok(SceneRead { patch, collections })
}

impl SceneRead {
    fn into_inputs(mut self, endpoint: &str) -> Result<SceneInputs, ProviderError> {
        let mut take = |kind: &str| {
            self.collections.remove(kind).ok_or_else(|| {
                ProviderError::new(
                    "scene snapshot",
                    format!("missing {kind} collection"),
                    false,
                )
            })
        };
        let stage_layout = take("stage_layout")?
            .into_iter()
            .find(|object| object.id == "main")
            .and_then(|object| serde_json::from_value::<StageLayoutBody>(object.body).ok())
            .unwrap_or_default();
        Ok(SceneInputs {
            models: DeskReadModels {
                show_name: self.patch.show_id.to_string(),
                server_identity: endpoint.to_owned(),
                patch: self.patch,
                stage_layout,
                venue_objects: take("venue")?,
                fixture_visibility: take("fixture_visibility")?,
                patch_layers: take("patch_layer")?,
                media_servers: take("media_server")?,
                media_fallback_assets: take("media_fallback_asset")?,
                media_sources: take("media_source")?,
                led_module_types: take("led_module_type")?,
                media_surfaces: take("media_surface")?,
                media_projectors: take("media_projector")?,
                venue_groups: take("cad_venue_groups")?,
            },
            routes: take("route")?,
            inputs: take(viz_document::LIVE_DMX_INPUT_KIND)?,
        })
    }
}
