#![forbid(unsafe_code)]

//! Media Server domain.
//!
//! This crate owns the authoritative Media state model and the pure behavior that describes it:
//! output identity, the layer and master state, and the canonical DMX personality that Art-Net,
//! sACN, the HTTP API, UI metadata, tests, and GDTF all read from.
//!
//! It deliberately holds no protocol, HTTP, filesystem, decoder, GPU, or operating-system types.
//! Anything that talks to the outside world lives in an adapter and translates into the typed
//! commands this crate defines. It reads no clock either: adapters stamp commands, and the
//! reducer only compares timestamps.

pub mod address;
pub mod audio;
pub mod authored_tempo;
pub mod blend;
pub mod builtin_models;
pub mod catalog;
pub mod clock;
pub mod color;
pub mod command;
pub mod display_region;
pub mod dmx;
pub mod effect_library;
pub mod effect_parameters;
pub mod slice_grid;
pub use slice_grid::{BEAT_SLICE_GRID_EFFECT, BeatSliceGridParameters};
pub mod geometry;
pub mod layer;
mod layer_effects;
pub mod master;
pub mod model_library;
pub mod model_preview;
pub mod model_projection;
pub mod outline_effect;
pub mod output;
pub mod personality;
pub mod pixel_map;
pub mod playback;
pub mod playlist;
pub mod presentation;
pub mod schedule;
pub mod speed;
pub mod state;
pub mod tempo;
pub mod text;
pub mod text_catalog;
pub mod timeline;
pub mod visualizer;
pub mod visualizer_channels;

#[cfg(test)]
mod tests;

pub use address::{AddressClass, AssetId, MediaAddress};
pub use audio::{Analysis, Instrument, Instruments, Tuning};
pub use blend::{BlendMode, LayerBlend, strobe_lit};
pub use builtin_models::BuiltinModel;
pub use catalog::{
    CatalogError, CatalogFolder, CatalogItem, CatalogLocation, CatalogSnapshot, ItemKind,
};
pub use clock::{MeasuredCadence, RenderClock};
pub use color::{FlipMirror, MediaColor, REC709_LUMINANCE, Tint, linear_to_srgb, srgb_to_linear};
pub use command::{
    Command, CommandKind, CommandSource, ControlOwnership, LayerControls, MasterControls, Timestamp,
};
pub use effect_library::{
    EffectLibrary, EffectLibraryError, EffectPreset, OUTLINE_PRESET_NAME, OUTLINE_PRESET_SLOT,
};
pub use effect_parameters::{
    EffectParameterBounds, FEEDBACK_PARAMETER_IDS, effect_parameter_bounds, effect_parameter_ids,
};
pub use geometry::{LayerTransform, Point, Size};
pub use layer::{
    ANALOG_TV_EFFECT, AnalogTvParameters, BEAT_FORM_FLASH_EFFECT, BEAT_GRID_WAVE_EFFECT,
    BEAT_MOVE_EFFECT, BEAT_SCALE_TURN_EFFECT, BEAT_SCAN_EFFECT, BLUR_EFFECT,
    BeatFormFlashParameters, BeatGridWaveOrigin, BeatGridWaveParameters, BeatMoveDirection,
    BeatMoveParameters, BeatScaleTurnParameters, BeatScanEdge, BeatScanParameters, BeatSource,
    BlurParameters, BlurType, DIGITAL_TV_EFFECT, DRAWN_IMAGE_EFFECT, DigitalTvParameters,
    DrawnImageParameters, EffectBankState, EffectSlot, FEEDBACK_EFFECT, FeedbackMotion,
    FeedbackParameters, KALEIDOSCOPE_EFFECT, KaleidoscopeParameters, LayerState, MaskSource,
    MaskState, ModelMapping, OPACITY_CYCLE_EFFECT, OpacityCycleInterval, RASTERIZE_EFFECT,
    RasterizeMode, RasterizeParameters, ScalingMode, SourceFailure, SourceStatus,
};
pub use master::{BeatRatio, MasterShaper, MasterState};
pub use model_library::{
    ModelEntry, ModelGeometry, ModelGeometryError, ModelLibrary, ModelLibraryError, ModelStatus,
    ModelVertex,
};
pub use outline_effect::{OUTLINE_EFFECT, OutlineParameters};
pub use output::{OutputId, OutputName, PresentationMode};
pub use personality::{LayerPersonality, SlotFootprint, StartAddressError};
pub use playback::{OnceEndState, PlayMode};
pub use speed::SpeedMultiplier;
pub use state::{Applied, MediaState, OutputState, apply};
pub use tempo::{
    OutputTempo, ResolvedTempo, SpeedGroupId, SpeedGroupSnapshot, TempoSource, effective_rate,
    resolve_tempo,
};
pub use text::{Countdown, TextEntry, TextKind, Visibility};
pub use text_catalog::{Alignment, TextCatalog, TextCatalogError, TextSlot, TextStyle};
pub use timeline::{MediaTiming, Presentation};
pub use visualizer::{
    ALL_KINDS, GeneratedCatalog, GeneratedCatalogError, GeneratedEntry, Parameter,
    VisualizerConfiguration, VisualizerKind, VisualizerParameters,
};
pub use visualizer_channels::{VisualizerChannel, VisualizerTuning};
