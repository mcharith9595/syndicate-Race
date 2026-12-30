use glam::Vec3;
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
