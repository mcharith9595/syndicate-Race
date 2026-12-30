use engine_physics::VehicleSpec;
use serde::{Deserialize, Serialize};

pub mod racer;

pub use racer::{
    detect_drafting, AiDecisionTelemetry, AiPoolManager, AiProfile, NoMercyAiDriver, RampEntry,
    ShortcutOption, SlipstreamContact, TrackWaypoint, MAX_ZONE0_VEHICLES,
};

/// Pure-math representation used while an AI racer or police unit is in OutOfBubbleSpline.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SplineAgent {
    pub entity_id: u32,
    pub track_s_m: f32,
    pub speed_mps: f32,
    pub lap: u32,
    pub skill_factor: f32, // [0.88..=0.99] affects braking precision, never vehicle physics
}

impl SplineAgent {
    /// Advances lap progress strictly within the vehicle's real top_speed_kmh and acceleration envelope.
    pub fn tick_1d(&mut self, dt: f32, track_len_m: f32, spec: &VehicleSpec, upcoming_curvature: f32) {
        let top_mps = spec.top_speed_kmh / 3.6;
        let corner_cap = if upcoming_curvature > 0.002 {
            let r = 1.0 / upcoming_curvature;
            ((spec.tire_mu_dry * 9.81 * r).sqrt() * self.skill_factor).min(top_mps)
        } else {
            top_mps
        };

        // Approximate true acceleration from 0-100 km/h benchmark
        let avg_accel = (27.78 / spec.accel_0_100_s.max(1.8)) * 0.85;
        if self.speed_mps < corner_cap {
            self.speed_mps = (self.speed_mps + avg_accel * dt).min(corner_cap);
        } else {
            let brake_dec = (spec.brake_force_n / spec.mass_kg) * self.skill_factor;
            self.speed_mps = (self.speed_mps - brake_dec * dt).max(corner_cap);
        }

        self.track_s_m += self.speed_mps * dt;
        if track_len_m > 1.0 && self.track_s_m >= track_len_m {
            self.track_s_m -= track_len_m;
            self.lap += 1;
        }
    }
}
