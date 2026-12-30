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
