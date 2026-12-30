use serde::{Deserialize, Serialize};

pub mod tactics;

pub use tactics::{
    PoliceUnitKind, PoliceUnitState, PursuitBreaker, PursuitDirector, PursuitEvents, Roadblock,
    SpikeStrip, Zone0VehiclePool, MAX_PURSUIT_ZONE0_UNITS,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum HeatLevel {
    Heat1Patrol = 1,
    Heat2Cruisers = 2,
    Heat3Interceptors = 3,
    Heat4RhinoSuvs = 4,
    Heat5Exotics = 5,
    Heat6Lockdown = 6,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PursuitPhase {
    Inactive,
    ActiveChase,
    EvadeCooldown,
    Busted,
    Escaped,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TacticalAction {
    ShadowTrail,
    RollingRoadblock,
    StaticRoadblock,
    SpikeStripDeploy,
    PitManeuver,
    RhinoRamCharge,
    BoxAndPin,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PursuitState {
    pub heat: HeatLevel,
    pub phase: PursuitPhase,
    pub active_units: u32,
    pub busted_meter: f32,   // 0..1 fills when pinned near 0 km/h
    pub cooldown_meter: f32, // 0..1 fills outside police line-of-sight cones
    pub total_bounty: u64,
    pub roadblocks_passed: u32,
    pub pursuit_breakers_hit: u32,
    pub tire_punctured: [bool; 4], // Spike-strip damage -> severe Pacejka grip penalty
}

impl Default for PursuitState {
    fn default() -> Self {
        Self {
            heat: HeatLevel::Heat1Patrol,
            phase: PursuitPhase::Inactive,
            active_units: 0,
            busted_meter: 0.0,
            cooldown_meter: 0.0,
            total_bounty: 0,
            roadblocks_passed: 0,
            pursuit_breakers_hit: 0,
            tire_punctured: [false; 4],
        }
    }
}
