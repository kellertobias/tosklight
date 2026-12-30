use super::*;

impl InstallationResource {
    pub(in crate::runtime) fn data_dir(&self) -> &std::path::Path {
        &self.data_dir
    }

    pub(in crate::runtime) fn configuration(&self) -> DeskConfiguration {
        self.configuration.read().clone()
    }

    pub(in crate::runtime) fn replace_configuration(&self, configuration: DeskConfiguration) {
        *self.configuration.write() = configuration;
    }

    pub(in crate::runtime) fn update_configuration<R>(
        &self,
        update: impl FnOnce(&mut DeskConfiguration) -> R,
    ) -> R {
        update(&mut self.configuration.write())
    }

    pub(in crate::runtime) fn desk_token_matches(&self, candidate: Option<&str>) -> bool {
        self.desk_token
            .as_deref()
            .is_none_or(|required| candidate == Some(required))
    }

    #[cfg(test)]
    pub(in crate::runtime) fn set_desk_token(&mut self, token: impl Into<Arc<str>>) {
        self.desk_token = Some(token.into());
    }

    /// This installation's stable identity, as readiness and discovery publish it.
    pub(in crate::runtime) fn desk_identity(&self) -> Result<uuid::Uuid, light_show::StoreError> {
        self.desk.lock().desk_identity()
    }

    pub(in crate::runtime) fn show_library(
        &self,
    ) -> Result<Vec<ShowEntry>, light_show::StoreError> {
        self.desk.lock().library()
    }

    pub(in crate::runtime) fn show(
        &self,
        id: light_core::ShowId,
    ) -> Result<Option<ShowEntry>, light_show::StoreError> {
        self.desk.lock().show(id)
    }

    pub(in crate::runtime) fn upsert_show(
        &self,
        name: &str,
        path: &str,
        overwrite: bool,
    ) -> Result<ShowEntry, light_show::StoreError> {
        self.desk.lock().upsert_show(name, path, overwrite)
    }

    pub(in crate::runtime) fn upsert_show_with_revision_copy(
        &self,
        name: &str,
        path: &str,
        overwrite: bool,
        revision_copy: Option<&RevisionCopySource>,
    ) -> Result<ShowEntry, light_show::StoreError> {
        self.desk
            .lock()
            .upsert_show_with_revision_copy(name, path, overwrite, revision_copy)
    }

    pub(in crate::runtime) fn set_show_base(
        &self,
        id: light_core::ShowId,
        is_base_show: bool,
    ) -> Result<ShowEntry, light_show::StoreError> {
        self.desk.lock().set_show_base(id, is_base_show)
    }

    pub(in crate::runtime) fn mark_show_updated(
        &self,
        id: light_core::ShowId,
    ) -> Result<ShowEntry, light_show::StoreError> {
        self.desk.lock().mark_show_updated(id)
    }

    pub(in crate::runtime) fn mark_show_loaded(
        &self,
        id: light_core::ShowId,
    ) -> Result<ShowEntry, light_show::StoreError> {
        self.desk.lock().mark_show_loaded(id)
    }

    pub(in crate::runtime) fn rename_show(
        &self,
        id: light_core::ShowId,
        name: &str,
        path: &str,
    ) -> Result<ShowEntry, light_show::StoreError> {
        self.desk.lock().rename_show(id, name, path)
    }

    pub(in crate::runtime) fn remove_show(
        &self,
        id: light_core::ShowId,
    ) -> Result<bool, light_show::StoreError> {
        self.desk.lock().remove_show(id)
    }

    pub(in crate::runtime) fn show_revisions(
        &self,
        show_id: light_core::ShowId,
    ) -> Result<Vec<ShowRevision>, light_show::StoreError> {
        self.desk.lock().show_revisions(show_id)
    }

    pub(in crate::runtime) fn show_revision(
        &self,
        show_id: light_core::ShowId,
        revision: light_core::Revision,
    ) -> Result<Option<ShowRevision>, light_show::StoreError> {
        self.desk.lock().show_revision(show_id, revision)
    }

    pub(in crate::runtime) fn add_show_revision(
        &self,
        show_id: light_core::ShowId,
        name: &str,
        path: &str,
    ) -> Result<ShowRevision, light_show::StoreError> {
        self.desk.lock().add_show_revision(show_id, name, path)
    }

    pub(in crate::runtime) fn active_show(
        &self,
    ) -> Result<Option<ShowEntry>, light_show::StoreError> {
        self.desk.lock().active_show()
    }

    pub(in crate::runtime) fn record_show_activation(
        &self,
        id: light_core::ShowId,
        previous_id: Option<light_core::ShowId>,
    ) -> Result<ShowEntry, light_show::StoreError> {
        self.desk.lock().record_show_activation(id, previous_id)
    }

    pub(in crate::runtime) fn set_active_show(
        &self,
        id: Option<light_core::ShowId>,
    ) -> Result<(), light_show::StoreError> {
        self.desk.lock().set_active_show(id)
    }

    pub(in crate::runtime) fn setting(
        &self,
        key: &str,
    ) -> Result<Option<String>, light_show::StoreError> {
        self.desk.lock().setting(key)
    }

    /// Create a user record.
    ///
    /// Nothing in the desk does this any more: there is one programming user, and a surface that
    pub(in crate::runtime) fn settings_with_prefix(
        &self,
        prefix: &str,
    ) -> Result<Vec<(String, String)>, light_show::StoreError> {
        self.desk.lock().settings_with_prefix(prefix)
    }

    /// The persisted lock also contains a potentially multi-megabyte wallpaper.
    /// Serialize cache fills and changes under the same guard, always before
    /// the store mutex. A failed read must never cache an unlocked desk.
    pub(in crate::runtime) fn desk_locked(&self) -> bool {
        let mut locked = self.desk_locked.lock();
        if let Some((value, _)) = *locked {
            return value;
        }
        let value = match self.setting(DESK_LOCK_KEY) {
            Ok(Some(json)) => match serde_json::from_str::<DeskLockConfiguration>(&json) {
                Ok(config) => config.locked,
                Err(_) => return false,
            },
            Ok(None) => false,
            Err(_) => return false,
        };
        *locked = Some((value, Uuid::new_v4()));
        value
    }

    // A generation is valid only until the next successful settings write.
    pub(in crate::runtime) fn desk_lock_revision(&self) -> Option<Uuid> {
        self.desk_locked.lock().map(|(_, revision)| revision)
    }

    pub(in crate::runtime) fn remove_setting(
        &self,
        key: &str,
    ) -> Result<(), light_show::StoreError> {
        let lock = (key == DESK_LOCK_KEY).then(|| self.desk_locked.lock());
        self.desk.lock().remove_setting(key)?;
        if let Some(mut cached) = lock {
            *cached = None;
        }
        Ok(())
    }

    pub(in crate::runtime) fn set_setting(
        &self,
        key: &str,
        value: &str,
    ) -> Result<(), light_show::StoreError> {
        let lock = (key == DESK_LOCK_KEY).then(|| self.desk_locked.lock());
        self.desk.lock().set_setting(key, value)?;
        if let Some(mut cached) = lock {
            *cached = None;
        }
        Ok(())
    }

    pub(in crate::runtime) fn defer_session_save(
        &self,
        session: DeferredProgrammerPersistence,
    ) -> Result<(), String> {
        #[cfg(test)]
        {
            let programmer_json =
                serde_json::to_string(&session.programmer).map_err(|error| error.to_string())?;
            return self
                .desk
                .lock()
                .save_session(&PersistedSession {
                    id: session.id,
                    token: session.token,
                    programmer_json,
                    connected: session.connected,
                    updated_at: session.updated_at,
                })
                .map_err(|error| error.to_string());
        }
        #[cfg(not(test))]
        self.session_persistence.schedule(session)
    }

    #[cfg(test)]
    pub(in crate::runtime) fn persisted_sessions(
        &self,
    ) -> Result<Vec<PersistedSession>, light_show::StoreError> {
        self.desk.lock().persisted_sessions()
    }

    pub(in crate::runtime) fn delete_session(
        &self,
        id: SessionId,
    ) -> Result<bool, light_show::StoreError> {
        self.desk.lock().delete_session(id)
    }

    /// The desk. There is one; a caller naming an id from before the collapse still reaches it.
    pub(in crate::runtime) fn desk(&self) -> Result<ControlDesk, light_show::StoreError> {
        self.desk.lock().desk()
    }

    pub(in crate::runtime) fn client_desks(
        &self,
    ) -> Result<Vec<light_show::ClientDesk>, light_show::StoreError> {
        self.desk.lock().client_desks()
    }

    pub(in crate::runtime) fn resolve_client_desk(
        &self,
        client_id: Uuid,
    ) -> Result<ControlDesk, light_show::StoreError> {
        self.desk.lock().resolve_client_desk(client_id)
    }

    pub(in crate::runtime) fn touch_client(
        &self,
        client_id: Uuid,
    ) -> Result<(), light_show::StoreError> {
        self.desk.lock().touch_client(client_id)
    }

    pub(in crate::runtime) fn remove_client(
        &self,
        client_id: Uuid,
    ) -> Result<bool, light_show::StoreError> {
        self.desk.lock().remove_client(client_id)
    }

    pub(in crate::runtime) fn update_desk(
        &self,
        id: Uuid,
        name: &str,
        columns: u8,
        rows: u8,
        buttons: u8,
        surface_id: String,
        illumination: Option<[u8; 3]>,
        show_compact_encoders: Option<bool>,
    ) -> Result<ControlDesk, light_show::StoreError> {
        self.desk.lock().update_desk_with_screen_settings(
            id,
            name,
            columns,
            rows,
            buttons,
            surface_id,
            illumination,
            show_compact_encoders,
        )
    }

    pub(in crate::runtime) fn playback_surfaces(
        &self,
        desk_id: Uuid,
    ) -> Result<light_show::PlaybackSurfaceRegistry, light_show::StoreError> {
        self.desk.lock().playback_surfaces(desk_id)
    }
    pub(in crate::runtime) fn put_playback_surfaces(
        &self,
        desk_id: Uuid,
        surfaces: &light_show::PlaybackSurfaceRegistry,
    ) -> Result<(), light_show::StoreError> {
        self.desk.lock().put_playback_surfaces(desk_id, surfaces)
    }
    pub(in crate::runtime) fn update_playback_surface(
        &self,
        desk_id: Uuid,
        id: &str,
        edit: impl FnOnce(
            Option<light_show::PlaybackSurfaceConfiguration>,
        )
            -> Result<light_show::PlaybackSurfaceConfiguration, light_show::StoreError>,
    ) -> Result<(), light_show::StoreError> {
        let desk = self.desk.lock();
        let mut surfaces = desk.playback_surfaces(desk_id)?;
        let next = edit(surfaces.get(id).cloned())?;
        surfaces.insert(id.to_owned(), next);
        desk.put_playback_surfaces(desk_id, &surfaces)
    }
    pub(in crate::runtime) fn selected_playback_surface(
        &self,
        desk_id: Uuid,
    ) -> Result<String, light_show::StoreError> {
        self.desk.lock().selected_playback_surface(desk_id)
    }
    pub(in crate::runtime) fn select_playback_surface(
        &self,
        desk_id: Uuid,
        id: &str,
    ) -> Result<(), light_show::StoreError> {
        self.desk.lock().select_playback_surface(desk_id, id)
    }
    pub(in crate::runtime) fn set_playback_surface_page(
        &self,
        desk_id: Uuid,
        surface_id: &str,
        page: u8,
    ) -> Result<(), light_show::StoreError> {
        let desk = self.desk.lock();
        let mut surfaces = desk.playback_surfaces(desk_id)?;
        let surface = surfaces.get_mut(surface_id).ok_or_else(|| {
            light_show::StoreError::Invalid("Playback surface does not exist".into())
        })?;
        if !matches!(
            surface.page_source,
            light_show::PlaybackPageSource::Own { .. }
        ) {
            return Err(light_show::StoreError::Invalid(
                "Only an Own page selection can be changed directly".into(),
            ));
        }
        surface.page_source = light_show::PlaybackPageSource::Own { page };
        desk.put_playback_surfaces(desk_id, &surfaces)
    }
    pub(in crate::runtime) fn command_page(
        &self,
        desk_id: Uuid,
    ) -> Result<u8, light_show::StoreError> {
        let desk = self.desk.lock();
        let surfaces = desk.playback_surfaces(desk_id)?;
        let selected = desk.selected_playback_surface(desk_id)?;
        light_show::resolve_playback_surface_pages(&surfaces)?
            .get(&selected)
            .copied()
            .ok_or_else(|| {
                light_show::StoreError::Invalid("Selected Playback surface is missing".into())
            })
    }

    pub(in crate::runtime) fn selected_cue_list(
        &self,
        desk_id: Uuid,
        show_id: light_core::ShowId,
    ) -> Result<Option<light_core::CueListId>, light_show::StoreError> {
        self.desk.lock().selected_cue_list(desk_id, show_id)
    }
    pub(in crate::runtime) fn set_selected_cue_list(
        &self,
        desk_id: Uuid,
        show_id: light_core::ShowId,
        selected: Option<light_core::CueListId>,
    ) -> Result<(), light_show::StoreError> {
        self.desk
            .lock()
            .set_selected_cue_list(desk_id, show_id, selected)
    }

    pub(in crate::runtime) fn selected_playback(
        &self,
        desk_id: Uuid,
        show_id: light_core::ShowId,
    ) -> Result<Option<light_show::PlaybackSelection>, light_show::StoreError> {
        self.desk.lock().selected_playback(desk_id, show_id)
    }

    pub(in crate::runtime) fn set_selected_playback(
        &self,
        desk_id: Uuid,
        show_id: light_core::ShowId,
        playback: Option<light_show::PlaybackSelection>,
    ) -> Result<(), light_show::StoreError> {
        self.desk
            .lock()
            .set_selected_playback(desk_id, show_id, playback)
    }

    pub(in crate::runtime) fn put_screen(
        &self,
        desk_id: Uuid,
        screen: ScreenConfiguration,
    ) -> Result<ScreenConfiguration, light_show::StoreError> {
        self.desk.lock().put_screen(desk_id, screen)
    }

    pub(in crate::runtime) fn screens(
        &self,
    ) -> Result<Vec<ScreenConfiguration>, light_show::StoreError> {
        self.desk.lock().screens()
    }

    pub(in crate::runtime) fn screen(
        &self,
        id: Uuid,
    ) -> Result<Option<ScreenConfiguration>, light_show::StoreError> {
        self.desk.lock().screen(id)
    }

    pub(in crate::runtime) fn delete_screen(&self, id: Uuid) -> Result<(), light_show::StoreError> {
        self.desk.lock().delete_screen(id)
    }

    pub(in crate::runtime) fn programmer_control_surface(
        &self,
    ) -> Result<light_show::ProgrammerControlSurfaceConfiguration, light_show::StoreError> {
        self.desk.lock().programmer_control_surface()
    }

    pub(in crate::runtime) fn put_programmer_control_surface(
        &self,
        configuration: light_show::ProgrammerControlSurfaceConfiguration,
    ) -> Result<light_show::ProgrammerControlSurfaceConfiguration, light_show::StoreError> {
        self.desk
            .lock()
            .put_programmer_control_surface(configuration)
    }

    pub(in crate::runtime) fn bootstrap_desk_data(
        &self,
    ) -> (Option<ControlDesk>, Vec<light_show::ClientDesk>) {
        let desk = self.desk.lock();
        (desk.desk().ok(), desk.client_desks().unwrap_or_default())
    }

    #[cfg(test)]
    pub(in crate::runtime) fn ensure_default_show_available(&self) -> anyhow::Result<ShowEntry> {
        startup_state::ensure_default_show_available(&self.desk.lock(), &self.data_dir)
    }

    #[cfg(test)]
    pub(in crate::runtime) fn replace_desk_store(&self, desk: InstallationDeskStore) {
        *self.desk.lock() = desk;
    }

    pub(in crate::runtime) fn fixture_definitions(
        &self,
    ) -> Result<Vec<light_fixture::FixtureDefinition>, light_fixture::FixtureError> {
        self.fixture_library.lock().definitions()
    }

    pub(in crate::runtime) fn fixture_profiles(
        &self,
    ) -> Result<Vec<light_fixture::FixtureProfile>, light_fixture::FixtureError> {
        self.fixture_library.lock().profiles()
    }

    pub(in crate::runtime) fn visit_fixture_profiles(
        &self,
        visit: impl FnMut(light_fixture::FixtureProfile) -> Result<(), light_fixture::FixtureError>,
    ) -> Result<(), light_fixture::FixtureError> {
        self.fixture_library.lock().visit_profiles(visit)
    }

    pub(in crate::runtime) fn fixture_library_warnings(
        &self,
    ) -> Result<Vec<String>, light_fixture::FixtureError> {
        self.fixture_library.lock().migration_warnings()
    }

    pub(in crate::runtime) fn gel_catalogs(
        &self,
    ) -> Result<Vec<light_fixture::GelCatalog>, light_fixture::FixtureError> {
        self.fixture_library.lock().gel_catalogs()
    }

    pub(in crate::runtime) fn preview_gel_catalog_csv_import(
        &self,
        target: light_fixture::GelCatalogImportTarget,
        catalog_name: &str,
        csv: &[u8],
    ) -> Result<light_fixture::GelCatalogImportPreview, light_fixture::FixtureError> {
        self.fixture_library
            .lock()
            .preview_gel_catalog_csv_import(target, catalog_name, csv)
    }

    pub(in crate::runtime) fn confirm_gel_catalog_csv_import(
        &self,
        preview: &light_fixture::GelCatalogImportPreview,
    ) -> Result<light_fixture::GelCatalog, light_fixture::FixtureError> {
        self.fixture_library
            .lock()
            .confirm_gel_catalog_csv_import(preview)
    }

    #[cfg(test)]
    pub(in crate::runtime) fn fixture_profile(
        &self,
        id: light_core::FixtureId,
        revision: u32,
    ) -> Result<Option<light_fixture::FixtureProfile>, light_fixture::FixtureError> {
        self.fixture_library.lock().profile(id, revision)
    }

    #[cfg(test)]
    pub(in crate::runtime) fn fixture_profile_source_gdtf(
        &self,
        id: light_core::FixtureId,
        revision: u32,
    ) -> Result<Option<Vec<u8>>, light_fixture::FixtureError> {
        self.fixture_library
            .lock()
            .profile_source_gdtf(id, revision)
    }

    pub(in crate::runtime) fn fixture_profile_revisions(
        &self,
        id: light_core::FixtureId,
    ) -> Result<Vec<light_fixture::FixtureProfile>, light_fixture::FixtureError> {
        let library = self.fixture_library.lock();
        library
            .profile_revisions(id)?
            .into_iter()
            .map(|revision| {
                library.profile(id, revision)?.ok_or_else(|| {
                    light_fixture::FixtureError::Invalid(format!(
                        "fixture profile {id:?} revision {revision} disappeared"
                    ))
                })
            })
            .collect()
    }

    pub(in crate::runtime) fn fixture_profile_revision_documents(
        &self,
        id: light_core::FixtureId,
    ) -> Result<Vec<(u32, serde_json::Value)>, light_fixture::FixtureError> {
        let library = self.fixture_library.lock();
        library
            .profile_revisions(id)?
            .into_iter()
            .map(|revision| {
                library
                    .profile_revision_document(id, revision)?
                    .map(|document| (revision, document))
                    .ok_or_else(|| {
                        light_fixture::FixtureError::Invalid("fixture revision disappeared".into())
                    })
            })
            .collect()
    }

    pub(in crate::runtime) fn fixture_source_mapping_preferences(
        &self,
    ) -> Result<Vec<light_fixture::FixtureSourceMappingPreference>, light_fixture::FixtureError>
    {
        self.fixture_library.lock().source_mapping_preferences()
    }

    pub(in crate::runtime) fn set_fixture_source_mapping_preference(
        &self,
        source_format: &str,
        source_attribute: &str,
        target_attribute: Option<&str>,
    ) -> Result<Option<light_fixture::FixtureSourceMappingPreference>, light_fixture::FixtureError>
    {
        self.fixture_library.lock().set_source_mapping_preference(
            source_format,
            source_attribute,
            target_attribute,
        )
    }

    pub(in crate::runtime) fn save_fixture_profile(
        &self,
        profile: light_fixture::FixtureProfile,
        expected_revision: u32,
    ) -> Result<light_fixture::FixtureProfile, light_fixture::FixtureError> {
        self.fixture_library
            .lock()
            .save_profile(profile, expected_revision)
    }

    pub(in crate::runtime) fn publish_fixture_profile_revision(
        &self,
        profile: &light_fixture::FixtureProfile,
    ) -> Result<bool, light_fixture::FixtureError> {
        self.fixture_library
            .lock()
            .publish_profile_revision(profile)
    }

    pub(in crate::runtime) fn save_fixture_profile_with_gdtf(
        &self,
        profile: light_fixture::FixtureProfile,
        expected_revision: u32,
        source: &[u8],
    ) -> Result<light_fixture::FixtureProfile, light_fixture::FixtureError> {
        self.fixture_library.lock().save_profile_with_source_gdtf(
            profile,
            expected_revision,
            source,
        )
    }

    pub(in crate::runtime) fn delete_fixture_profile(
        &self,
        id: light_core::FixtureId,
        revision: u32,
    ) -> Result<bool, light_fixture::FixtureError> {
        self.fixture_library.lock().delete_profile(id, revision)
    }

    pub(in crate::runtime) fn matching_installed_fixture_profile(
        &self,
        profile: &light_fixture::FixtureProfile,
    ) -> Result<Option<light_fixture::FixtureProfile>, light_fixture::FixtureError> {
        self.fixture_library
            .lock()
            .matching_installed_fixture_profile(profile)
    }

    pub(in crate::runtime) fn import_fixture_package(
        &self,
        package: &[u8],
    ) -> Result<light_fixture::FixtureProfile, light_fixture::FixtureError> {
        self.fixture_library.lock().import_fixture_package(package)
    }

    pub(in crate::runtime) fn attach_fixture_profile_gdtf(
        &self,
        id: light_core::FixtureId,
        revision: u32,
        source: &[u8],
    ) -> Result<bool, light_fixture::FixtureError> {
        self.fixture_library
            .lock()
            .set_profile_source_gdtf(id, revision, source)
    }

    pub(in crate::runtime) fn import_fixture_definition(
        &self,
        definition: &light_fixture::FixtureDefinition,
    ) -> Result<light_fixture::FixtureDefinition, light_fixture::FixtureError> {
        let json = serde_json::to_string(definition)?;
        self.fixture_library.lock().import_json(&json)
    }

    pub(in crate::runtime) fn delete_fixture_definition(
        &self,
        id: light_core::FixtureId,
        revision: u32,
    ) -> Result<bool, light_fixture::FixtureError> {
        self.fixture_library.lock().delete(id, revision)
    }

    pub(in crate::runtime) fn export_fixture_package(
        &self,
        id: light_core::FixtureId,
        revision: u32,
    ) -> Result<Option<(light_fixture::FixtureProfile, Vec<u8>)>, light_fixture::FixtureError> {
        let library = self.fixture_library.lock();
        let Some(profile) = library.profile(id, revision)? else {
            return Ok(None);
        };
        let Some(package) = library.export_fixture_package(id, revision)? else {
            return Ok(None);
        };
        Ok(Some((profile, package)))
    }

    pub(in crate::runtime) fn fixture_source_gdtf(
        &self,
        id: light_core::FixtureId,
        revision: u32,
    ) -> Result<Option<Vec<u8>>, light_fixture::FixtureError> {
        self.fixture_library.lock().source_gdtf(id, revision)
    }

    pub(in crate::runtime) fn fixture_source_gdtf_with_evidence(
        &self,
        id: light_core::FixtureId,
        revision: u32,
    ) -> Result<Option<light_fixture::FixtureGdtfSource>, light_fixture::FixtureError> {
        self.fixture_library
            .lock()
            .source_gdtf_with_evidence(id, revision)
    }

    pub(in crate::runtime) fn fixture_profile_revision_document(
        &self,
        id: light_core::FixtureId,
        revision: u32,
    ) -> Result<Option<serde_json::Value>, light_fixture::FixtureError> {
        self.fixture_library
            .lock()
            .profile_revision_document(id, revision)
    }
}
