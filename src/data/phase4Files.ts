import type { BlueprintFile } from './phase1Files';

export const PHASE4_FILES: BlueprintFile[] = [
  {
    path: 'crates/engine_ai/Cargo.toml',
    crateGroup: 'engine_ai',
    lang: 'toml',
    summary: 'AI crate manifest adding glam for drafting cones, shortcut geometry, and barrel-roll ramp alignment.',
    content: `[package]
name = "engine_ai"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
engine_physics = { path = "../engine_physics" }
glam.workspace = true
serde.workspace = true
`,
  },
  {
    path: 'crates/engine_ai/src/racer.rs',
    crateGroup: 'engine_ai',
    lang: 'rust',
    summary:
      'Equal-physics No-Mercy racing AI (zero rubber-banding) with drafting/slipstream detection, NFS shortcut selection, barrel-roll ramp alignment, and Zone-0/spline pool cap (<= 16).',
    content: `use engine_physics::{DriverControl, VehicleSpec};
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
`,
  },
  {
    path: 'crates/engine_ai/src/lib.rs',
    crateGroup: 'engine_ai',
    lang: 'rust',
    summary:
      'Preserves Phase 1 SplineAgent 1D tick and exports Phase 4 equal-physics NoMercyAiDriver, drafting, shortcuts, and ramp alignment.',
    content: `use engine_physics::VehicleSpec;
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
`,
  },
  {
    path: 'crates/engine_pursuit/Cargo.toml',
    crateGroup: 'engine_pursuit',
    lang: 'toml',
    summary: 'Pursuit crate manifest adding glam for Rhino intercepts, spike strips, LOS cones, and roadblock geometry.',
    content: `[package]
name = "engine_pursuit"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
glam.workspace = true
serde.workspace = true
`,
  },
  {
    path: 'crates/engine_pursuit/src/tactics.rs',
    crateGroup: 'engine_pursuit',
    lang: 'rust',
    summary:
      'Heat 1–6 police director, Rhino charges, spike strips, rolling roadblocks, PIT maneuvers, pursuit breakers, cooldown/bust timers, and <= 16 Zone-0 pool cap.',
    content: `use glam::Vec3;
use serde::{Deserialize, Serialize};

use crate::{HeatLevel, PursuitPhase, PursuitState, TacticalAction};

/// Hard ceiling across racers + police active simultaneously inside Zone 0.
pub const MAX_PURSUIT_ZONE0_UNITS: usize = 16;

/// Official Syndicate Race rule: EMP weapons are strictly disabled across all stages.
pub const EMP_WEAPONS_ENABLED: bool = false;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PoliceUnitKind {
    /// Stage 1 India classic retro patrol Jeep (physical ramming & roadblocks, zero EMPs).
    RetroPoliceJeep,
    /// Stage 1 India classic retro patrol motorbike (tight traffic chase & flanking).
    RetroPoliceBike,
    PatrolSedan,
    Interceptor,
    RhinoSuv,
    ExoticEnforcer,
    LockdownUnit,
}

impl PoliceUnitKind {
    pub fn for_heat(heat: HeatLevel, slot: usize) -> Self {
        match heat {
            HeatLevel::Heat1Patrol => {
                if slot % 2 == 0 { Self::RetroPoliceJeep } else { Self::RetroPoliceBike }
            }
            HeatLevel::Heat2Cruisers => {
                if slot % 3 == 0 { Self::Interceptor } else { Self::RetroPoliceJeep }
            }
            HeatLevel::Heat3Interceptors => {
                if slot % 2 == 0 { Self::Interceptor } else { Self::PatrolSedan }
            }
            HeatLevel::Heat4RhinoSuvs => {
                if slot % 4 == 0 { Self::RhinoSuv } else { Self::Interceptor }
            }
            HeatLevel::Heat5Exotics => match slot % 4 {
                0 => Self::RhinoSuv,
                1 => Self::ExoticEnforcer,
                _ => Self::Interceptor,
            },
            HeatLevel::Heat6Lockdown => match slot % 4 {
                0 => Self::RhinoSuv,
                1 => Self::LockdownUnit,
                2 => Self::ExoticEnforcer,
                _ => Self::Interceptor,
            },
        }
    }

    pub fn max_speed_mps(self) -> f32 {
        match self {
            Self::RetroPoliceJeep => 44.0, // ~158 km/h classic utility rammer
            Self::RetroPoliceBike => 52.0, // ~187 km/h agile traffic interceptor
            Self::PatrolSedan => 58.0,     // ~209 km/h
            Self::Interceptor => 76.0,     // ~274 km/h
            Self::RhinoSuv => 64.0,        // ~230 km/h heavy rammer
            Self::ExoticEnforcer => 92.0,  // ~331 km/h
            Self::LockdownUnit => 98.0,    // ~353 km/h
        }
    }

    pub fn mass_kg(self) -> f32 {
        match self {
            Self::RetroPoliceJeep => 1820.0,
            Self::RetroPoliceBike => 240.0,
            Self::PatrolSedan => 1680.0,
            Self::Interceptor => 1540.0,
            Self::RhinoSuv => 3150.0,
            Self::ExoticEnforcer => 1480.0,
            Self::LockdownUnit => 2100.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PoliceUnitState {
    pub unit_id: u32,
    pub kind: PoliceUnitKind,
    pub action: TacticalAction,
    pub position: Vec3,
    pub velocity: Vec3,
    pub heading: Vec3,
    pub health: f32, // 0..1 disabled at 0
    pub in_zone0: bool,
    pub spline_s_m: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpikeStrip {
    pub id: u32,
    pub position: Vec3,
    pub right_axis: Vec3,
    pub half_width_m: f32,
    pub active: bool,
}

impl SpikeStrip {
    /// Checks wheel crossings against the strip line and flags punctured tires.
    pub fn check_puncture(&self, car_pos: Vec3, car_fwd: Vec3, wheel_offsets: &[Vec3; 4]) -> [bool; 4] {
        let mut hits = [false; 4];
        if !self.active {
            return hits;
        }
        let fwd = car_fwd.normalize_or_zero();
        let right = Vec3::new(fwd.z, 0.0, -fwd.x).normalize_or_zero();
        let strip_fwd = Vec3::new(-self.right_axis.z, 0.0, self.right_axis.x).normalize_or_zero();

        for (i, off) in wheel_offsets.iter().enumerate() {
            let w_pos = car_pos + right * off.x + fwd * off.z;
            let rel = w_pos - self.position;
            let across = rel.dot(self.right_axis).abs();
            let depth = rel.dot(strip_fwd).abs();
            if across <= self.half_width_m && depth <= 0.95 {
                hits[i] = true;
            }
        }
        hits
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Roadblock {
    pub id: u32,
    pub position: Vec3,
    pub half_width_m: f32,
    pub is_rolling: bool,
    pub active: bool,
    pub cleared: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PursuitBreaker {
    pub id: u32,
    pub label: String,
    pub position: Vec3,
    pub trigger_radius_m: f32,
    pub triggered: bool,
    pub disabled_radius_m: f32,
    pub bounty_bonus: u64,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct PursuitEvents {
    pub heat_escalated: Option<HeatLevel>,
    pub bounty_added: u64,
    pub units_disabled: u32,
    pub breaker_triggered: bool,
    pub roadblock_passed: bool,
    pub new_puncture: bool,
    pub busted: bool,
    pub escaped: bool,
}

/// Shared pool capping total active Zone-0 physics/GPU vehicles (racers + police) at <= 16.
#[derive(Debug, Clone)]
pub struct Zone0VehiclePool {
    pub max_active: usize,
    pub active_racers: usize,
    pub active_police: usize,
}

impl Default for Zone0VehiclePool {
    fn default() -> Self {
        Self {
            max_active: MAX_PURSUIT_ZONE0_UNITS,
            active_racers: 0,
            active_police: 0,
        }
    }
}

impl Zone0VehiclePool {
    pub fn total_active(&self) -> usize {
        self.active_racers + self.active_police
    }

    pub fn police_headroom(&self, reserved_racers: usize) -> usize {
        self.max_active.saturating_sub(reserved_racers.min(self.max_active))
    }

    pub fn sync_counts(&mut self, racers: usize, police: usize) {
        self.active_racers = racers.min(self.max_active);
        self.active_police = police.min(self.max_active.saturating_sub(self.active_racers));
    }
}

pub struct PursuitDirector {
    pub state: PursuitState,
    pub units: Vec<PoliceUnitState>,
    pub spike_strips: Vec<SpikeStrip>,
    pub roadblocks: Vec<Roadblock>,
    pub breakers: Vec<PursuitBreaker>,
    pub pool: Zone0VehiclePool,
    pub chase_elapsed_s: f32,
    pub out_of_sight_s: f32,
    pub emp_enabled: bool,
    pub wreck_blasts_triggered: u32,
    pub crash_damage_pct: f32, // 0..=100 chassis damage fed into INR/USD repair billing
    next_unit_id: u32,
    next_hazard_id: u32,
}

impl Default for PursuitDirector {
    fn default() -> Self {
        Self {
            state: PursuitState::default(),
            units: Vec::new(),
            spike_strips: Vec::new(),
            roadblocks: Vec::new(),
            breakers: Vec::new(),
            pool: Zone0VehiclePool::default(),
            chase_elapsed_s: 0.0,
            out_of_sight_s: 0.0,
            emp_enabled: EMP_WEAPONS_ENABLED, // Strictly false: physical ramming & blasts only
            wreck_blasts_triggered: 0,
            crash_damage_pct: 0.0,
            next_unit_id: 900,
            next_hazard_id: 1,
        }
    }
}

impl PursuitDirector {
    pub fn desired_unit_count(heat: HeatLevel) -> usize {
        match heat {
            HeatLevel::Heat1Patrol => 2,
            HeatLevel::Heat2Cruisers => 4,
            HeatLevel::Heat3Interceptors => 6,
            HeatLevel::Heat4RhinoSuvs => 8,
            HeatLevel::Heat5Exotics => 10,
            HeatLevel::Heat6Lockdown => 12,
        }
    }

    pub fn start_pursuit(&mut self, initial_heat: HeatLevel, player_pos: Vec3, reserved_racers: usize) {
        self.state.heat = initial_heat;
        self.state.phase = PursuitPhase::ActiveChase;
        self.state.busted_meter = 0.0;
        self.state.cooldown_meter = 0.0;
        self.chase_elapsed_s = 0.0;
        self.out_of_sight_s = 0.0;
        self.sync_reinforcements(player_pos, reserved_racers);
    }

    pub fn reset(&mut self) {
        self.state = PursuitState::default();
        self.units.clear();
        self.spike_strips.clear();
        self.roadblocks.clear();
        self.chase_elapsed_s = 0.0;
        self.out_of_sight_s = 0.0;
        for b in &mut self.breakers {
            b.triggered = false;
        }
        self.pool.sync_counts(0, 0);
    }

    pub fn escalate_heat(&mut self, player_pos: Vec3, reserved_racers: usize) -> Option<HeatLevel> {
        let next = match self.state.heat {
            HeatLevel::Heat1Patrol => HeatLevel::Heat2Cruisers,
            HeatLevel::Heat2Cruisers => HeatLevel::Heat3Interceptors,
            HeatLevel::Heat3Interceptors => HeatLevel::Heat4RhinoSuvs,
            HeatLevel::Heat4RhinoSuvs => HeatLevel::Heat5Exotics,
            HeatLevel::Heat5Exotics => HeatLevel::Heat6Lockdown,
            HeatLevel::Heat6Lockdown => return None,
        };
        self.state.heat = next;
        self.sync_reinforcements(player_pos, reserved_racers);
        Some(next)
    }

    pub fn deploy_spike_strip(&mut self, player_pos: Vec3, player_fwd: Vec3, ahead_m: f32) {
        let fwd = player_fwd.normalize_or_zero();
        let right = Vec3::new(fwd.z, 0.0, -fwd.x).normalize_or_zero();
        let id = self.next_hazard_id;
        self.next_hazard_id += 1;
        self.spike_strips.push(SpikeStrip {
            id,
            position: player_pos + fwd * ahead_m,
            right_axis: right,
            half_width_m: 4.5,
            active: true,
        });
    }

    pub fn add_breaker(&mut self, label: impl Into<String>, position: Vec3, trigger_radius_m: f32, bounty_bonus: u64) {
        let id = self.next_hazard_id;
        self.next_hazard_id += 1;
        self.breakers.push(PursuitBreaker {
            id,
            label: label.into(),
            position,
            trigger_radius_m,
            triggered: false,
            disabled_radius_m: 26.0,
            bounty_bonus,
        });
    }

    /// Spawns police units up to the desired heat count, strictly clamped to <= 16 Zone-0 vehicles.
    pub fn sync_reinforcements(&mut self, player_pos: Vec3, reserved_racers: usize) {
        let target_total = Self::desired_unit_count(self.state.heat);
        let z0_budget = self.pool.police_headroom(reserved_racers);
        self.units.retain(|u| u.health > 0.0);

        while self.units.len() < target_total {
            let slot = self.units.len();
            let id = self.next_unit_id;
            self.next_unit_id += 1;
            let angle = (slot as f32) * 1.1;
            let spawn_offset = Vec3::new(angle.sin() * 34.0, 0.0, -32.0 - (slot as f32) * 6.0);
            let in_zone0 = slot < z0_budget;
            self.units.push(PoliceUnitState {
                unit_id: id,
                kind: PoliceUnitKind::for_heat(self.state.heat, slot),
                action: TacticalAction::ShadowTrail,
                position: player_pos + spawn_offset,
                velocity: Vec3::ZERO,
                heading: Vec3::Z,
                health: 1.0,
                in_zone0,
                spline_s_m: 0.0,
            });
        }

        let mut z0_active = 0usize;
        for u in &mut self.units {
            if z0_active < z0_budget {
                u.in_zone0 = true;
                z0_active += 1;
            } else {
                // Overflow units remain in lightweight 1D spline pool
                u.in_zone0 = false;
            }
        }
        self.pool.sync_counts(reserved_racers, z0_active);
        self.state.active_units = self.units.len() as u32;
    }

    fn assign_tactics(&mut self, player_pos: Vec3, player_speed_mps: f32) {
        let heat = self.state.heat;
        for (idx, u) in self.units.iter_mut().enumerate() {
            if !u.in_zone0 {
                u.action = TacticalAction::ShadowTrail;
                continue;
            }
            let dist = u.position.distance(player_pos);
            u.action = if player_speed_mps < 4.5 && dist < 14.0 {
                TacticalAction::BoxAndPin
            } else if u.kind == PoliceUnitKind::RhinoSuv && dist < 90.0 {
                TacticalAction::RhinoRamCharge
            } else if heat >= HeatLevel::Heat3Interceptors && idx % 5 == 0 && dist > 35.0 {
                TacticalAction::SpikeStripDeploy
            } else if heat >= HeatLevel::Heat2Cruisers && idx % 4 == 1 && dist > 28.0 {
                TacticalAction::RollingRoadblock
            } else if dist < 18.0 && player_speed_mps > 12.0 {
                TacticalAction::PitManeuver
            } else {
                TacticalAction::ShadowTrail
            };
        }
    }

    pub fn step(
        &mut self,
        dt: f32,
        player_pos: Vec3,
        player_fwd: Vec3,
        player_speed_mps: f32,
        reserved_racers: usize,
    ) -> PursuitEvents {
        let mut ev = PursuitEvents::default();
        if matches!(
            self.state.phase,
            PursuitPhase::Inactive | PursuitPhase::Busted | PursuitPhase::Escaped
        ) {
            return ev;
        }

        self.chase_elapsed_s += dt;
        self.sync_reinforcements(player_pos, reserved_racers);
        self.assign_tactics(player_pos, player_speed_mps);

        // Move police units smoothly inside Zone-0 intercept envelopes or 1D spline overflow
        let mut any_los = false;
        let mut close_pin_count = 0usize;
        for u in &mut self.units {
            let to_player = player_pos - u.position;
            let dist = to_player.length();
            let dir = to_player.normalize_or_zero();
            if u.in_zone0 {
                let speed_cap = u.kind.max_speed_mps();
                let desired_speed = match u.action {
                    TacticalAction::RhinoRamCharge => speed_cap,
                    TacticalAction::RollingRoadblock => (player_speed_mps + 8.0).min(speed_cap),
                    TacticalAction::BoxAndPin => player_speed_mps.min(18.0),
                    _ => (player_speed_mps + 10.0).min(speed_cap),
                };
                let prev_heading = u.heading;
                u.heading = dir;
                u.velocity = dir * desired_speed;
                u.position += u.velocity * dt;

                // Forward sight cone check (~105m) against pre-turn heading
                if dist < 105.0 && prev_heading.dot(dir) > 0.35 {
                    any_los = true;
                }
                if dist < 10.0 {
                    close_pin_count += 1;
                }
            } else {
                u.spline_s_m += (player_speed_mps + 4.0) * dt;
            }
        }

        // Spike-strip puncture check against standard 4-wheel footprint
        let wheel_offsets = [
            Vec3::new(-0.84, 0.0, 1.34),
            Vec3::new(0.84, 0.0, 1.34),
            Vec3::new(-0.84, 0.0, -1.34),
            Vec3::new(0.84, 0.0, -1.34),
        ];
        for strip in &self.spike_strips {
            let hits = strip.check_puncture(player_pos, player_fwd, &wheel_offsets);
            for (i, hit) in hits.iter().enumerate() {
                if *hit && !self.state.tire_punctured[i] {
                    self.state.tire_punctured[i] = true;
                    ev.new_puncture = true;
                }
            }
        }

        // Roadblock pass detection
        for rb in &mut self.roadblocks {
            if rb.active && !rb.cleared && player_pos.distance(rb.position) < rb.half_width_m + 6.0 {
                rb.cleared = true;
                self.state.roadblocks_passed += 1;
                let bonus = 750 * (self.state.heat as u64);
                self.state.total_bounty += bonus;
                ev.bounty_added += bonus;
                ev.roadblock_passed = true;
            }
        }

        // Pursuit breaker triggers disabling nearby Zone-0 police units
        for breaker in &mut self.breakers {
            if !breaker.triggered && player_pos.distance(breaker.position) <= breaker.trigger_radius_m {
                breaker.triggered = true;
                self.state.pursuit_breakers_hit += 1;
                self.state.total_bounty += breaker.bounty_bonus;
                ev.bounty_added += breaker.bounty_bonus;
                ev.breaker_triggered = true;
                for u in &mut self.units {
                    if u.position.distance(breaker.position) <= breaker.disabled_radius_m {
                        u.health = 0.0;
                        ev.units_disabled += 1;
                    }
                }
            }
        }

        // Bounty accrual proportional to heat level
        let passive_bounty = ((dt * 120.0) * self.state.heat as u8 as f32) as u64;
        self.state.total_bounty += passive_bounty;
        ev.bounty_added += passive_bounty;

        // Heat escalation cadence (~45s steps)
        let target_heat_step = ((self.chase_elapsed_s / 45.0) as u8 + 1).min(6);
        if target_heat_step > self.state.heat as u8 {
            if let Some(new_heat) = self.escalate_heat(player_pos, reserved_racers) {
                ev.heat_escalated = Some(new_heat);
            }
        }

        // Cooldown vs Bust timers
        if any_los {
            self.out_of_sight_s = 0.0;
            self.state.phase = PursuitPhase::ActiveChase;
            self.state.cooldown_meter = (self.state.cooldown_meter - dt * 0.35).max(0.0);

            let speed_kmh = player_speed_mps * 3.6;
            if speed_kmh < 6.0 && close_pin_count > 0 {
                let fill_rate = 0.22 + (close_pin_count as f32) * 0.08;
                self.state.busted_meter = (self.state.busted_meter + dt * fill_rate).min(1.0);
                if self.state.busted_meter >= 1.0 {
                    self.state.phase = PursuitPhase::Busted;
                    ev.busted = true;
                }
            } else {
                self.state.busted_meter = (self.state.busted_meter - dt * 0.25).max(0.0);
            }
        } else {
            self.out_of_sight_s += dt;
            self.state.phase = PursuitPhase::EvadeCooldown;
            self.state.busted_meter = (self.state.busted_meter - dt * 0.4).max(0.0);
            let cooldown_speed = 0.09 / (1.0 + (self.state.heat as u8 as f32 - 1.0) * 0.2);
            self.state.cooldown_meter = (self.state.cooldown_meter + dt * cooldown_speed).min(1.0);
            if self.state.cooldown_meter >= 1.0 {
                self.state.phase = PursuitPhase::Escaped;
                ev.escaped = true;
            }
        }

        self.units.retain(|u| u.health > 0.0);
        self.state.active_units = self.units.len() as u32;
        ev
    }
}
`,
  },
  {
    path: 'crates/engine_pursuit/src/lib.rs',
    crateGroup: 'engine_pursuit',
    lang: 'rust',
    summary:
      'Preserves HeatLevel/PursuitState schema and exports Phase 4 PursuitDirector, tactical behaviors, spike strips, breakers, and <= 16 Zone-0 pool cap.',
    content: `use serde::{Deserialize, Serialize};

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
`,
  },
  {
    path: 'crates/game_core/src/lib.rs',
    crateGroup: 'game_core',
    lang: 'rust',
    summary:
      'Shared desktop + Android loop integrating Phase 2 physics/VulkanSwapchain, Phase 3 weather/CDLOD, and Phase 4 No-Mercy AI + Heat 1–6 police pursuits (<= 16 Zone-0 cap).',
    content: `use std::sync::Arc;
use std::time::Instant;

use engine_ai::{AiPoolManager, RampEntry, ShortcutOption, TrackWaypoint, MAX_ZONE0_VEHICLES};
use engine_physics::drivetrain::Drivetrain as VehicleDrivetrain;
use engine_physics::pacejka::{solve_combined_tire, PacejkaParams};
use engine_physics::suspension::{attach_chained_wheel, sample_surface_below, WheelRig};
use engine_physics::{
    AeroSpec, DriverControl, Drivetrain as DrivetrainKind, MetaCategory, PerformanceTier,
    PowertrainCurve, VehicleSpec,
};
use engine_pursuit::{HeatLevel, PursuitDirector, PursuitPhase};
use engine_render::{
    PlanarWetReflection, PostProcessPass, ShadowCascadeRig, ToneMapOperator, VulkanSwapchain,
    WeatherPipeline, WeatherPreset,
};
use engine_terrain::{CdlodNode, CdlodTerrainStreamer};
use glam::{Mat4, Vec3};
use rapier3d::prelude::*;
use winit::application::ApplicationHandler;
use winit::event::{ElementState, KeyEvent, WindowEvent};
use winit::event_loop::{ActiveEventLoop, EventLoop};
use winit::keyboard::{KeyCode, PhysicalKey};
use winit::window::{Window, WindowId};

struct Phase3Gpu {
    scene_color_tex: wgpu::Texture,
    scene_color_view: wgpu::TextureView,
    lens_out_tex: wgpu::Texture,
    lens_out_view: wgpu::TextureView,
    post_process: PostProcessPass,
    post_bg: wgpu::BindGroup,
    weather: WeatherPipeline,
    lens_bg: wgpu::BindGroup,
    shadows: ShadowCascadeRig,
    wet_reflections: PlanarWetReflection,
}

impl Phase3Gpu {
    fn new(sc: &VulkanSwapchain<'_>, preset: WeatherPreset) -> Self {
        let size = wgpu::Extent3d {
            width: sc.config.width.max(1),
            height: sc.config.height.max(1),
            depth_or_array_layers: 1,
        };
        let scene_color_tex = sc.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("phase3_scene_color"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: sc.config.format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let scene_color_view = scene_color_tex.create_view(&wgpu::TextureViewDescriptor::default());

        let lens_out_tex = sc.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("phase3_lens_out"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: sc.config.format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let lens_out_view = lens_out_tex.create_view(&wgpu::TextureViewDescriptor::default());

        let mut weather = WeatherPipeline::new(&sc.device, sc.config.format, sc.config.format);
        weather.preset = preset;
        let lens_bg = weather.create_lens_bind_group(&sc.device, &scene_color_view);

        let mut post_process = PostProcessPass::new(&sc.device, sc.config.format);
        post_process.params.exposure_ev = preset.exposure_ev();
        post_process.upload(&sc.queue);
        let post_bg = post_process.create_bind_group(&sc.device, &lens_out_view);

        let shadows = ShadowCascadeRig::new(&sc.device);
        let wet_reflections = PlanarWetReflection::new(
            &sc.device,
            sc.config.width,
            sc.config.height,
            sc.config.format,
        );

        Self {
            scene_color_tex,
            scene_color_view,
            lens_out_tex,
            lens_out_view,
            post_process,
            post_bg,
            weather,
            lens_bg,
            shadows,
            wet_reflections,
        }
    }

    fn rebuild_targets(&mut self, sc: &VulkanSwapchain<'_>) {
        let preset = self.weather.preset;
        let op = self.post_process.current_operator();
        *self = Self::new(sc, preset);
        self.post_process.set_operator(op);
        self.post_process.upload(&sc.queue);
    }
}

fn baseline_ai_spec() -> VehicleSpec {
    VehicleSpec {
        id: "baseline_gt".into(),
        manufacturer: "Apex".into(),
        model: "GT-R Spec".into(),
        tier: PerformanceTier::ClassA,
        category: MetaCategory::TrackWeapon,
        drivetrain: DrivetrainKind::Awd,
        performance_index: 820,
        mass_kg: 1450.0,
        dimensions_m: [1.92, 1.32, 4.55],
        wheelbase_m: 2.68,
        top_speed_kmh: 318.0,
        accel_0_100_s: 3.1,
        accel_0_200_s: 9.8,
        lateral_g: 1.28,
        brake_force_n: 18500.0,
        tire_mu_dry: 1.18,
        pacejka_b: 10.0,
        pacejka_c: 1.9,
        pacejka_e: 0.97,
        powertrain: PowertrainCurve {
            idle_rpm: 950.0,
            redline_rpm: 8200.0,
            torque_points: vec![(950.0, 220.0), (5600.0, 520.0), (8200.0, 390.0)],
            gear_ratios: vec![3.20, 2.15, 1.55, 1.22, 1.00, 0.82],
            final_drive: 3.73,
            lsd_lock_ratio: 0.45,
        },
        aero: AeroSpec {
            drag_cd_a: 0.68,
            downforce_cl_a: 0.45,
            front_aero_balance: 0.46,
        },
        glb_asset: "assets/vehicles/baseline_gt_lod.glb".into(),
    }
}

pub struct GameApp {
    window: Option<Arc<Window>>,
    swapchain: Option<VulkanSwapchain<'static>>,
    gpu: Option<Phase3Gpu>,
    terrain: CdlodTerrainStreamer,
    visible_nodes: Vec<CdlodNode>,
    weather_preset: WeatherPreset,
    // Phase 4: Equal-physics AI + Heat 1–6 Police Pursuit (<= 16 Zone-0 vehicles)
    ai_pool: AiPoolManager,
    ai_spec: VehicleSpec,
    track_waypoints: Vec<TrackWaypoint>,
    shortcuts: Vec<ShortcutOption>,
    ramps: Vec<RampEntry>,
    pursuit: PursuitDirector,
    // Phase 2: Rapier3D physics
    bodies: RigidBodySet,
    colliders: ColliderSet,
    joints: ImpulseJointSet,
    multibody_joints: MultibodyJointSet,
    islands: IslandManager,
    broad_phase: DefaultBroadPhase,
    narrow_phase: NarrowPhase,
    query: QueryPipeline,
    pipeline: PhysicsPipeline,
    ccd: CCDSolver,
    chassis: RigidBodyHandle,
    wheels: [WheelRig; 4],
    drivetrain: VehicleDrivetrain,
    ctrl: DriverControl,
    accumulator_s: f32,
    last_tick: Instant,
}

impl Default for GameApp {
    fn default() -> Self {
        let mut bodies = RigidBodySet::new();
        let mut colliders = ColliderSet::new();
        let mut joints = ImpulseJointSet::new();

        colliders.insert(
            ColliderBuilder::cuboid(400.0, 0.5, 400.0)
                .translation(vector![0.0, -0.5, 0.0])
                .build(),
        );

        let chassis = bodies.insert(
            RigidBodyBuilder::dynamic()
                .translation(vector![0.0, 1.15, 0.0])
                .additional_mass(1450.0)
                .build(),
        );
        colliders.insert_with_parent(
            ColliderBuilder::cuboid(0.95, 0.42, 2.2),
            chassis,
            &mut bodies,
        );

        let anchors = [
            (vector![-0.84, -0.34, 1.34], true),
            (vector![0.84, -0.34, 1.34], true),
            (vector![-0.84, -0.34, -1.34], false),
            (vector![0.84, -0.34, -1.34], false),
        ];
        let wheels = anchors.map(|(a, is_front)| {
            attach_chained_wheel(
                &mut bodies,
                &mut colliders,
                &mut joints,
                chassis,
                a,
                0.34,
                0.24,
                is_front,
            )
        });

        let track_waypoints = vec![
            TrackWaypoint { position: Vec3::new(0.0, 0.0, 0.0), half_width_m: 8.0, curvature_inv_m: 0.0, surface_mu: 1.0 },
            TrackWaypoint { position: Vec3::new(0.0, 0.0, 120.0), half_width_m: 8.0, curvature_inv_m: 0.008, surface_mu: 1.0 },
            TrackWaypoint { position: Vec3::new(45.0, 2.5, 240.0), half_width_m: 7.5, curvature_inv_m: 0.012, surface_mu: 0.92 },
            TrackWaypoint { position: Vec3::new(165.0, 0.0, 310.0), half_width_m: 8.0, curvature_inv_m: 0.016, surface_mu: 0.72 },
            TrackWaypoint { position: Vec3::new(260.0, 0.0, 210.0), half_width_m: 8.0, curvature_inv_m: 0.006, surface_mu: 1.0 },
        ];
        let shortcuts = vec![ShortcutOption {
            id: "sc_quarry_cut".into(),
            entry_waypoint: 1,
            exit_waypoint: 4,
            entry_pos: Vec3::new(28.0, 0.0, 138.0),
            exit_pos: Vec3::new(235.0, 0.0, 198.0),
            estimated_gain_s: 2.1,
            risk_factor: 0.55,
        }];
        let ramps = vec![RampEntry {
            id: "ramp_barrel_01".into(),
            position: Vec3::new(45.0, 2.5, 240.0),
            forward: Vec3::new(0.35, 0.0, 0.93),
            half_width_m: 3.6,
            is_barrel_roll: true,
            min_launch_mps: 32.0,
        }];

        // Reserve 4 active Zone-0 racing rivals (leaving up to 12 police slots within the 16-vehicle cap)
        let ai_pool = AiPoolManager::with_capacity(4, 12);
        let mut pursuit = PursuitDirector::default();
        pursuit.add_breaker("Water Tower Support", Vec3::new(92.0, 0.0, 185.0), 12.0, 2500);
        pursuit.add_breaker("Construction Crane", Vec3::new(210.0, 0.0, 260.0), 14.0, 4000);

        Self {
            window: None,
            swapchain: None,
            gpu: None,
            terrain: CdlodTerrainStreamer::default(),
            visible_nodes: Vec::with_capacity(256),
            weather_preset: WeatherPreset::HeavyMonsoon,
            ai_pool,
            ai_spec: baseline_ai_spec(),
            track_waypoints,
            shortcuts,
            ramps,
            pursuit,
            bodies,
            colliders,
            joints,
            multibody_joints: MultibodyJointSet::new(),
            islands: IslandManager::new(),
            broad_phase: DefaultBroadPhase::new(),
            narrow_phase: NarrowPhase::new(),
            query: QueryPipeline::new(),
            pipeline: PhysicsPipeline::new(),
            ccd: CCDSolver::new(),
            chassis,
            wheels,
            drivetrain: VehicleDrivetrain::default(),
            ctrl: DriverControl::default(),
            accumulator_s: 0.0,
            last_tick: Instant::now(),
        }
    }
}

impl GameApp {
    fn step_frame(&mut self) {
        let now = Instant::now();
        let dt = (now - self.last_tick).as_secs_f32().min(0.05);
        self.last_tick = now;
        self.accumulator_s += dt;

        const FIXED_DT: f32 = 1.0 / 120.0;
        let integration = IntegrationParameters {
            dt: FIXED_DT,
            ..Default::default()
        };
        while self.accumulator_s >= FIXED_DT {
            self.query.update(&self.colliders);
            let chassis_pos = *self.bodies[self.chassis].position();
            let (tq_l, tq_r) =
                self.drivetrain
                    .compute_wheel_torques(self.ctrl.throttle, 12.0, 12.0, 0.34);

            for (idx, w) in self.wheels.iter().enumerate() {
                let origin = *self.bodies[w.wheel_body].position();
                if let Some((_dist, _n, surf)) = sample_surface_below(
                    &self.query,
                    &self.bodies,
                    &self.colliders,
                    origin.translation.vector.into(),
                    w.rest_length + 0.38,
                    self.chassis,
                ) {
                    // Spike-strip tire puncture penalty flows straight into the Pacejka solver
                    let puncture_scale = if self.pursuit.state.tire_punctured[idx] {
                        0.38
                    } else {
                        1.0
                    };
                    let (fx, fy) = solve_combined_tire(
                        (if idx % 2 == 0 { tq_l } else { tq_r }) * 0.0005,
                        self.ctrl.steer * 0.14,
                        3800.0,
                        surf.friction_scale() * puncture_scale,
                        &PacejkaParams::TARMAC_LONG,
                        &PacejkaParams::TARMAC_LAT,
                    );
                    let fwd = chassis_pos.rotation * Vector::z();
                    let right = chassis_pos.rotation * Vector::x();
                    self.bodies[self.chassis].add_force(fwd * fx + right * fy, true);
                }
            }

            self.pipeline.step(
                &vector![0.0, -9.81, 0.0],
                &integration,
                &mut self.islands,
                &mut self.broad_phase,
                &mut self.narrow_phase,
                &mut self.bodies,
                &mut self.colliders,
                &mut self.joints,
                &mut self.multibody_joints,
                &mut self.ccd,
                Some(&mut self.query),
                &(),
                &(),
            );
            self.accumulator_s -= FIXED_DT;
        }

        let pos = self.bodies[self.chassis].translation();
        let vel = self.bodies[self.chassis].linvel();
        let rot = self.bodies[self.chassis].rotation();
        let player_pos = Vec3::new(pos.x, pos.y, pos.z);
        let fwd_n = rot * Vector::z();
        let player_fwd = Vec3::new(fwd_n.x, fwd_n.y, fwd_n.z).normalize_or_zero();
        let speed_mps = vel.norm();
        let speed_kmh = speed_mps * 3.6;

        // Phase 4: Step equal-physics Zone-0 AI decisions + out-of-view 1D spline rivals
        let nearby_player = [(0u32, player_pos, speed_mps)];
        for drv in &mut self.ai_pool.zone0_drivers {
            let _ai_ctrl = drv.decide_control(
                player_pos,
                player_fwd,
                speed_mps,
                &self.ai_spec,
                &self.track_waypoints,
                &self.shortcuts,
                &self.ramps,
                &nearby_player,
            );
        }
        self.ai_pool.tick_spline_pool(dt, 1450.0, &self.ai_spec, 0.008);

        // Phase 4: Step Heat 1–6 police pursuit capped cleanly at <= 16 total Zone-0 vehicles
        let reserved_racers = self.ai_pool.active_zone0_count().min(MAX_ZONE0_VEHICLES);
        let _pursuit_ev = self
            .pursuit
            .step(dt, player_pos, player_fwd, speed_mps, reserved_racers);

        let cam_pos = Vec3::new(pos.x, pos.y + 2.6, pos.z - 6.8);
        let cam_target = Vec3::new(pos.x, pos.y + 0.8, pos.z + 8.0);

        // Phase 3 CDLOD terrain streaming within the 512 MB cap
        self.terrain.update_streaming(cam_pos, 2);
        self.terrain
            .select_visible_nodes(cam_pos, &mut self.visible_nodes);

        if let (Some(sc), Some(gpu)) = (&mut self.swapchain, &mut self.gpu) {
            let aspect = sc.config.width.max(1) as f32 / sc.config.height.max(1) as f32;
            let proj = Mat4::perspective_rh(60.0_f32.to_radians(), aspect, 0.25, 2800.0);
            let view = Mat4::look_at_rh(cam_pos, cam_target, Vec3::Y);
            let view_proj = proj * view;

            gpu.shadows.update(
                &sc.queue,
                cam_pos,
                (cam_target - cam_pos).normalize(),
                Vec3::new(0.45, 0.82, 0.35),
            );
            gpu.wet_reflections.update(
                &sc.queue,
                cam_pos,
                cam_target,
                proj,
                0.0,
                self.weather_preset.wetness(),
            );
            gpu.weather.preset = self.weather_preset;
            gpu.weather.update(
                &sc.queue,
                dt,
                sc.config.width,
                sc.config.height,
                speed_kmh,
                cam_pos,
                Vec3::new(-vel.x * 0.45, 0.0, -vel.z * 0.45),
                view_proj,
            );
            gpu.post_process.params.exposure_ev = self.weather_preset.exposure_ev();
            gpu.post_process.upload(&sc.queue);

            match sc.begin_frame() {
                Ok((frame, swap_view)) => {
                    let mut encoder = sc
                        .device
                        .create_command_encoder(&wgpu::CommandEncoderDescriptor::default());

                    // 1. Scene + GPU falling rain particles
                    {
                        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                            label: Some("phase3_scene_rain"),
                            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                                view: &gpu.scene_color_view,
                                resolve_target: None,
                                ops: wgpu::Operations {
                                    load: wgpu::LoadOp::Clear(self.weather_preset.clear_color()),
                                    store: wgpu::StoreOp::Store,
                                },
                            })],
                            depth_stencil_attachment: None,
                            timestamp_writes: None,
                            occlusion_query_set: None,
                        });
                        gpu.weather.encode_rain_particles(&mut pass);
                    }

                    // 2. Windshield teardrop / rivulet refraction pass
                    {
                        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                            label: Some("phase3_teardrop_lens"),
                            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                                view: &gpu.lens_out_view,
                                resolve_target: None,
                                ops: wgpu::Operations {
                                    load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                                    store: wgpu::StoreOp::Store,
                                },
                            })],
                            depth_stencil_attachment: None,
                            timestamp_writes: None,
                            occlusion_query_set: None,
                        });
                        gpu.weather.encode_teardrop_lens(&mut pass, &gpu.lens_bg);
                    }

                    // 3. AgX / ACES tone mapping + color grading -> swapchain
                    {
                        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                            label: Some("phase3_agx_aces"),
                            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                                view: &swap_view,
                                resolve_target: None,
                                ops: wgpu::Operations {
                                    load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                                    store: wgpu::StoreOp::Store,
                                },
                            })],
                            depth_stencil_attachment: None,
                            timestamp_writes: None,
                            occlusion_query_set: None,
                        });
                        gpu.post_process.encode(&mut pass, &gpu.post_bg);
                    }

                    sc.queue.submit(Some(encoder.finish()));
                    frame.present();
                }
                Err(wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated) => {
                    let (w, h) = (sc.config.width, sc.config.height);
                    sc.resize(w, h);
                    gpu.rebuild_targets(sc);
                }
                Err(e) => log::warn!("frame skipped: {e}"),
            }
        }
    }
}

impl ApplicationHandler for GameApp {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.window.is_none() {
            let attrs = Window::default_attributes()
                .with_title("ApexRust Engine — Phase 4 AI & Pursuit")
                .with_inner_size(winit::dpi::LogicalSize::new(1280.0, 720.0));
            if let Ok(win) = event_loop.create_window(attrs) {
                let sz = win.inner_size();
                let win = Arc::new(win);
                let sc = pollster::block_on(VulkanSwapchain::new(win.clone(), sz.width, sz.height));
                let gpu = Phase3Gpu::new(&sc, self.weather_preset);
                self.window = Some(win);
                self.swapchain = Some(sc);
                self.gpu = Some(gpu);
            }
        }
    }

    fn suspended(&mut self, _event_loop: &ActiveEventLoop) {
        self.gpu = None;
        self.swapchain = None;
        self.window = None;
    }

    fn window_event(&mut self, event_loop: &ActiveEventLoop, _id: WindowId, event: WindowEvent) {
        match event {
            WindowEvent::CloseRequested => event_loop.exit(),
            WindowEvent::Resized(sz) => {
                if let Some(sc) = &mut self.swapchain {
                    sc.resize(sz.width, sz.height);
                    if let Some(gpu) = &mut self.gpu {
                        gpu.rebuild_targets(sc);
                    }
                }
            }
            WindowEvent::KeyboardInput {
                event:
                    KeyEvent {
                        physical_key: PhysicalKey::Code(code),
                        state,
                        ..
                    },
                ..
            } => {
                let pressed = state == ElementState::Pressed;
                let v = if pressed { 1.0 } else { 0.0 };
                match code {
                    KeyCode::KeyW | KeyCode::ArrowUp => self.ctrl.throttle = v,
                    KeyCode::KeyS | KeyCode::ArrowDown => self.ctrl.brake = v,
                    KeyCode::KeyA | KeyCode::ArrowLeft => {
                        self.ctrl.steer = if pressed { -1.0 } else { 0.0 }
                    }
                    KeyCode::KeyD | KeyCode::ArrowRight => {
                        self.ctrl.steer = if pressed { 1.0 } else { 0.0 }
                    }
                    KeyCode::Space => self.ctrl.handbrake = pressed,
                    KeyCode::F1 if pressed => self.weather_preset = self.weather_preset.next(),
                    KeyCode::F2 if pressed => {
                        if let Some(gpu) = &mut self.gpu {
                            let next = match gpu.post_process.current_operator() {
                                ToneMapOperator::AgX => ToneMapOperator::AcesFitted,
                                ToneMapOperator::AcesFitted => ToneMapOperator::AgX,
                            };
                            gpu.post_process.set_operator(next);
                        }
                    }
                    KeyCode::F3 if pressed => {
                        let p = self.bodies[self.chassis].translation();
                        let player_pos = Vec3::new(p.x, p.y, p.z);
                        let racers = self.ai_pool.active_zone0_count();
                        if self.pursuit.state.phase == PursuitPhase::Inactive {
                            self.pursuit.start_pursuit(HeatLevel::Heat1Patrol, player_pos, racers);
                        } else {
                            self.pursuit.escalate_heat(player_pos, racers);
                        }
                    }
                    KeyCode::F4 if pressed => {
                        let p = self.bodies[self.chassis].translation();
                        let rot = self.bodies[self.chassis].rotation();
                        let f = rot * Vector::z();
                        self.pursuit.deploy_spike_strip(
                            Vec3::new(p.x, p.y, p.z),
                            Vec3::new(f.x, f.y, f.z),
                            28.0,
                        );
                    }
                    KeyCode::F5 if pressed => self.pursuit.reset(),
                    _ => {}
                }
            }
            WindowEvent::RedrawRequested => {
                self.step_frame();
                if let Some(w) = &self.window {
                    w.request_redraw();
                }
            }
            _ => {}
        }
    }
}

pub fn run_desktop() {
    env_logger::init();
    let event_loop = EventLoop::new().expect("event loop");
    let mut app = GameApp::default();
    let _ = event_loop.run_app(&mut app);
}

#[cfg(target_os = "android")]
#[no_mangle]
fn android_main(android_app: winit::platform::android::activity::AndroidApp) {
    use winit::platform::android::EventLoopBuilderExtAndroid;
    let event_loop = EventLoop::builder()
        .with_android_app(android_app)
        .build()
        .expect("android event loop");
    let mut app = GameApp::default();
    let _ = event_loop.run_app(&mut app);
}
`,
  },
];
