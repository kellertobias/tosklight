// Compare the entire catalog across restarts without keeping two decoded libraries in memory.
fn startup_profile_fingerprints(
    library: &light_fixture::FixtureLibrary,
    mut inspect: impl FnMut(light_fixture::FixtureProfile),
) -> Vec<(light_core::FixtureId, [u8; 32])> {
    let mut fingerprints = Vec::new();
    library
        .visit_profiles(|profile| {
            let digest = Sha256::digest(serde_json::to_vec(&profile)?);
            fingerprints.push((profile.id, digest.into()));
            inspect(profile);
            Ok(())
        })
        .unwrap();
    fingerprints
}

#[test]
fn startup_fixture_library_migrates_schema_v1_and_loads_transferable_packages_once() {
    let data_dir = std::env::temp_dir().join(format!(
        "light-startup-fixture-migration-{}",
        Uuid::new_v4()
    ));
    let family = format!("Startup family {}", Uuid::new_v4());
    let rows = schema_v1_dimmer_rows("Startup Legacy", &family);
    assert_eq!(rows.len(), 2);
    let expected_profile_id = rows[0].0.id;
    seed_schema_v1_fixture_database(&data_dir, &rows);

    let package_dir =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../assets/fixture-library");
    let packages = std::fs::read_dir(&package_dir)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| {
            path.is_file() && path
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("toskfixture"))
        })
        .collect::<Vec<_>>();
    let robe_packages = packages
        .iter()
        .filter(|path| path.file_name().unwrap().to_string_lossy().starts_with("robe--"))
        .count();
    let library =
        InstallationResource::open_fixture_library_for_startup(&data_dir, Some(&package_dir)).unwrap();
    let mut profiles = Vec::new();
    let mut robe_profiles = 0;
    let initial = startup_profile_fingerprints(&library, |profile| {
        assert!(profile.reserved_source.is_none());
        if profile.manufacturer == "ROBE" {
            robe_profiles += 1;
        }
        if profile.id == expected_profile_id
            || profile.manufacturer == "ToskLight"
            || (profile.manufacturer == "ROBE" && profile.name == "Robin 600X LEDWash")
        {
            profiles.push(profile);
        }
    });
    assert_eq!(initial.len(), packages.len() + 1);
    assert_eq!(robe_profiles, robe_packages);
    let migrated = profiles
        .iter()
        .find(|profile| profile.id == expected_profile_id)
        .unwrap();
    assert_eq!(
        migrated.schema_version,
        light_fixture::FIXTURE_PROFILE_SCHEMA_VERSION
    );
    assert_eq!(migrated.revision, 1);
    assert_eq!(migrated.manufacturer, "Startup Legacy");
    assert_eq!(migrated.name, family);
    assert_eq!(
        migrated
            .modes
            .iter()
            .map(|mode| mode.name.as_str())
            .collect::<Vec<_>>(),
        vec!["Coarse", "Fine"]
    );
    let media_server = profiles
        .iter()
        .find(|profile| profile.manufacturer == "ToskLight" && profile.name == "Media Server")
        .expect("the combined ToskLight Pixel fixture is in the profile inventory");
    assert_eq!(
        media_server
            .modes
            .iter()
            .map(|mode| (mode.name.as_str(), mode.splits[0].footprint, mode.heads.len()))
            .collect::<Vec<_>>(),
        vec![("2 layers", 158, 3), ("8 layers", 512, 9)]
    );
    assert!(!profiles.iter().any(|profile| {
        profile.manufacturer == "ToskLight"
            && matches!(
                profile.name.as_str(),
                "Media Server Layer" | "Media Server Master"
            )
    }));
    assert!(profiles.iter().any(|profile| {
        profile.manufacturer == "ROBE"
            && profile.name == "Robin 600X LEDWash"
            && profile
                .modes
                .iter()
                .map(|mode| mode.splits[0].footprint)
                .collect::<Vec<_>>()
                == vec![37, 21, 15, 10, 37, 25, 24]
    }));
    let legacy_sources = library
        .profile_legacy_sources(expected_profile_id, 1)
        .unwrap();
    assert_eq!(legacy_sources.len(), 2);
    for (definition, source) in &rows {
        let expected_json = serde_json::to_string(definition).unwrap();
        assert_eq!(
            library.export_json(definition.id, 1).unwrap().as_deref(),
            Some(expected_json.as_str())
        );
        assert_eq!(
            library.source_gdtf(definition.id, 1).unwrap().as_deref(),
            Some(source.as_slice())
        );
    }
    drop(library);

    let reopened =
        InstallationResource::open_fixture_library_for_startup(&data_dir, Some(&package_dir)).unwrap();
    assert_eq!(startup_profile_fingerprints(&reopened, |_| {}), initial);
    assert!(reopened.migration_warnings().unwrap().is_empty());
    drop(reopened);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[test]
fn startup_fixture_library_keeps_malformed_and_conflicting_schema_v1_evidence() {
    let data_dir =
        std::env::temp_dir().join(format!("light-startup-fixture-recovery-{}", Uuid::new_v4()));
    let family = format!("Conflict family {}", Uuid::new_v4());
    let mut rows = schema_v1_dimmer_rows("Startup Recovery", &family);
    rows[1].0.physical.width_millimetres = Some(500.0);
    seed_schema_v1_fixture_database(&data_dir, &rows);
    let malformed_id = light_core::FixtureId::new();
    let malformed_source = b"retained-malformed-startup-gdtf";
    let connection = rusqlite::Connection::open(data_dir.join("fixtures.sqlite")).unwrap();
    connection.execute(
            "INSERT INTO fixture_definitions(id,revision,manufacturer,model,mode,definition_json,source_gdtf) VALUES(?1,1,'Broken','Broken','Broken','{',?2)",
            rusqlite::params![malformed_id.0.to_string(), malformed_source.as_slice()],
        ).unwrap();
    drop(connection);

    let library = InstallationResource::open_fixture_library_for_startup(&data_dir, None).unwrap();
    let warnings = library.migration_warnings().unwrap();
    assert!(warnings.iter().any(|warning| {
        warning.contains(&malformed_id.0.to_string())
            && warning.contains("could not be migrated")
            && warning.contains("original definition and GDTF source were retained")
    }));
    assert!(warnings.iter().any(|warning| {
        warning.contains("Startup Recovery")
            && warning.contains(&family)
            && warning.contains("conflicting fixture-level metadata")
            && warning.contains("retained as separate profiles")
    }));
    assert_eq!(
        library.export_json(malformed_id, 1).unwrap().as_deref(),
        Some("{")
    );
    assert_eq!(
        library.source_gdtf(malformed_id, 1).unwrap().as_deref(),
        Some(malformed_source.as_slice())
    );
    for (definition, source) in &rows {
        let expected_json = serde_json::to_string(definition).unwrap();
        assert_eq!(
            library.export_json(definition.id, 1).unwrap().as_deref(),
            Some(expected_json.as_str())
        );
        assert_eq!(
            library.source_gdtf(definition.id, 1).unwrap().as_deref(),
            Some(source.as_slice())
        );
    }
    let profiles = serde_json::to_value(library.profiles().unwrap()).unwrap();
    drop(library);

    let reopened = InstallationResource::open_fixture_library_for_startup(&data_dir, None).unwrap();
    assert_eq!(reopened.migration_warnings().unwrap(), warnings);
    assert_eq!(
        serde_json::to_value(reopened.profiles().unwrap()).unwrap(),
        profiles
    );
    assert_eq!(
        reopened.export_json(malformed_id, 1).unwrap().as_deref(),
        Some("{")
    );
    assert_eq!(
        reopened.source_gdtf(malformed_id, 1).unwrap().as_deref(),
        Some(malformed_source.as_slice())
    );
    drop(reopened);
    let _ = std::fs::remove_dir_all(data_dir);
}
