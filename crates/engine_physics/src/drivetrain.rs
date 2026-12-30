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
