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
