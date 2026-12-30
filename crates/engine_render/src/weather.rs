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
