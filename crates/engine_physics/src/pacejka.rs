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
