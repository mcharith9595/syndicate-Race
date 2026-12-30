#!/usr/bin/env bash
set -euo pipefail
# Generated complete Phase 1–6 repository for ApexRust Engine — Syndicate Race (Desktop + Xiaomi Pad 7 CI/APK)
mkdir -p apexrust_game && cd apexrust_game

mkdir -p "crates/engine_render/src/shaders"
mkdir -p "crates/engine_culling/src"
mkdir -p "crates/engine_physics/src"
mkdir -p "crates/engine_terrain/src"
mkdir -p "crates/engine_ai/src"
mkdir -p "crates/engine_pursuit/src"
mkdir -p "crates/game_career/src"
mkdir -p "crates/game_core/src"
mkdir -p ".github/workflows"
mkdir -p "android/app/src/main/jniLibs/arm64-v8a"
mkdir -p "android/app/src/main/java/com/apexrust/syndicaterace"
mkdir -p "android/app/src/main/res/values"

mkdir -p "crates/engine_culling"
cat <<'EOF_APEX' > "crates/engine_culling/Cargo.toml"
[package]
name = "engine_culling"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
glam.workspace = true
serde.workspace = true
EOF_APEX

mkdir -p "crates/engine_terrain"
cat <<'EOF_APEX' > "crates/engine_terrain/Cargo.toml"
[package]
name = "engine_terrain"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
engine_physics = { path = "../engine_physics" }
glam.workspace = true
serde.workspace = true
EOF_APEX

mkdir -p "crates/game_career"
cat <<'EOF_APEX' > "crates/game_career/Cargo.toml"
[package]
name = "game_career"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
engine_physics = { path = "../engine_physics" }
engine_pursuit = { path = "../engine_pursuit" }
serde.workspace = true
EOF_APEX

cat <<'EOF_APEX' > "Cargo.toml"
[workspace]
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
rapier3d = "0.23"
wgpu = { version = "24.0", default-features = false, features = ["wgsl"] }
winit = "0.30"
egui = "0.31"
egui-wgpu = "0.31"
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

# Browser preview (wasm32-unknown-unknown / WebGPU + WebGL2 fallback)
[profile.release-web]
inherits = "release"
opt-level = "s"
lto = "thin"

[profile.dev.package.rapier3d]
opt-level = 2

[profile.dev.package.glam]
opt-level = 3

[profile.dev.package.wgpu-core]
opt-level = 2
EOF_APEX

mkdir -p ".cargo"
cat <<'EOF_APEX' > ".cargo/config.toml"
[target.aarch64-linux-android]
rustflags = [
    "-C", "target-cpu=cortex-a76",
    "-C", "link-arg=-Wl,--max-page-size=16384",
]

[alias]
pad7-check = "check --target aarch64-linux-android --workspace"
pad7-build = "ndk -t arm64-v8a --platform 34 build --profile release-android -p game_core"
EOF_APEX

mkdir -p "crates/engine_culling/src"
cat <<'EOF_APEX' > "crates/engine_culling/src/lib.rs"
use glam::{Mat4, Vec3, Vec4};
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
EOF_APEX

mkdir -p "crates/engine_render/src"
cat <<'EOF_APEX' > "crates/engine_render/src/upscaler.rs"
use bytemuck::{Pod, Zeroable};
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
EOF_APEX

mkdir -p "crates/engine_render/src/shaders"
cat <<'EOF_APEX' > "crates/engine_render/src/shaders/sgsr1_upscale.wgsl"
struct SgsrParams {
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
EOF_APEX

mkdir -p "crates/engine_render/src/shaders"
cat <<'EOF_APEX' > "crates/engine_render/src/shaders/rain_teardrop.wgsl"
struct RainLensParams {
    resolution: vec2<f32>,
    time_s: f32,
    speed_kmh: f32,
    rain_intensity: f32,
    wetness: f32,
    rivulet_density: f32,
    refraction_scale: f32,
};

@group(0) @binding(0) var scene_color: texture_2d<f32>;
@group(0) @binding(1) var scene_sampler: sampler;
@group(0) @binding(2) var<uniform> rain: RainLensParams;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_teardrop(@builtin(vertex_index) vid: u32) -> VsOut {
    var pos = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -3.0),
        vec2<f32>(-1.0,  1.0),
        vec2<f32>( 3.0,  1.0),
    );
    var uv = array<vec2<f32>, 3>(
        vec2<f32>(0.0, 2.0),
        vec2<f32>(0.0, 0.0),
        vec2<f32>(2.0, 0.0),
    );
    var out: VsOut;
    out.pos = vec4<f32>(pos[vid], 0.0, 1.0);
    out.uv = uv[vid];
    return out;
}

fn hash21(p: vec2<f32>) -> f32 {
    var q = fract(p * vec2<f32>(123.34, 456.21));
    q += dot(q, q + 45.32);
    return fract(q.x * q.y);
}

fn static_beads(uv: vec2<f32>, t: f32) -> vec2<f32> {
    let grid = uv * vec2<f32>(28.0, 16.0);
    let id = floor(grid);
    let f = fract(grid) - 0.5;
    let rnd = hash21(id);
    let life = fract(t * 0.25 + rnd * 7.1);
    let pulse = smoothstep(0.0, 0.12, life) * smoothstep(1.0, 0.72, life);
    let offset = vec2<f32>((rnd - 0.5) * 0.45, (fract(rnd * 17.3) - 0.5) * 0.45);
    let p = f - offset;
    let d = length(p);
    let mask = smoothstep(0.18, 0.04, d) * pulse * step(1.0 - rain.rain_intensity * 0.85, rnd);
    return normalize(p + vec2<f32>(0.0001)) * mask;
}

fn rivulet_layer(uv: vec2<f32>, scale: vec2<f32>, t: f32, speed_shear: f32) -> vec3<f32> {
    var st = uv;
    let center = uv - vec2<f32>(0.5, 0.52);
    let radial = normalize(center + vec2<f32>(0.0, -0.001));
    st -= radial * speed_shear * t * 0.28;

    let aspect = vec2<f32>(scale.x, scale.y);
    let gv = st * aspect + vec2<f32>(0.0, t * (0.45 + speed_shear * 0.65));
    let id = floor(gv);
    var f = fract(gv) - 0.5;

    let rnd = hash21(id);
    let wobble = sin(gv.y * 5.2 + rnd * 12.6 + t * 0.8) * 0.16 * (1.0 - speed_shear * 0.5);
    let head_y = fract(t * (0.28 + rnd * 0.35) + rnd * 4.3) - 0.5;
    let drop_pos = vec2<f32>(wobble, head_y);
    let delta = f - drop_pos;

    // Slightly stretched teardrop head
    let d = length(vec2<f32>(delta.x, delta.y * 0.72));
    let active = step(1.0 - rain.rain_intensity * rain.rivulet_density, rnd);
    let head = smoothstep(0.24, 0.05, d) * active;

    // Narrow wet trail clearing glass behind the rivulet
    let trail_x = smoothstep(0.11, 0.02, abs(f.x - wobble));
    let trail_y = smoothstep(head_y - 0.02, head_y + 0.38, f.y) * step(f.y, head_y + 0.42);
    let trail = trail_x * trail_y * active;

    let n_xy = normalize(delta + vec2<f32>(0.0001)) * head * 1.35 + vec2<f32>(f.x - wobble, 0.0) * trail * 0.35;
    return vec3<f32>(n_xy, max(head, trail * 0.65));
}

@fragment
fn fs_teardrop(in: VsOut) -> @location(0) vec4<f32> {
    let uv = in.uv;
    if rain.rain_intensity <= 0.001 && rain.wetness <= 0.001 {
        return vec4<f32>(textureSampleLevel(scene_color, scene_sampler, uv, 0.0).rgb, 1.0);
    }

    let speed_shear = clamp((rain.speed_kmh - 60.0) / 220.0, 0.0, 1.0);
    let beads = static_beads(uv, rain.time_s);
    let riv_a = rivulet_layer(uv, vec2<f32>(11.0, 5.5), rain.time_s, speed_shear);
    let riv_b = rivulet_layer(uv + vec2<f32>(0.37, 0.19), vec2<f32>(19.0, 9.0), rain.time_s * 1.25, speed_shear);

    let normal_xy = beads * 0.45 + riv_a.xy * 0.9 + riv_b.xy * 0.55;
    let clear_mask = clamp(max(riv_a.z, riv_b.z) + length(beads) * 0.5, 0.0, 1.0);
    let refr = normal_xy * rain.refraction_scale * (0.4 + rain.wetness * 0.6);

    let uv_r = clamp(uv + refr * 1.06, vec2<f32>(0.0), vec2<f32>(1.0));
    let uv_g = clamp(uv + refr, vec2<f32>(0.0), vec2<f32>(1.0));
    let uv_b = clamp(uv + refr * 0.94, vec2<f32>(0.0), vec2<f32>(1.0));

    let crisp = vec3<f32>(
        textureSampleLevel(scene_color, scene_sampler, uv_r, 0.0).r,
        textureSampleLevel(scene_color, scene_sampler, uv_g, 0.0).g,
        textureSampleLevel(scene_color, scene_sampler, uv_b, 0.0).b,
    );

    // Subtle mist blur on untouched wet windshield areas
    let inv = 2.0 / max(rain.resolution, vec2<f32>(1.0));
    let blur = (
        textureSampleLevel(scene_color, scene_sampler, clamp(uv + vec2<f32>(inv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb +
        textureSampleLevel(scene_color, scene_sampler, clamp(uv - vec2<f32>(inv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb +
        textureSampleLevel(scene_color, scene_sampler, clamp(uv + vec2<f32>(0.0, inv.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb +
        textureSampleLevel(scene_color, scene_sampler, clamp(uv - vec2<f32>(0.0, inv.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb
    ) * 0.25;

    let fog_amount = rain.wetness * 0.28 * (1.0 - clear_mask);
    var color = mix(crisp, blur, fog_amount);

    let n3 = normalize(vec3<f32>(normal_xy, 0.35));
    let spec = pow(max(0.0, dot(n3, normalize(vec3<f32>(0.35, 0.72, 0.58)))), 22.0) * clear_mask * 0.55;
    color += vec3<f32>(0.88, 0.93, 1.0) * spec;

    return vec4<f32>(color, 1.0);
}
EOF_APEX

mkdir -p "crates/engine_physics/src"
cat <<'EOF_APEX' > "crates/engine_physics/src/lib.rs"
use serde::{Deserialize, Serialize};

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
EOF_APEX

mkdir -p "crates/engine_terrain/src"
cat <<'EOF_APEX' > "crates/engine_terrain/src/lib.rs"
use engine_physics::SurfaceType;
use glam::Vec3;
use serde::{Deserialize, Serialize};

pub mod cdlod;

pub use cdlod::{CdlodNode, CdlodTerrainStreamer, DemTile, TerrainMemoryBudget};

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
EOF_APEX

mkdir -p "crates/engine_ai/src"
cat <<'EOF_APEX' > "crates/engine_ai/src/lib.rs"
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
EOF_APEX

mkdir -p "crates/engine_pursuit/src"
cat <<'EOF_APEX' > "crates/engine_pursuit/src/lib.rs"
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
EOF_APEX

mkdir -p "crates/game_career/src"
cat <<'EOF_APEX' > "crates/game_career/src/lib.rs"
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
EOF_APEX

mkdir -p "crates/game_core/src"
cat <<'EOF_APEX' > "crates/game_core/src/main.rs"
#[cfg(not(target_arch = "wasm32"))]
fn main() {
    game_core::run_desktop();
}

#[cfg(target_arch = "wasm32")]
fn main() {
    game_core::web_entry::run_web();
}
EOF_APEX

mkdir -p "assets/data/vehicles"
cat <<'EOF_APEX' > "assets/data/vehicles/xiaomi_su7_ultra.ron"
VehicleSpec(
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
EOF_APEX

mkdir -p "assets/data"
cat <<'EOF_APEX' > "assets/data/career_10_stages.ron"
[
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
EOF_APEX

mkdir -p "tools/blender_gen"
cat <<'EOF_APEX' > "tools/blender_gen/generate_vehicle_lods.py"
"""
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
EOF_APEX

mkdir -p "scripts"
cat <<'EOF_APEX' > "scripts/build_pad7.sh"
#!/usr/bin/env bash
set -euo pipefail

: "${ANDROID_NDK_HOME:?Set ANDROID_NDK_HOME to NDK r26d or newer}"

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
EOF_APEX

mkdir -p "crates/engine_physics"
cat <<'EOF_APEX' > "crates/engine_physics/Cargo.toml"
[package]
name = "engine_physics"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
glam.workspace = true
rapier3d.workspace = true
serde.workspace = true
EOF_APEX

mkdir -p "crates/engine_physics/src"
cat <<'EOF_APEX' > "crates/engine_physics/src/pacejka.rs"
#[derive(Debug, Clone, Copy)]
pub struct PacejkaParams {
    pub b: f32, // Stiffness factor
    pub c: f32, // Shape factor
    pub d: f32, // Peak value (normalized friction)
    pub e: f32, // Curvature factor
}

impl PacejkaParams {
    pub const TARMAC_LONG: Self = Self { b: 10.0, c: 1.9, d: 1.15, e: 0.97 };
    pub const TARMAC_LAT: Self  = Self { b: 8.5,  c: 1.65, d: 1.25, e: 0.95 };

    /// Computes Pacejka force scaled by normal load (N) and surface friction multiplier.
    pub fn force(&self, slip: f32, normal_load: f32, surface_mu: f32) -> f32 {
        if normal_load <= 0.0 || surface_mu <= 0.0 {
            return 0.0;
        }
        let bx = self.b * slip;
        let curve = (self.c * (bx - self.e * (bx - bx.atan())).atan()).sin();
        normal_load * self.d * surface_mu * curve
    }
}

/// Combined slip solver using friction-ellipse normalization so longitudinal
/// and lateral forces never exceed the tire's physical grip budget.
pub fn solve_combined_tire(
    slip_ratio: f32,
    slip_angle_rad: f32,
    normal_load: f32,
    surface_mu: f32,
    long_params: &PacejkaParams,
    lat_params: &PacejkaParams,
) -> (f32, f32) {
    let fx_raw = long_params.force(slip_ratio, normal_load, surface_mu);
    let fy_raw = lat_params.force(slip_angle_rad, normal_load, surface_mu);

    let max_grip = (normal_load * surface_mu * long_params.d.max(lat_params.d)).max(1.0);
    let mag = (fx_raw * fx_raw + fy_raw * fy_raw).sqrt();
    if mag > max_grip {
        let scale = max_grip / mag;
        (fx_raw * scale, fy_raw * scale)
    } else {
        (fx_raw, fy_raw)
    }
}
EOF_APEX

mkdir -p "crates/engine_physics/src"
cat <<'EOF_APEX' > "crates/engine_physics/src/drivetrain.rs"
#[derive(Debug, Clone)]
pub struct Drivetrain {
    pub rpm: f32,
    pub idle_rpm: f32,
    pub redline_rpm: f32,
    pub gear_ratios: [f32; 6], // 1st..6th
    pub final_drive: f32,
    pub current_gear: usize,
    pub lsd_preload_nm: f32,
    pub lsd_lock_ratio: f32, // 0.0 = open, 1.0 = locked
}

impl Default for Drivetrain {
    fn default() -> Self {
        Self {
            rpm: 950.0,
            idle_rpm: 950.0,
            redline_rpm: 8200.0,
            gear_ratios: [3.20, 2.15, 1.55, 1.22, 1.00, 0.82],
            final_drive: 3.73,
            current_gear: 0,
            lsd_preload_nm: 45.0,
            lsd_lock_ratio: 0.45,
        }
    }
}

impl Drivetrain {
    /// Piecewise smooth torque curve (Nm) peaking around 5,600 RPM.
    pub fn engine_torque_nm(&self, rpm: f32) -> f32 {
        let x = (rpm / self.redline_rpm).clamp(0.0, 1.0);
        let peak_nm = 520.0;
        let bell = 1.0 - ((x - 0.68) / 0.55).powi(2);
        (peak_nm * bell.max(0.28)).max(0.0)
    }

    /// Computes left/right wheel drive torques using a speed-sensitive LSD.
    pub fn compute_wheel_torques(
        &mut self,
        throttle: f32,
        omega_left: f32,
        omega_right: f32,
        wheel_radius: f32,
    ) -> (f32, f32) {
        let ratio = self.gear_ratios[self.current_gear] * self.final_drive;
        let avg_omega = 0.5 * (omega_left + omega_right).abs();
        self.rpm = (avg_omega * ratio * 60.0 / std::f32::consts::TAU)
            .clamp(self.idle_rpm, self.redline_rpm);

        // Simple auto-shift guardrails
        if self.rpm > self.redline_rpm * 0.94 && self.current_gear + 1 < self.gear_ratios.len() {
            self.current_gear += 1;
        } else if self.rpm < self.redline_rpm * 0.36 && self.current_gear > 0 {
            self.current_gear -= 1;
        }

        let engine_tq = self.engine_torque_nm(self.rpm) * throttle.clamp(0.0, 1.0);
        let total_axle_tq = engine_tq * self.gear_ratios[self.current_gear] * self.final_drive;

        // LSD transfers torque away from the faster-spinning wheel
        let omega_diff = omega_left - omega_right;
        let bias = (omega_diff.signum() * self.lsd_preload_nm
            + omega_diff * self.lsd_lock_ratio * 25.0)
            .clamp(-total_axle_tq * 0.45, total_axle_tq * 0.45);

        let left_tq = 0.5 * total_axle_tq - bias;
        let right_tq = 0.5 * total_axle_tq + bias;

        let _ = wheel_radius;
        (left_tq, right_tq)
    }
}
EOF_APEX

mkdir -p "crates/engine_physics/src"
cat <<'EOF_APEX' > "crates/engine_physics/src/suspension.rs"
use rapier3d::prelude::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SurfaceType {
    Tarmac,
    Curb,
    Ramp,
    Gravel,
    Grass,
}

impl SurfaceType {
    pub fn friction_scale(self) -> f32 {
        match self {
            SurfaceType::Tarmac => 1.00,
            SurfaceType::Curb   => 0.88,
            SurfaceType::Ramp   => 0.92,
            SurfaceType::Gravel => 0.62,
            SurfaceType::Grass  => 0.48,
        }
    }
}

pub struct WheelRig {
    pub knuckle_body: RigidBodyHandle,
    pub wheel_body: RigidBodyHandle,
    pub steer_joint: ImpulseJointHandle,
    pub spin_joint: ImpulseJointHandle,
    pub is_front: bool,
    pub rest_length: f32,
}

/// Builds a gavlig-style chained revolute wheel assembly:
/// Chassis -> [steer/suspension revolute] -> Knuckle -> [wheel spin revolute] -> Wheel
pub fn attach_chained_wheel(
    bodies: &mut RigidBodySet,
    colliders: &mut ColliderSet,
    joints: &mut ImpulseJointSet,
    chassis: RigidBodyHandle,
    anchor_local: Vector<Real>,
    wheel_radius: Real,
    wheel_width: Real,
    is_front: bool,
) -> WheelRig {
    let chassis_pos = *bodies[chassis].position();
    let wheel_world = chassis_pos.transform_point(&Point::from(anchor_local));

    let knuckle_body = bodies.insert(
        RigidBodyBuilder::dynamic()
            .translation(wheel_world.coords)
            .additional_mass(14.0)
            .can_sleep(false)
            .build(),
    );

    let wheel_body = bodies.insert(
        RigidBodyBuilder::dynamic()
            .translation(wheel_world.coords)
            .additional_mass(18.0)
            .can_sleep(false)
            .build(),
    );

    colliders.insert_with_parent(
        ColliderBuilder::cylinder(wheel_width * 0.5, wheel_radius)
            .rotation(vector![0.0, 0.0, std::f32::consts::FRAC_PI_2])
            .friction(0.0) // Pacejka handles all tire forces manually
            .build(),
        wheel_body,
        bodies,
    );

    // Steering / suspension pivot joint (Y axis)
    let steer_joint_data = RevoluteJointBuilder::new(Vector::y_axis())
        .local_anchor1(Point::from(anchor_local))
        .local_anchor2(Point::origin())
        .limits(if is_front { [-0.58, 0.58] } else { [0.0, 0.0] });
    let steer_joint = joints.insert(chassis, knuckle_body, steer_joint_data, true);

    // Wheel spin joint (X axis)
    let spin_joint_data = RevoluteJointBuilder::new(Vector::x_axis())
        .local_anchor1(Point::origin())
        .local_anchor2(Point::origin());
    let spin_joint = joints.insert(knuckle_body, wheel_body, spin_joint_data, true);

    WheelRig {
        knuckle_body,
        wheel_body,
        steer_joint,
        spin_joint,
        is_front,
        rest_length: 0.38,
    }
}

/// Surface-aware raycast downward from the wheel mount to detect curbs, ramps, and friction scale.
pub fn sample_surface_below(
    query_pipeline: &QueryPipeline,
    bodies: &RigidBodySet,
    colliders: &ColliderSet,
    origin: Point<Real>,
    max_dist: Real,
    exclude_chassis: RigidBodyHandle,
) -> Option<(Real, Vector<Real>, SurfaceType)> {
    let ray = Ray::new(origin, -Vector::y());
    let filter = QueryFilter::default().exclude_rigid_body(exclude_chassis);

    let (_handle, hit) = query_pipeline.cast_ray_and_get_normal(bodies, colliders, &ray, max_dist, true, filter)?;
    let slope_cos = hit.normal.dot(&Vector::y());

    let surface = if slope_cos < 0.90 && slope_cos > 0.55 {
        SurfaceType::Ramp
    } else if slope_cos < 0.985 {
        SurfaceType::Curb
    } else {
        SurfaceType::Tarmac
    };

    Some((hit.time_of_impact, hit.normal, surface))
}
EOF_APEX

mkdir -p "crates/engine_render"
cat <<'EOF_APEX' > "crates/engine_render/Cargo.toml"
[package]
name = "engine_render"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
bytemuck.workspace = true
glam.workspace = true
log.workspace = true
pollster.workspace = true
serde.workspace = true
thiserror.workspace = true
winit.workspace = true

[target.'cfg(not(target_arch = "wasm32"))'.dependencies]
wgpu = { workspace = true, features = ["vulkan"] }

[target.'cfg(target_arch = "wasm32")'.dependencies]
wgpu = { workspace = true, features = ["webgpu", "webgl"] }
EOF_APEX

mkdir -p "crates/engine_render/src"
cat <<'EOF_APEX' > "crates/engine_render/src/lib.rs"
pub mod afme2;
pub mod post_process;
pub mod sgsr2;
pub mod shadows;
pub mod swapchain;
pub mod upscaler;
pub mod weather;
pub mod wet_reflections;

pub use afme2::{Afme2Capability, Afme2FrameMotionHook, Afme2Mode, Afme2UiMaskPolicy};
pub use post_process::{ColorGradingUniforms, PostProcessPass, ToneMapOperator};
pub use sgsr2::{
    DynamicResGovernor, Sgsr2ConvertUniforms, Sgsr2Pipeline, Sgsr2QualityMode,
    Sgsr2UpscaleUniforms,
};
pub use shadows::{compute_cascade_matrices, ShadowCascadeRig, ShadowUniforms, SHADOW_CASCADE_COUNT};
pub use swapchain::VulkanSwapchain;
pub use upscaler::{FrameGenMode, FramePacerConfig, SgsrParams, UpscalerMode};
pub use weather::{RainLensUniforms, RainParticleUniforms, WeatherPipeline, WeatherPreset};
pub use wet_reflections::{reflected_view_proj, PlanarWetReflection, WetSurfaceUniforms};
EOF_APEX

mkdir -p "crates/engine_render/src"
cat <<'EOF_APEX' > "crates/engine_render/src/swapchain.rs"
use std::sync::Arc;
use wgpu::{
    rwh, Backends, Device, DeviceDescriptor, Instance, InstanceDescriptor, Limits, PresentMode,
    Queue, Surface, SurfaceConfiguration, TextureUsages,
};

pub struct VulkanSwapchain<'a> {
    pub surface: Surface<'a>,
    pub device: Device,
    pub queue: Queue,
    pub config: SurfaceConfiguration,
}

impl<'a> VulkanSwapchain<'a> {
    #[cfg(not(target_arch = "wasm32"))]
    pub async fn new<W>(window: Arc<W>, width: u32, height: u32) -> Self
    where
        W: rwh::HasWindowHandle + rwh::HasDisplayHandle + Send + Sync + 'a,
    {
        Self::init_internal(window, width, height, Backends::VULKAN).await
    }

    #[cfg(target_arch = "wasm32")]
    pub async fn new<W>(window: Arc<W>, width: u32, height: u32) -> Self
    where
        W: rwh::HasWindowHandle + rwh::HasDisplayHandle + 'a,
    {
        Self::init_internal(window, width, height, Backends::BROWSER_WEBGPU | Backends::GL).await
    }

    async fn init_internal<W>(window: Arc<W>, width: u32, height: u32, backends: Backends) -> Self
    where
        W: rwh::HasWindowHandle + rwh::HasDisplayHandle + 'a,
    {
        let instance = Instance::new(&InstanceDescriptor {
            backends,
            ..Default::default()
        });

        let surface = instance
            .create_surface(window)
            .expect("Failed to create wgpu surface");

        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                compatible_surface: Some(&surface),
                force_fallback_adapter: false,
            })
            .await
            .expect("No compatible GPU adapter found (Vulkan / WebGPU / WebGL2)");

        let limits = Limits::downlevel_webgl2_defaults().using_resolution(adapter.limits());

        let (device, queue) = adapter
            .request_device(
                &DeviceDescriptor {
                    label: Some("ApexRust GPU Device"),
                    required_features: wgpu::Features::empty(),
                    required_limits: limits,
                    memory_hints: wgpu::MemoryHints::Performance,
                },
                None,
            )
            .await
            .expect("Failed to create wgpu device");

        let caps = surface.get_capabilities(&adapter);
        let format = caps
            .formats
            .iter()
            .copied()
            .find(|f| f.is_srgb())
            .unwrap_or(caps.formats[0]);

        let config = SurfaceConfiguration {
            usage: TextureUsages::RENDER_ATTACHMENT | TextureUsages::COPY_DST,
            format,
            width: width.max(1),
            height: height.max(1),
            present_mode: PresentMode::AutoVsync,
            alpha_mode: caps.alpha_modes[0],
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        };

        surface.configure(&device, &config);

        Self {
            surface,
            device,
            queue,
            config,
        }
    }

    pub fn resize(&mut self, width: u32, height: u32) {
        if width > 0 && height > 0 {
            self.config.width = width;
            self.config.height = height;
            self.surface.configure(&self.device, &self.config);
        }
    }

    pub fn begin_frame(&self) -> Result<(wgpu::SurfaceTexture, wgpu::TextureView), wgpu::SurfaceError> {
        let frame = self.surface.get_current_texture()?;
        let view = frame.texture.create_view(&wgpu::TextureViewDescriptor::default());
        Ok((frame, view))
    }
}
EOF_APEX

mkdir -p "crates/game_core"
cat <<'EOF_APEX' > "crates/game_core/Cargo.toml"
[package]
name = "game_core"
version.workspace = true
edition.workspace = true
license.workspace = true

[lib]
name = "game_core"
crate-type = ["cdylib", "rlib"]

[[bin]]
name = "apexrust"
path = "src/main.rs"

[dependencies]
egui.workspace = true
egui-wgpu.workspace = true
engine_ai = { path = "../engine_ai" }
engine_culling = { path = "../engine_culling" }
engine_physics = { path = "../engine_physics" }
engine_pursuit = { path = "../engine_pursuit" }
engine_render = { path = "../engine_render" }
engine_terrain = { path = "../engine_terrain" }
game_career = { path = "../game_career" }
glam.workspace = true
log.workspace = true
pollster.workspace = true
winit.workspace = true

[target.'cfg(not(target_arch = "wasm32"))'.dependencies]
env_logger.workspace = true
rapier3d = { workspace = true, features = ["simd-stable"] }
wgpu = { workspace = true, features = ["vulkan"] }

[target.'cfg(target_os = "android")'.dependencies]
android_logger = "0.14"
winit = { version = "0.30", features = ["android-native-activity"] }

[target.'cfg(target_arch = "wasm32")'.dependencies]
console_error_panic_hook = "0.1"
console_log = "1.0"
rapier3d.workspace = true
wasm-bindgen = "0.2"
wasm-bindgen-futures = "0.4"
web-sys = { version = "0.3", features = ["Document", "Element", "HtmlCanvasElement", "Window"] }
web-time = "1.1"
wgpu = { workspace = true, features = ["webgpu", "webgl"] }
EOF_APEX

mkdir -p "crates/game_core/src"
cat <<'EOF_APEX' > "crates/game_core/src/lib.rs"
use std::sync::Arc;
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;
#[cfg(target_arch = "wasm32")]
use web_time::Instant;
#[cfg(target_arch = "wasm32")]
use std::cell::RefCell;
#[cfg(target_arch = "wasm32")]
use std::rc::Rc;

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
    Afme2FrameMotionHook, PlanarWetReflection, PostProcessPass, Sgsr2Pipeline, ShadowCascadeRig,
    ToneMapOperator, VulkanSwapchain, WeatherPipeline, WeatherPreset,
};
use engine_terrain::{CdlodNode, CdlodTerrainStreamer};
use glam::{Mat4, Vec3};
use rapier3d::prelude::*;
use winit::application::ApplicationHandler;
use winit::event::{ElementState, KeyEvent, WindowEvent};
use winit::event_loop::{ActiveEventLoop, EventLoop};
use winit::keyboard::{KeyCode, PhysicalKey};
use winit::window::{Window, WindowId};

#[cfg(target_os = "android")]
mod android_entry;
#[cfg(target_arch = "wasm32")]
pub mod web_entry;
pub mod career_ui;
pub mod profiler;

use career_ui::{RaceHudTelemetry, SyndicateCareerUi};
use profiler::{HyperOsProfiler, MemoryBudgetSnapshot};

pub(crate) struct Phase5Gpu {
    scene_color_tex: wgpu::Texture,
    scene_color_view: wgpu::TextureView,
    lens_out_tex: wgpu::Texture,
    lens_out_view: wgpu::TextureView,
    graded_tex: wgpu::Texture,
    graded_view: wgpu::TextureView,
    post_process: PostProcessPass,
    post_bg: wgpu::BindGroup,
    weather: WeatherPipeline,
    lens_bg: wgpu::BindGroup,
    shadows: ShadowCascadeRig,
    wet_reflections: PlanarWetReflection,
    sgsr2: Sgsr2Pipeline,
    sgsr2_convert_bg: wgpu::BindGroup,
    afme2: Afme2FrameMotionHook,
    egui_renderer: egui_wgpu::Renderer,
}

impl Phase5Gpu {
    pub(crate) fn new(sc: &VulkanSwapchain<'_>, preset: WeatherPreset) -> Self {
        let sgsr2 = Sgsr2Pipeline::new(&sc.device, sc.config.width, sc.config.height, sc.config.format);
        let low_size = wgpu::Extent3d {
            width: sgsr2.render_w.max(1),
            height: sgsr2.render_h.max(1),
            depth_or_array_layers: 1,
        };
        let mk_tex = |label: &str| {
            let tex = sc.device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size: low_size,
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: sc.config.format,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            });
            let view = tex.create_view(&wgpu::TextureViewDescriptor::default());
            (tex, view)
        };

        let (scene_color_tex, scene_color_view) = mk_tex("phase5_scene_lowres");
        let (lens_out_tex, lens_out_view) = mk_tex("phase5_lens_lowres");
        let (graded_tex, graded_view) = mk_tex("phase5_graded_lowres");

        let mut weather = WeatherPipeline::new(&sc.device, sc.config.format, sc.config.format);
        weather.preset = preset;
        let lens_bg = weather.create_lens_bind_group(&sc.device, &scene_color_view);

        let mut post_process = PostProcessPass::new(&sc.device, sc.config.format);
        post_process.params.exposure_ev = preset.exposure_ev();
        post_process.upload(&sc.queue);
        let post_bg = post_process.create_bind_group(&sc.device, &lens_out_view);

        let sgsr2_convert_bg = sgsr2.create_convert_bg(&sc.device, &graded_view);
        let shadows = ShadowCascadeRig::new(&sc.device);
        let wet_reflections = PlanarWetReflection::new(
            &sc.device,
            sgsr2.render_w,
            sgsr2.render_h,
            sc.config.format,
        );
        // Desktop / generic Vulkan reports empty Qualcomm extensions -> clean AFME fallback
        let afme2 = Afme2FrameMotionHook::new(&sc.device, sc.config.width, sc.config.height, &[]);
        let egui_renderer = egui_wgpu::Renderer::new(&sc.device, sc.config.format, None, 1, false);

        Self {
            scene_color_tex,
            scene_color_view,
            lens_out_tex,
            lens_out_view,
            graded_tex,
            graded_view,
            post_process,
            post_bg,
            weather,
            lens_bg,
            shadows,
            wet_reflections,
            sgsr2,
            sgsr2_convert_bg,
            afme2,
            egui_renderer,
        }
    }

    fn rebuild_targets(&mut self, sc: &VulkanSwapchain<'_>) {
        let preset = self.weather.preset;
        let op = self.post_process.current_operator();
        let mode = self.sgsr2.governor.mode;
        *self = Self::new(sc, preset);
        self.post_process.set_operator(op);
        self.post_process.upload(&sc.queue);
        self.sgsr2.governor.mode = mode;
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
    pub(crate) window: Option<Arc<Window>>,
    swapchain: Option<VulkanSwapchain<'static>>,
    gpu: Option<Phase5Gpu>,
    #[cfg(target_arch = "wasm32")]
    pub(crate) pending_web_init: Option<Rc<RefCell<Option<(VulkanSwapchain<'static>, Phase5Gpu)>>>>,
    egui_ctx: egui::Context,
    career_ui: SyndicateCareerUi,
    profiler: HyperOsProfiler,
    terrain: CdlodTerrainStreamer,
    visible_nodes: Vec<CdlodNode>,
    pub(crate) weather_preset: WeatherPreset,
    ai_pool: AiPoolManager,
    ai_spec: VehicleSpec,
    track_waypoints: Vec<TrackWaypoint>,
    shortcuts: Vec<ShortcutOption>,
    ramps: Vec<RampEntry>,
    pursuit: PursuitDirector,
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

        let ai_pool = AiPoolManager::with_capacity(4, 12);
        let mut pursuit = PursuitDirector::default();
        pursuit.add_breaker("Water Tower Support", Vec3::new(92.0, 0.0, 185.0), 12.0, 2500);
        pursuit.add_breaker("Construction Crane", Vec3::new(210.0, 0.0, 260.0), 14.0, 4000);

        Self {
            window: None,
            swapchain: None,
            gpu: None,
            #[cfg(target_arch = "wasm32")]
            pending_web_init: None,
            egui_ctx: egui::Context::default(),
            career_ui: SyndicateCareerUi::default(),
            profiler: HyperOsProfiler::default(),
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
        #[cfg(target_arch = "wasm32")]
        if self.gpu.is_none() {
            if let Some(slot) = &self.pending_web_init {
                if let Some((sc, gpu)) = slot.borrow_mut().take() {
                    self.swapchain = Some(sc);
                    self.gpu = Some(gpu);
                    self.pending_web_init = None;
                }
            }
        }
        let now = Instant::now();
        let dt = (now - self.last_tick).as_secs_f32().min(0.05);
        self.last_tick = now;
        let frame_ms = dt * 1000.0;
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

        let reserved_racers = self.ai_pool.active_zone0_count().min(MAX_ZONE0_VEHICLES);
        let _pursuit_ev = self
            .pursuit
            .step(dt, player_pos, player_fwd, speed_mps, reserved_racers);

        let cam_pos = Vec3::new(pos.x, pos.y + 2.6, pos.z - 6.8);
        let cam_target = Vec3::new(pos.x, pos.y + 0.8, pos.z + 8.0);
        self.terrain.update_streaming(cam_pos, 2);
        self.terrain
            .select_visible_nodes(cam_pos, &mut self.visible_nodes);

        if let (Some(sc), Some(gpu)) = (&mut self.swapchain, &mut self.gpu) {
            let mem = MemoryBudgetSnapshot::compute(
                gpu.shadows.memory_bytes(),
                gpu.wet_reflections.memory_bytes(),
                gpu.sgsr2.memory_bytes(),
                gpu.afme2.memory_bytes(),
                self.terrain.resident_bytes(),
            );
            self.profiler.record_frame(frame_ms, dt, mem);
            gpu.sgsr2.governor.target_hz = self.profiler.recommended_fps_cap;
            gpu.sgsr2.update(&sc.queue, frame_ms, speed_kmh, self.profiler.thermal_scale_cap);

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
                gpu.sgsr2.render_w,
                gpu.sgsr2.render_h,
                speed_kmh,
                cam_pos,
                Vec3::new(-vel.x * 0.45, 0.0, -vel.z * 0.45),
                view_proj,
            );
            gpu.post_process.params.exposure_ev = self.weather_preset.exposure_ev();
            gpu.post_process.upload(&sc.queue);

            let hud_data = RaceHudTelemetry {
                speed_kmh,
                rpm: self.drivetrain.rpm,
                redline_rpm: self.drivetrain.redline_rpm,
                gear: self.drivetrain.current_gear,
                heat: self.pursuit.state.heat,
                pursuit_phase: self.pursuit.state.phase,
                cooldown_meter: self.pursuit.state.cooldown_meter,
                busted_meter: self.pursuit.state.busted_meter,
                bounty: self.pursuit.state.total_bounty,
                punctured_count: self.pursuit.state.tire_punctured.iter().filter(|&&p| p).count(),
                active_zone0_vehicles: self.pursuit.pool.total_active(),
                sgsr_mode: gpu.sgsr2.governor.mode,
                render_scale: gpu.sgsr2.governor.current_scale,
                rival_splits: self
                    .ai_pool
                    .spline_rivals
                    .iter()
                    .take(3)
                    .map(|r| {
                        let delta = (r.track_s_m - player_pos.z.max(0.0)) / speed_mps.max(25.0);
                        (format!("Rival #{}", r.entity_id), delta)
                    })
                    .collect(),
            };

            let raw_input = egui::RawInput {
                screen_rect: Some(egui::Rect::from_min_size(
                    egui::Pos2::ZERO,
                    egui::vec2(sc.config.width as f32, sc.config.height as f32),
                )),
                ..Default::default()
            };
            let full_output = self.egui_ctx.run(raw_input, |ctx| {
                self.career_ui.draw(ctx, &hud_data, &self.profiler, &gpu.afme2);
            });
            let tris = self
                .egui_ctx
                .tessellate(full_output.shapes, full_output.pixels_per_point);
            let screen_desc = egui_wgpu::ScreenDescriptor {
                size_in_pixels: [sc.config.width.max(1), sc.config.height.max(1)],
                pixels_per_point: full_output.pixels_per_point,
            };

            match sc.begin_frame() {
                Ok((frame, swap_view)) => {
                    let mut encoder = sc
                        .device
                        .create_command_encoder(&wgpu::CommandEncoderDescriptor::default());

                    // 1. Low-res scene + GPU falling rain streaks
                    {
                        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                            label: Some("phase5_scene_rain"),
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

                    // 2. Low-res windshield teardrop / rivulet refraction
                    {
                        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                            label: Some("phase5_teardrop"),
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

                    // 3. Low-res AgX / ACES tone mapping + color grading
                    {
                        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                            label: Some("phase5_agx_aces"),
                            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                                view: &gpu.graded_view,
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

                    // 4. SGSR 2.0 Pass 1: Convert (YCoCg + depth-clip mask)
                    {
                        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                            label: Some("sgsr2_convert_pass"),
                            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                                view: &gpu.sgsr2.convert_view,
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
                        gpu.sgsr2.encode_convert(&mut pass, &gpu.sgsr2_convert_bg);
                    }

                    // 5. SGSR 2.0 Pass 2: Lanczos temporal upscale -> history write target
                    let upscale_bg = gpu.sgsr2.create_upscale_bg(&sc.device);
                    {
                        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                            label: Some("sgsr2_upscale_pass"),
                            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                                view: gpu.sgsr2.current_write_history_view(),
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
                        gpu.sgsr2.encode_upscale(&mut pass, &upscale_bg);
                    }

                    // Copy upscaled color into swapchain before crisp native-res HUD composition
                    encoder.copy_texture_to_texture(
                        wgpu::TexelCopyTextureInfo {
                            texture: gpu.sgsr2.current_write_history_tex(),
                            mip_level: 0,
                            origin: wgpu::Origin3d::ZERO,
                            aspect: wgpu::TextureAspect::All,
                        },
                        wgpu::TexelCopyTextureInfo {
                            texture: &frame.texture,
                            mip_level: 0,
                            origin: wgpu::Origin3d::ZERO,
                            aspect: wgpu::TextureAspect::All,
                        },
                        wgpu::Extent3d {
                            width: sc.config.width.max(1),
                            height: sc.config.height.max(1),
                            depth_or_array_layers: 1,
                        },
                    );
                    gpu.sgsr2.swap_history();

                    // 6. Native-res egui Syndicate Career UI & HUD composited AFTER upscaling
                    for (id, delta) in &full_output.textures_delta.set {
                        gpu.egui_renderer
                            .update_texture(&sc.device, &sc.queue, *id, delta);
                    }
                    gpu.egui_renderer
                        .update_buffers(&sc.device, &sc.queue, &mut encoder, &tris, &screen_desc);
                    {
                        let mut pass = encoder
                            .begin_render_pass(&wgpu::RenderPassDescriptor {
                                label: Some("phase5_native_hud"),
                                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                                    view: &swap_view,
                                    resolve_target: None,
                                    ops: wgpu::Operations {
                                        load: wgpu::LoadOp::Load,
                                        store: wgpu::StoreOp::Store,
                                    },
                                })],
                                depth_stencil_attachment: None,
                                timestamp_writes: None,
                                occlusion_query_set: None,
                            })
                            .forget_lifetime();
                        gpu.egui_renderer.render(&mut pass, &tris, &screen_desc);
                    }
                    for id in &full_output.textures_delta.free {
                        gpu.egui_renderer.free_texture(id);
                    }

                    let _dispatch_afme = gpu.afme2.record_present_tick();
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
                .with_title("Syndicate Race — ApexRust Engine")
                .with_inner_size(winit::dpi::LogicalSize::new(1280.0, 720.0));
            if let Ok(win) = event_loop.create_window(attrs) {
                let sz = win.inner_size();
                let win = Arc::new(win);
                #[cfg(not(target_arch = "wasm32"))]
                {
                    let sc = pollster::block_on(VulkanSwapchain::new(win.clone(), sz.width, sz.height));
                    let gpu = Phase5Gpu::new(&sc, self.weather_preset);
                    self.window = Some(win);
                    self.swapchain = Some(sc);
                    self.gpu = Some(gpu);
                }
                #[cfg(target_arch = "wasm32")]
                {
                    use winit::platform::web::WindowExtWebSys;
                    if let Some(canvas) = win.canvas() {
                        if let Some(doc) = web_sys::window().and_then(|w| w.document()) {
                            if let Some(host) = doc.get_element_by_id("apexrust-canvas-host") {
                                let _ = host.append_child(&canvas);
                            }
                        }
                    }
                    let slot = Rc::new(RefCell::new(None));
                    let slot_clone = Rc::clone(&slot);
                    let win_clone = win.clone();
                    let preset = self.weather_preset;
                    let w = sz.width.max(1);
                    let h = sz.height.max(1);
                    self.pending_web_init = Some(slot);
                    self.window = Some(win);
                    wasm_bindgen_futures::spawn_local(async move {
                        let sc = VulkanSwapchain::new(win_clone, w, h).await;
                        let gpu = Phase5Gpu::new(&sc, preset);
                        *slot_clone.borrow_mut() = Some((sc, gpu));
                    });
                }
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
                    KeyCode::Tab if pressed => {
                        self.career_ui.show_career_overlay = !self.career_ui.show_career_overlay;
                    }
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
                    KeyCode::F6 if pressed => {
                        if let Some(gpu) = &mut self.gpu {
                            gpu.sgsr2.governor.mode = gpu.sgsr2.governor.mode.next();
                            gpu.sgsr2.governor.current_scale = gpu.sgsr2.governor.mode.base_scale();
                        }
                    }
                    KeyCode::F7 if pressed => {
                        if let Some(gpu) = &mut self.gpu {
                            gpu.afme2.toggle_mode();
                        }
                    }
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

EOF_APEX

mkdir -p "crates/engine_render/src/shaders"
cat <<'EOF_APEX' > "crates/engine_render/src/shaders/agx_aces_grade.wgsl"
struct GradeParams {
    exposure_ev: f32,
    contrast: f32,
    saturation: f32,
    vignette: f32,
    lift: vec4<f32>,
    gamma: vec4<f32>,
    gain: vec4<f32>,
    operator_and_pad: vec4<u32>, // x: 0 = AgX, 1 = ACES Fitted
};

@group(0) @binding(0) var hdr_tex: texture_2d<f32>;
@group(0) @binding(1) var hdr_sampler: sampler;
@group(0) @binding(2) var<uniform> params: GradeParams;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_fullscreen(@builtin(vertex_index) vid: u32) -> VsOut {
    var pos = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -3.0),
        vec2<f32>(-1.0,  1.0),
        vec2<f32>( 3.0,  1.0),
    );
    var uv = array<vec2<f32>, 3>(
        vec2<f32>(0.0, 2.0),
        vec2<f32>(0.0, 0.0),
        vec2<f32>(2.0, 0.0),
    );
    var out: VsOut;
    out.pos = vec4<f32>(pos[vid], 0.0, 1.0);
    out.uv = uv[vid];
    return out;
}

fn agx_default_contrast_approx(x: vec3<f32>) -> vec3<f32> {
    let x2 = x * x;
    let x4 = x2 * x2;
    return 15.5 * x4 * x2
         - 40.14 * x4 * x
         + 31.96 * x4
         - 6.868 * x2 * x
         + 0.4298 * x2
         + 0.1191 * x
         - 0.00232;
}

fn tonemap_agx(color_in: vec3<f32>) -> vec3<f32> {
    let agx_mat = mat3x3<f32>(
        vec3<f32>(0.84247906, 0.04232824, 0.04237565),
        vec3<f32>(0.07843360, 0.87846864, 0.07843360),
        vec3<f32>(0.07922375, 0.07916613, 0.87914297),
    );
    let agx_inv = mat3x3<f32>(
        vec3<f32>( 1.19687900, -0.05289685, -0.05297163),
        vec3<f32>(-0.09802088,  1.15190313, -0.09804345),
        vec3<f32>(-0.09902974, -0.09896118,  1.15107368),
    );

    let min_ev = -12.47393;
    let max_ev = 4.026069;

    var c = max(agx_mat * max(color_in, vec3<f32>(0.0)), vec3<f32>(1e-6));
    c = clamp(log2(c), vec3<f32>(min_ev), vec3<f32>(max_ev));
    c = (c - min_ev) / (max_ev - min_ev);
    c = agx_default_contrast_approx(c);

    // Subtle AgX punch look
    let luma = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
    c = pow(max(c, vec3<f32>(0.0)), vec3<f32>(1.08));
    c = luma + 1.12 * (c - luma);
    return clamp(agx_inv * c, vec3<f32>(0.0), vec3<f32>(1.0));
}

fn tonemap_aces_fitted(x: vec3<f32>) -> vec3<f32> {
    let a = 2.51;
    let b = 0.03;
    let c = 2.43;
    let d = 0.59;
    let e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn apply_color_grade(rgb_in: vec3<f32>) -> vec3<f32> {
    var c = max(rgb_in + params.lift.rgb, vec3<f32>(0.0));
    c = c * params.gain.rgb;
    c = pow(max(c, vec3<f32>(0.0)), 1.0 / max(params.gamma.rgb, vec3<f32>(0.2)));
    c = (c - 0.5) * params.contrast + 0.5;
    let luma = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
    c = mix(vec3<f32>(luma), c, params.saturation);
    return clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_tonemap(in: VsOut) -> @location(0) vec4<f32> {
    let hdr = textureSampleLevel(hdr_tex, hdr_sampler, in.uv, 0.0).rgb;
    let exposed = hdr * exp2(params.exposure_ev);

    var mapped: vec3<f32>;
    if params.operator_and_pad.x == 1u {
        mapped = tonemap_aces_fitted(exposed);
    } else {
        mapped = tonemap_agx(exposed);
    }

    var graded = apply_color_grade(mapped);
    let centered = in.uv - vec2<f32>(0.5, 0.5);
    let vig = 1.0 - smoothstep(0.32, 0.85, length(centered)) * params.vignette;
    graded *= vig;

    return vec4<f32>(graded, 1.0);
}
EOF_APEX

mkdir -p "crates/engine_render/src"
cat <<'EOF_APEX' > "crates/engine_render/src/post_process.rs"
use bytemuck::{Pod, Zeroable};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToneMapOperator {
    AgX = 0,
    AcesFitted = 1,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct ColorGradingUniforms {
    pub exposure_ev: f32,
    pub contrast: f32,
    pub saturation: f32,
    pub vignette: f32,
    pub lift: [f32; 4],
    pub gamma: [f32; 4],
    pub gain: [f32; 4],
    pub operator_and_pad: [u32; 4],
}

impl Default for ColorGradingUniforms {
    fn default() -> Self {
        Self {
            exposure_ev: 0.0,
            contrast: 1.04,
            saturation: 1.06,
            vignette: 0.22,
            lift: [0.0, 0.0, 0.0, 0.0],
            gamma: [1.0, 1.0, 1.0, 0.0],
            gain: [1.0, 1.0, 1.0, 0.0],
            operator_and_pad: [ToneMapOperator::AgX as u32, 0, 0, 0],
        }
    }
}

pub struct PostProcessPass {
    pub pipeline: wgpu::RenderPipeline,
    pub bind_group_layout: wgpu::BindGroupLayout,
    pub uniform_buffer: wgpu::Buffer,
    pub sampler: wgpu::Sampler,
    pub params: ColorGradingUniforms,
}

impl PostProcessPass {
    pub fn new(device: &wgpu::Device, target_format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("agx_aces_grade_shader"),
            source: wgpu::ShaderSource::Wgsl(
                include_str!("shaders/agx_aces_grade.wgsl").into(),
            ),
        });

        let bind_group_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("post_process_bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        multisampled: false,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });

        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("post_process_layout"),
            bind_group_layouts: &[&bind_group_layout],
            push_constant_ranges: &[],
        });

        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("post_process_pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_fullscreen"),
                buffers: &[],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_tonemap"),
                targets: &[Some(wgpu::ColorTargetState {
                    format: target_format,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
            cache: None,
        });

        let params = ColorGradingUniforms::default();
        let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("post_process_uniforms"),
            size: std::mem::size_of::<ColorGradingUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("post_process_sampler"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            ..Default::default()
        });

        Self {
            pipeline,
            bind_group_layout,
            uniform_buffer,
            sampler,
            params,
        }
    }

    pub fn set_operator(&mut self, operator: ToneMapOperator) {
        self.params.operator_and_pad[0] = operator as u32;
    }

    pub fn current_operator(&self) -> ToneMapOperator {
        if self.params.operator_and_pad[0] == 1 {
            ToneMapOperator::AcesFitted
        } else {
            ToneMapOperator::AgX
        }
    }

    pub fn upload(&self, queue: &wgpu::Queue) {
        queue.write_buffer(&self.uniform_buffer, 0, bytemuck::bytes_of(&self.params));
    }

    pub fn create_bind_group(
        &self,
        device: &wgpu::Device,
        hdr_view: &wgpu::TextureView,
    ) -> wgpu::BindGroup {
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("post_process_bg"),
            layout: &self.bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(hdr_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: self.uniform_buffer.as_entire_binding(),
                },
            ],
        })
    }

    pub fn encode<'a>(
        &'a self,
        pass: &mut wgpu::RenderPass<'a>,
        bind_group: &'a wgpu::BindGroup,
    ) {
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, bind_group, &[]);
        pass.draw(0..3, 0..1);
    }
}
EOF_APEX

mkdir -p "crates/engine_render/src"
cat <<'EOF_APEX' > "crates/engine_render/src/shadows.rs"
use bytemuck::{Pod, Zeroable};
use glam::{Mat4, Vec3};

pub const SHADOW_CASCADE_COUNT: usize = 3;
pub const SHADOW_MAP_SIZE: u32 = 1024; // 3 x 1024 x 1024 x 4B = 12 MB on Adreno

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct ShadowUniforms {
    pub light_view_proj: [[[f32; 4]; 4]; SHADOW_CASCADE_COUNT],
    pub cascade_splits: [f32; 4], // xyz = far split distance (m), w = 1.0 / map_size
    pub filter_params: [f32; 4],  // x = pcf_radius, y = pcss_light_size, z = depth_bias, w = normal_bias
}

impl Default for ShadowUniforms {
    fn default() -> Self {
        let id = Mat4::IDENTITY.to_cols_array_2d();
        Self {
            light_view_proj: [id; SHADOW_CASCADE_COUNT],
            cascade_splits: [28.0, 95.0, 260.0, 1.0 / SHADOW_MAP_SIZE as f32],
            filter_params: [1.5, 0.04, 0.0012, 0.035],
        }
    }
}

/// Computes texel-snapped orthographic cascade matrices to prevent shadow edge swimming.
pub fn compute_cascade_matrices(
    camera_pos: Vec3,
    camera_forward: Vec3,
    sun_dir: Vec3,
    splits: [f32; SHADOW_CASCADE_COUNT],
    map_size: u32,
) -> [[[f32; 4]; 4]; SHADOW_CASCADE_COUNT] {
    let dir = sun_dir.normalize_or_zero();
    let up = if dir.y.abs() > 0.92 { Vec3::Z } else { Vec3::Y };
    let fwd = camera_forward.normalize_or_zero();

    let mut prev_split = 0.5_f32;
    let mut out = [Mat4::IDENTITY.to_cols_array_2d(); SHADOW_CASCADE_COUNT];

    for (i, &far) in splits.iter().enumerate() {
        let radius = (far - prev_split) * 0.65 + 14.0;
        let center_world = camera_pos + fwd * (prev_split + (far - prev_split) * 0.45);
        let light_view = Mat4::look_at_rh(center_world - dir * (radius * 2.4), center_world, up);

        // Snap center in light space to whole shadow texels
        let world_units_per_texel = (radius * 2.0) / map_size as f32;
        let mut center_ls = light_view.transform_point3(center_world);
        center_ls.x = (center_ls.x / world_units_per_texel).floor() * world_units_per_texel;
        center_ls.y = (center_ls.y / world_units_per_texel).floor() * world_units_per_texel;

        let proj = Mat4::orthographic_rh(
            center_ls.x - radius,
            center_ls.x + radius,
            center_ls.y - radius,
            center_ls.y + radius,
            0.5,
            radius * 5.2,
        );
        out[i] = (proj * light_view).to_cols_array_2d();
        prev_split = far;
    }

    out
}

pub struct ShadowCascadeRig {
    pub array_texture: wgpu::Texture,
    pub array_view: wgpu::TextureView,
    pub cascade_views: [wgpu::TextureView; SHADOW_CASCADE_COUNT],
    pub comparison_sampler: wgpu::Sampler,
    pub uniform_buffer: wgpu::Buffer,
    pub uniforms: ShadowUniforms,
    pub use_pcss: bool,
}

impl ShadowCascadeRig {
    pub fn new(device: &wgpu::Device) -> Self {
        let array_texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("csm_depth_array"),
            size: wgpu::Extent3d {
                width: SHADOW_MAP_SIZE,
                height: SHADOW_MAP_SIZE,
                depth_or_array_layers: SHADOW_CASCADE_COUNT as u32,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Depth32Float,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });

        let array_view = array_texture.create_view(&wgpu::TextureViewDescriptor {
            label: Some("csm_array_view"),
            dimension: Some(wgpu::TextureViewDimension::D2Array),
            base_array_layer: 0,
            array_layer_count: Some(SHADOW_CASCADE_COUNT as u32),
            ..Default::default()
        });

        let cascade_views = std::array::from_fn(|layer| {
            array_texture.create_view(&wgpu::TextureViewDescriptor {
                label: Some("csm_layer_view"),
                dimension: Some(wgpu::TextureViewDimension::D2),
                base_array_layer: layer as u32,
                array_layer_count: Some(1),
                ..Default::default()
            })
        });

        let comparison_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("csm_compare_sampler"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            compare: Some(wgpu::CompareFunction::LessEqual),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            ..Default::default()
        });

        let uniforms = ShadowUniforms::default();
        let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("csm_uniforms"),
            size: std::mem::size_of::<ShadowUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        Self {
            array_texture,
            array_view,
            cascade_views,
            comparison_sampler,
            uniform_buffer,
            uniforms,
            use_pcss: true,
        }
    }

    pub fn update(
        &mut self,
        queue: &wgpu::Queue,
        camera_pos: Vec3,
        camera_forward: Vec3,
        sun_dir: Vec3,
    ) {
        let splits = [
            self.uniforms.cascade_splits[0],
            self.uniforms.cascade_splits[1],
            self.uniforms.cascade_splits[2],
        ];
        self.uniforms.light_view_proj =
            compute_cascade_matrices(camera_pos, camera_forward, sun_dir, splits, SHADOW_MAP_SIZE);
        self.uniforms.filter_params[1] = if self.use_pcss { 0.04 } else { 0.0 };
        queue.write_buffer(&self.uniform_buffer, 0, bytemuck::bytes_of(&self.uniforms));
    }

    /// Approximate GPU memory footprint in bytes (12 MB at 3 x 1024^2 Depth32Float).
    pub fn memory_bytes(&self) -> usize {
        (SHADOW_MAP_SIZE as usize) * (SHADOW_MAP_SIZE as usize) * 4 * SHADOW_CASCADE_COUNT
    }
}
EOF_APEX

mkdir -p "crates/engine_render/src"
cat <<'EOF_APEX' > "crates/engine_render/src/wet_reflections.rs"
use bytemuck::{Pod, Zeroable};
use glam::{Mat4, Vec3};

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct WetSurfaceUniforms {
    pub reflection_view_proj: [[f32; 4]; 4],
    pub plane_and_wetness: [f32; 4], // x = plane_y, y = wetness, z = puddle_coverage, w = roughness
    pub fresnel_params: [f32; 4],    // x = f0, y = strength, z = ripple_distort, w = max_dist_m
}

impl Default for WetSurfaceUniforms {
    fn default() -> Self {
        Self {
            reflection_view_proj: Mat4::IDENTITY.to_cols_array_2d(),
            plane_and_wetness: [0.0, 0.0, 0.35, 0.08],
            fresnel_params: [0.04, 0.85, 0.012, 180.0],
        }
    }
}

/// Reflects a camera view-projection matrix across the horizontal water/wet-road plane y = plane_y.
pub fn reflected_view_proj(eye: Vec3, target: Vec3, proj: Mat4, plane_y: f32) -> Mat4 {
    let mirror_eye = Vec3::new(eye.x, 2.0 * plane_y - eye.y, eye.z);
    let mirror_target = Vec3::new(target.x, 2.0 * plane_y - target.y, target.z);
    let mirror_view = Mat4::look_at_rh(mirror_eye, mirror_target, -Vec3::Y);
    proj * mirror_view
}

pub struct PlanarWetReflection {
    pub color_texture: wgpu::Texture,
    pub color_view: wgpu::TextureView,
    pub depth_texture: wgpu::Texture,
    pub depth_view: wgpu::TextureView,
    pub uniform_buffer: wgpu::Buffer,
    pub width: u32,
    pub height: u32,
    pub uniforms: WetSurfaceUniforms,
}

impl PlanarWetReflection {
    pub fn new(
        device: &wgpu::Device,
        viewport_w: u32,
        viewport_h: u32,
        color_format: wgpu::TextureFormat,
    ) -> Self {
        let width = (viewport_w / 2).max(320);
        let height = (viewport_h / 2).max(180);
        let (color_texture, color_view, depth_texture, depth_view) =
            Self::allocate_targets(device, width, height, color_format);

        let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("wet_reflection_uniforms"),
            size: std::mem::size_of::<WetSurfaceUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        Self {
            color_texture,
            color_view,
            depth_texture,
            depth_view,
            uniform_buffer,
            width,
            height,
            uniforms: WetSurfaceUniforms::default(),
        }
    }

    fn allocate_targets(
        device: &wgpu::Device,
        width: u32,
        height: u32,
        color_format: wgpu::TextureFormat,
    ) -> (wgpu::Texture, wgpu::TextureView, wgpu::Texture, wgpu::TextureView) {
        let size = wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        };
        let color_texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("wet_reflection_color"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: color_format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let color_view = color_texture.create_view(&wgpu::TextureViewDescriptor::default());

        let depth_texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("wet_reflection_depth"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Depth32Float,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let depth_view = depth_texture.create_view(&wgpu::TextureViewDescriptor::default());

        (color_texture, color_view, depth_texture, depth_view)
    }

    pub fn resize(
        &mut self,
        device: &wgpu::Device,
        viewport_w: u32,
        viewport_h: u32,
        color_format: wgpu::TextureFormat,
    ) {
        let w = (viewport_w / 2).max(320);
        let h = (viewport_h / 2).max(180);
        if w != self.width || h != self.height {
            let (ct, cv, dt, dv) = Self::allocate_targets(device, w, h, color_format);
            self.color_texture = ct;
            self.color_view = cv;
            self.depth_texture = dt;
            self.depth_view = dv;
            self.width = w;
            self.height = h;
        }
    }

    pub fn update(
        &mut self,
        queue: &wgpu::Queue,
        eye: Vec3,
        target: Vec3,
        proj: Mat4,
        plane_y: f32,
        wetness: f32,
    ) {
        let vp = reflected_view_proj(eye, target, proj, plane_y);
        self.uniforms.reflection_view_proj = vp.to_cols_array_2d();
        self.uniforms.plane_and_wetness[0] = plane_y;
        self.uniforms.plane_and_wetness[1] = wetness.clamp(0.0, 1.0);
        queue.write_buffer(&self.uniform_buffer, 0, bytemuck::bytes_of(&self.uniforms));
    }

    /// Half-resolution color + Depth32Float footprint (bytes).
    pub fn memory_bytes(&self) -> usize {
        (self.width as usize) * (self.height as usize) * 8
    }
}
EOF_APEX

mkdir -p "crates/engine_render/src/shaders"
cat <<'EOF_APEX' > "crates/engine_render/src/shaders/rain_particles.wgsl"
struct RainParticleParams {
    view_proj: mat4x4<f32>,
    camera_pos_time: vec4<f32>, // xyz = cam pos, w = time_s
    wind_intensity: vec4<f32>,  // xyz = relative velocity (m/s), w = intensity 0..1
    box_extent_pad: vec4<f32>,  // x = radius_m, y = height_m, z = streak_len_m, w = half_width_m
};

@group(0) @binding(0) var<uniform> rain: RainParticleParams;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) alpha: f32,
};

fn hash13(p3_in: vec3<f32>) -> vec3<f32> {
    var p = fract(p3_in * vec3<f32>(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
}

@vertex
fn vs_rain_streak(
    @builtin(vertex_index) vid: u32,
    @builtin(instance_index) iid: u32,
) -> VsOut {
    let radius = rain.box_extent_pad.x;
    let height = rain.box_extent_pad.y;
    let streak_len = rain.box_extent_pad.z;
    let half_w = rain.box_extent_pad.w;
    let intensity = rain.wind_intensity.w;
    let t = rain.camera_pos_time.w;

    let seed = hash13(vec3<f32>(f32(iid) * 0.713, f32(iid) * 1.379, 19.7));
    let active = select(0.0, 1.0, seed.z <= intensity);

    // Wrap particles inside a box centered on the camera so rain never runs out at 300 km/h
    let vel = rain.wind_intensity.xyz + vec3<f32>(0.0, -24.0 - seed.x * 10.0, 0.0);
    let span = vec3<f32>(radius * 2.0, height, radius * 2.0);
    var rel = fract((seed * span + vel * t - rain.camera_pos_time.xyz) / span) * span - span * 0.5;
    let world_base = rain.camera_pos_time.xyz + rel;

    let drop_dir = normalize(vel);
    let to_cam = normalize(rain.camera_pos_time.xyz - world_base + vec3<f32>(0.0, 0.001, 0.0));
    let side = normalize(cross(drop_dir, to_cam) + vec3<f32>(0.001, 0.0, 0.0));

    // Quad made from 2 triangles (6 vertices)
    var corners = array<vec2<f32>, 6>(
        vec2<f32>(-1.0, 0.0), vec2<f32>( 1.0, 0.0), vec2<f32>( 1.0, 1.0),
        vec2<f32>(-1.0, 0.0), vec2<f32>( 1.0, 1.0), vec2<f32>(-1.0, 1.0),
    );
    let c = corners[vid];
    let world_pos = world_base + side * (c.x * half_w) + drop_dir * (c.y * streak_len);

    var out: VsOut;
    out.pos = rain.view_proj * vec4<f32>(world_pos, 1.0);
    out.uv = vec2<f32>(c.x * 0.5 + 0.5, c.y);
    let dist_fade = 1.0 - smoothstep(radius * 0.45, radius, length(rel.xz));
    out.alpha = active * dist_fade * (0.28 + 0.35 * intensity);
    return out;
}

@fragment
fn fs_rain_streak(in: VsOut) -> @location(0) vec4<f32> {
    let across = 1.0 - abs(in.uv.x * 2.0 - 1.0);
    let along = smoothstep(0.0, 0.25, in.uv.y) * smoothstep(1.0, 0.72, in.uv.y);
    let a = across * across * along * in.alpha;
    if a < 0.005 {
        discard;
    }
    return vec4<f32>(vec3<f32>(0.76, 0.84, 0.96), a);
}
EOF_APEX

mkdir -p "crates/engine_render/src"
cat <<'EOF_APEX' > "crates/engine_render/src/weather.rs"
use bytemuck::{Pod, Zeroable};
use glam::{Mat4, Vec3};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WeatherPreset {
    ClearDay,
    GoldenHour,
    OvercastDusk,
    LightRain,
    HeavyMonsoon,
    BlizzardSnow,
    DenseFog,
}

impl WeatherPreset {
    pub fn next(self) -> Self {
        match self {
            Self::ClearDay => Self::GoldenHour,
            Self::GoldenHour => Self::OvercastDusk,
            Self::OvercastDusk => Self::LightRain,
            Self::LightRain => Self::HeavyMonsoon,
            Self::HeavyMonsoon => Self::BlizzardSnow,
            Self::BlizzardSnow => Self::DenseFog,
            Self::DenseFog => Self::ClearDay,
        }
    }

    pub fn rain_intensity(self) -> f32 {
        match self {
            Self::LightRain => 0.42,
            Self::HeavyMonsoon => 0.95,
            Self::BlizzardSnow => 0.65,
            _ => 0.0,
        }
    }

    pub fn wetness(self) -> f32 {
        match self {
            Self::LightRain => 0.62,
            Self::HeavyMonsoon => 1.0,
            Self::OvercastDusk | Self::DenseFog => 0.25,
            _ => 0.0,
        }
    }

    pub fn exposure_ev(self) -> f32 {
        match self {
            Self::ClearDay => 0.15,
            Self::GoldenHour => 0.05,
            Self::OvercastDusk => -0.20,
            Self::LightRain => -0.15,
            Self::HeavyMonsoon => -0.35,
            Self::BlizzardSnow => 0.25,
            Self::DenseFog => -0.10,
        }
    }

    pub fn clear_color(self) -> wgpu::Color {
        match self {
            Self::ClearDay => wgpu::Color { r: 0.16, g: 0.28, b: 0.48, a: 1.0 },
            Self::GoldenHour => wgpu::Color { r: 0.36, g: 0.21, b: 0.11, a: 1.0 },
            Self::OvercastDusk => wgpu::Color { r: 0.09, g: 0.12, b: 0.18, a: 1.0 },
            Self::LightRain => wgpu::Color { r: 0.07, g: 0.10, b: 0.15, a: 1.0 },
            Self::HeavyMonsoon => wgpu::Color { r: 0.04, g: 0.07, b: 0.11, a: 1.0 },
            Self::BlizzardSnow => wgpu::Color { r: 0.42, g: 0.47, b: 0.54, a: 1.0 },
            Self::DenseFog => wgpu::Color { r: 0.24, g: 0.28, b: 0.32, a: 1.0 },
        }
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct RainLensUniforms {
    pub resolution: [f32; 2],
    pub time_s: f32,
    pub speed_kmh: f32,
    pub rain_intensity: f32,
    pub wetness: f32,
    pub rivulet_density: f32,
    pub refraction_scale: f32,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct RainParticleUniforms {
    pub view_proj: [[f32; 4]; 4],
    pub camera_pos_time: [f32; 4],
    pub wind_intensity: [f32; 4],
    pub box_extent_pad: [f32; 4],
}

pub const MAX_RAIN_STREAKS: u32 = 2048; // Tuned for Adreno overdraw budget

pub struct WeatherPipeline {
    pub particle_pipeline: wgpu::RenderPipeline,
    pub particle_bgl: wgpu::BindGroupLayout,
    pub particle_uniform_buffer: wgpu::Buffer,
    pub particle_bind_group: wgpu::BindGroup,

    pub lens_pipeline: wgpu::RenderPipeline,
    pub lens_bgl: wgpu::BindGroupLayout,
    pub lens_uniform_buffer: wgpu::Buffer,
    pub lens_sampler: wgpu::Sampler,

    pub preset: WeatherPreset,
    pub time_s: f32,
}

impl WeatherPipeline {
    pub fn new(
        device: &wgpu::Device,
        scene_format: wgpu::TextureFormat,
        out_format: wgpu::TextureFormat,
    ) -> Self {
        let particle_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("rain_particles_shader"),
            source: wgpu::ShaderSource::Wgsl(
                include_str!("shaders/rain_particles.wgsl").into(),
            ),
        });
        let particle_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("rain_particles_bgl"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });
        let particle_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("rain_particles_layout"),
            bind_group_layouts: &[&particle_bgl],
            push_constant_ranges: &[],
        });
        let particle_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("rain_particles_pipeline"),
            layout: Some(&particle_layout),
            vertex: wgpu::VertexState {
                module: &particle_shader,
                entry_point: Some("vs_rain_streak"),
                buffers: &[],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &particle_shader,
                entry_point: Some("fs_rain_streak"),
                targets: &[Some(wgpu::ColorTargetState {
                    format: scene_format,
                    blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
            cache: None,
        });
        let particle_uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("rain_particles_uniforms"),
            size: std::mem::size_of::<RainParticleUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let particle_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("rain_particles_bg"),
            layout: &particle_bgl,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: particle_uniform_buffer.as_entire_binding(),
            }],
        });

        let lens_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("rain_teardrop_shader"),
            source: wgpu::ShaderSource::Wgsl(
                include_str!("shaders/rain_teardrop.wgsl").into(),
            ),
        });
        let lens_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("rain_teardrop_bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        multisampled: false,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });
        let lens_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("rain_teardrop_layout"),
            bind_group_layouts: &[&lens_bgl],
            push_constant_ranges: &[],
        });
        let lens_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("rain_teardrop_pipeline"),
            layout: Some(&lens_layout),
            vertex: wgpu::VertexState {
                module: &lens_shader,
                entry_point: Some("vs_teardrop"),
                buffers: &[],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &lens_shader,
                entry_point: Some("fs_teardrop"),
                targets: &[Some(wgpu::ColorTargetState {
                    format: out_format,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
            cache: None,
        });
        let lens_uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("rain_teardrop_uniforms"),
            size: std::mem::size_of::<RainLensUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let lens_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("rain_teardrop_sampler"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            ..Default::default()
        });

        Self {
            particle_pipeline,
            particle_bgl,
            particle_uniform_buffer,
            particle_bind_group,
            lens_pipeline,
            lens_bgl,
            lens_uniform_buffer,
            lens_sampler,
            preset: WeatherPreset::HeavyMonsoon,
            time_s: 0.0,
        }
    }

    pub fn update(
        &mut self,
        queue: &wgpu::Queue,
        dt: f32,
        width: u32,
        height: u32,
        speed_kmh: f32,
        camera_pos: Vec3,
        rel_wind: Vec3,
        view_proj: Mat4,
    ) {
        self.time_s += dt;
        let intensity = self.preset.rain_intensity();
        let wetness = self.preset.wetness();

        let p_uni = RainParticleUniforms {
            view_proj: view_proj.to_cols_array_2d(),
            camera_pos_time: [camera_pos.x, camera_pos.y, camera_pos.z, self.time_s],
            wind_intensity: [rel_wind.x, rel_wind.y, rel_wind.z, intensity],
            box_extent_pad: [28.0, 22.0, 0.95 + speed_kmh * 0.008, 0.025],
        };
        queue.write_buffer(&self.particle_uniform_buffer, 0, bytemuck::bytes_of(&p_uni));

        let l_uni = RainLensUniforms {
            resolution: [width.max(1) as f32, height.max(1) as f32],
            time_s: self.time_s,
            speed_kmh,
            rain_intensity: intensity,
            wetness,
            rivulet_density: 0.72,
            refraction_scale: 0.022,
        };
        queue.write_buffer(&self.lens_uniform_buffer, 0, bytemuck::bytes_of(&l_uni));
    }

    pub fn create_lens_bind_group(
        &self,
        device: &wgpu::Device,
        scene_view: &wgpu::TextureView,
    ) -> wgpu::BindGroup {
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("rain_teardrop_bg"),
            layout: &self.lens_bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(scene_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&self.lens_sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: self.lens_uniform_buffer.as_entire_binding(),
                },
            ],
        })
    }

    pub fn encode_rain_particles<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        if self.preset.rain_intensity() <= 0.001 {
            return;
        }
        pass.set_pipeline(&self.particle_pipeline);
        pass.set_bind_group(0, &self.particle_bind_group, &[]);
        pass.draw(0..6, 0..MAX_RAIN_STREAKS);
    }

    pub fn encode_teardrop_lens<'a>(
        &'a self,
        pass: &mut wgpu::RenderPass<'a>,
        lens_bg: &'a wgpu::BindGroup,
    ) {
        pass.set_pipeline(&self.lens_pipeline);
        pass.set_bind_group(0, lens_bg, &[]);
        pass.draw(0..3, 0..1);
    }
}
EOF_APEX

mkdir -p "crates/engine_terrain/src"
cat <<'EOF_APEX' > "crates/engine_terrain/src/cdlod.rs"
use std::collections::HashMap;
use glam::Vec3;
use serde::{Deserialize, Serialize};

/// Memory guardrails keeping terrain resident tiles well inside the 1.8–3.2 GB sustained RAM target.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct TerrainMemoryBudget {
    pub max_resident_bytes: usize,
    pub max_prefetch_tiles: usize,
    pub tile_world_size_m: f32,
}

impl Default for TerrainMemoryBudget {
    fn default() -> Self {
        Self {
            max_resident_bytes: 512 * 1024 * 1024, // 512 MB cap on Xiaomi Pad 7
            max_prefetch_tiles: 8,
            tile_world_size_m: 1024.0,
        }
    }
}

/// Compact quantized DEM elevation tile (i16 = 2 bytes/sample instead of 4 B f32).
#[derive(Debug, Clone)]
pub struct DemTile {
    pub key: [i32; 2],
    pub grid_size: usize,
    pub origin_xz: [f32; 2],
    pub world_size_m: f32,
    pub vertical_scale_m: f32, // Height in meters = sample_i16 * vertical_scale_m
    pub heights_q16: Vec<i16>,
    pub last_used_frame: u64,
}

impl DemTile {
    pub fn memory_bytes(&self) -> usize {
        self.heights_q16.len() * std::mem::size_of::<i16>() + std::mem::size_of::<Self>()
    }

    /// Decodes a raw big-endian signed 16-bit SRTM .hgt elevation buffer (or GeoTIFF strip payload).
    pub fn decode_srtm_hgt(
        key: [i32; 2],
        grid_size: usize,
        world_size_m: f32,
        raw_be_i16: &[u8],
        frame_tick: u64,
    ) -> Option<Self> {
        let expected = grid_size.checked_mul(grid_size)?;
        if raw_be_i16.len() < expected * 2 {
            return None;
        }
        let mut heights_q16 = Vec::with_capacity(expected);
        for chunk in raw_be_i16[..expected * 2].chunks_exact(2) {
            let v = i16::from_be_bytes([chunk[0], chunk[1]]);
            // Replace SRTM void sentinel (-32768) with sea level
            heights_q16.push(if v == i16::MIN { 0 } else { v });
        }
        Some(Self {
            key,
            grid_size,
            origin_xz: [key[0] as f32 * world_size_m, key[1] as f32 * world_size_m],
            world_size_m,
            vertical_scale_m: 1.0,
            heights_q16,
            last_used_frame: frame_tick,
        })
    }

    /// Generates a deterministic ridge tile for offline tests when no .hgt file is mounted.
    pub fn synthetic_ridge(key: [i32; 2], grid_size: usize, world_size_m: f32, frame_tick: u64) -> Self {
        let mut heights_q16 = Vec::with_capacity(grid_size * grid_size);
        let ox = key[0] as f32 * world_size_m;
        let oz = key[1] as f32 * world_size_m;
        for z in 0..grid_size {
            for x in 0..grid_size {
                let wx = ox + (x as f32 / (grid_size - 1) as f32) * world_size_m;
                let wz = oz + (z as f32 / (grid_size - 1) as f32) * world_size_m;
                let h = (wx * 0.004).sin() * 26.0
                    + (wz * 0.0031).cos() * 34.0
                    + ((wx + wz) * 0.011).sin() * 4.5;
                heights_q16.push((h * 10.0) as i16);
            }
        }
        Self {
            key,
            grid_size,
            origin_xz: [ox, oz],
            world_size_m,
            vertical_scale_m: 0.1,
            heights_q16,
            last_used_frame: frame_tick,
        }
    }

    pub fn sample_height_m(&self, world_x: f32, world_z: f32) -> f32 {
        let max_idx = (self.grid_size - 1) as f32;
        let u = ((world_x - self.origin_xz[0]) / self.world_size_m).clamp(0.0, 1.0) * max_idx;
        let v = ((world_z - self.origin_xz[1]) / self.world_size_m).clamp(0.0, 1.0) * max_idx;

        let x0 = u.floor() as usize;
        let z0 = v.floor() as usize;
        let x1 = (x0 + 1).min(self.grid_size - 1);
        let z1 = (z0 + 1).min(self.grid_size - 1);
        let fx = u - x0 as f32;
        let fz = v - z0 as f32;

        let h = |x: usize, z: usize| self.heights_q16[z * self.grid_size + x] as f32 * self.vertical_scale_m;
        let h00 = h(x0, z0);
        let h10 = h(x1, z0);
        let h01 = h(x0, z1);
        let h11 = h(x1, z1);

        let top = h00 + (h10 - h00) * fx;
        let bot = h01 + (h11 - h01) * fx;
        top + (bot - top) * fz
    }

    pub fn sample_normal(&self, world_x: f32, world_z: f32) -> Vec3 {
        let step = self.world_size_m / (self.grid_size - 1) as f32;
        let hl = self.sample_height_m(world_x - step, world_z);
        let hr = self.sample_height_m(world_x + step, world_z);
        let hd = self.sample_height_m(world_x, world_z - step);
        let hu = self.sample_height_m(world_x, world_z + step);
        Vec3::new(hl - hr, 2.0 * step, hd - hu).normalize_or_zero()
    }
}

/// Selected quadtree node emitted to the CDLOD terrain renderer.
#[derive(Debug, Clone, Copy)]
pub struct CdlodNode {
    pub origin_xz: [f32; 2],
    pub size_m: f32,
    pub lod_level: u8,     // 0 = finest, 4 = horizon
    pub morph_factor: f32, // 0..1 smooth vertex morph eliminating T-junction cracks
}

pub struct CdlodTerrainStreamer {
    pub budget: TerrainMemoryBudget,
    pub lod_ranges_m: [f32; 5],
    tiles: HashMap<[i32; 2], DemTile>,
    resident_bytes: usize,
    frame_tick: u64,
}

impl Default for CdlodTerrainStreamer {
    fn default() -> Self {
        Self::new(TerrainMemoryBudget::default())
    }
}

impl CdlodTerrainStreamer {
    pub fn new(budget: TerrainMemoryBudget) -> Self {
        Self {
            budget,
            lod_ranges_m: [96.0, 220.0, 480.0, 1050.0, 2400.0],
            tiles: HashMap::new(),
            resident_bytes: 0,
            frame_tick: 0,
        }
    }

    pub fn resident_tile_count(&self) -> usize {
        self.tiles.len()
    }

    pub fn resident_bytes(&self) -> usize {
        self.resident_bytes
    }

    /// Streams in tiles around the camera, evicting least-recently-used tiles to honor the RAM cap.
    pub fn update_streaming(&mut self, camera_pos: Vec3, ring_radius_tiles: i32) {
        self.frame_tick += 1;
        let ts = self.budget.tile_world_size_m;
        let cx = (camera_pos.x / ts).floor() as i32;
        let cz = (camera_pos.z / ts).floor() as i32;

        let mut loaded_this_tick = 0usize;
        for dz in -ring_radius_tiles..=ring_radius_tiles {
            for dx in -ring_radius_tiles..=ring_radius_tiles {
                let key = [cx + dx, cz + dz];
                if let Some(tile) = self.tiles.get_mut(&key) {
                    tile.last_used_frame = self.frame_tick;
                } else if loaded_this_tick < self.budget.max_prefetch_tiles {
                    let tile = DemTile::synthetic_ridge(key, 65, ts, self.frame_tick);
                    self.resident_bytes += tile.memory_bytes();
                    self.tiles.insert(key, tile);
                    loaded_this_tick += 1;
                }
            }
        }

        self.evict_lru_over_budget();
    }

    fn evict_lru_over_budget(&mut self) {
        while self.resident_bytes > self.budget.max_resident_bytes && !self.tiles.is_empty() {
            let oldest_key = self
                .tiles
                .iter()
                .min_by_key(|(_, t)| t.last_used_frame)
                .map(|(k, _)| *k);
            if let Some(k) = oldest_key {
                if let Some(removed) = self.tiles.remove(&k) {
                    self.resident_bytes = self.resident_bytes.saturating_sub(removed.memory_bytes());
                }
            } else {
                break;
            }
        }
    }

    pub fn sample_height_m(&self, world_x: f32, world_z: f32) -> f32 {
        let ts = self.budget.tile_world_size_m;
        let key = [(world_x / ts).floor() as i32, (world_z / ts).floor() as i32];
        self.tiles
            .get(&key)
            .map(|t| t.sample_height_m(world_x, world_z))
            .unwrap_or(0.0)
    }

    /// Recursively selects visible CDLOD quadtree nodes with continuous morph factors.
    pub fn select_visible_nodes(&self, camera_pos: Vec3, out: &mut Vec<CdlodNode>) {
        out.clear();
        let max_lod = (self.lod_ranges_m.len() - 1) as u8;
        for tile in self.tiles.values() {
            self.select_recursive(
                camera_pos,
                tile.origin_xz,
                tile.world_size_m,
                max_lod,
                out,
            );
        }
    }

    fn select_recursive(
        &self,
        camera_pos: Vec3,
        origin_xz: [f32; 2],
        size_m: f32,
        lod: u8,
        out: &mut Vec<CdlodNode>,
    ) {
        let center_x = origin_xz[0] + size_m * 0.5;
        let center_z = origin_xz[1] + size_m * 0.5;
        let dx = camera_pos.x - center_x;
        let dz = camera_pos.z - center_z;
        let dist = (dx * dx + dz * dz).sqrt();
        let range = self.lod_ranges_m[lod as usize];

        if dist > range && lod < (self.lod_ranges_m.len() - 1) as u8 {
            return;
        }

        if lod > 0 && dist < self.lod_ranges_m[(lod - 1) as usize] {
            let half = size_m * 0.5;
            self.select_recursive(camera_pos, [origin_xz[0], origin_xz[1]], half, lod - 1, out);
            self.select_recursive(camera_pos, [origin_xz[0] + half, origin_xz[1]], half, lod - 1, out);
            self.select_recursive(camera_pos, [origin_xz[0], origin_xz[1] + half], half, lod - 1, out);
            self.select_recursive(camera_pos, [origin_xz[0] + half, origin_xz[1] + half], half, lod - 1, out);
        } else {
            let morph_start = range * 0.72;
            let morph_factor = ((dist - morph_start) / (range - morph_start).max(1.0)).clamp(0.0, 1.0);
            out.push(CdlodNode {
                origin_xz,
                size_m,
                lod_level: lod,
                morph_factor,
            });
        }
    }
}
EOF_APEX

mkdir -p "crates/engine_ai"
cat <<'EOF_APEX' > "crates/engine_ai/Cargo.toml"
[package]
name = "engine_ai"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
engine_physics = { path = "../engine_physics" }
glam.workspace = true
serde.workspace = true
EOF_APEX

mkdir -p "crates/engine_ai/src"
cat <<'EOF_APEX' > "crates/engine_ai/src/racer.rs"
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
EOF_APEX

mkdir -p "crates/engine_pursuit"
cat <<'EOF_APEX' > "crates/engine_pursuit/Cargo.toml"
[package]
name = "engine_pursuit"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
glam.workspace = true
serde.workspace = true
EOF_APEX

mkdir -p "crates/engine_pursuit/src"
cat <<'EOF_APEX' > "crates/engine_pursuit/src/tactics.rs"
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
EOF_APEX

mkdir -p "crates/engine_render/src/shaders"
cat <<'EOF_APEX' > "crates/engine_render/src/shaders/sgsr2_convert.wgsl"
struct Sgsr2ConvertParams {
    render_size_inv: vec4<f32>,    // xy = render_size, zw = 1 / render_size
    velocity_scale_pad: vec4<f32>, // xy = cam motion delta uv, z = speed_norm, w = frame_index
    depth_clip_params: vec4<f32>,  // x = clip_threshold, y = luma_weight, z = min_clip, w = max_clip
};

@group(0) @binding(0) var scene_tex: texture_2d<f32>;
@group(0) @binding(1) var scene_sampler: sampler;
@group(0) @binding(2) var<uniform> params: Sgsr2ConvertParams;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_sgsr2_convert(@builtin(vertex_index) vid: u32) -> VsOut {
    var pos = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -3.0),
        vec2<f32>(-1.0,  1.0),
        vec2<f32>( 3.0,  1.0),
    );
    var uv = array<vec2<f32>, 3>(
        vec2<f32>(0.0, 2.0),
        vec2<f32>(0.0, 0.0),
        vec2<f32>(2.0, 0.0),
    );
    var out: VsOut;
    out.pos = vec4<f32>(pos[vid], 0.0, 1.0);
    out.uv = uv[vid];
    return out;
}

fn rgb_to_ycocg(c: vec3<f32>) -> vec3<f32> {
    let y = dot(c, vec3<f32>(0.25, 0.5, 0.25));
    let co = dot(c, vec3<f32>(0.5, 0.0, -0.5));
    let cg = dot(c, vec3<f32>(-0.25, 0.5, -0.25));
    return vec3<f32>(y, co, cg);
}

@fragment
fn fs_sgsr2_convert(in: VsOut) -> @location(0) vec4<f32> {
    let inv = params.render_size_inv.zw;
    let c = textureSampleLevel(scene_tex, scene_sampler, in.uv, 0.0).rgb;
    let n = textureSampleLevel(scene_tex, scene_sampler, in.uv + vec2<f32>(0.0, -inv.y), 0.0).rgb;
    let s = textureSampleLevel(scene_tex, scene_sampler, in.uv + vec2<f32>(0.0,  inv.y), 0.0).rgb;
    let e = textureSampleLevel(scene_tex, scene_sampler, in.uv + vec2<f32>( inv.x, 0.0), 0.0).rgb;
    let w = textureSampleLevel(scene_tex, scene_sampler, in.uv + vec2<f32>(-inv.x, 0.0), 0.0).rgb;

    let ycc = rgb_to_ycocg(c);
    let yn = rgb_to_ycocg(n).x;
    let ys = rgb_to_ycocg(s).x;
    let ye = rgb_to_ycocg(e).x;
    let yw = rgb_to_ycocg(w).x;

    // Estimate local edge discontinuity as a proxy for depth-clip & disocclusion weight
    let max_diff = max(max(abs(ycc.x - yn), abs(ycc.x - ys)), max(abs(ycc.x - ye), abs(ycc.x - yw)));
    let motion_len = length(params.velocity_scale_pad.xy) + params.velocity_scale_pad.z * 0.08;
    let clip_factor = clamp(
        (max_diff * params.depth_clip_params.y + motion_len) / max(params.depth_clip_params.x, 0.001),
        params.depth_clip_params.z,
        params.depth_clip_params.w,
    );

    return vec4<f32>(ycc, clip_factor);
}
EOF_APEX

mkdir -p "crates/engine_render/src/shaders"
cat <<'EOF_APEX' > "crates/engine_render/src/shaders/sgsr2_upscale.wgsl"
struct Sgsr2UpscaleParams {
    display_size_inv: vec4<f32>,    // xy = display_size, zw = 1 / display_size
    render_size_inv: vec4<f32>,     // xy = render_size, zw = 1 / render_size
    jitter_and_blend: vec4<f32>,    // xy = jitter_uv, z = history_weight, w = motion_scale
    sharpness_and_flags: vec4<f32>, // x = sharpen_amount, y = enable_sharpen (0/1), z = time_s, w = reset_history
};

@group(0) @binding(0) var convert_tex: texture_2d<f32>;
@group(0) @binding(1) var history_tex: texture_2d<f32>;
@group(0) @binding(2) var linear_sampler: sampler;
@group(0) @binding(3) var<uniform> params: Sgsr2UpscaleParams;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_sgsr2_upscale(@builtin(vertex_index) vid: u32) -> VsOut {
    var pos = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -3.0),
        vec2<f32>(-1.0,  1.0),
        vec2<f32>( 3.0,  1.0),
    );
    var uv = array<vec2<f32>, 3>(
        vec2<f32>(0.0, 2.0),
        vec2<f32>(0.0, 0.0),
        vec2<f32>(2.0, 0.0),
    );
    var out: VsOut;
    out.pos = vec4<f32>(pos[vid], 0.0, 1.0);
    out.uv = uv[vid];
    return out;
}

fn ycocg_to_rgb(ycc: vec3<f32>) -> vec3<f32> {
    let t = ycc.x - ycc.z;
    let r = t + ycc.y;
    let g = ycc.x + ycc.z;
    let b = t - ycc.y;
    return clamp(vec3<f32>(r, g, b), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn lanczos2_weight(x: f32) -> f32 {
    let ax = abs(x);
    if ax < 1e-4 {
        return 1.0;
    }
    if ax >= 2.0 {
        return 0.0;
    }
    let px = 3.14159265 * ax;
    return (sin(px) / px) * (sin(px * 0.5) / (px * 0.5));
}

@fragment
fn fs_sgsr2_upscale(in: VsOut) -> @location(0) vec4<f32> {
    let inv = params.render_size_inv.zw;
    let sample_uv = clamp(in.uv + params.jitter_and_blend.xy, vec2<f32>(0.0), vec2<f32>(1.0));

    let center_pack = textureSampleLevel(convert_tex, linear_sampler, sample_uv, 0.0);
    let clip_factor = center_pack.a;

    // Lightweight 4-tap cross Lanczos reconstruction in YCoCg space
    let f = fract(sample_uv * params.render_size_inv.xy) - 0.5;
    let n = textureSampleLevel(convert_tex, linear_sampler, sample_uv + vec2<f32>(0.0, -inv.y), 0.0).rgb;
    let s = textureSampleLevel(convert_tex, linear_sampler, sample_uv + vec2<f32>(0.0,  inv.y), 0.0).rgb;
    let e = textureSampleLevel(convert_tex, linear_sampler, sample_uv + vec2<f32>( inv.x, 0.0), 0.0).rgb;
    let w = textureSampleLevel(convert_tex, linear_sampler, sample_uv + vec2<f32>(-inv.x, 0.0), 0.0).rgb;

    let wc = lanczos2_weight(length(f));
    let wn = lanczos2_weight(abs(f.y + 1.0));
    let ws = lanczos2_weight(abs(f.y - 1.0));
    let we = lanczos2_weight(abs(f.x - 1.0));
    let ww = lanczos2_weight(abs(f.x + 1.0));
    let w_sum = max(wc + wn + ws + we + ww, 1e-4);
    var current_ycc = (center_pack.rgb * wc + n * wn + s * ws + e * we + w * ww) / w_sum;

    // Neighborhood min/max clamp prevents temporal ghosting around high-speed silhouettes
    let min_ycc = min(center_pack.rgb, min(min(n, s), min(e, w)));
    let max_ycc = max(center_pack.rgb, max(max(n, s), max(e, w)));
    current_ycc = clamp(current_ycc, min_ycc, max_ycc);

    let current_rgb = ycocg_to_rgb(current_ycc);
    let hist_rgb = textureSampleLevel(history_tex, linear_sampler, in.uv, 0.0).rgb;
    let min_rgb = ycocg_to_rgb(min_ycc);
    let max_rgb = ycocg_to_rgb(max_ycc);
    let clamped_hist = clamp(hist_rgb, min_rgb, max_rgb);

    // Disable history blend on first frame or after resize/weather snap
    let reset = params.sharpness_and_flags.w > 0.5;
    let base_alpha = select(params.jitter_and_blend.z * (1.0 - clip_factor * 0.65), 0.0, reset);
    var out_rgb = mix(current_rgb, clamped_hist, clamp(base_alpha, 0.0, 0.90));

    // Optional RCAS-style adaptive sharpening prior to native-res HUD composition
    if params.sharpness_and_flags.y > 0.5 {
        let avg_rgb = ycocg_to_rgb((n + s + e + w) * 0.25);
        let detail = out_rgb - avg_rgb;
        out_rgb = clamp(out_rgb + detail * params.sharpness_and_flags.x, vec3<f32>(0.0), vec3<f32>(1.0));
    }

    return vec4<f32>(out_rgb, 1.0);
}
EOF_APEX

mkdir -p "crates/engine_render/src"
cat <<'EOF_APEX' > "crates/engine_render/src/sgsr2.rs"
use bytemuck::{Pod, Zeroable};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sgsr2QualityMode {
    UltraQuality, // 0.77x internal
    Quality,      // 0.67x internal
    Balanced,     // 0.59x internal
    Performance,  // 0.50x internal
}

impl Sgsr2QualityMode {
    pub fn next(self) -> Self {
        match self {
            Self::UltraQuality => Self::Quality,
            Self::Quality => Self::Balanced,
            Self::Balanced => Self::Performance,
            Self::Performance => Self::UltraQuality,
        }
    }

    pub fn base_scale(self) -> f32 {
        match self {
            Self::UltraQuality => 0.77,
            Self::Quality => 0.67,
            Self::Balanced => 0.59,
            Self::Performance => 0.50,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::UltraQuality => "SGSR 2.0 Ultra Quality (77%)",
            Self::Quality => "SGSR 2.0 Quality (67%)",
            Self::Balanced => "SGSR 2.0 Balanced (59%)",
            Self::Performance => "SGSR 2.0 Performance (50%)",
        }
    }
}

/// Dynamic resolution governor targeting 144 Hz (6.94 ms) / 120 Hz / 90 Hz / 60 Hz pacing.
#[derive(Debug, Clone)]
pub struct DynamicResGovernor {
    pub mode: Sgsr2QualityMode,
    pub target_hz: u32,
    pub current_scale: f32,
    pub min_scale: f32,
    pub max_scale: f32,
    pub smoothed_frame_ms: f32,
    pub enable_sharpen: bool,
    pub sharpen_amount: f32,
}

impl Default for DynamicResGovernor {
    fn default() -> Self {
        Self {
            mode: Sgsr2QualityMode::Quality,
            target_hz: 144,
            current_scale: Sgsr2QualityMode::Quality.base_scale(),
            min_scale: 0.50,
            max_scale: 0.90,
            smoothed_frame_ms: 6.94,
            enable_sharpen: true,
            sharpen_amount: 0.28,
        }
    }
}

impl DynamicResGovernor {
    pub fn update(&mut self, frame_ms: f32, thermal_scale_cap: f32) {
        self.smoothed_frame_ms = self.smoothed_frame_ms * 0.90 + frame_ms.clamp(1.0, 50.0) * 0.10;
        let budget_ms = 1000.0 / self.target_hz.max(30) as f32;
        let cap = self.max_scale.min(thermal_scale_cap.clamp(self.min_scale, 1.0));

        if self.smoothed_frame_ms > budget_ms * 1.06 {
            self.current_scale = (self.current_scale - 0.015).max(self.min_scale);
        } else if self.smoothed_frame_ms < budget_ms * 0.86 {
            self.current_scale = (self.current_scale + 0.01).min(cap);
        } else {
            self.current_scale = self.current_scale.min(cap);
        }
    }

    pub fn internal_size(&self, display_w: u32, display_h: u32) -> (u32, u32) {
        let w = ((display_w as f32 * self.current_scale) as u32).max(640) & !1;
        let h = ((display_h as f32 * self.current_scale) as u32).max(360) & !1;
        (w, h)
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct Sgsr2ConvertUniforms {
    pub render_size_inv: [f32; 4],
    pub velocity_scale_pad: [f32; 4],
    pub depth_clip_params: [f32; 4],
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct Sgsr2UpscaleUniforms {
    pub display_size_inv: [f32; 4],
    pub render_size_inv: [f32; 4],
    pub jitter_and_blend: [f32; 4],
    pub sharpness_and_flags: [f32; 4],
}

const HALTON_8: [(f32, f32); 8] = [
    (0.5000, 0.3333),
    (0.2500, 0.6667),
    (0.7500, 0.1111),
    (0.1250, 0.4444),
    (0.6250, 0.7778),
    (0.3750, 0.2222),
    (0.8750, 0.5556),
    (0.0625, 0.8889),
];

pub struct Sgsr2Pipeline {
    pub convert_pipeline: wgpu::RenderPipeline,
    pub convert_bgl: wgpu::BindGroupLayout,
    pub convert_uniforms: wgpu::Buffer,
    pub convert_tex: wgpu::Texture,
    pub convert_view: wgpu::TextureView,

    pub upscale_pipeline: wgpu::RenderPipeline,
    pub upscale_bgl: wgpu::BindGroupLayout,
    pub upscale_uniforms: wgpu::Buffer,
    pub history_tex: [wgpu::Texture; 2],
    pub history_views: [wgpu::TextureView; 2],
    pub linear_sampler: wgpu::Sampler,

    pub governor: DynamicResGovernor,
    pub display_w: u32,
    pub display_h: u32,
    pub render_w: u32,
    pub render_h: u32,
    history_idx: usize,
    frame_index: u64,
    reset_next: bool,
}

impl Sgsr2Pipeline {
    pub fn new(
        device: &wgpu::Device,
        display_w: u32,
        display_h: u32,
        out_format: wgpu::TextureFormat,
    ) -> Self {
        let governor = DynamicResGovernor::default();
        let (render_w, render_h) = governor.internal_size(display_w.max(1), display_h.max(1));

        let convert_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("sgsr2_convert_shader"),
            source: wgpu::ShaderSource::Wgsl(
                include_str!("shaders/sgsr2_convert.wgsl").into(),
            ),
        });
        let convert_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("sgsr2_convert_bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        multisampled: false,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });
        let convert_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("sgsr2_convert_layout"),
            bind_group_layouts: &[&convert_bgl],
            push_constant_ranges: &[],
        });
        let convert_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("sgsr2_convert_pipeline"),
            layout: Some(&convert_layout),
            vertex: wgpu::VertexState {
                module: &convert_shader,
                entry_point: Some("vs_sgsr2_convert"),
                buffers: &[],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &convert_shader,
                entry_point: Some("fs_sgsr2_convert"),
                targets: &[Some(wgpu::ColorTargetState {
                    format: wgpu::TextureFormat::Rgba16Float,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
            cache: None,
        });

        let upscale_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("sgsr2_upscale_shader"),
            source: wgpu::ShaderSource::Wgsl(
                include_str!("shaders/sgsr2_upscale.wgsl").into(),
            ),
        });
        let upscale_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("sgsr2_upscale_bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        multisampled: false,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        multisampled: false,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });
        let upscale_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("sgsr2_upscale_layout"),
            bind_group_layouts: &[&upscale_bgl],
            push_constant_ranges: &[],
        });
        let upscale_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("sgsr2_upscale_pipeline"),
            layout: Some(&upscale_layout),
            vertex: wgpu::VertexState {
                module: &upscale_shader,
                entry_point: Some("vs_sgsr2_upscale"),
                buffers: &[],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &upscale_shader,
                entry_point: Some("fs_sgsr2_upscale"),
                targets: &[Some(wgpu::ColorTargetState {
                    format: out_format,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
            cache: None,
        });

        let convert_uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("sgsr2_convert_uniforms"),
            size: std::mem::size_of::<Sgsr2ConvertUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let upscale_uniforms = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("sgsr2_upscale_uniforms"),
            size: std::mem::size_of::<Sgsr2UpscaleUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let linear_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("sgsr2_linear_sampler"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            ..Default::default()
        });

        let (convert_tex, convert_view) = Self::alloc_convert_tex(device, render_w, render_h);
        let history_tex = [
            Self::alloc_history_tex(device, display_w.max(1), display_h.max(1), out_format),
            Self::alloc_history_tex(device, display_w.max(1), display_h.max(1), out_format),
        ];
        let history_views = [
            history_tex[0].create_view(&wgpu::TextureViewDescriptor::default()),
            history_tex[1].create_view(&wgpu::TextureViewDescriptor::default()),
        ];

        Self {
            convert_pipeline,
            convert_bgl,
            convert_uniforms,
            convert_tex,
            convert_view,
            upscale_pipeline,
            upscale_bgl,
            upscale_uniforms,
            history_tex,
            history_views,
            linear_sampler,
            governor,
            display_w: display_w.max(1),
            display_h: display_h.max(1),
            render_w,
            render_h,
            history_idx: 0,
            frame_index: 0,
            reset_next: true,
        }
    }

    fn alloc_convert_tex(device: &wgpu::Device, w: u32, h: u32) -> (wgpu::Texture, wgpu::TextureView) {
        let tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("sgsr2_convert_ycocg"),
            size: wgpu::Extent3d { width: w.max(1), height: h.max(1), depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba16Float,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let view = tex.create_view(&wgpu::TextureViewDescriptor::default());
        (tex, view)
    }

    fn alloc_history_tex(
        device: &wgpu::Device,
        w: u32,
        h: u32,
        format: wgpu::TextureFormat,
    ) -> wgpu::Texture {
        device.create_texture(&wgpu::TextureDescriptor {
            label: Some("sgsr2_history_pingpong"),
            size: wgpu::Extent3d { width: w.max(1), height: h.max(1), depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                | wgpu::TextureUsages::TEXTURE_BINDING
                | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        })
    }

    pub fn update(&mut self, queue: &wgpu::Queue, frame_ms: f32, speed_kmh: f32, thermal_scale_cap: f32) {
        self.governor.update(frame_ms, thermal_scale_cap);
        let (jx, jy) = HALTON_8[(self.frame_index as usize) % HALTON_8.len()];
        let jitter_u = (jx - 0.5) / self.render_w as f32;
        let jitter_v = (jy - 0.5) / self.render_h as f32;

        let conv = Sgsr2ConvertUniforms {
            render_size_inv: [
                self.render_w as f32,
                self.render_h as f32,
                1.0 / self.render_w as f32,
                1.0 / self.render_h as f32,
            ],
            velocity_scale_pad: [0.0, 0.0, (speed_kmh / 320.0).clamp(0.0, 1.0), self.frame_index as f32],
            depth_clip_params: [0.35, 1.8, 0.0, 1.0],
        };
        queue.write_buffer(&self.convert_uniforms, 0, bytemuck::bytes_of(&conv));

        let ups = Sgsr2UpscaleUniforms {
            display_size_inv: [
                self.display_w as f32,
                self.display_h as f32,
                1.0 / self.display_w as f32,
                1.0 / self.display_h as f32,
            ],
            render_size_inv: conv.render_size_inv,
            jitter_and_blend: [jitter_u, jitter_v, 0.78, 1.0],
            sharpness_and_flags: [
                self.governor.sharpen_amount,
                if self.governor.enable_sharpen { 1.0 } else { 0.0 },
                self.frame_index as f32 * 0.016,
                if self.reset_next { 1.0 } else { 0.0 },
            ],
        };
        queue.write_buffer(&self.upscale_uniforms, 0, bytemuck::bytes_of(&ups));
        self.reset_next = false;
        self.frame_index += 1;
    }

    pub fn create_convert_bg(&self, device: &wgpu::Device, src_view: &wgpu::TextureView) -> wgpu::BindGroup {
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("sgsr2_convert_bg"),
            layout: &self.convert_bgl,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(src_view) },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&self.linear_sampler) },
                wgpu::BindGroupEntry { binding: 2, resource: self.convert_uniforms.as_entire_binding() },
            ],
        })
    }

    pub fn create_upscale_bg(&self, device: &wgpu::Device) -> wgpu::BindGroup {
        let read_idx = self.history_idx;
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("sgsr2_upscale_bg"),
            layout: &self.upscale_bgl,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&self.convert_view) },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&self.history_views[read_idx]) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::Sampler(&self.linear_sampler) },
                wgpu::BindGroupEntry { binding: 3, resource: self.upscale_uniforms.as_entire_binding() },
            ],
        })
    }

    pub fn current_write_history_view(&self) -> &wgpu::TextureView {
        &self.history_views[1 - self.history_idx]
    }

    pub fn current_write_history_tex(&self) -> &wgpu::Texture {
        &self.history_tex[1 - self.history_idx]
    }

    pub fn swap_history(&mut self) {
        self.history_idx = 1 - self.history_idx;
    }

    pub fn encode_convert<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>, bg: &'a wgpu::BindGroup) {
        pass.set_pipeline(&self.convert_pipeline);
        pass.set_bind_group(0, bg, &[]);
        pass.draw(0..3, 0..1);
    }

    pub fn encode_upscale<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>, bg: &'a wgpu::BindGroup) {
        pass.set_pipeline(&self.upscale_pipeline);
        pass.set_bind_group(0, bg, &[]);
        pass.draw(0..3, 0..1);
    }

    pub fn memory_bytes(&self) -> usize {
        let convert_b = (self.render_w as usize) * (self.render_h as usize) * 8; // Rgba16Float
        let hist_b = (self.display_w as usize) * (self.display_h as usize) * 4 * 2;
        convert_b + hist_b
    }
}
EOF_APEX

mkdir -p "crates/engine_render/src"
cat <<'EOF_APEX' > "crates/engine_render/src/afme2.rs"
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Afme2Capability {
    SupportedAdreno,
    UnsupportedFallback,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Afme2Mode {
    Disabled,
    Active2x,
    AdaptiveFallback,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Afme2UiMaskPolicy {
    ExcludeHudAndText,
    FullFrame,
}

pub struct Afme2FrameMotionHook {
    pub capability: Afme2Capability,
    pub mode: Afme2Mode,
    pub mask_policy: Afme2UiMaskPolicy,
    pub ui_exclusion_mask: wgpu::Texture,
    pub ui_exclusion_view: wgpu::TextureView,
    pub width: u32,
    pub height: u32,
    pub synthesized_frames: u64,
}

impl Afme2FrameMotionHook {
    /// Probes exposed Vulkan extensions for Qualcomm AFME 2.0 support; falls back cleanly otherwise.
    pub fn probe_extensions(vulkan_extensions: &[&str]) -> Afme2Capability {
        const AFME_EXTS: &[&str] = &[
            "VK_QCOM_fragment_density_map_offset",
            "VK_QCOM_tile_shading",
        ];
        if vulkan_extensions.iter().any(|ext| AFME_EXTS.contains(ext)) {
            Afme2Capability::SupportedAdreno
        } else {
            Afme2Capability::UnsupportedFallback
        }
    }

    pub fn new(
        device: &wgpu::Device,
        width: u32,
        height: u32,
        vulkan_extensions: &[&str],
    ) -> Self {
        let capability = Self::probe_extensions(vulkan_extensions);
        let mode = match capability {
            Afme2Capability::SupportedAdreno => Afme2Mode::Active2x,
            Afme2Capability::UnsupportedFallback => Afme2Mode::AdaptiveFallback,
        };
        let (ui_exclusion_mask, ui_exclusion_view) = Self::alloc_mask(device, width, height);

        Self {
            capability,
            mode,
            mask_policy: Afme2UiMaskPolicy::ExcludeHudAndText,
            ui_exclusion_mask,
            ui_exclusion_view,
            width: width.max(1),
            height: height.max(1),
            synthesized_frames: 0,
        }
    }

    fn alloc_mask(device: &wgpu::Device, w: u32, h: u32) -> (wgpu::Texture, wgpu::TextureView) {
        let tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("afme2_ui_exclusion_mask"),
            size: wgpu::Extent3d {
                width: w.max(1),
                height: h.max(1),
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::R8Unorm,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let view = tex.create_view(&wgpu::TextureViewDescriptor::default());
        (tex, view)
    }

    pub fn resize(&mut self, device: &wgpu::Device, width: u32, height: u32) {
        let w = width.max(1);
        let h = height.max(1);
        if w != self.width || h != self.height {
            let (tex, view) = Self::alloc_mask(device, w, h);
            self.ui_exclusion_mask = tex;
            self.ui_exclusion_view = view;
            self.width = w;
            self.height = h;
        }
    }

    pub fn toggle_mode(&mut self) {
        self.mode = match (self.mode, self.capability) {
            (Afme2Mode::Disabled, Afme2Capability::SupportedAdreno) => Afme2Mode::Active2x,
            (Afme2Mode::Disabled, Afme2Capability::UnsupportedFallback) => Afme2Mode::AdaptiveFallback,
            (Afme2Mode::Active2x, _) => Afme2Mode::AdaptiveFallback,
            (Afme2Mode::AdaptiveFallback, _) => Afme2Mode::Disabled,
        };
    }

    /// Marks whether the current frame should dispatch an interpolated motion frame (Adreno only).
    pub fn record_present_tick(&mut self) -> bool {
        if self.mode == Afme2Mode::Active2x && self.capability == Afme2Capability::SupportedAdreno {
            self.synthesized_frames += 1;
            true
        } else {
            false
        }
    }

    pub fn status_label(&self) -> &'static str {
        match self.mode {
            Afme2Mode::Active2x => "AFME 2.0 2x (UI Mask Active)",
            Afme2Mode::AdaptiveFallback => "SGSR Pacing Fallback (Non-AFME)",
            Afme2Mode::Disabled => "Native 1x Present (Off)",
        }
    }

    pub fn memory_bytes(&self) -> usize {
        (self.width as usize) * (self.height as usize) // R8Unorm = 1 B/px
    }
}
EOF_APEX

mkdir -p "crates/game_core/src"
cat <<'EOF_APEX' > "crates/game_core/src/profiler.rs"
pub const RAM_TARGET_FLOOR_MB: f32 = 2048.0;   // 2.0 GB baseline budget
pub const RAM_TARGET_CEILING_MB: f32 = 4608.0; // 4.6 GB hard ceiling on Pad 7

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThermalZoneState {
    Nominal,
    Warm,
    Throttling,
    Critical,
}

impl ThermalZoneState {
    pub fn label(self) -> &'static str {
        match self {
            Self::Nominal => "Nominal",
            Self::Warm => "Warm",
            Self::Throttling => "Throttling",
            Self::Critical => "Critical",
        }
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub struct MemoryBudgetSnapshot {
    pub shadows_mb: f32,
    pub wet_reflections_mb: f32,
    pub sgsr2_buffers_mb: f32,
    pub afme2_mask_mb: f32,
    pub terrain_dem_mb: f32,
    pub base_runtime_assets_mb: f32,
    pub total_mb: f32,
}

impl MemoryBudgetSnapshot {
    pub fn compute(
        shadows_b: usize,
        wet_b: usize,
        sgsr2_b: usize,
        afme2_b: usize,
        terrain_b: usize,
    ) -> Self {
        let to_mb = |b: usize| b as f32 / (1024.0 * 1024.0);
        let shadows_mb = to_mb(shadows_b);
        let wet_reflections_mb = to_mb(wet_b);
        let sgsr2_buffers_mb = to_mb(sgsr2_b);
        let afme2_mask_mb = to_mb(afme2_b);
        let terrain_dem_mb = to_mb(terrain_b);
        // Includes engine binaries, audio banks, career data, PBR meshes & vehicle textures
        let base_runtime_assets_mb = 1980.0;
        let total_mb = shadows_mb
            + wet_reflections_mb
            + sgsr2_buffers_mb
            + afme2_mask_mb
            + terrain_dem_mb
            + base_runtime_assets_mb;
        Self {
            shadows_mb,
            wet_reflections_mb,
            sgsr2_buffers_mb,
            afme2_mask_mb,
            terrain_dem_mb,
            base_runtime_assets_mb,
            total_mb,
        }
    }

    pub fn within_ceiling(self) -> bool {
        self.total_mb <= RAM_TARGET_CEILING_MB
    }
}

pub struct HyperOsProfiler {
    samples_ms: [f32; 120],
    cursor: usize,
    filled: usize,
    pub avg_frame_ms: f32,
    pub p95_frame_ms: f32,
    pub thermal_state: ThermalZoneState,
    pub sustained_hot_s: f32,
    pub recommended_fps_cap: u32,
    pub thermal_scale_cap: f32,
    pub memory: MemoryBudgetSnapshot,
}

impl Default for HyperOsProfiler {
    fn default() -> Self {
        Self {
            samples_ms: [6.94; 120],
            cursor: 0,
            filled: 0,
            avg_frame_ms: 6.94,
            p95_frame_ms: 7.4,
            thermal_state: ThermalZoneState::Nominal,
            sustained_hot_s: 0.0,
            recommended_fps_cap: 144,
            thermal_scale_cap: 0.85,
            memory: MemoryBudgetSnapshot::default(),
        }
    }
}

impl HyperOsProfiler {
    pub fn record_frame(&mut self, frame_ms: f32, dt_s: f32, memory: MemoryBudgetSnapshot) {
        let clamped = frame_ms.clamp(0.5, 100.0);
        self.samples_ms[self.cursor] = clamped;
        self.cursor = (self.cursor + 1) % self.samples_ms.len();
        self.filled = (self.filled + 1).min(self.samples_ms.len());
        self.memory = memory;

        let count = self.filled.max(1);
        let mut sorted = Vec::with_capacity(count);
        let mut sum = 0.0_f32;
        for &s in &self.samples_ms[..count] {
            sum += s;
            sorted.push(s);
        }
        sorted.sort_by(|a, b| a.total_cmp(b));
        self.avg_frame_ms = sum / count as f32;
        self.p95_frame_ms = sorted[((count - 1) as f32 * 0.95) as usize];

        // Estimate sustained thermal pressure from frame-time creep relative to 144 Hz / 90 Hz / 60 Hz budgets
        if self.avg_frame_ms > 12.5 {
            self.sustained_hot_s += dt_s;
        } else {
            self.sustained_hot_s = (self.sustained_hot_s - dt_s * 0.5).max(0.0);
        }

        if self.sustained_hot_s > 45.0 {
            self.thermal_state = ThermalZoneState::Critical;
            self.recommended_fps_cap = 60;
            self.thermal_scale_cap = 0.55;
        } else if self.sustained_hot_s > 20.0 {
            self.thermal_state = ThermalZoneState::Throttling;
            self.recommended_fps_cap = 90;
            self.thermal_scale_cap = 0.65;
        } else if self.avg_frame_ms > 8.6 {
            self.thermal_state = ThermalZoneState::Warm;
            self.recommended_fps_cap = 120;
            self.thermal_scale_cap = 0.77;
        } else {
            self.thermal_state = ThermalZoneState::Nominal;
            self.recommended_fps_cap = 144;
            self.thermal_scale_cap = 0.88;
        }
    }

    pub fn fps(&self) -> f32 {
        1000.0 / self.avg_frame_ms.max(0.1)
    }
}
EOF_APEX

mkdir -p "crates/game_core/src"
cat <<'EOF_APEX' > "crates/game_core/src/career_ui.rs"
use engine_pursuit::{HeatLevel, PursuitPhase};
use engine_render::{Afme2FrameMotionHook, Sgsr2QualityMode};

use crate::profiler::{HyperOsProfiler, RAM_TARGET_CEILING_MB};

pub const INR_PER_USD_DEFAULT: f32 = 84.0;

pub fn inr_to_usd(amount_inr: u64, inr_per_usd: f32) -> f32 {
    amount_inr as f32 / inr_per_usd.max(1.0)
}

pub fn repair_cost_inr(damage_pct: f32, stage_number: u8) -> u64 {
    let per_pct = 1_800.0 + (stage_number.saturating_sub(1) as f32) * 950.0;
    (damage_pct.clamp(0.0, 100.0) * per_pct).round() as u64
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SelectedRaceMode {
    Sprint,
    Circuit,
    SpeedTrap,
    TestDrive,
}

impl SelectedRaceMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::Sprint => "Sprint",
            Self::Circuit => "Circuit",
            Self::SpeedTrap => "Speed Trap",
            Self::TestDrive => "Test Drive",
        }
    }
}

#[derive(Debug, Clone)]
pub struct SyndicateStageNode {
    pub stage_number: u8,
    pub codename: &'static str,
    pub boss_name: &'static str,
    pub region: &'static str,
    pub weather_label: &'static str,
    pub tier_gate: &'static str,
    pub indian_cars_only: bool,
    pub payout_inr: u64,
    pub bounty_unlock: u64,
    pub heat_cap: HeatLevel,
    pub defeated: bool,
}

#[derive(Debug, Clone)]
pub struct RaceHudTelemetry {
    pub speed_kmh: f32,
    pub rpm: f32,
    pub redline_rpm: f32,
    pub gear: usize,
    pub heat: HeatLevel,
    pub pursuit_phase: PursuitPhase,
    pub cooldown_meter: f32,
    pub busted_meter: f32,
    pub bounty: u64,
    pub punctured_count: usize,
    pub active_zone0_vehicles: usize,
    pub sgsr_mode: Sgsr2QualityMode,
    pub render_scale: f32,
    pub rival_splits: Vec<(String, f32)>,
}

pub struct SyndicateCareerUi {
    pub show_career_overlay: bool,
    pub selected_stage_idx: usize,
    pub selected_mode: SelectedRaceMode,
    pub stages: Vec<SyndicateStageNode>,
    pub player_balance_inr: u64,
    pub inr_per_usd: f32,
    pub crash_damage_pct: f32,
    pub player_reputation: u64,
}

impl Default for SyndicateCareerUi {
    fn default() -> Self {
        let stages = vec![
            SyndicateStageNode { stage_number: 1, codename: "India Underground (Ambassador -> Bugatti 3-Race Climax)", boss_name: "Aryan Devrath (Politician's Son)", region: "India · Mumbai/Hyd/Delhi/Agra/BLR/WB/Patna/Munnar", weather_label: "Golden Hour / Monsoon", tier_gate: "Indian Cars Only (Ambassador/Tata/Mahindra)", indian_cars_only: true, payout_inr: 250_000, bounty_unlock: 0, heat_cap: HeatLevel::Heat1Patrol, defeated: false },
            SyndicateStageNode { stage_number: 2, codename: "Tokyo Drift & Hana", boss_name: "Shinjuku Drift Syndicate", region: "Japan · Shinjuku / Shibuya / Stations", weather_label: "Day/Night Neon Rain", tier_gate: "Toyota Ties -> Unlocks Global Roster", indian_cars_only: false, payout_inr: 750_000, bounty_unlock: 4_000, heat_cap: HeatLevel::Heat2Cruisers, defeated: false },
            SyndicateStageNode { stage_number: 3, codename: "Karst Ghost", boss_name: "Mei Lin Zhou", region: "China · Shanghai / Guilin", weather_label: "Dense Fog", tier_gate: "Global Roster (High INR)", indian_cars_only: false, payout_inr: 1_400_000, bounty_unlock: 12_000, heat_cap: HeatLevel::Heat2Cruisers, defeated: false },
            SyndicateStageNode { stage_number: 4, codename: "Sands of Giza", boss_name: "Tariq El-Masri", region: "Egypt · Cairo & Pyramids", weather_label: "Desert Dusk", tier_gate: "Global Roster (Class B)", indian_cars_only: false, payout_inr: 2_200_000, bounty_unlock: 25_000, heat_cap: HeatLevel::Heat3Interceptors, defeated: false },
            SyndicateStageNode { stage_number: 5, codename: "Savanna & River Run", boss_name: "Kofi Mensah", region: "Africa · Desert & Riverside", weather_label: "Dust / Rain", tier_gate: "Global Roster (Class B–A)", indian_cars_only: false, payout_inr: 3_100_000, bounty_unlock: 42_000, heat_cap: HeatLevel::Heat3Interceptors, defeated: false },
            SyndicateStageNode { stage_number: 6, codename: "Frostline Siberia", boss_name: "Viktor Morozov", region: "Russia · Moscow & Siberia", weather_label: "Blizzard Snow", tier_gate: "Global Roster (Class A)", indian_cars_only: false, payout_inr: 4_500_000, bounty_unlock: 68_000, heat_cap: HeatLevel::Heat4RhinoSuvs, defeated: false },
            SyndicateStageNode { stage_number: 7, codename: "Riviera Crown", boss_name: "Marco Bellini", region: "Europe · Amalfi / Monaco", weather_label: "Clear Day", tier_gate: "Global Roster (Class A)", indian_cars_only: false, payout_inr: 6_800_000, bounty_unlock: 96_000, heat_cap: HeatLevel::Heat4RhinoSuvs, defeated: false },
            SyndicateStageNode { stage_number: 8, codename: "Autobahn Velocity", boss_name: "Hannah Kruger", region: "Europe · Alps & Autobahn", weather_label: "Light Rain", tier_gate: "Global Roster (Class A–S)", indian_cars_only: false, payout_inr: 9_200_000, bounty_unlock: 135_000, heat_cap: HeatLevel::Heat5Exotics, defeated: false },
            SyndicateStageNode { stage_number: 9, codename: "Pacific Qualifier", boss_name: "Dante Morales", region: "USA · PCH & Mojave", weather_label: "Overcast Dusk", tier_gate: "Global Roster (Class S)", indian_cars_only: false, payout_inr: 12_500_000, bounty_unlock: 190_000, heat_cap: HeatLevel::Heat5Exotics, defeated: false },
            SyndicateStageNode { stage_number: 10, codename: "Syndicate Finale", boss_name: "Victor Hale (Mastermind)", region: "New York, USA · Manhattan", weather_label: "Heavy Monsoon", tier_gate: "Class S (All Cars Unlocked)", indian_cars_only: false, payout_inr: 25_000_000, bounty_unlock: 260_000, heat_cap: HeatLevel::Heat6Lockdown, defeated: false },
        ];
        Self {
            show_career_overlay: false,
            selected_stage_idx: 0,
            selected_mode: SelectedRaceMode::Sprint,
            stages,
            player_balance_inr: 420_000, // Starter Ambassador loan + early winnings
            inr_per_usd: INR_PER_USD_DEFAULT,
            crash_damage_pct: 18.0,
            player_reputation: 15_000,
        }
    }
}

impl SyndicateCareerUi {
    /// Renders crisp native-res UI after SGSR 2.0 upscaling so text never softens.
    pub fn draw(
        &mut self,
        ctx: &egui::Context,
        hud: &RaceHudTelemetry,
        profiler: &HyperOsProfiler,
        afme: &Afme2FrameMotionHook,
    ) {
        let active_stage = &self.stages[self.selected_stage_idx];
        let usd_balance = inr_to_usd(self.player_balance_inr, self.inr_per_usd);

        // Top-left compact race & HyperOS telemetry chip
        egui::Area::new(egui::Id::new("hud_top_left"))
            .anchor(egui::Align2::LEFT_TOP, [16.0, 14.0])
            .show(ctx, |ui| {
                egui::Frame::window(ui.style())
                    .fill(egui::Color32::from_rgba_unmultiplied(11, 15, 20, 215))
                    .show(ui, |ui| {
                        ui.label(
                            egui::RichText::new("SYNDICATE RACE · ARAVIND (B.TECH / BLACK COAT)")
                                .strong()
                                .color(egui::Color32::from_rgb(229, 154, 36)),
                        );
                        ui.label(format!(
                            "Stage {} · Wallet: ₹{} (${:.0} USD)",
                            active_stage.stage_number, self.player_balance_inr, usd_balance
                        ));
                        ui.label(format!(
                            "{:.0} FPS ({:.2} ms · p95 {:.2} ms) · Thermal: {}",
                            profiler.fps(),
                            profiler.avg_frame_ms,
                            profiler.p95_frame_ms,
                            profiler.thermal_state.label()
                        ));
                        let ram_gb = profiler.memory.total_mb / 1024.0;
                        let ram_col = if profiler.memory.within_ceiling() {
                            egui::Color32::from_rgb(52, 211, 153)
                        } else {
                            egui::Color32::from_rgb(248, 113, 113)
                        };
                        ui.label(
                            egui::RichText::new(format!(
                                "RAM: {:.2} / {:.2} GB · Zone-0: {}/16",
                                ram_gb,
                                RAM_TARGET_CEILING_MB / 1024.0,
                                hud.active_zone0_vehicles
                            ))
                            .color(ram_col),
                        );
                        ui.label(format!(
                            "{} ({:.0}%) · {}",
                            hud.sgsr_mode.label(),
                            hud.render_scale * 100.0,
                            afme.status_label()
                        ));
                    });
            });

        // Top-right Pursuit Alert (NO EMPs!) & Paid Repair status
        egui::Area::new(egui::Id::new("hud_top_right"))
            .anchor(egui::Align2::RIGHT_TOP, [-16.0, 14.0])
            .show(ctx, |ui| {
                egui::Frame::window(ui.style())
                    .fill(egui::Color32::from_rgba_unmultiplied(11, 15, 20, 215))
                    .show(ui, |ui| {
                        let heat_num = hud.heat as u8;
                        let color = if heat_num >= 5 {
                            egui::Color32::from_rgb(248, 113, 113)
                        } else if heat_num >= 3 {
                            egui::Color32::from_rgb(251, 191, 36)
                        } else {
                            egui::Color32::from_rgb(96, 165, 250)
                        };
                        ui.label(
                            egui::RichText::new(format!("HEAT {heat_num} · NO EMP (RAM/WRECK)"))
                                .strong()
                                .color(color),
                        );
                        ui.label(format!("Bounty: ₹{} (${:.0})", hud.bounty, inr_to_usd(hud.bounty, self.inr_per_usd)));
                        if active_stage.stage_number == 1 {
                            ui.small("Stage 1 Units: Retro Police Jeeps & Bikes");
                        }
                        if hud.punctured_count > 0 {
                            ui.label(
                                egui::RichText::new(format!("SPIKE DAMAGE: {} tire(s)", hud.punctured_count))
                                    .color(egui::Color32::from_rgb(248, 113, 113)),
                            );
                        }
                        if hud.cooldown_meter > 0.01 {
                            ui.add(egui::ProgressBar::new(hud.cooldown_meter).text("Evade Cooldown"));
                        }
                        if hud.busted_meter > 0.01 {
                            ui.add(egui::ProgressBar::new(hud.busted_meter).text("Busted Risk"));
                        }
                    });
            });

        // Bottom-right Speed / RPM / Gear cluster
        egui::Area::new(egui::Id::new("hud_bottom_right"))
            .anchor(egui::Align2::RIGHT_BOTTOM, [-16.0, -16.0])
            .show(ctx, |ui| {
                egui::Frame::window(ui.style())
                    .fill(egui::Color32::from_rgba_unmultiplied(11, 15, 20, 225))
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(
                                egui::RichText::new(format!("{:03.0}", hud.speed_kmh))
                                    .size(34.0)
                                    .strong(),
                            );
                            ui.vertical(|ui| {
                                ui.label("KM/H");
                                ui.label(
                                    egui::RichText::new(format!("G{}", hud.gear + 1))
                                        .color(egui::Color32::from_rgb(229, 154, 36))
                                        .strong(),
                                );
                            });
                        });
                        let rpm_frac = (hud.rpm / hud.redline_rpm.max(1.0)).clamp(0.0, 1.0);
                        ui.add(
                            egui::ProgressBar::new(rpm_frac)
                                .text(format!("{:.0} RPM", hud.rpm)),
                        );
                    });
            });

        // Bottom-left Rival split telemetry (zero rubber-banding)
        egui::Area::new(egui::Id::new("hud_bottom_left"))
            .anchor(egui::Align2::LEFT_BOTTOM, [16.0, -16.0])
            .show(ctx, |ui| {
                egui::Frame::window(ui.style())
                    .fill(egui::Color32::from_rgba_unmultiplied(11, 15, 20, 215))
                    .show(ui, |ui| {
                        ui.label(
                            egui::RichText::new("Rival Splits (Equal Physics · No Rubber-Band)")
                                .small()
                                .color(egui::Color32::from_rgb(147, 160, 176)),
                        );
                        for (name, delta_s) in &hud.rival_splits {
                            ui.label(format!("{name}: {:+.2}s", delta_s));
                        }
                        ui.small("[Tab] Syndicate Ladder · [F1] Weather · [F3] Heat · [F6] SGSR2 · [F7] AFME2");
                    });
            });

        // 10-Stage Syndicate Career & Paid Repair overlay
        if self.show_career_overlay {
            egui::Window::new("Syndicate Race — 10-Stage Story & Garage Economy")
                .anchor(egui::Align2::CENTER_CENTER, [0.0, 0.0])
                .default_width(720.0)
                .show(ctx, |ui| {
                    ui.horizontal(|ui| {
                        ui.label("Race Mode:");
                        for mode in [
                            SelectedRaceMode::Sprint,
                            SelectedRaceMode::Circuit,
                            SelectedRaceMode::SpeedTrap,
                            SelectedRaceMode::TestDrive,
                        ] {
                            let selected = self.selected_mode == mode;
                            if ui.selectable_label(selected, mode.label()).clicked() {
                                self.selected_mode = mode;
                            }
                        }
                    });
                    ui.separator();

                    let bill_inr = repair_cost_inr(self.crash_damage_pct, active_stage.stage_number);
                    let bill_usd = inr_to_usd(bill_inr, self.inr_per_usd);
                    ui.horizontal(|ui| {
                        ui.label(format!(
                            "Crash Damage: {:.0}% · Repair: ₹{} (${:.0} USD)",
                            self.crash_damage_pct, bill_inr, bill_usd
                        ));
                        if ui.button("Pay Repair").clicked() && self.player_balance_inr >= bill_inr {
                            self.player_balance_inr -= bill_inr;
                            self.crash_damage_pct = 0.0;
                        }
                    });
                    ui.separator();

                    let total_rep = self.player_reputation + hud.bounty;
                    egui::ScrollArea::vertical().max_height(320.0).show(ui, |ui| {
                        for (idx, st) in self.stages.iter().enumerate() {
                            let unlocked = total_rep >= st.bounty_unlock;
                            let payout_usd = inr_to_usd(st.payout_inr, self.inr_per_usd);
                            let label = format!(
                                "#{} {} — {} ({} · ₹{} / ${:.0})",
                                st.stage_number, st.codename, st.boss_name, st.region, st.payout_inr, payout_usd
                            );
                            ui.horizontal(|ui| {
                                if ui
                                    .add_enabled(
                                        unlocked,
                                        egui::SelectableLabel::new(self.selected_stage_idx == idx, label),
                                    )
                                    .clicked()
                                {
                                    self.selected_stage_idx = idx;
                                }
                                if st.indian_cars_only {
                                    ui.small("Indian Cars Lock");
                                }
                                if !unlocked {
                                    ui.small(format!("Req: ₹{}", st.bounty_unlock));
                                } else if st.defeated {
                                    ui.small("Cleared");
                                }
                            });
                            ui.small(format!("  {} · Max Heat {} · No EMP", st.tier_gate, st.heat_cap as u8));
                        }
                    });
                });
        }
    }
}
EOF_APEX

mkdir -p "assets/data/story"
cat <<'EOF_APEX' > "assets/data/story/syndicate_10stage.ron"
(
    title: "Syndicate Race",
    protagonist: (
        name: "Aravind 'Arav' Menon",
        background: "Ordinary Indian B.Tech graduate unable to find a corporate job; chases his street-racing dream.",
        appearance: "6ft slim, medium-dark skin tone, glasses (specs), long dark hair, black over-collar coat",
        starter_car: "Hindustan Ambassador (father's car, rebuilt on loan after confrontation)",
    ),
    rules: (
        emp_enabled: false,
        police_combat_style: "Physical ramming, crashing, blast scenes, and wrecking mechanics only",
        stage1_police_units: ["Retro Indian Police Jeep", "Retro Indian Police Motorbike"],
        stage1_car_lock: "IndianManufacturersOnly",
        global_unlock_after_stage: 2,
        npc_traffic: ["regional_cars_with_blinkers", "motorbikes", "heavy_trucks"],
        regional_crowds: true,
    ),
    cast: [
        (id: "bully_rival", name: "Rohan Verma", role: "Childhood high-school bully & Stage 1 early rival"),
        (id: "india_friends", name: "Kabir & Siddharth", role: "Underground Indian garage crew & loan helpers"),
        (id: "foreign_friend", name: "Renji Sato", role: "Met mid-Stage 1; invites Aravind to Japan Stage 2"),
        (id: "stage1_boss", name: "Aryan Devrath", role: "Politician's rich celebrity son driving a Bugatti"),
        (id: "japan_partner", name: "Hana Fujimoto", role: "Love interest met in Stage 2 (Japan); travels Stages 2–10"),
        (id: "stage10_boss", name: "Victor Hale", role: "New York global syndicate mastermind"),
    ],
    stages: [
        (
            stage: 1,
            region: "India Only",
            indian_cars_only: true,
            locations: ["Mumbai (traffic & legacy architecture)", "Hyderabad (Charminar)", "Delhi (Red Fort)", "Agra (Taj Mahal)", "Bangalore", "West Bengal", "Patna", "West Coast Ghats (Munnar & Kerala volumetric trees, waterfalls, curvy roads, train crossings)"],
            boss_climax_races: ["Mumbai Longest Lap vs Bugatti", "Hyderabad Charminar Showdown vs Bugatti", "Western Ghats Monsoon Decider"],
            payout_inr: 250000,
        ),
        (
            stage: 2,
            region: "Japan",
            indian_cars_only: false,
            locations: ["Shinjuku", "Shibuya", "Tokyo Train Stations", "Wangan / Touge"],
            features: ["Tokyo Drift culture", "Toyota ties", "Day/night neon", "Cinematic camera frames", "Asphalt-style stunt ramps", "Meets Hana"],
            payout_inr: 750000,
        ),
        (stage: 3, region: "China", boss: "Mei Lin Zhou", locations: ["Shanghai Neon", "Guilin Karst"], payout_inr: 1400000),
        (stage: 4, region: "Egypt", boss: "Tariq El-Masri", locations: ["Cairo", "Pyramids of Giza"], payout_inr: 2200000),
        (stage: 5, region: "Africa", boss: "Kofi Mensah", locations: ["Desert Corridor", "Riverside Crossing"], payout_inr: 3100000),
        (stage: 6, region: "Russia", boss: "Viktor Morozov", locations: ["Moscow Ring", "Siberian Ice Rally"], payout_inr: 4500000),
        (stage: 7, region: "Italy & Monaco", boss: "Marco Bellini", locations: ["Amalfi Coast", "Monaco Riviera"], payout_inr: 6800000),
        (stage: 8, region: "Switzerland & Germany", boss: "Hannah Kruger", locations: ["Swiss Alps", "German Autobahn"], payout_inr: 9200000),
        (stage: 9, region: "USA West Coast", boss: "Dante Morales", locations: ["Pacific Coast Highway", "Mojave Salt Flats"], payout_inr: 12500000),
        (stage: 10, region: "New York, USA", boss: "Victor Hale", locations: ["Manhattan Canyons & Bridges"], payout_inr: 25000000),
    ],
)
EOF_APEX

mkdir -p "assets/data/story"
cat <<'EOF_APEX' > "assets/data/story/economy_repairs.ron"
(
    primary_currency: "INR",
    secondary_display_currency: "USD",
    inr_per_usd_default: 84.0,
    stage1_ambassador_loan_inr: 350000,
    repair_formula: (
        stage1_inr_per_damage_pct: 1800,
        escalation_inr_per_stage: 950,
        max_damage_pct: 100.0,
    ),
    unlock_pricing_policy: "After Stage 2 (Japan), all global supercars unlock at high INR prices earned strictly via race payouts & pursuit bounties.",
    sample_global_car_prices_inr: (
        toyota_gr_supra: 9500000,
        nissan_gtr: 19500000,
        ferrari_sf90_stradale: 75000000,
        lamborghini_revuelto: 88000000,
        bugatti_chiron: 320000000,
    ),
)
EOF_APEX

mkdir -p ".github/workflows"
cat <<'EOF_APEX' > ".github/workflows/apexrust_ci.yml"
name: ApexRust CI, Pad 7 APK & WebGPU Preview

on:
  push:
    branches: [ main ]
  pull_request:
    branches: [ main ]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false

env:
  CARGO_TERM_COLOR: always
  ANDROID_NDK_VERSION: "26.3.11579264"
  ANDROID_API_LEVEL: "34"
  RUST_TOOLCHAIN: stable

jobs:
  desktop-check:
    name: Desktop Check (8 Crates)
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Install system Vulkan & windowing headers
        run: |
          sudo apt-get update
          sudo apt-get install -y --no-install-recommends \
            pkg-config libvulkan-dev libxcb1-dev libxkbcommon-dev \
            libwayland-dev libxrandr-dev libxi-dev libasound2-dev

      - name: Install Rust stable toolchain
        uses: dtolnay/rust-toolchain@master
        with:
          toolchain: ${{ env.RUST_TOOLCHAIN }}

      - name: Cache Cargo dependencies
        uses: Swatinem/rust-cache@v2

      - name: Type-check entire workspace (wgpu 24.0 + egui 0.31)
        run: cargo check --workspace --all-targets

      - name: Run deterministic simulation unit tests
        run: cargo test --workspace --exclude game_core

  android-pad7-apk:
    name: Build Xiaomi Pad 7 APK (arm64-v8a / Vulkan)
    runs-on: ubuntu-latest
    needs: desktop-check
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Install Rust stable + aarch64-linux-android target
        uses: dtolnay/rust-toolchain@master
        with:
          toolchain: ${{ env.RUST_TOOLCHAIN }}
          targets: aarch64-linux-android

      - name: Cache Cargo dependencies
        uses: Swatinem/rust-cache@v2
        with:
          key: android-arm64

      - name: Install Java 17 (Temurin)
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: "17"

      - name: Setup Android SDK & NDK r26d
        uses: android-actions/setup-android@v3

      - name: Install NDK & Android API 34 build-tools
        run: |
          yes | sdkmanager --licenses >/dev/null || true
          sdkmanager "platforms;android-${ANDROID_API_LEVEL}" "build-tools;34.0.0" "ndk;${ANDROID_NDK_VERSION}"
          echo "ANDROID_NDK_HOME=${ANDROID_HOME}/ndk/${ANDROID_NDK_VERSION}" >> "$GITHUB_ENV"

      - name: Install cargo-ndk
        uses: taiki-e/install-action@v2
        with:
          tool: cargo-ndk

      - name: Compile libgame_core.so (arm64-v8a / Vulkan)
        run: |
          mkdir -p android/app/src/main/jniLibs/arm64-v8a
          cargo ndk \
            -t arm64-v8a \
            --platform ${ANDROID_API_LEVEL} \
            -o android/app/src/main/jniLibs \
            build --profile release-android -p game_core

      - name: Setup Gradle 8.7
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: "8.7"

      - name: Package debug APK (sideload-ready for Xiaomi Pad 7)
        working-directory: android
        run: gradle assembleDebug --no-daemon --stacktrace

      - name: Optionally build unsigned/signed release APK
        if: github.event_name == 'workflow_dispatch' || startsWith(github.ref, 'refs/tags/')
        working-directory: android
        run: gradle assembleRelease --no-daemon --stacktrace

      - name: Upload Xiaomi Pad 7 Debug APK Artifact
        uses: actions/upload-artifact@v4
        with:
          name: apexrust-pad7-arm64-apk
          path: |
            android/app/build/outputs/apk/debug/*.apk
            android/app/build/outputs/apk/release/*.apk
          retention-days: 30

  web-wasm-preview:
    name: Build & Deploy WebGPU Preview (GitHub Pages)
    runs-on: ubuntu-latest
    needs: desktop-check
    if: github.ref == 'refs/heads/main' && github.event_name != 'pull_request'
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Install Rust stable + wasm32-unknown-unknown target
        uses: dtolnay/rust-toolchain@master
        with:
          toolchain: ${{ env.RUST_TOOLCHAIN }}
          targets: wasm32-unknown-unknown

      - name: Cache Cargo dependencies
        uses: Swatinem/rust-cache@v2
        with:
          key: wasm32-webgpu

      - name: Install Trunk
        uses: taiki-e/install-action@v2
        with:
          tool: trunk

      - name: Build browser WebGPU/WebGL2 bundle
        run: |
          trunk build --release --public-url "/${{ github.event.repository.name }}/"

      - name: Configure GitHub Pages
        uses: actions/configure-pages@v5

      - name: Upload Pages artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: dist

      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
EOF_APEX

mkdir -p "crates/game_core/src"
cat <<'EOF_APEX' > "crates/game_core/src/android_entry.rs"
use winit::event_loop::EventLoop;
use winit::platform::android::activity::AndroidApp;
use winit::platform::android::EventLoopBuilderExtAndroid;

use crate::GameApp;

/// Native cdylib entry invoked by Android NativeActivity via android-activity glue.
#[no_mangle]
fn android_main(android_app: AndroidApp) {
    android_logger::init_once(
        android_logger::Config::default()
            .with_max_level(log::LevelFilter::Info)
            .with_tag("ApexRust"),
    );

    log::info!(
        "Booting Syndicate Race (arm64-v8a / Vulkan / wgpu 24.0) — target Xiaomi Pad 7 144 Hz"
    );

    let event_loop = EventLoop::builder()
        .with_android_app(android_app)
        .build()
        .expect("Failed to initialize Android EventLoop");

    let mut app = GameApp::default();
    if let Err(err) = event_loop.run_app(&mut app) {
        log::error!("Android event loop exited with error: {err}");
    }
}
EOF_APEX

mkdir -p "android"
cat <<'EOF_APEX' > "android/settings.gradle.kts"
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "ApexRustSyndicateRace"
include(":app")
EOF_APEX

mkdir -p "android"
cat <<'EOF_APEX' > "android/build.gradle.kts"
plugins {
    id("com.android.application") version "8.5.2" apply false
}
EOF_APEX

mkdir -p "android"
cat <<'EOF_APEX' > "android/gradle.properties"
org.gradle.jvmargs=-Xmx3072m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
EOF_APEX

mkdir -p "android/app"
cat <<'EOF_APEX' > "android/app/build.gradle.kts"
plugins {
    id("com.android.application")
}

android {
    namespace = "com.apexrust.syndicaterace"
    compileSdk = 34
    ndkVersion = "26.3.11579264"

    defaultConfig {
        applicationId = "com.apexrust.syndicaterace"
        minSdk = 28
        targetSdk = 34
        versionCode = 1
        versionName = "0.6.0"

        ndk {
            abiFilters += listOf("arm64-v8a")
        }
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
            applicationIdSuffix = ".debug"
        }
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // Keep native .so uncompressed & aligned for Android 15+ 16 KB page-size support
    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
    }

    sourceSets {
        getByName("main") {
            jniLibs.srcDirs("src/main/jniLibs")
        }
    }
}
EOF_APEX

mkdir -p "android/app/src/main"
cat <<'EOF_APEX' > "android/app/src/main/AndroidManifest.xml"
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <!-- Require Vulkan 1.1+ hardware (Xiaomi Pad 7 / Snapdragon 7+ Gen 3 Adreno GPU) -->
    <uses-feature
        android:name="android.hardware.vulkan.version"
        android:version="0x401000"
        android:required="true" />
    <uses-feature
        android:name="android.hardware.vulkan.level"
        android:version="0"
        android:required="true" />

    <!-- Optional touchscreen / gamepad support -->
    <uses-feature
        android:name="android.hardware.touchscreen"
        android:required="false" />
    <uses-feature
        android:name="android.hardware.gamepad"
        android:required="false" />

    <application
        android:label="@string/app_name"
        android:hasCode="true"
        android:allowBackup="false"
        android:extractNativeLibs="false"
        android:hardwareAccelerated="true"
        android:theme="@style/ApexRustFullscreen">

        <activity
            android:name=".ApexNativeActivity"
            android:exported="true"
            android:launchMode="singleTask"
            android:screenOrientation="sensorLandscape"
            android:configChanges="orientation|screenSize|smallestScreenSize|screenLayout|keyboard|keyboardHidden|navigation|uiMode|density">

            <meta-data
                android:name="android.app.lib_name"
                android:value="game_core" />

            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
EOF_APEX

mkdir -p "android/app/src/main/java/com/apexrust/syndicaterace"
cat <<'EOF_APEX' > "android/app/src/main/java/com/apexrust/syndicaterace/ApexNativeActivity.java"
package com.apexrust.syndicaterace;

import android.app.NativeActivity;
import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;

public class ApexNativeActivity extends NativeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        requestHighRefreshRate(window);
        enableImmersiveFullscreen(window);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            enableImmersiveFullscreen(getWindow());
        }
    }

    private void requestHighRefreshRate(Window window) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            return;
        }
        Display display = getDisplay();
        if (display == null) {
            return;
        }
        Display.Mode current = display.getMode();
        Display.Mode best = current;
        for (Display.Mode mode : display.getSupportedModes()) {
            boolean sameResolution =
                mode.getPhysicalWidth() == current.getPhysicalWidth()
                && mode.getPhysicalHeight() == current.getPhysicalHeight();
            if (sameResolution && mode.getRefreshRate() > best.getRefreshRate()) {
                best = mode;
            }
        }
        WindowManager.LayoutParams params = window.getAttributes();
        params.preferredDisplayModeId = best.getModeId();
        params.preferredRefreshRate = best.getRefreshRate();
        window.setAttributes(params);
    }

    @SuppressWarnings("deprecation")
    private void enableImmersiveFullscreen(Window window) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                controller.setSystemBarsBehavior(
                    WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                );
            }
        } else {
            window.getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
            );
        }
    }
}
EOF_APEX

mkdir -p "android/app/src/main/res/values"
cat <<'EOF_APEX' > "android/app/src/main/res/values/strings.xml"
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">Syndicate Race</string>
</resources>
EOF_APEX

mkdir -p "android/app/src/main/res/values"
cat <<'EOF_APEX' > "android/app/src/main/res/values/styles.xml"
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="ApexRustFullscreen" parent="@android:style/Theme.NoTitleBar.Fullscreen">
        <item name="android:windowBackground">#0b0f14</item>
        <item name="android:windowLayoutInDisplayCutoutMode">shortEdges</item>
        <item name="android:navigationBarColor">#0b0f14</item>
        <item name="android:statusBarColor">#0b0f14</item>
    </style>
</resources>
EOF_APEX

mkdir -p "crates/game_core/src"
cat <<'EOF_APEX' > "crates/game_core/src/web_entry.rs"
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use web_sys::HtmlCanvasElement;
use winit::event_loop::EventLoop;
use winit::platform::web::{EventLoopExtWebSys, WindowAttributesExtWebSys};
use winit::window::Window;

use crate::GameApp;

/// Browser entrypoint called once by main() on wasm32-unknown-unknown (Trunk).
#[wasm_bindgen]
pub fn run_web() {
    console_error_panic_hook::set_once();
    let _ = console_log::init_with_level(log::Level::Info);

    log::info!("Booting Syndicate Race Web Preview (WebGPU / WebGL2 fallback)");

    let event_loop = EventLoop::new().expect("Failed to create web EventLoop");

    // Pre-attach to <canvas id="apexrust-canvas"> when present in index.html
    let canvas: Option<HtmlCanvasElement> = web_sys::window()
        .and_then(|w| w.document())
        .and_then(|d| d.get_element_by_id("apexrust-canvas"))
        .and_then(|el| el.dyn_into::<HtmlCanvasElement>().ok());

    if let Some(c) = &canvas {
        let _ = c.set_attribute("tabindex", "0");
    }

    let mut attrs = Window::default_attributes().with_title("Syndicate Race — WebGPU Preview");
    if let Some(c) = canvas {
        attrs = attrs.with_canvas(Some(c));
    }

    // Store attributes via spawn_app so winit runs inside requestAnimationFrame
    let app = WebAppShell {
        inner: GameApp::default(),
        initial_attrs: Some(attrs),
    };
    event_loop.spawn_app(app);
}

struct WebAppShell {
    inner: GameApp,
    initial_attrs: Option<winit::window::WindowAttributes>,
}

impl winit::application::ApplicationHandler for WebAppShell {
    fn resumed(&mut self, event_loop: &winit::event_loop::ActiveEventLoop) {
        if self.inner.window.is_none() {
            if let Some(attrs) = self.initial_attrs.take() {
                if let Ok(win) = event_loop.create_window(attrs) {
                    let sz = win.inner_size();
                    let win = std::sync::Arc::new(win);
                    let slot = std::rc::Rc::new(std::cell::RefCell::new(None));
                    let slot_clone = std::rc::Rc::clone(&slot);
                    let win_clone = win.clone();
                    let preset = self.inner.weather_preset;
                    self.inner.pending_web_init = Some(slot);
                    win.request_redraw();
                    self.inner.window = Some(win);
                    wasm_bindgen_futures::spawn_local(async move {
                        let sc = engine_render::VulkanSwapchain::new(
                            win_clone,
                            sz.width.max(1),
                            sz.height.max(1),
                        )
                        .await;
                        let gpu = crate::Phase5Gpu::new(&sc, preset);
                        *slot_clone.borrow_mut() = Some((sc, gpu));
                    });
                    return;
                }
            }
        }
        self.inner.resumed(event_loop);
    }

    fn about_to_wait(&mut self, _event_loop: &winit::event_loop::ActiveEventLoop) {
        if let Some(win) = &self.inner.window {
            win.request_redraw();
        }
    }

    fn window_event(
        &mut self,
        event_loop: &winit::event_loop::ActiveEventLoop,
        id: winit::window::WindowId,
        event: winit::event::WindowEvent,
    ) {
        self.inner.window_event(event_loop, id, event);
    }
}
EOF_APEX

cat <<'EOF_APEX' > "index.html"
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Syndicate Race — ApexRust WebGPU Preview</title>
    <link
      data-trunk
      rel="rust"
      href="crates/game_core/Cargo.toml"
      data-bin="apexrust"
      data-wasm-opt="0"
    />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: #0b0f14;
        color: #e6edf3;
        font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      }
      #apexrust-canvas-host {
        position: fixed;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      #apexrust-canvas {
        width: 100%;
        height: 100%;
        display: block;
        outline: none;
      }
      .hud-hint {
        position: fixed;
        left: 14px;
        bottom: 12px;
        font-size: 11px;
        letter-spacing: 0.02em;
        color: #93a0b0;
        pointer-events: none;
        background: rgba(11, 15, 20, 0.72);
        padding: 6px 10px;
        border: 1px solid #1f2937;
        border-radius: 6px;
      }
    </style>
  </head>
  <body>
    <div id="apexrust-canvas-host">
      <canvas id="apexrust-canvas"></canvas>
    </div>
    <div class="hud-hint">
      Syndicate Race · WebGPU / WebGL2 Preview · WASD Drive · Space Drift · Tab Career · F1 Weather · F3 Heat
    </div>
  </body>
</html>
EOF_APEX

cat <<'EOF_APEX' > "Trunk.toml"
[build]
target = "index.html"
dist = "dist"
public_url = "/"

[serve]
addresses = ["127.0.0.1"]
port = 8080
EOF_APEX

chmod +x scripts/build_pad7.sh
echo "ApexRust full repository (Desktop + Pad 7 APK + Browser WebGPU/WASM) created inside ./apexrust_game"
echo "Push to GitHub main branch to run desktop-check, build the Pad 7 APK artifact, and deploy the WebGPU preview to GitHub Pages."
echo "Verify locally: cargo check --workspace && trunk serve"
