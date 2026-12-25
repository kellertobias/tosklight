#![forbid(unsafe_code)]
//! The lighting-desk scene provider.
//!
//! Scene and configuration come from the desk API. Desk-owned views follow internal output.
//! Independent renderers listen for Art-Net or sACN.

mod client;
mod desk_output_frame;
mod preload_overlay;
mod provider;
mod routes;
mod scene_build;
mod transform;
/// The read projection of the scene-source API.
///
/// Public so another scene source can prove, by decoding into these exact types, that what it
/// serves is what the visualizer reads.
pub mod wire;

#[cfg(test)]
mod tests;

pub use provider::{DeskConnection, DeskInput, DeskProvider};
pub use routes::{apply_document_inputs, default_mappings, mappings};
pub use scene_build::{DeskReadModels, build};
pub use transform::{
    Placement, PlacementSource, resolve, rotation_to_world, slave_to_master, to_world,
};
