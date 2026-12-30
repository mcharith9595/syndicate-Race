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
