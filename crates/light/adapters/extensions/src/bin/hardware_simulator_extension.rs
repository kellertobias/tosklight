#![forbid(unsafe_code)]

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use light_extensions_contract::ExtensionCapability;
use light_extensions_host::simulator::{
    DEFAULT_RELAY_ADDRESS, SIMULATOR_EXTENSION_ID, SIMULATOR_INSTANCE_ID, run, simulator_controls,
};
use sha2::{Digest, Sha256};

use light_extensions_host::{
    ArtifactManifest, DiscoveryOptions, ExtensionInstanceConfiguration, ExtensionManifest,
    ExtensionsConfiguration, FeedbackFeature, HostApiRange, LicenseManifest, Multiplicity,
    PackageFileManifest, PackageLimits, ProtocolRange, VendorManifest, install_staged_package,
    load_extensions_configuration, write_extensions_configuration,
};

fn main() {
    let arguments = std::env::args().skip(1).collect::<Vec<_>>();
    if arguments
        .iter()
        .any(|argument| argument == "-h" || argument == "--help")
    {
        print_help();
        return;
    }
    let result = if let [flag, extensions_directory, configuration_path] = arguments.as_slice()
        && flag == "--install"
    {
        install(
            Path::new(extensions_directory),
            Path::new(configuration_path),
        )
    } else if arguments.is_empty() || light_extensions_host::simulator::is_child() {
        run()
    } else {
        Err(
            "usage: tl-hardware-simulator-extension [--install <extensions-dir> <extensions.json>]"
                .into(),
        )
    };
    if let Err(error) = result {
        eprintln!("hardware simulator extension failed: {error}");
        std::process::exit(2);
    }
}

fn print_help() {
    println!(
        "tl-hardware-simulator-extension\n\
         \nA supervised ToskLight native control-surface extension for the Hardware Controls simulator.\n\
         It completes the native-extension handshake over stdin/stdout and accepts JSON Lines\n\
         control input on a loopback TCP relay.\n\
         \nRelay address precedence:\n\
         1. TOSKLIGHT_HARDWARE_SIMULATOR_RELAY_ADDR\n\
         2. Configure setting `relay_address`\n\
         3. {DEFAULT_RELAY_ADDRESS}\n\
         \nThe relay must resolve to a loopback address."
    );
    println!(
        "\nInstall or update this executable as a locally approved simulator package:\n\
         tl-hardware-simulator-extension --install <extensions-dir> <extensions.json>"
    );
}

fn install(extensions_directory: &Path, configuration_path: &Path) -> Result<(), String> {
    let loaded = load_extensions_configuration(configuration_path);
    if let Some(diagnostic) = loaded.diagnostic {
        return Err(format!(
            "refusing to replace invalid extensions configuration: {diagnostic}"
        ));
    }
    let mut configuration: ExtensionsConfiguration = loaded.configuration;
    fs::create_dir_all(extensions_directory)
        .map_err(|error| format!("cannot create extensions directory: {error}"))?;
    let executable_name = if cfg!(windows) {
        "tl-hardware-simulator-extension.exe"
    } else {
        "tl-hardware-simulator-extension"
    };
    let relative_executable = PathBuf::from("bin").join(executable_name);
    let staging = extensions_directory.join(format!(".staging-simulator-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(staging.join("bin"))
        .map_err(|error| format!("cannot create simulator staging directory: {error}"))?;
    let source = std::env::current_exe()
        .map_err(|error| format!("cannot locate simulator executable: {error}"))?;
    let staged_executable = staging.join(&relative_executable);
    if let Err(error) = fs::copy(&source, &staged_executable) {
        let _ = fs::remove_dir_all(&staging);
        return Err(format!("cannot stage simulator executable: {error}"));
    }
    let executable_digest = sha256_file(&staged_executable)?;
    let (controls, bindings) = simulator_controls();
    let target = light_extensions_host::PlatformTarget::current();
    let manifest = ExtensionManifest {
        manifest_version: 1,
        id: SIMULATOR_EXTENSION_ID.into(),
        name: "ToskLight Hardware Simulator".into(),
        vendor: VendorManifest {
            name: "ToskLight".into(),
            url: None,
        },
        version: env!("CARGO_PKG_VERSION").into(),
        description: "Typed native-extension relay for the ToskLight Hardware Controls simulator"
            .into(),
        license: LicenseManifest {
            name: "ToskLight repository license".into(),
            url: None,
        },
        source_url: None,
        protocol: ProtocolRange {
            minimum: 1,
            maximum: 1,
        },
        host_api: HostApiRange {
            minimum: 1,
            maximum: 1,
        },
        files: vec![PackageFileManifest {
            path: relative_executable.to_string_lossy().replace('\\', "/"),
            sha256: executable_digest,
        }],
        artifacts: vec![ArtifactManifest {
            os: target.os,
            architecture: target.architecture,
            executable: relative_executable.to_string_lossy().replace('\\', "/"),
        }],
        capabilities: BTreeSet::from([ExtensionCapability::ControlSurface]),
        controls,
        telemetry_channels: Vec::new(),
        device_actions: Vec::new(),
        device_matches: Vec::new(),
        transport_metadata: Some(serde_json::json!({
            "protocol": "tcp-json-lines",
            "default_address": DEFAULT_RELAY_ADDRESS,
        })),
        feedback_features: vec![
            FeedbackFeature::Availability,
            FeedbackFeature::Enabled,
            FeedbackFeature::Selected,
            FeedbackFeature::Warning,
            FeedbackFeature::Error,
            FeedbackFeature::Lamp,
            FeedbackFeature::Blink,
            FeedbackFeature::SemanticColor,
            FeedbackFeature::RgbColor,
            FeedbackFeature::MotorValue,
            FeedbackFeature::EncoderRing,
            FeedbackFeature::Text,
        ],
        configuration_schema_version: 1,
        multiplicity: Multiplicity::Single,
        limits: PackageLimits::default(),
        reverse_engineered: false,
        signature: None,
    };
    fs::write(
        staging.join("extension.json"),
        serde_json::to_vec_pretty(&manifest)
            .map_err(|error| format!("cannot encode simulator manifest: {error}"))?,
    )
    .map_err(|error| format!("cannot write simulator manifest: {error}"))?;

    let installed = install_staged_package(
        extensions_directory,
        &staging,
        SIMULATOR_EXTENSION_ID,
        &DiscoveryOptions::default(),
    )
    .map_err(|error| format!("cannot install simulator package: {error}"))?;

    configuration.approved_packages.insert(
        SIMULATOR_EXTENSION_ID.into(),
        installed.package_digest.clone(),
    );
    let existing = configuration
        .instances
        .iter()
        .find(|instance| instance.id == SIMULATOR_INSTANCE_ID)
        .cloned();
    configuration
        .instances
        .retain(|instance| instance.id != SIMULATOR_INSTANCE_ID);
    configuration
        .instances
        .push(ExtensionInstanceConfiguration {
            id: SIMULATOR_INSTANCE_ID.into(),
            extension_id: SIMULATOR_EXTENSION_ID.into(),
            enabled: true,
            desk_id: existing
                .as_ref()
                .and_then(|instance| instance.desk_id.clone())
                .or_else(|| Some("main".into())),
            device: None,
            settings: existing.map_or_else(BTreeMap::new, |instance| instance.settings),
            control_bindings: bindings,
            device_action_permissions: BTreeSet::new(),
        });
    write_extensions_configuration(configuration_path, &configuration)?;
    println!(
        "installed {} ({}) and enabled instance {}",
        installed.extension_id, installed.package_digest, SIMULATOR_INSTANCE_ID
    );
    Ok(())
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let bytes =
        fs::read(path).map_err(|error| format!("cannot read staged executable: {error}"))?;
    Ok(Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}
