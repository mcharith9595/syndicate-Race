export type FileLang = 'rust' | 'toml' | 'wgsl' | 'ron' | 'python' | 'shell' | 'yaml' | 'xml' | 'gradle' | 'java' | 'html';

export type CrateGroup =
  | 'Workspace'
  | 'engine_render'
  | 'engine_culling'
  | 'engine_physics'
  | 'engine_terrain'
  | 'engine_ai'
  | 'engine_pursuit'
  | 'game_career'
  | 'game_core'
  | 'assets_ron'
  | 'blender_gen'
  | 'ci_android'
  | 'web_wasm';

export interface BlueprintFile {
  path: string;
  crateGroup: CrateGroup;
  lang: FileLang;
  summary: string;
  content: string;
}

import { PHASE2_FILES } from './phase2Files';
import { PHASE3_FILES } from './phase3Files';
import { PHASE4_FILES } from './phase4Files';
import { PHASE5_FILES } from './phase5Files';
import { PHASE6_FILES } from './phase6Files';
import { PHASE7_WEB_FILES } from './phase7WebFiles';

export const PHASE1_FILES: BlueprintFile[] = [
  {
    path: 'Cargo.toml',
    crateGroup: 'Workspace',
    lang: 'toml',
    summary:
      'Root virtual workspace uniting all 8 Rust crates with compatible wgpu 24, rapier3d 0.23, egui 0.30, ron 0.8, and Android ARM64 release profile.',
    content: `[workspace]
resolver = "2"
members = [
    "crates/engine_render",
    "crates/engine_culling",
    "crates/engine_physics",
    "crates/engine_terrain",
    "crates/engine_ai",
    "crates/engine_pursuit",
    "crates/game_career",
    "crates/game_core",
]

[workspace.package]
version = "0.1.0"
edition = "2021"
license = "MIT OR Apache-2.0"

[workspace.dependencies]
glam = { version = "0.29", features = ["bytemuck", "serde"] }
bytemuck = { version = "1.21", features = ["derive"] }
serde = { version = "1.0", features = ["derive"] }
ron = "0.8"
rapier3d = { version = "0.23", features = ["simd-stable"] }
wgpu = { version = "24.0", default-features = false, features = ["vulkan", "wgsl"] }
winit = "0.30"
egui = "0.30"
egui-wgpu = "0.30"
pollster = "0.4"
thiserror = "2.0"
log = "0.4"
env_logger = "0.11"

# Xiaomi Pad 7 (Snapdragon 7+ Gen 3 / Adreno GPU / HyperOS)
[profile.release-android]
inherits = "release"
opt-level = 3
lto = "thin"
codegen-units = 1
panic = "abort"
strip = "symbols"

# Keep physics & math fast during iterative dev builds
[profile.dev.package.rapier3d]
opt-level = 2

[profile.dev.package.glam]
opt-level = 3

[profile.dev.package.wgpu-core]
opt-level = 2
`,
  },
  {
    path: '.cargo/config.toml',
    crateGroup: 'Workspace',
    lang: 'toml',
    summary:
      'ARM64 Android cross-compilation flags tuned for Snapdragon 7+ Gen 3 and Android 15+ 16 KB page alignment.',
    content: `[target.aarch64-linux-android]
rustflags = [
    "-C", "target-cpu=cortex-a76",
    "-C", "link-arg=-Wl,--max-page-size=16384",
]

[alias]
pad7-check = "check --target aarch64-linux-android --workspace"
pad7-build = "ndk -t arm64-v8a --platform 34 build --profile release-android -p game_core"
`,
  },
  {
    path: 'crates/engine_culling/src/lib.rs',
    crateGroup: 'engine_culling',
    lang: 'rust',
    summary:
      'Forward-skewed player-centric Confinement Zone culler distinguishing Zone 0 (GPU+full physics), Zone 1 (LOD2–3 throttled), and OutOfBubble (1D spline tick).',
    content: `use glam::{Mat4, Vec3, Vec4};
use serde::{Deserialize, Serialize};

/// Active simulation tier inside the forward-skewed player bubble.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ConfinementZone {
    /// Immediate forward frustum & close radius: LOD0-1, Pacejka + joint suspension, full PBR, rain.
    Zone0Immediate,
    /// Mid-range visible bubble: LOD2-3, simplified shadow/lighting, throttled physics sub-step.
    Zone1MidRange,
    /// Behind camera or outside bubble: zero GPU draws/shaders/joints; pure 1D spline math tick.
    OutOfBubbleSpline,
    /// Static prop or unloaded terrain chunk eligible for immediate hibernation/eviction.
    Hibernated,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfinementConfig {
    pub zone0_radius_m: f32,
    pub zone1_radius_m: f32,
    /// Skew center forward along camera/velocity vector so rear space isn't simulated needlessly.
    pub forward_skew_m: f32,
    pub hysteresis_m: f32,
    /// Rear-hemisphere cos(half_angle) cutoff for strict behind-camera culling.
    pub rear_cull_cos_threshold: f32,
    pub max_zone0_vehicles: usize,
    pub enable_hiz_occlusion: bool,
}

impl Default for ConfinementConfig {
    fn default() -> Self {
        Self {
            zone0_radius_m: 135.0,
            zone1_radius_m: 340.0,
            forward_skew_m: 68.0,
            hysteresis_m: 14.0,
            rear_cull_cos_threshold: -0.25,
            max_zone0_vehicles: 16,
            enable_hiz_occlusion: true,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Frustum {
    pub planes: [Vec4; 6],
}

impl Frustum {
    pub fn from_view_proj(vp: Mat4) -> Self {
        let (r0, r1, r2, r3) = (vp.row(0), vp.row(1), vp.row(2), vp.row(3));
        let raw = [r3 + r0, r3 - r0, r3 + r1, r3 - r1, r2, r3 - r2];
        let mut planes = [Vec4::ZERO; 6];
        for (i, p) in raw.iter().enumerate() {
            let len = p.truncate().length().max(1e-6);
            planes[i] = *p / len;
        }
        Self { planes }
    }

    #[inline]
    pub fn intersects_aabb(&self, center: Vec3, half: Vec3) -> bool {
        for plane in &self.planes {
            let n = plane.truncate();
            let radius = half.x * n.x.abs() + half.y * n.y.abs() + half.z * n.z.abs();
            if n.dot(center) + plane.w < -radius {
                return false;
            }
        }
        true
    }
}

/// Evaluates whether an active racer/police unit stays in 3D simulation or drops to 1D spline math.
#[inline]
pub fn classify_entity(
    cfg: &ConfinementConfig,
    player_pos: Vec3,
    player_fwd: Vec3,
    entity_pos: Vec3,
    entity_half_extents: Vec3,
    frustum: &Frustum,
    is_dynamic_agent: bool,
    previous: ConfinementZone,
) -> ConfinementZone {
    let bubble_center = player_pos + player_fwd.normalize_or_zero() * cfg.forward_skew_m;
    let to_entity = entity_pos - player_pos;
    let dist_bubble = entity_pos.distance(bubble_center);

    let fwd_dot = player_fwd.normalize_or_zero().dot(to_entity.normalize_or_zero());
    let close_rear_safety = to_entity.length_squared() < (28.0 * 28.0);
    let in_frustum = frustum.intersects_aabb(entity_pos, entity_half_extents);

    // Immediately drop anything behind the camera beyond close safety radius
    if fwd_dot < cfg.rear_cull_cos_threshold && !close_rear_safety {
        return if is_dynamic_agent {
            ConfinementZone::OutOfBubbleSpline
        } else {
            ConfinementZone::Hibernated
        };
    }

    let z0_limit = if previous == ConfinementZone::Zone0Immediate {
        cfg.zone0_radius_m + cfg.hysteresis_m
    } else {
        cfg.zone0_radius_m
    };

    let z1_limit = if previous == ConfinementZone::Zone1MidRange {
        cfg.zone1_radius_m + cfg.hysteresis_m
    } else {
        cfg.zone1_radius_m
    };

    if dist_bubble <= z0_limit && (in_frustum || close_rear_safety) {
        ConfinementZone::Zone0Immediate
    } else if dist_bubble <= z1_limit && in_frustum {
        ConfinementZone::Zone1MidRange
    } else if is_dynamic_agent {
        ConfinementZone::OutOfBubbleSpline
    } else {
        ConfinementZone::Hibernated
    }
}
`,
  },
  {
    path: 'crates/engine_render/src/upscaler.rs',
    crateGroup: 'engine_render',
    lang: 'rust',
    summary:
      'Snapdragon Game Super Resolution (SGSR 1.0/2.0) & Adreno Frame Motion Engine 2.0 (AFME) abstraction layer with graceful software fallback.',
    content: `use bytemuck::{Pod, Zeroable};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum UpscalerMode {
    Native,
    Sgsr1Spatial,
    Sgsr2Temporal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum FrameGenMode {
    Off,
    /// Uses Vulkan extension hook when exposed by Snapdragon 7+ Gen 3 HyperOS driver.
    AdrenoFrameMotion2,
    /// Fallback software cadence stabilizer + dynamic resolution scaling.
    SgsrAdaptivePacing,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct FramePacerConfig {
    pub display_width: u32,
    pub display_height: u32,
    pub target_fps: u32,
    pub upscaler: UpscalerMode,
    /// 0.50 ..= 1.00 internal render scale feeding SGSR pass.
    pub render_scale: f32,
    pub frame_gen: FrameGenMode,
    pub min_dynamic_scale: f32,
    pub max_dynamic_scale: f32,
}

impl Default for FramePacerConfig {
    fn default() -> Self {
        Self {
            // Xiaomi Pad 7 3.2K 144 Hz display profile
            display_width: 3200,
            display_height: 2136,
            target_fps: 120,
            upscaler: UpscalerMode::Sgsr1Spatial,
            render_scale: 0.72,
            frame_gen: FrameGenMode::AdrenoFrameMotion2,
            min_dynamic_scale: 0.55,
            max_dynamic_scale: 0.85,
        }
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct SgsrParams {
    pub viewport_info: [f32; 4], // xy: 1/render_size, zw: render_size
    pub edge_threshold: f32,
    pub edge_sharpness: f32,
    pub _pad: [f32; 2],
}

impl FramePacerConfig {
    pub fn internal_resolution(&self) -> (u32, u32) {
        let s = self.render_scale.clamp(self.min_dynamic_scale, self.max_dynamic_scale);
        let w = ((self.display_width as f32 * s) as u32).max(640) & !1;
        let h = ((self.display_height as f32 * s) as u32).max(360) & !1;
        (w, h)
    }

    pub fn sgsr_uniforms(&self) -> SgsrParams {
        let (w, h) = self.internal_resolution();
        SgsrParams {
            viewport_info: [1.0 / w as f32, 1.0 / h as f32, w as f32, h as f32],
            edge_threshold: 8.0 / 255.0,
            edge_sharpness: 2.0,
            _pad: [0.0; 2],
        }
    }

    /// Runtime probe: reports whether AFME 2.0 Vulkan extension is exposed; otherwise falls back.
    pub fn resolve_frame_gen(&self, vulkan_extensions: &[&str]) -> FrameGenMode {
        const AFME_EXT: &str = "VK_QCOM_fragment_density_map_offset";
        if self.frame_gen == FrameGenMode::AdrenoFrameMotion2
            && vulkan_extensions.iter().any(|e| *e == AFME_EXT)
        {
            FrameGenMode::AdrenoFrameMotion2
        } else if self.frame_gen == FrameGenMode::Off {
            FrameGenMode::Off
        } else {
            FrameGenMode::SgsrAdaptivePacing
        }
    }
}
`,
  },
  {
    path: 'crates/engine_render/src/shaders/sgsr1_upscale.wgsl',
    crateGroup: 'engine_render',
    lang: 'wgsl',
    summary:
      'Snapdragon Game Super Resolution (SGSR 1.0) single-pass edge-aware WGSL fragment shader tuned for Adreno FP16 ALUs.',
    content: `struct SgsrParams {
    viewport_info: vec4<f32>, // xy = inv_render_res, zw = render_res
    edge_threshold: f32,
    edge_sharpness: f32,
};

@group(0) @binding(0) var src_tex: texture_2d<f32>;
@group(0) @binding(1) var src_sampler: sampler;
@group(0) @binding(2) var<uniform> params: SgsrParams;

fn fast_luma(c: vec3<f32>) -> f32 {
    return c.g * 0.5 + (c.r + c.b) * 0.25;
}

@fragment
fn fs_sgsr1(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
    let inv = params.viewport_info.xy;
    let center = textureSampleLevel(src_tex, src_sampler, uv, 0.0).rgb;

    let n = textureSampleLevel(src_tex, src_sampler, uv + vec2<f32>(0.0, -inv.y), 0.0).rgb;
    let s = textureSampleLevel(src_tex, src_sampler, uv + vec2<f32>(0.0,  inv.y), 0.0).rgb;
    let e = textureSampleLevel(src_tex, src_sampler, uv + vec2<f32>( inv.x, 0.0), 0.0).rgb;
    let w = textureSampleLevel(src_tex, src_sampler, uv + vec2<f32>(-inv.x, 0.0), 0.0).rgb;

    let lc = fast_luma(center);
    let ln = fast_luma(n);
    let ls = fast_luma(s);
    let le = fast_luma(e);
    let lw = fast_luma(w);

    let dx = abs(le - lw);
    let dy = abs(ln - ls);
    let edge = max(dx, dy);

    let neighbor_avg = (n + s + e + w) * 0.25;
    let sharpened = center + (center - neighbor_avg) * (params.edge_sharpness * 0.35);

    let min_c = min(center, min(min(n, s), min(e, w)));
    let max_c = max(center, max(max(n, s), max(e, w)));
    let clamped = clamp(sharpened, min_c, max_c);

    let weight = smoothstep(params.edge_threshold, params.edge_threshold * 4.0, edge);
    let out_rgb = mix(center, clamped, weight);
    return vec4<f32>(out_rgb, 1.0);
}
`,
  },
  {
    path: 'crates/engine_render/src/shaders/rain_teardrop.wgsl',
    crateGroup: 'engine_render',
    lang: 'wgsl',
    summary:
      'Phase 1 shader contract for windshield/camera lens teardrops with speed-driven shear streaks and surface-tension refraction.',
    content: `struct RainParams {
    resolution: vec2<f32>,
    time_s: f32,
    speed_kmh: f32,
    rain_intensity: f32, // 0..1
    wetness: f32,        // 0..1
    _pad: vec2<f32>,
};

@group(0) @binding(0) var scene_color: texture_2d<f32>;
@group(0) @binding(1) var scene_sampler: sampler;
@group(0) @binding(2) var<uniform> rain: RainParams;

fn hash21(p: vec2<f32>) -> f32 {
    var q = fract(p * vec2<f32>(123.34, 456.21));
    q += dot(q, q + 45.32);
    return fract(q.x * q.y);
}

@fragment
fn fs_teardrop(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
    // Shear droplet flow outward/sideways as vehicle speed climbs past 120 km/h
    let speed_factor = clamp(rain.speed_kmh / 240.0, 0.0, 1.0);
    let from_center = uv - vec2<f32>(0.5, 0.52);
    let flow = mix(vec2<f32>(0.0, -0.35), normalize(from_center + vec2<f32>(0.0, -0.001)) * 0.9, speed_factor);

    let grid_uv = uv * vec2<f32>(14.0, 8.0) - flow * rain.time_s * (1.2 + speed_factor * 2.5);
    let cell_id = floor(grid_uv);
    let cell_f = fract(grid_uv) - 0.5;

    let seed = hash21(cell_id);
    let drop_active = step(1.0 - rain.rain_intensity * 0.72, seed);
    let offset = vec2<f32>((seed - 0.5) * 0.4, sin(rain.time_s * 1.8 + seed * 6.283) * 0.12);
    let d = length(cell_f - offset);

    // Teardrop refraction distortion normal
    let drop_mask = smoothstep(0.22, 0.06, d) * drop_active;
    let refract_offset = normalize(cell_f - offset + vec2<f32>(0.0001)) * drop_mask * 0.018;

    let base = textureSampleLevel(scene_color, scene_sampler, clamp(uv + refract_offset, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
    let spec = pow(max(0.0, dot(normalize(vec3<f32>(cell_f - offset, 0.25)), normalize(vec3<f32>(0.4, 0.7, 0.6)))), 18.0) * drop_mask * 0.65;

    return vec4<f32>(base + vec3<f32>(spec), 1.0);
}
`,
  },
  {
    path: 'crates/engine_physics/src/lib.rs',
    crateGroup: 'engine_physics',
    lang: 'rust',
    summary:
      'Pure-Rust VehicleSpec schema, terrain SurfaceType enum, and Phase 2 module exports for pacejka, drivetrain, and suspension.',
    content: `use serde::{Deserialize, Serialize};

pub mod drivetrain;
pub mod pacejka;
pub mod suspension;

pub use pacejka::{solve_combined_tire, PacejkaParams};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SurfaceType {
    DryAsphalt,
    WetAsphalt,
    Gravel,
    Dirt,
    Cobblestone,
    Mud,
    Snow,
    Ice,
}

impl SurfaceType {
    pub fn grip_scale(self) -> f32 {
        match self {
            SurfaceType::DryAsphalt => 1.00,
            SurfaceType::WetAsphalt => 0.72,
            SurfaceType::Gravel => 0.62,
            SurfaceType::Dirt => 0.56,
            SurfaceType::Cobblestone => 0.80,
            SurfaceType::Mud => 0.42,
            SurfaceType::Snow => 0.36,
            SurfaceType::Ice => 0.18,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PerformanceTier {
    ClassD, // Entry / City
    ClassC, // Sport / Street
    ClassB, // GT / Performance
    ClassA, // Supercar / Track
    ClassS, // Hypercar / Concept / X-Tier
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MetaCategory {
    CityCompact,
    TunerJdm,
    MuscleGt,
    TrackWeapon,
    Hypercar,
    PerformanceEv,
    ConceptPrototype,
    HeavySuvInterceptor,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Drivetrain {
    Fwd,
    Rwd,
    Awd,
    QuadMotorEv,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PowertrainCurve {
    pub idle_rpm: f32,
    pub redline_rpm: f32,
    /// (rpm, torque_nm) control points interpolated linearly at tick time.
    pub torque_points: Vec<(f32, f32)>,
    pub gear_ratios: Vec<f32>,
    pub final_drive: f32,
    pub lsd_lock_ratio: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AeroSpec {
    pub drag_cd_a: f32,
    pub downforce_cl_a: f32,
    pub front_aero_balance: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VehicleSpec {
    pub id: String,
    pub manufacturer: String,
    pub model: String,
    pub tier: PerformanceTier,
    pub category: MetaCategory,
    pub drivetrain: Drivetrain,
    pub performance_index: u16,
    pub mass_kg: f32,
    pub dimensions_m: [f32; 3], // width, height, length
    pub wheelbase_m: f32,
    pub top_speed_kmh: f32,
    pub accel_0_100_s: f32,
    pub accel_0_200_s: f32,
    pub lateral_g: f32,
    pub brake_force_n: f32,
    pub tire_mu_dry: f32,
    pub pacejka_b: f32,
    pub pacejka_c: f32,
    pub pacejka_e: f32,
    pub powertrain: PowertrainCurve,
    pub aero: AeroSpec,
    /// Identical blueprint GLB path used for both player and AI opponents (visual parity).
    pub glb_asset: String,
}

/// Canonical shared input: zero AI boost, rubber-banding, or throttling fields.
#[derive(Debug, Clone, Copy, Default)]
pub struct DriverControl {
    pub throttle: f32,
    pub brake: f32,
    pub steer: f32,
    pub handbrake: bool,
    pub gear_shift: i8,
}
`,
  },
  {
    path: 'crates/engine_terrain/src/lib.rs',
    crateGroup: 'engine_terrain',
    lang: 'rust',
    summary:
      'Placeholder CDLOD terrain architecture (inspired by bevy_terrain & dem-renderer) with spline track overlay and one branching NFS-style shortcut.',
    content: `use engine_physics::SurfaceType;
use glam::Vec3;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TerrainChunk {
    pub chunk_id: [i32; 2],
    pub lod_level: u8, // 0 high detail ..= 4 horizon
    pub bounds_min: Vec3,
    pub bounds_max: Vec3,
    pub dem_tile_source: String, // GeoTIFF / SRTM tile key
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackSegment {
    pub position: Vec3,
    pub width_m: f32,
    pub surface: SurfaceType,
    pub is_jump_ramp: bool,
    pub ramp_roll_deg: f32, // Non-zero for Asphalt-style barrel-roll ramps
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShortcutBranch {
    pub id: String,
    pub label: String,
    pub entry_node: usize,
    pub exit_node: usize,
    pub surface: SurfaceType,
    pub has_breakable_barrier: bool,
    pub waypoints: Vec<Vec3>,
}

/// Phase 1 test circuit with one branching NFS-style construction/dirt shortcut.
pub fn build_phase1_test_track() -> (Vec<TrackSegment>, ShortcutBranch) {
    let main = vec![
        TrackSegment { position: Vec3::new(0.0, 0.0, 0.0), width_m: 16.0, surface: SurfaceType::DryAsphalt, is_jump_ramp: false, ramp_roll_deg: 0.0 },
        TrackSegment { position: Vec3::new(0.0, 0.0, 120.0), width_m: 16.0, surface: SurfaceType::DryAsphalt, is_jump_ramp: false, ramp_roll_deg: 0.0 },
        TrackSegment { position: Vec3::new(45.0, 2.5, 240.0), width_m: 15.0, surface: SurfaceType::DryAsphalt, is_jump_ramp: true, ramp_roll_deg: 0.0 },
        TrackSegment { position: Vec3::new(165.0, 0.0, 310.0), width_m: 16.0, surface: SurfaceType::WetAsphalt, is_jump_ramp: false, ramp_roll_deg: 0.0 },
        TrackSegment { position: Vec3::new(260.0, 0.0, 210.0), width_m: 16.0, surface: SurfaceType::DryAsphalt, is_jump_ramp: false, ramp_roll_deg: 0.0 },
    ];

    let shortcut = ShortcutBranch {
        id: "sc_construction_cut".into(),
        label: "Quarry Dirt Cut-Through".into(),
        entry_node: 1,
        exit_node: 4,
        surface: SurfaceType::Dirt,
        has_breakable_barrier: true,
        waypoints: vec![
            Vec3::new(28.0, 0.0, 138.0),
            Vec3::new(125.0, 1.2, 162.0),
            Vec3::new(235.0, 0.0, 198.0),
        ],
    };

    (main, shortcut)
}
`,
  },
  {
    path: 'crates/engine_ai/src/lib.rs',
    crateGroup: 'engine_ai',
    lang: 'rust',
    summary:
      'Out-of-view 1D spline progress tick keeping unseen competitors mathematically honest without rendering or rigid-body cost.',
    content: `use engine_physics::VehicleSpec;
use serde::{Deserialize, Serialize};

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
    path: 'crates/engine_pursuit/src/lib.rs',
    crateGroup: 'engine_pursuit',
    lang: 'rust',
    summary:
      'NFS Most Wanted-style Heat 1–6 escalation state machine, dispatch callouts, spike-strip pressure drop, and cooldown/bust timers.',
    content: `use serde::{Deserialize, Serialize};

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
    path: 'crates/game_career/src/lib.rs',
    crateGroup: 'game_career',
    lang: 'rust',
    summary:
      '10-Stage Career Mode and Need for Speed Race Mode schemas (Single-Lap, Two-Lap, Speed Trap/Cross, Test Drive telemetry, Pursuit).',
    content: `use engine_physics::{MetaCategory, PerformanceTier};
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
`,
  },
  {
    path: 'crates/game_core/src/main.rs',
    crateGroup: 'game_core',
    lang: 'rust',
    summary:
      'Desktop entrypoint launching game_core::run_desktop() with Rapier3D chained-joint vehicle physics and live wgpu Vulkan swapchain.',
    content: `fn main() {
    game_core::run_desktop();
}
`,
  },
  {
    path: 'assets/data/vehicles/xiaomi_su7_ultra.ron',
    crateGroup: 'assets_ron',
    lang: 'ron',
    summary: 'Sample RON blueprint spec for Xiaomi SU7 Ultra (Performance EV / Class S).',
    content: `VehicleSpec(
    id: "xiaomi_su7_ultra",
    manufacturer: "Xiaomi",
    model: "SU7 Ultra",
    tier: ClassS,
    category: PerformanceEv,
    drivetrain: QuadMotorEv,
    performance_index: 938,
    mass_kg: 1900.0,
    dimensions_m: (1.97, 1.46, 5.12),
    wheelbase_m: 3.00,
    top_speed_kmh: 350.0,
    accel_0_100_s: 1.98,
    accel_0_200_s: 5.86,
    lateral_g: 1.32,
    brake_force_n: 21500.0,
    tire_mu_dry: 1.28,
    pacejka_b: 10.5,
    pacejka_c: 1.90,
    pacejka_e: 0.92,
    powertrain: PowertrainCurve(
        idle_rpm: 0.0,
        redline_rpm: 27200.0,
        torque_points: [
            (0.0, 1770.0),
            (12000.0, 1770.0),
            (22000.0, 1320.0),
            (27200.0, 960.0),
        ],
        gear_ratios: [8.2],
        final_drive: 1.0,
        lsd_lock_ratio: 0.65,
    ),
    aero: AeroSpec(
        drag_cd_a: 0.54,
        downforce_cl_a: 1.15,
        front_aero_balance: 0.44,
    ),
    glb_asset: "assets/models/xiaomi_su7_ultra_lod.glb",
)
`,
  },
  {
    path: 'assets/data/career_10_stages.ron',
    crateGroup: 'assets_ron',
    lang: 'ron',
    summary: 'Sample RON definition for the 10-Stage Asphalt-style Career ladder (Stages 1, 5, and 10 excerpt).',
    content: `[
    CareerStage(
        stage_number: 1,
        title: "First Spark",
        region: "North America",
        map_id: "us_nyc_manhattan",
        weather: GoldenHour,
        mode: SingleLapSprint(distance_km: 4.8),
        gate: VehicleClassGate(
            allowed_tiers: [ClassD, ClassC],
            allowed_categories: [CityCompact, TunerJdm],
            min_pi: 280,
            max_pi: 460,
        ),
        police_heat: None,
        stunt_target_barrel_rolls: 1,
        required_flags: 4,
    ),
    CareerStage(
        stage_number: 5,
        title: "Monsoon Touge",
        region: "Asia",
        map_id: "jp_hakone_touge",
        weather: HeavyMonsoon,
        mode: TwoLapCircuit(laps: 2),
        gate: VehicleClassGate(
            allowed_tiers: [ClassB, ClassA],
            allowed_categories: [TunerJdm, MuscleGt, TrackWeapon],
            min_pi: 580,
            max_pi: 780,
        ),
        police_heat: Some(Heat3Interceptors),
        stunt_target_barrel_rolls: 2,
        required_flags: 12,
    ),
    CareerStage(
        stage_number: 10,
        title: "Apex Lockdown",
        region: "Eurasia / Asia",
        map_id: "cn_shanghai_neon",
        weather: HeavyMonsoon,
        mode: PursuitEscape(min_heat: Heat6Lockdown, survive_seconds: 210),
        gate: VehicleClassGate(
            allowed_tiers: [ClassS],
            allowed_categories: [Hypercar, PerformanceEv, ConceptPrototype],
            min_pi: 880,
            max_pi: 1050,
        ),
        police_heat: Some(Heat6Lockdown),
        stunt_target_barrel_rolls: 3,
        required_flags: 24,
    ),
]
`,
  },
  {
    path: 'tools/blender_gen/generate_vehicle_lods.py',
    crateGroup: 'blender_gen',
    lang: 'python',
    summary:
      'Headless Blender Python (bpy) procedural mesh generator reading RON dimensions to emit LOD0–LOD3 glTF (.glb) assets.',
    content: `"""
OFFLINE ONLY Blender Python (bpy) procedural vehicle LOD0-LOD3 generator.
Reads wheelbase/dimensions and outputs compact glTF (.glb) used identically by player and AI.
Run:
    blender --background --python tools/blender_gen/generate_vehicle_lods.py -- --id ferrari_f40 --w 1.97 --h 1.12 --l 4.36
"""
import os
import sys
import bpy
import bmesh


def parse_args():
    args = {"id": "coupe_template", "w": 1.94, "h": 1.24, "l": 4.52, "out": "assets/models"}
    if "--" in sys.argv:
        tokens = sys.argv[sys.argv.index("--") + 1 :]
        it = iter(tokens)
        for key in it:
            if key == "--id": args["id"] = next(it)
            elif key == "--w": args["w"] = float(next(it))
            elif key == "--h": args["h"] = float(next(it))
            elif key == "--l": args["l"] = float(next(it))
            elif key == "--out": args["out"] = next(it)
    return args


def build_body(name: str, w: float, h: float, l: float):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= w
        v.co.y *= l
        v.co.z = (v.co.z + 0.5) * (h * 0.56) + 0.16
    top_faces = [f for f in bm.faces if f.normal.z > 0.8]
    ret = bmesh.ops.extrude_face_region(bm, geom=top_faces)
    for g in ret["geom"]:
        if isinstance(g, bmesh.types.BMVert):
            g.co.z += h * 0.44
            g.co.x *= 0.80
            g.co.y *= 0.48 if g.co.y > 0.0 else 0.72
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.07, segments=2, affect="EDGES", clamp_overlap=True)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    return obj


def emit_lod(base, label: str, ratio: float, offset_x: float):
    dup = base.copy()
    dup.data = base.data.copy()
    dup.name = label
    dup.location.x = offset_x
    bpy.context.collection.objects.link(dup)
    if ratio < 1.0:
        mod = dup.modifiers.new(name="LOD_Dec", type="DECIMATE")
        mod.ratio = ratio
        bpy.context.view_layer.objects.active = dup
        bpy.ops.object.modifier_apply(modifier=mod.name)


def main():
    a = parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    os.makedirs(a["out"], exist_ok=True)
    lod0 = build_body(f"{a['id']}_LOD0", a["w"], a["h"], a["l"])
    emit_lod(lod0, f"{a['id']}_LOD1", 0.50, 3.0)
    emit_lod(lod0, f"{a['id']}_LOD2", 0.24, 6.0)
    emit_lod(lod0, f"{a['id']}_LOD3", 0.10, 9.0)
    out_glb = os.path.join(a["out"], f"{a['id']}_lod.glb")
    bpy.ops.export_scene.gltf(filepath=out_glb, export_format="GLB", export_apply=True)
    print(f"Exported LOD0-LOD3 blueprint to {out_glb}")


if __name__ == "__main__":
    main()
`,
  },
  {
    path: 'scripts/build_pad7.sh',
    crateGroup: 'Workspace',
    lang: 'shell',
    summary:
      'Cross-compilation script targeting Xiaomi Pad 7 (arm64-v8a / Android API 34 / Vulkan) with optional headless Blender LOD export.',
    content: `#!/usr/bin/env bash
set -euo pipefail

: "\${ANDROID_NDK_HOME:?Set ANDROID_NDK_HOME to NDK r26d or newer}"

echo "[1/3] Running host unit tests across simulation crates..."
cargo test --workspace --exclude game_core

echo "[2/3] Generating procedural LOD0-LOD3 blueprint GLB (offline bpy)..."
if command -v blender >/dev/null 2>&1; then
  blender --background --python tools/blender_gen/generate_vehicle_lods.py -- --id xiaomi_su7_ultra --w 1.97 --h 1.46 --l 5.12
else
  echo "  -> Blender not found; skipping offline mesh rebuild."
fi

echo "[3/3] Building ARM64 release library for Xiaomi Pad 7 (Vulkan)..."
cargo ndk -t arm64-v8a --platform 34 build --profile release-android -p game_core

echo "Build complete."
`,
  },
];

const mergedWorkspaceMap = new Map<string, BlueprintFile>();
for (const file of [
  ...PHASE1_FILES,
  ...PHASE2_FILES,
  ...PHASE3_FILES,
  ...PHASE4_FILES,
  ...PHASE5_FILES,
  ...PHASE6_FILES,
  ...PHASE7_WEB_FILES,
]) {
  mergedWorkspaceMap.set(file.path, file);
}

export const WORKSPACE_FILES: BlueprintFile[] = Array.from(mergedWorkspaceMap.values());

const EXTRA_CRATE_TOMLS: { path: string; content: string }[] = [
  {
    path: 'crates/engine_culling/Cargo.toml',
    content: `[package]
name = "engine_culling"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
glam.workspace = true
serde.workspace = true
`,
  },
  {
    path: 'crates/engine_terrain/Cargo.toml',
    content: `[package]
name = "engine_terrain"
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
    path: 'crates/engine_ai/Cargo.toml',
    content: `[package]
name = "engine_ai"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
engine_physics = { path = "../engine_physics" }
serde.workspace = true
`,
  },
  {
    path: 'crates/engine_pursuit/Cargo.toml',
    content: `[package]
name = "engine_pursuit"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
serde.workspace = true
`,
  },
  {
    path: 'crates/game_career/Cargo.toml',
    content: `[package]
name = "game_career"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
engine_physics = { path = "../engine_physics" }
engine_pursuit = { path = "../engine_pursuit" }
serde.workspace = true
`,
  },
];

export function buildBootstrapScript(): string {
  const lines: string[] = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    '# Generated complete Phase 1–6 repository for ApexRust Engine — Syndicate Race (Desktop + Xiaomi Pad 7 CI/APK)',
    'mkdir -p apexrust_game && cd apexrust_game',
    '',
  ];

  const stubCrates = [
    'crates/engine_render/src/shaders',
    'crates/engine_culling/src',
    'crates/engine_physics/src',
    'crates/engine_terrain/src',
    'crates/engine_ai/src',
    'crates/engine_pursuit/src',
    'crates/game_career/src',
    'crates/game_core/src',
    '.github/workflows',
    'android/app/src/main/jniLibs/arm64-v8a',
    'android/app/src/main/java/com/apexrust/syndicaterace',
    'android/app/src/main/res/values',
  ];
  for (const dir of stubCrates) {
    lines.push(`mkdir -p "${dir}"`);
  }
  lines.push('');

  const workspacePathSet = new Set(WORKSPACE_FILES.map((f) => f.path));
  const extraTomls = EXTRA_CRATE_TOMLS.filter((f) => !workspacePathSet.has(f.path));

  for (const file of [...extraTomls, ...WORKSPACE_FILES]) {
    const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
    if (dir) lines.push(`mkdir -p "${dir}"`);
    lines.push(`cat <<'EOF_APEX' > "${file.path}"`);
    lines.push(file.content.replace(/\n$/, ''));
    lines.push('EOF_APEX');
    lines.push('');
  }

  lines.push('chmod +x scripts/build_pad7.sh');
  lines.push('echo "ApexRust full repository (Desktop + Pad 7 APK + Browser WebGPU/WASM) created inside ./apexrust_game"');
  lines.push('echo "Push to GitHub main branch to run desktop-check, build the Pad 7 APK artifact, and deploy the WebGPU preview to GitHub Pages."');
  lines.push('echo "Verify locally: cargo check --workspace && trunk serve"');
  return lines.join('\n') + '\n';
}
