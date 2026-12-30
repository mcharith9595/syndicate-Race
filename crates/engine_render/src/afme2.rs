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
