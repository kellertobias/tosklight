#[test]
fn shared_lock_flag_tracks_setting_changes_without_loading_wallpaper_per_input() {
    let (state, path) = test_state();
    let surface = state.installation.clone();
    assert!(!surface.desk_locked());
    let mut config = DeskLockConfiguration {
        locked: true,
        wallpaper: Some("x".repeat(1_000_000)),
        ..Default::default()
    };
    write_desk_lock(&state, &config).unwrap();
    assert!(surface.desk_locked());
    let revision = surface.desk_lock_revision().unwrap();
    assert!(state.installation.desk_locked());
    assert_eq!(state.installation.desk_lock_revision(), Some(revision));
    config.locked = false;
    write_desk_lock(&state, &config).unwrap();
    assert!(!surface.desk_locked());
    assert_ne!(surface.desk_lock_revision(), Some(revision));
    surface.set_setting(DESK_LOCK_KEY, r#"{"locked":true}"#).unwrap();
    assert!(state.installation.desk_locked());
    surface.remove_setting(DESK_LOCK_KEY).unwrap();
    assert!(!state.installation.desk_locked());
    drop(surface);
    drop(state);
    std::fs::remove_dir_all(path).unwrap();
}

#[tokio::test]
async fn desk_lock_is_persisted_installation_wide_and_enforced_by_the_server() {
    let (state, data_dir) = test_state();
    let second = state.installation.desk().unwrap();
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let configure = app.clone().oneshot(Request::post("/api/v2/desk-lock/update").header(header::AUTHORIZATION, format!("Bearer {token}")).header(header::CONTENT_TYPE,"application/json").body(Body::from(r#"{"request_id":"desk-lock-configure","message":"Call the operator","wallpaper":null,"unlock_mode":"pin","pin":"1234"}"#)).unwrap()).await.unwrap();
    assert_eq!(configure.status(), StatusCode::OK);
    let response = json(configure).await;
    assert_eq!(response["pin_length"], 4);
    for secret in ["pin", "pin_hash", "pin_salt"] {
        assert!(response.get(secret).is_none());
    }
    let lock = app
        .clone()
        .oneshot(
            Request::get("/api/v2/desk-lock/lock")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from("{}"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(lock.status(), StatusCode::OK);
    assert!(read_desk_lock(&state).locked);
    let reopened = DeskStore::open(data_dir.join("desk.sqlite")).unwrap();
    let persisted: DeskLockConfiguration =
        serde_json::from_str(&reopened.setting(DESK_LOCK_KEY).unwrap().unwrap()).unwrap();
    assert_eq!(persisted.pin_length, Some(4));
    assert!(
        persisted.locked,
        "a server restart must reopen the desk as locked"
    );
    let blocked = app
        .clone()
        .oneshot(
            Request::post("/api/v2/output-runtime/global-master/actions")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"grand_master":0.5}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(blocked.status(), StatusCode::CONFLICT);
    // An existing lock without length metadata still checks the original PIN.
    let mut legacy = serde_json::to_value(&persisted).unwrap();
    legacy.as_object_mut().unwrap().remove("pin_length");
    state.installation.set_setting(DESK_LOCK_KEY, &legacy.to_string()).unwrap();
    assert!(read_desk_lock(&state).locked);
    let wrong = app
        .clone()
        .oneshot(
            Request::post("/api/v2/desk-lock/unlock")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"pin":"9999"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(wrong.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(read_desk_lock(&state).pin_length, None);

    let second_login = app
        .clone()
        .oneshot(
            Request::post("/api/v2/sessions")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    serde_json::json!({"username":"Operator","desk_id":second.id}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    let second_token = json(second_login).await["token"]
        .as_str()
        .unwrap()
        .to_owned();
    // Desk Lock is installation-wide: one desk, one lock over every screen and control surface.
    // A session that logged in on a legacy second desk record is locked out with the rest.
    let also_locked = app
        .clone()
        .oneshot(
            Request::post("/api/v2/output-runtime/global-master/actions")
                .header(header::AUTHORIZATION, format!("Bearer {second_token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"grand_master":0.5}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(also_locked.status(), StatusCode::CONFLICT);

    let unlock = app
        .oneshot(
            Request::post("/api/v2/desk-lock/unlock")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"pin":"1234"}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(unlock.status(), StatusCode::OK);
    assert_eq!(json(unlock).await["pin_length"], 4);
    assert_eq!(read_desk_lock(&state).pin_length, Some(4));
    let stored = state
        .installation
        .setting(DESK_LOCK_KEY)
        .unwrap()
        .unwrap();
    assert!(!stored.contains("1234"));
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn login_reuses_client_desk_when_remembered_desk_is_stale() {
    let (state, data_dir) = test_state();
    let app = router(state);
    let client_id = Uuid::new_v4();
    let login = |desk_id: Option<Uuid>| {
        let app = app.clone();
        async move {
            app.oneshot(
                    Request::post("/api/v2/sessions")
                        .header(header::CONTENT_TYPE, "application/json")
                        .body(Body::from(
                            serde_json::json!({"username":"Operator","client_id":client_id,"desk_id":desk_id}).to_string(),
                        ))
                        .unwrap(),
                )
                .await
                .unwrap()
        }
    };
    let first = login(None).await;
    assert_eq!(first.status(), StatusCode::OK);
    let first_desk = json(first).await["desk"]["id"].clone();
    let second = login(Some(Uuid::new_v4())).await;
    assert_eq!(second.status(), StatusCode::OK);
    assert_eq!(json(second).await["desk"]["id"], first_desk);
    let _ = std::fs::remove_dir_all(data_dir);
}

#[tokio::test]
async fn citp_thumbnail_api_uses_patched_parent_endpoint_and_cache() {
    use tokio::io::AsyncWriteExt;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let (state, data_dir) = test_state();
    let fixture_id = light_core::FixtureId::new();
    state
        .output.replace_snapshot(EngineSnapshot {
            fixtures: vec![light_fixture::PatchedFixture {
                stage_position_set: false,
                model_scale: None,
                scenery_options: Default::default(),
                scenery_size_metres: None,
                name: "Media Server".into(),
                layer_id: "default".into(),
                note: None,
                position_master: None,
                fixture_id,
                fixture_number: Some(1001),
                virtual_fixture_number: None,
                definition: light_fixture::FixtureDefinition {
                    runtime_color_context: None,
                    schema_version: 1,
                    id: light_core::FixtureId::new(),
                    revision: 1,
                    manufacturer: "Test".into(),
                    device_type: "media_server".into(),
                    name: "Media Server".into(),
                    model: "Media Server".into(),
                    mode: "2 layers".into(),
                    footprint: 1,
                    heads: vec![
                        light_fixture::LogicalHead {
                            index: 0,
                            name: "Master".into(),
                            shared: true,
                            parameters: vec![],
                        },
                        light_fixture::LogicalHead {
                            index: 1,
                            name: "Layer 1".into(),
                            shared: false,
                            parameters: vec![],
                        },
                    ],
                    color_calibration: None,
                    physical: Default::default(),
                    model_asset: None,
                    icon_asset: None,
                    hazardous: false,
                    direct_control_protocols: vec![light_fixture::DirectControlProtocol::Citp],
                    signal_loss_policy: light_fixture::SignalLossPolicy::HoldLast,
                    safe_values: std::collections::BTreeMap::new(),
                    profile_id: None,
                    mode_id: None,
                    profile_snapshot: None,
                }
            .resolved_from_flat_layout()
            .expect("a described test fixture resolves"),
                universe: Some(1),
                address: Some(1),
                split_patches: Vec::new(),
                direct_control: Some(light_fixture::DirectControlEndpoint {
                    protocol: light_fixture::DirectControlProtocol::Citp,
                    ip_address: address.ip(),
                    port: address.port(),
                    http_port: None,
                }),
                location: Default::default(),
                rotation: Default::default(),
                logical_heads: vec![light_fixture::PatchedHead {
                    profile_head_id: None,
                    head_index: 1,
                    fixture_id: light_core::FixtureId::new(),
                }],
                group_masters_enabled: true,
                grand_master_enabled: true,
                invert_pan: false,
                invert_tilt: false,
                position_calibration: None,
                color_calibration: None,
                bracket_angle: 0.0,
                shaper_angle: None,
                installed_appearance: Default::default(),
                move_in_black_enabled: true,
                move_in_black_delay_millis: 0,
                multipatch: vec![],
                highlight_overrides: Default::default(),
                freeze: Default::default(),
                internal_bindings: Default::default(),
            }].into(),
            revision: 1,
            ..EngineSnapshot::default()
        })
        .unwrap();
    let mock = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let cinf = read_citp_test_packet(&mut stream).await;
        assert_eq!(&cinf[22..26], b"CInf");
        let mut info = citp_test_packet(*b"SInf", &[0, 0, 0, 1, 1]);
        info[6..8].copy_from_slice(&1_u16.to_le_bytes());
        stream.write_all(&info).await.unwrap();
        let request = read_citp_test_packet(&mut stream).await;
        assert_eq!(&request[22..26], b"GETh");
        let mut payload = vec![1, 0, 0, 0, 0, 7];
        payload.extend_from_slice(b"JPEG");
        payload.extend_from_slice(&2_u16.to_le_bytes());
        payload.extend_from_slice(&1_u16.to_le_bytes());
        payload.extend_from_slice(&3_u16.to_le_bytes());
        payload.extend_from_slice(&[1, 2, 3]);
        stream
            .write_all(&citp_test_packet(*b"EThn", &payload))
            .await
            .unwrap();
    });
    let app = router(state.clone());
    let (token, _) = login(&app, "Operator").await;
    let refreshed = app
        .clone()
        .oneshot(
            Request::post(format!("/api/v2/media-servers/{}/thumbnails/refresh", fixture_id.0))
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"library_level":1,"library_1":2,"elements":[7],"width":64,"height":64}"#))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(refreshed.status(), StatusCode::OK);
    let cached = state
        .media
        .thumbnail(&ThumbnailKey {
            fixture: fixture_id.0.to_string(),
            library_type: 1,
            library: LibraryId {
                level: 1,
                ids: [2, 0, 0],
            },
            element: 7,
        })
        .expect("refreshed thumbnail is cached");
    assert_eq!(cached.image.format, light_media::ImageFormat::Jpeg);
    assert_eq!(cached.image.bytes, vec![1, 2, 3]);
    let thumbnail = app
        .clone()
        .oneshot(
            Request::get(format!(
                "/api/v2/media-servers/{}/thumbnails/2/7",
                fixture_id.0
            ))
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(thumbnail.status(), StatusCode::OK);
    assert_eq!(
        thumbnail.headers()[header::CONTENT_TYPE],
        "image/jpeg"
    );
    assert!(thumbnail.headers().contains_key("x-light-received-at-millis"));
    let cleared = app
        .clone()
        .oneshot(
            Request::post("/api/v2/media-servers/thumbnail-cache/clear")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(cleared.status(), StatusCode::OK);
    assert_eq!(json(cleared).await["cleared"], 1);
    let evicted = app
        .clone()
        .oneshot(
            Request::get(format!(
                "/api/v2/media-servers/{}/thumbnails/2/7",
                fixture_id.0
            ))
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(evicted.status(), StatusCode::NOT_FOUND);
    let status = app
        .clone()
        .oneshot(
            Request::get("/api/v2/media-servers")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = json(status).await;
    assert_eq!(status["fixtures"][0]["fixture_number"], 1001);
    assert_eq!(status["fixtures"][0]["status"]["online"], true);
    assert_eq!(status["fixtures"][0]["layers"].as_array().unwrap().len(), 1);
    let mut snapshot = (*state.output.snapshot()).clone();
    std::sync::Arc::make_mut(&mut snapshot.fixtures)[0].direct_control = None;
    state.output.replace_snapshot(snapshot).unwrap();
    let unconfigured = app
        .oneshot(
            Request::get("/api/v2/media-servers")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let unconfigured = json(unconfigured).await;
    assert_eq!(unconfigured["fixtures"].as_array().unwrap().len(), 1);
    assert!(unconfigured["fixtures"][0]["endpoint"].is_null());
    mock.await.unwrap();
    let _ = std::fs::remove_dir_all(data_dir);
}
