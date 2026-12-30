use engine_physics::{MetaCategory, PerformanceTier};
use engine_pursuit::HeatLevel;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum WeatherPreset {
    ClearDay,
    GoldenHour,
    OvercastDusk,
    LightRain,
    HeavyMonsoon,
    DenseFog,
    BlizzardSnow,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum RaceMode {
    SingleLapSprint { distance_km: f32 },
    TwoLapCircuit { laps: u8 },
    SpeedTrap { checkpoint_targets_kmh: Vec<f32> },
    SpeedCross { target_avg_kmh: f32 },
    TestDrive { benchmark_targets_kmh: Vec<f32>, live_telemetry: bool },
    PursuitEscape { min_heat: HeatLevel, survive_seconds: u32 },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VehicleClassGate {
    pub allowed_tiers: Vec<PerformanceTier>,
    pub allowed_categories: Vec<MetaCategory>,
    pub min_pi: u16,
    pub max_pi: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CareerStage {
    pub stage_number: u8, // 1..=10
    pub title: String,
    pub region: String,
    pub map_id: String,
    pub weather: WeatherPreset,
    pub mode: RaceMode,
    pub gate: VehicleClassGate,
    pub police_heat: Option<HeatLevel>,
    pub stunt_target_barrel_rolls: u8,
    pub required_flags: u8,
}
