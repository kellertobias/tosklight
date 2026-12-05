//! A show this desk has just created takes the desk's defaults for new shows. The file is new and
//! not yet the loaded show, so it is written directly, like the packaged default show.

use super::*;

pub(super) fn initialise_new_show(
    state: &AppState,
    path: &std::path::Path,
    name: &str,
) -> Result<(), ApiError> {
    let model = state
        .installation
        .configuration()
        .color_programming_model_default;
    if model == light_core::ColorProgrammingModel::Direct {
        initialise_show(path, name).map_err(ApiError::store)?;
        return Ok(());
    }

    let mut attributes = light_core::AttributeConfiguration::recommended();
    attributes.color_model = model;
    ActiveShowRepository::create_with_attribute_configuration(path, name, &attributes)
        .map_err(ApiError::store)
}

/// Applies the same desk default after the bundled stage template is written.
pub(super) fn apply_new_show_defaults_to_seeded_show(
    state: &AppState,
    path: &std::path::Path,
) -> Result<(), ApiError> {
    let model = state
        .installation
        .configuration()
        .color_programming_model_default;
    if model == light_core::ColorProgrammingModel::Direct {
        // Direct is what a show without the setting means; writing it would change nothing.
        return Ok(());
    }
    let repository = ActiveShowRepository::open(path).map_err(ApiError::store)?;
    let document = repository.portable_document().map_err(ApiError::store)?;
    let existing = document.object(
        super::attribute_configuration::ATTRIBUTE_CONFIGURATION_KIND,
        super::attribute_configuration::ATTRIBUTE_CONFIGURATION_ID,
    );
    let mut body = match existing {
        Some(object) => object.body().clone(),
        None => serde_json::to_value(light_core::AttributeConfiguration::recommended())
            .map_err(|error| ApiError::internal(error.to_string()))?,
    };
    body["color_model"] =
        serde_json::to_value(model).map_err(|error| ApiError::internal(error.to_string()))?;
    repository
        .put_object(
            super::attribute_configuration::ATTRIBUTE_CONFIGURATION_KIND,
            super::attribute_configuration::ATTRIBUTE_CONFIGURATION_ID,
            &body,
            existing.map_or(0, |object| object.revision()),
        )
        .map_err(ApiError::store)?;
    Ok(())
}
