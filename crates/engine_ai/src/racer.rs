use engine_physics::{DriverControl, VehicleSpec};
use glam::Vec3;
use serde::{Deserialize, Serialize};

use crate::SplineAgent;

/// Shared runtime ceiling keeping total active physics/GPU vehicles strictly <= 16.
pub const MAX_ZONE0_VEHICLES: usize = 16;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackWaypoint {
    pub position: Vec3,
    pub half_width_m: f32,
    pub curvature_inv_m: f32, // 1 / radius (0 = straight)
    pub surface_mu: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShortcutOption {
    pub id: String,
    pub entry_waypoint: usize,
    pub exit_waypoint: usize,
    pub entry_pos: Vec3,
    pub exit_pos: Vec3,
    pub estimated_gain_s: f32,
    pub risk_factor: f32, // 0..1 barrier / narrow dirt risk
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RampEntry {
    pub id: String,
    pub position: Vec3,
    pub forward: Vec3,
    pub half_width_m: f32,
    pub is_barrel_roll: bool,
    pub min_launch_mps: f32,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
pub struct SlipstreamContact {
    pub active: bool,
    pub tow_strength: f32, // 0..1 aerodynamic drag reduction behind rival
    pub target_id: u32,
    pub overtake_side: f32, // -1.0 left, +1.0 right
}

/// Detects aerodynamic slipstream behind a leading vehicle without artificial speed boosts.
pub fn detect_drafting(
    self_pos: Vec3,
    self_fwd: Vec3,
    self_speed_mps: f32,
    others: &[(u32, Vec3, f32)],
) -> SlipstreamContact {
    let fwd = self_fwd.normalize_or_zero();
    let right = Vec3::new(fwd.z, 0.0, -fwd.x).normalize_or_zero();
    let mut best = SlipstreamContact::default();

    if self_speed_mps < 22.0 {
        return best;
    }

    for &(other_id, other_pos, other_speed_mps) in others {
        let delta = other_pos - self_pos;
        let along = delta.dot(fwd);
        let lateral = delta.dot(right);
        if along > 5.0 && along < 34.0 && lateral.abs() < 2.5 && other_speed_mps > 16.0 {
            let dist_norm = 1.0 - ((along - 5.0) / 29.0).clamp(0.0, 1.0);
            let lat_norm = 1.0 - (lateral.abs() / 2.5).clamp(0.0, 1.0);
            let strength = (dist_norm * 0.72 + lat_norm * 0.28).clamp(0.0, 1.0);
            if strength > best.tow_strength {
                best = SlipstreamContact {
                    active: true,
                    tow_strength: strength,
                    target_id: other_id,
                    overtake_side: if lateral >= 0.0 { -1.0 } else { 1.0 },
                };
            }
        }
    }

    best
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiProfile {
    pub aggression: f32,       // 0..1 shortcut & slingshot willingness
    pub braking_precision: f32,// 0.88..0.99 (never exceeds real tire grip)
    pub ramp_affinity: f32,    // 0..1 willingness to align for barrel-roll ramps
    pub reaction_lookahead_m: f32,
}

impl Default for AiProfile {
    fn default() -> Self {
        Self {
            aggression: 0.82,
            braking_precision: 0.96,
            ramp_affinity: 0.78,
            reaction_lookahead_m: 38.0,
        }
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct AiDecisionTelemetry {
    pub drafting: bool,
    pub taking_shortcut: bool,
    pub aligning_barrel_roll: bool,
    pub target_speed_mps: f32,
}

/// Equal-physics racing AI outputting the exact same DriverControl struct as the human player.
#[derive(Debug, Clone)]
pub struct NoMercyAiDriver {
    pub entity_id: u32,
    pub profile: AiProfile,
    pub current_waypoint: usize,
    pub active_shortcut: Option<usize>,
    pub last_telemetry: AiDecisionTelemetry,
}

impl NoMercyAiDriver {
    pub fn new(entity_id: u32, profile: AiProfile) -> Self {
        Self {
            entity_id,
            profile,
            current_waypoint: 0,
            active_shortcut: None,
            last_telemetry: AiDecisionTelemetry::default(),
        }
    }

    pub fn decide_control(
        &mut self,
        pos: Vec3,
        fwd: Vec3,
        speed_mps: f32,
        spec: &VehicleSpec,
        track: &[TrackWaypoint],
        shortcuts: &[ShortcutOption],
        ramps: &[RampEntry],
        nearby_opponents: &[(u32, Vec3, f32)],
    ) -> DriverControl {
        if track.is_empty() {
            return DriverControl::default();
        }

        let fwd_n = fwd.normalize_or_zero();
        let right_n = Vec3::new(fwd_n.z, 0.0, -fwd_n.x).normalize_or_zero();

        // Advance waypoint index when close
        let wp = &track[self.current_waypoint % track.len()];
        if pos.distance(wp.position) < 16.0 {
            self.current_waypoint = (self.current_waypoint + 1) % track.len();
            if let Some(sc_idx) = self.active_shortcut {
                if let Some(sc) = shortcuts.get(sc_idx) {
                    if self.current_waypoint == sc.exit_waypoint {
                        self.active_shortcut = None;
                    }
                }
            }
        }

        // Branching NFS-style shortcut selection
        if self.active_shortcut.is_none() {
            for (idx, sc) in shortcuts.iter().enumerate() {
                if sc.entry_waypoint == self.current_waypoint
                    && sc.estimated_gain_s > 0.35
                    && self.profile.aggression >= sc.risk_factor * 0.9
                    && pos.distance(sc.entry_pos) < 85.0
                {
                    self.active_shortcut = Some(idx);
                    break;
                }
            }
        }

        let mut target_pos = track[self.current_waypoint % track.len()].position;
        let taking_shortcut = self.active_shortcut.is_some();
        if let Some(sc_idx) = self.active_shortcut {
            if let Some(sc) = shortcuts.get(sc_idx) {
                let to_entry = pos.distance(sc.entry_pos);
                target_pos = if to_entry > 18.0 { sc.entry_pos } else { sc.exit_pos };
            }
        }

        // Barrel-roll ramp alignment check
        let mut aligning_barrel_roll = false;
        for ramp in ramps {
            if !ramp.is_barrel_roll || self.profile.ramp_affinity < 0.4 {
                continue;
            }
            let delta = ramp.position - pos;
            let dist = delta.dot(fwd_n);
            let lat = delta.dot(right_n);
            if dist > 4.0 && dist < 56.0 && lat.abs() < ramp.half_width_m + 6.5 {
                if speed_mps >= ramp.min_launch_mps * 0.85 {
                    // Aim slightly toward the raised lip edge to guarantee a clean barrel roll
                    target_pos = ramp.position + right_n * (ramp.half_width_m * 0.28);
                    aligning_barrel_roll = true;
                    break;
                }
            }
        }

        // Drafting / slipstream slingshot
        let slip = detect_drafting(pos, fwd_n, speed_mps, nearby_opponents);
        if slip.active && !aligning_barrel_roll {
            let slingshot_bias = if slip.tow_strength > 0.78 {
                slip.overtake_side * 2.8
            } else {
                0.0
            };
            target_pos += right_n * slingshot_bias;
        }

        // Compute honest physics corner speed cap (zero artificial acceleration/rubber-banding)
        let next_wp = &track[(self.current_waypoint + 1) % track.len()];
        let top_mps = spec.top_speed_kmh / 3.6;
        let mu = next_wp.surface_mu.max(0.25);
        let target_speed_mps = if next_wp.curvature_inv_m > 0.0025 {
            let r = 1.0 / next_wp.curvature_inv_m;
            ((mu * 9.81 * r).sqrt() * self.profile.braking_precision).min(top_mps)
        } else {
            top_mps
        };

        let to_target = (target_pos - pos).normalize_or_zero();
        let steer = to_target.dot(right_n).clamp(-1.0, 1.0) * 1.65;
        let steer = steer.clamp(-1.0, 1.0);

        let speed_err = target_speed_mps - speed_mps;
        let (throttle, brake) = if speed_err >= -0.8 {
            ((speed_err / 6.0 + 0.65).clamp(0.0, 1.0), 0.0)
        } else {
            (0.0, ((-speed_err) / 10.0).clamp(0.0, 1.0))
        };

        let handbrake = next_wp.curvature_inv_m > 0.032 && speed_mps > target_speed_mps * 1.18;

        self.last_telemetry = AiDecisionTelemetry {
            drafting: slip.active,
            taking_shortcut,
            aligning_barrel_roll,
            target_speed_mps,
        };

        DriverControl {
            throttle,
            brake,
            steer,
            handbrake,
            gear_shift: 0,
        }
    }
}

/// Manages active Zone-0 AI drivers (capped <= 16 total with police) alongside out-of-view 1D spline rivals.
#[derive(Debug, Default)]
pub struct AiPoolManager {
    pub zone0_drivers: Vec<NoMercyAiDriver>,
    pub spline_rivals: Vec<SplineAgent>,
}

impl AiPoolManager {
    pub fn with_capacity(zone0_count: usize, spline_count: usize) -> Self {
        let clamped_z0 = zone0_count.min(MAX_ZONE0_VEHICLES);
        let zone0_drivers = (0..clamped_z0)
            .map(|i| {
                let profile = AiProfile {
                    aggression: 0.72 + (i as f32 * 0.04).min(0.26),
                    braking_precision: 0.91 + (i as f32 * 0.015).min(0.08),
                    ramp_affinity: 0.65 + (i as f32 * 0.05).min(0.32),
                    reaction_lookahead_m: 36.0 + (i as f32 * 2.0),
                };
                NoMercyAiDriver::new(100 + i as u32, profile)
            })
            .collect();

        let spline_rivals = (0..spline_count)
            .map(|i| SplineAgent {
                entity_id: 500 + i as u32,
                track_s_m: (i as f32) * 35.0,
                speed_mps: 28.0,
                lap: 1,
                skill_factor: 0.89 + (i as f32 * 0.02).min(0.09),
            })
            .collect();

        Self {
            zone0_drivers,
            spline_rivals,
        }
    }

    /// Steps all out-of-view spline rivals with honest physical velocity caps.
    pub fn tick_spline_pool(&mut self, dt: f32, track_len_m: f32, spec: &VehicleSpec, curvature: f32) {
        for rival in &mut self.spline_rivals {
            rival.tick_1d(dt, track_len_m, spec, curvature);
        }
    }

    pub fn active_zone0_count(&self) -> usize {
        self.zone0_drivers.len()
    }
}
