//! An installed, locally approved simulator opts into the desk's current surface.
//! Keep the installed package and approvals intact, including on read-only desks.
mod controls;
mod relay;

use crate::{ExtensionsCatalog, ResolvedExtensionInstance};
use light_extensions_contract::{CanonicalControlIntent, ExtensionCapability, SpeedGroupControl};
use std::collections::BTreeSet;
use std::path::Path;

pub use controls::simulator_controls;
pub use relay::run;

pub const DEFAULT_RELAY_ADDRESS: &str = "127.0.0.1:49152";
pub const SIMULATOR_EXTENSION_ID: &str = "de.tosklight.hardware-simulator";
pub const SIMULATOR_INSTANCE_ID: &str = "hardware-simulator";
pub(crate) const CHILD_ARG: &str = "--native-simulator-child";

/// Called before the headless process starts the desk or attaches to a show.
pub fn is_child() -> bool {
    std::env::args_os().skip(1).eq([CHILD_ARG])
}

/// Only reached after discovery, exact digest approval, desk/device checks and
/// binding validation. The installed declaration list is also the old schema:
/// a newly introduced control has no declaration in an earlier package.
pub(crate) fn upgrade(
    instance: &mut ResolvedExtensionInstance,
    catalog: &ExtensionsCatalog,
    program: &Path,
) -> bool {
    if instance.extension_id != SIMULATOR_EXTENSION_ID {
        return false;
    }
    let Some(manifest) = catalog
        .packages
        .iter()
        .find(|package| package.package_digest.as_ref() == Some(&instance.package_digest))
        .and_then(|package| package.manifest.as_ref())
    else {
        return false;
    };
    if manifest.vendor.name != "ToskLight"
        || manifest.name != "ToskLight Hardware Simulator"
        || manifest
            .transport_metadata
            .as_ref()
            .and_then(|v| v.get("protocol"))
            .and_then(|v| v.as_str())
            != Some("tcp-json-lines")
        || instance.capabilities.len() != 1
        || !instance
            .capabilities
            .contains(&ExtensionCapability::ControlSurface)
    {
        return false;
    }

    instance.executable = program.to_owned();
    let (_, defaults) = simulator_controls();
    // Before secondary encoders shipped the RATE knobs scaled the master.
    // Only migrate that exact former default. Keep operator remaps, including
    // an intentional Level assignment on a current installation.
    let declared: BTreeSet<_> = manifest
        .controls
        .iter()
        .map(|control| control.id.as_str())
        .collect();
    let legacy = !declared.contains("encoder-1-secondary");
    for (id, default) in defaults {
        let Some(binding) = instance.control_bindings.get_mut(&id) else {
            // A declared control may have been deliberately left unbound.
            if !declared.contains(id.as_str()) {
                instance.control_bindings.insert(id, default);
            }
            continue;
        };
        if legacy
            && let CanonicalControlIntent::SpeedGroup {
                group,
                control: SpeedGroupControl::Bpm,
            } = default
            && matches!(binding, CanonicalControlIntent::SpeedGroup { group: existing, control: SpeedGroupControl::Level } if *existing == group)
        {
            *binding = default;
        }
    }
    true
}
