import type { BlueprintFile } from './phase1Files';

export const PHASE3_FILES: BlueprintFile[] = [
  {
    path: 'crates/engine_render/src/shaders/agx_aces_grade.wgsl',
    crateGroup: 'engine_render',
    lang: 'wgsl',
    summary:
      'Fullscreen AgX (punchy look) and ACES Fitted filmic tone-mapping with lift/gamma/gain color grading and soft vignette.',
    content: `struct GradeParams {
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
`,
  },
  {
    path: 'crates/engine_render/src/post_process.rs',
    crateGroup: 'engine_render',
    lang: 'rust',
    summary:
      'wgpu 24.0 AgX / ACES Fitted tone-mapping and lift/gamma/gain color-grading pipeline for weather moods.',
    content: `use bytemuck::{Pod, Zeroable};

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
`,
  },
  {
    path: 'crates/engine_render/src/shadows.rs',
    crateGroup: 'engine_render',
    lang: 'rust',
    summary:
      '3-cascade PCF/PCSS shadow map rig (1024x1024 Depth32Float array, 12 MB VRAM) with texel-snapped frustum stabilization.',
    content: `use bytemuck::{Pod, Zeroable};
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
`,
  },
  {
    path: 'crates/engine_render/src/wet_reflections.rs',
    crateGroup: 'engine_render',
    lang: 'rust',
    summary:
      'Half-resolution planar wet-surface reflection target for monsoon tarmac and puddles tuned for Adreno memory bandwidth.',
    content: `use bytemuck::{Pod, Zeroable};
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
`,
  },
  {
    path: 'crates/engine_render/src/shaders/rain_particles.wgsl',
    crateGroup: 'engine_render',
    lang: 'wgsl',
    summary:
      'Zero-VBO GPU instanced falling rain streaks wrapped seamlessly around the camera bubble with wind and vehicle-speed shear.',
    content: `struct RainParticleParams {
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
`,
  },
  {
    path: 'crates/engine_render/src/shaders/rain_teardrop.wgsl',
    crateGroup: 'engine_render',
    lang: 'wgsl',
    summary:
      'Animated windshield rain-teardrop and rivulet screen-space shader with speed-driven radial shear, trails, and refraction.',
    content: `struct RainLensParams {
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
`,
  },
  {
    path: 'crates/engine_render/src/weather.rs',
    crateGroup: 'engine_render',
    lang: 'rust',
    summary:
      'Combined GPU falling-rain streak and windshield rain-teardrop/rivulet pipeline with WeatherPreset grading profiles.',
    content: `use bytemuck::{Pod, Zeroable};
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
`,
  },
  {
    path: 'crates/engine_render/src/lib.rs',
    crateGroup: 'engine_render',
    lang: 'rust',
    summary:
      'Exports Phase 2 live VulkanSwapchain plus Phase 3 AgX/ACES post-process, cascaded shadows, planar wet reflections, and weather pipelines.',
    content: `pub mod post_process;
pub mod shadows;
pub mod swapchain;
pub mod upscaler;
pub mod weather;
pub mod wet_reflections;

pub use post_process::{ColorGradingUniforms, PostProcessPass, ToneMapOperator};
pub use shadows::{compute_cascade_matrices, ShadowCascadeRig, ShadowUniforms, SHADOW_CASCADE_COUNT};
pub use swapchain::VulkanSwapchain;
pub use upscaler::{FrameGenMode, FramePacerConfig, SgsrParams, UpscalerMode};
pub use weather::{RainLensUniforms, RainParticleUniforms, WeatherPipeline, WeatherPreset};
pub use wet_reflections::{reflected_view_proj, PlanarWetReflection, WetSurfaceUniforms};
`,
  },
  {
    path: 'crates/engine_terrain/src/cdlod.rs',
    crateGroup: 'engine_terrain',
    lang: 'rust',
    summary:
      'SRTM/GeoTIFF CDLOD quadtree terrain streamer with quantized i16 height tiles and LRU memory cap tuned for 1.8–3.2 GB sustained RAM.',
    content: `use std::collections::HashMap;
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
`,
  },
  {
    path: 'crates/engine_terrain/src/lib.rs',
    crateGroup: 'engine_terrain',
    lang: 'rust',
    summary:
      'CDLOD SRTM/GeoTIFF terrain streaming exports plus spline track overlay and branching NFS-style shortcut.',
    content: `use engine_physics::SurfaceType;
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
`,
  },
  {
    path: 'crates/game_core/src/lib.rs',
    crateGroup: 'game_core',
    lang: 'rust',
    summary:
      'Shared desktop + Android entrypoint wiring Phase 2 physics/VulkanSwapchain with Phase 3 AgX/ACES, shadows, wet reflections, rain/teardrop lens, and CDLOD terrain.',
    content: `use std::sync::Arc;
use std::time::Instant;

use engine_physics::drivetrain::Drivetrain as VehicleDrivetrain;
use engine_physics::pacejka::{solve_combined_tire, PacejkaParams};
use engine_physics::suspension::{attach_chained_wheel, sample_surface_below, WheelRig};
use engine_physics::DriverControl;
use engine_render::{
    PlanarWetReflection, PostProcessPass, ShadowCascadeRig, ToneMapOperator, VulkanSwapchain,
    WeatherPipeline, WeatherPreset,
};
use engine_terrain::{CdlodNode, CdlodTerrainStreamer};
use glam::{Mat4, Vec3};
use rapier3d::prelude::*;
use winit::application::ApplicationHandler;
use winit::event::{ElementState, KeyEvent, WindowEvent};
use winit::event_loop::{ActiveEventLoop, EventLoop};
use winit::keyboard::{KeyCode, PhysicalKey};
use winit::window::{Window, WindowId};

struct Phase3Gpu {
    scene_color_tex: wgpu::Texture,
    scene_color_view: wgpu::TextureView,
    lens_out_tex: wgpu::Texture,
    lens_out_view: wgpu::TextureView,
    post_process: PostProcessPass,
    post_bg: wgpu::BindGroup,
    weather: WeatherPipeline,
    lens_bg: wgpu::BindGroup,
    shadows: ShadowCascadeRig,
    wet_reflections: PlanarWetReflection,
}

impl Phase3Gpu {
    fn new(sc: &VulkanSwapchain<'_>, preset: WeatherPreset) -> Self {
        let size = wgpu::Extent3d {
            width: sc.config.width.max(1),
            height: sc.config.height.max(1),
            depth_or_array_layers: 1,
        };
        let scene_color_tex = sc.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("phase3_scene_color"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: sc.config.format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let scene_color_view = scene_color_tex.create_view(&wgpu::TextureViewDescriptor::default());

        let lens_out_tex = sc.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("phase3_lens_out"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: sc.config.format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let lens_out_view = lens_out_tex.create_view(&wgpu::TextureViewDescriptor::default());

        let mut weather = WeatherPipeline::new(&sc.device, sc.config.format, sc.config.format);
        weather.preset = preset;
        let lens_bg = weather.create_lens_bind_group(&sc.device, &scene_color_view);

        let mut post_process = PostProcessPass::new(&sc.device, sc.config.format);
        post_process.params.exposure_ev = preset.exposure_ev();
        post_process.upload(&sc.queue);
        let post_bg = post_process.create_bind_group(&sc.device, &lens_out_view);

        let shadows = ShadowCascadeRig::new(&sc.device);
        let wet_reflections = PlanarWetReflection::new(
            &sc.device,
            sc.config.width,
            sc.config.height,
            sc.config.format,
        );

        Self {
            scene_color_tex,
            scene_color_view,
            lens_out_tex,
            lens_out_view,
            post_process,
            post_bg,
            weather,
            lens_bg,
            shadows,
            wet_reflections,
        }
    }

    fn rebuild_targets(&mut self, sc: &VulkanSwapchain<'_>) {
        let preset = self.weather.preset;
        let op = self.post_process.current_operator();
        *self = Self::new(sc, preset);
        self.post_process.set_operator(op);
        self.post_process.upload(&sc.queue);
    }
}

pub struct GameApp {
    window: Option<Arc<Window>>,
    swapchain: Option<VulkanSwapchain<'static>>,
    gpu: Option<Phase3Gpu>,
    terrain: CdlodTerrainStreamer,
    visible_nodes: Vec<CdlodNode>,
    weather_preset: WeatherPreset,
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

        Self {
            window: None,
            swapchain: None,
            gpu: None,
            terrain: CdlodTerrainStreamer::default(),
            visible_nodes: Vec::with_capacity(256),
            weather_preset: WeatherPreset::HeavyMonsoon,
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
        let now = Instant::now();
        let dt = (now - self.last_tick).as_secs_f32().min(0.05);
        self.last_tick = now;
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
                    let (fx, fy) = solve_combined_tire(
                        (if idx % 2 == 0 { tq_l } else { tq_r }) * 0.0005,
                        self.ctrl.steer * 0.14,
                        3800.0,
                        surf.friction_scale(),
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
        let cam_pos = Vec3::new(pos.x, pos.y + 2.6, pos.z - 6.8);
        let cam_target = Vec3::new(pos.x, pos.y + 0.8, pos.z + 8.0);
        let speed_kmh = vel.norm() * 3.6;

        // Phase 3 CDLOD terrain streaming within the 512 MB cap
        self.terrain.update_streaming(cam_pos, 2);
        self.terrain
            .select_visible_nodes(cam_pos, &mut self.visible_nodes);

        if let (Some(sc), Some(gpu)) = (&mut self.swapchain, &mut self.gpu) {
            let aspect = sc.config.width.max(1) as f32 / sc.config.height.max(1) as f32;
            let proj = Mat4::perspective_rh(60.0_f32.to_radians(), aspect, 0.25, 2800.0);
            let view = Mat4::look_at_rh(cam_pos, cam_target, Vec3::Y);
            let view_proj = proj * view;

            gpu.shadows
                .update(&sc.queue, cam_pos, (cam_target - cam_pos).normalize(), Vec3::new(0.45, 0.82, 0.35));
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
                sc.config.width,
                sc.config.height,
                speed_kmh,
                cam_pos,
                Vec3::new(-vel.x * 0.45, 0.0, -vel.z * 0.45),
                view_proj,
            );
            gpu.post_process.params.exposure_ev = self.weather_preset.exposure_ev();
            gpu.post_process.upload(&sc.queue);

            match sc.begin_frame() {
                Ok((frame, swap_view)) => {
                    let mut encoder = sc
                        .device
                        .create_command_encoder(&wgpu::CommandEncoderDescriptor::default());

                    // 1. Scene + GPU falling rain particles
                    {
                        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                            label: Some("phase3_scene_rain"),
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

                    // 2. Windshield teardrop / rivulet refraction pass
                    {
                        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                            label: Some("phase3_teardrop_lens"),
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

                    // 3. AgX / ACES tone mapping + color grading -> swapchain
                    {
                        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                            label: Some("phase3_agx_aces"),
                            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                                view: &swap_view,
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
                .with_title("ApexRust Engine — Phase 3 Weather & CDLOD")
                .with_inner_size(winit::dpi::LogicalSize::new(1280.0, 720.0));
            if let Ok(win) = event_loop.create_window(attrs) {
                let sz = win.inner_size();
                let win = Arc::new(win);
                let sc = pollster::block_on(VulkanSwapchain::new(win.clone(), sz.width, sz.height));
                let gpu = Phase3Gpu::new(&sc, self.weather_preset);
                self.window = Some(win);
                self.swapchain = Some(sc);
                self.gpu = Some(gpu);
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

#[cfg(target_os = "android")]
#[no_mangle]
fn android_main(android_app: winit::platform::android::activity::AndroidApp) {
    use winit::platform::android::EventLoopBuilderExtAndroid;
    let event_loop = EventLoop::builder()
        .with_android_app(android_app)
        .build()
        .expect("android event loop");
    let mut app = GameApp::default();
    let _ = event_loop.run_app(&mut app);
}
`,
  },
];
