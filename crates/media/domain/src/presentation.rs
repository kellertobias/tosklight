//! Editable scene data for the rendered stills in a Pixel playlist.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{AssetId, playlist::PlaylistEntry};

const CANVAS_WIDTH: f32 = 1920.0;
const CANVAS_HEIGHT: f32 = 1080.0;
const MAX_SLIDES: usize = 100;
const MAX_ELEMENTS_PER_SLIDE: usize = 128;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Presentation {
    pub slides: Vec<PresentationSlide>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresentationSlide {
    /// Also used by the playlist entry that references this slide's published still.
    pub id: Uuid,
    pub name: String,
    pub background: String,
    /// Paint order, from the background toward the viewer.
    pub elements: Vec<PresentationElement>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PresentationElementKind {
    Rectangle,
    Circle,
    Line,
    Text,
    Image,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresentationElement {
    pub id: Uuid,
    pub kind: PresentationElementKind,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<String>,
    pub stroke_width: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_family: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_size: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_asset_id: Option<AssetId>,
}

impl Presentation {
    /// Validate the editor document and its correspondence with the scheduler's stills.
    pub fn validate(&self, entries: &[PlaylistEntry]) -> Result<(), String> {
        if self.slides.len() > MAX_SLIDES {
            return Err(format!(
                "a presentation can have at most {MAX_SLIDES} slides"
            ));
        }
        if self.slides.len() != entries.len() {
            return Err("presentation slides must have one matching playlist entry each".into());
        }
        for (index, (slide, entry)) in self.slides.iter().zip(entries).enumerate() {
            let number = index + 1;
            if slide.id != entry.id {
                return Err(format!(
                    "slide {number} and its playlist entry must have the same ID"
                ));
            }
            if !entry.hold_millis.is_some_and(|hold| hold > 0) {
                return Err(format!(
                    "slide {number} must have a positive display duration"
                ));
            }
            slide
                .validate()
                .map_err(|error| format!("slide {number}: {error}"))?;
        }
        Ok(())
    }
}

impl PresentationSlide {
    fn validate(&self) -> Result<(), String> {
        validate_label("name", &self.name, 120)?;
        validate_color("background", &self.background)?;
        if self.elements.len() > MAX_ELEMENTS_PER_SLIDE {
            return Err(format!(
                "a slide can have at most {MAX_ELEMENTS_PER_SLIDE} elements"
            ));
        }
        let mut ids = HashSet::new();
        for (index, element) in self.elements.iter().enumerate() {
            if element.id.is_nil() || !ids.insert(element.id) {
                return Err("element IDs must be nonempty and unique within their slide".into());
            }
            element
                .validate()
                .map_err(|error| format!("element {}: {error}", index + 1))?;
        }
        Ok(())
    }
}

impl PresentationElement {
    fn validate(&self) -> Result<(), String> {
        for (name, value, min, max) in [
            ("x", self.x, -CANVAS_WIDTH, CANVAS_WIDTH),
            ("y", self.y, -CANVAS_HEIGHT, CANVAS_HEIGHT),
            ("width", self.width, 0.0, CANVAS_WIDTH),
            ("height", self.height, 0.0, CANVAS_HEIGHT),
            ("strokeWidth", self.stroke_width, 0.0, 256.0),
        ] {
            validate_range(name, value, min, max)?;
        }
        for (name, color) in [("fill", &self.fill), ("stroke", &self.stroke)] {
            if let Some(color) = color {
                validate_color(name, color)?;
            }
        }
        if self
            .text
            .as_ref()
            .is_some_and(|text| text.chars().count() > 4000)
        {
            return Err("text must be at most 4000 characters".into());
        }
        if let Some(font) = &self.font_family {
            validate_label("fontFamily", font, 120)?;
        }
        if let Some(size) = self.font_size {
            validate_range("fontSize", size, 1.0, CANVAS_HEIGHT)?;
        }
        if self.image_asset_id.is_some_and(|id| id.as_uuid().is_nil()) {
            return Err("imageAssetId must be a nonempty UUID".into());
        }
        Ok(())
    }
}

fn validate_label(name: &str, value: &str, max_chars: usize) -> Result<(), String> {
    if value.trim().is_empty()
        || value.chars().count() > max_chars
        || value.chars().any(char::is_control)
    {
        return Err(format!(
            "{name} must have between 1 and {max_chars} printable characters"
        ));
    }
    Ok(())
}

fn validate_color(name: &str, value: &str) -> Result<(), String> {
    let valid = value.strip_prefix('#').is_some_and(|hex| {
        matches!(hex.len(), 3 | 4 | 6 | 8) && hex.bytes().all(|byte| byte.is_ascii_hexdigit())
    });
    if !valid {
        return Err(format!("{name} must be a hex color such as #102030"));
    }
    Ok(())
}

fn validate_range(name: &str, value: f32, min: f32, max: f32) -> Result<(), String> {
    if !(min..=max).contains(&value) {
        return Err(format!("{name} must be finite and between {min} and {max}"));
    }
    Ok(())
}
