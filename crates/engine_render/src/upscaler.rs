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
