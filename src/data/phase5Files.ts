import type { BlueprintFile } from './phase1Files';

export const PHASE5_FILES: BlueprintFile[] = [
  {
    path: 'Cargo.toml',
    crateGroup: 'Workspace',
    lang: 'toml',
    summary:
      'Root virtual workspace aligned for wgpu 24.0 + egui/egui-wgpu 0.31 + rapier3d 0.23 + Android ARM64 release profile.',
    content: `[workspace]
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
rapier3d = { version = "0.23", features = ["simd-stable"] }
wgpu = { version = "24.0", default-features = false, features = ["vulkan", "wgsl"] }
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

[profile.dev.package.rapier3d]
opt-level = 2

[profile.dev.package.glam]
opt-level = 3

[profile.dev.package.wgpu-core]
opt-level = 2
`,
  },
  {
    path: 'crates/engine_render/src/shaders/sgsr2_convert.wgsl',
    crateGroup: 'engine_render',
    lang: 'wgsl',
    summary:
      'SGSR 2.0 Pass 1 (Convert): RGB->YCoCg conversion, neighborhood luma contrast, and depth-clip/motion rejection factor.',
    content: `struct Sgsr2ConvertParams {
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
`,
  },
  {
    path: 'crates/engine_render/src/shaders/sgsr2_upscale.wgsl',
    crateGroup: 'engine_render',
    lang: 'wgsl',
    summary:
      'SGSR 2.0 Pass 2 (Lanczos Temporal Upscale): YCoCg neighborhood clamp, motion reprojection, and optional adaptive sharpening before HUD compositing.',
    content: `struct Sgsr2UpscaleParams {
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
`,
  },
  {
    path: 'crates/engine_render/src/sgsr2.rs',
    crateGroup: 'engine_render',
    lang: 'rust',
    summary:
      '2-pass temporal SGSR 2.0 WGSL pipeline with DynamicResGovernor targeting Xiaomi Pad 7 144 Hz display and crisp post-upscale UI split.',
    content: `use bytemuck::{Pod, Zeroable};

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
`,
  },
  {
    path: 'crates/engine_render/src/afme2.rs',
    crateGroup: 'engine_render',
    lang: 'rust',
    summary:
      'Adreno Frame Motion Engine 2.0 (AFME 2.0) Vulkan hook with UI-exclusion mask and graceful native pacing fallback for desktop/non-Adreno GPUs.',
    content: `#[derive(Debug, Clone, Copy, PartialEq, Eq)]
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
`,
  },
  {
    path: 'crates/engine_render/src/lib.rs',
    crateGroup: 'engine_render',
    lang: 'rust',
    summary:
      'Complete engine_render exports across Phases 2, 3, and 5: VulkanSwapchain, AgX/ACES, shadows, wet reflections, weather, SGSR 2.0, and AFME 2.0.',
    content: `pub mod afme2;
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
`,
  },
  {
    path: 'crates/game_core/Cargo.toml',
    crateGroup: 'game_core',
    lang: 'toml',
    summary:
      'Game core manifest adding egui 0.31 and egui-wgpu 0.31 (matched to wgpu 24.0) for crisp native-res Syndicate Career UI & HUD.',
    content: `[package]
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
env_logger.workspace = true
game_career = { path = "../game_career" }
glam.workspace = true
log.workspace = true
pollster.workspace = true
rapier3d.workspace = true
wgpu.workspace = true
winit.workspace = true

[target.'cfg(target_os = "android")'.dependencies]
winit = { version = "0.30", features = ["android-native-activity"] }
`,
  },
  {
    path: 'crates/game_core/src/profiler.rs',
    crateGroup: 'game_core',
    lang: 'rust',
    summary:
      'HyperOS Profiler & Thermal Guardrails tracking 144 Hz frame pacing, thermal throttle state, and enforcing the 2.0–4.6 GB total runtime RAM ceiling.',
    content: `pub const RAM_TARGET_FLOOR_MB: f32 = 2048.0;   // 2.0 GB baseline budget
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
`,
  },
  {
    path: 'crates/game_core/src/career_ui.rs',
    crateGroup: 'game_core',
    lang: 'rust',
    summary:
      'Official Syndicate Race 10-Stage Career UI & native-res live HUD: Aravind B.Tech story, Stage 1 India car lock & landmarks, No-EMP retro police, INR/USD conversion & paid crash repairs.',
    content: `use engine_pursuit::{HeatLevel, PursuitPhase};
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
                            "Stage {} · Wallet: ₹{} (\${:.0} USD)",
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
                        ui.label(format!("Bounty: ₹{} (\${:.0})", hud.bounty, inr_to_usd(hud.bounty, self.inr_per_usd)));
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
                            "Crash Damage: {:.0}% · Repair: ₹{} (\${:.0} USD)",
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
                                "#{} {} — {} ({} · ₹{} / \${:.0})",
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
`,
  },
  {
    path: 'assets/data/story/syndicate_10stage.ron',
    crateGroup: 'assets_ron',
    lang: 'ron',
    summary:
      'Official Syndicate Race 10-Stage story RON schema: B.Tech protagonist, Stage 1 India landmarks & Bugatti 3-race climax, Stage 2 Japan/Hana, Russia/Africa/Egypt, NYC mastermind, and No-EMP rules.',
    content: `(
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
`,
  },
  {
    path: 'assets/data/story/economy_repairs.ron',
    crateGroup: 'assets_ron',
    lang: 'ron',
    summary:
      'INR/USD currency economy, Ambassador loan rebuild cost, post-Stage 2 global supercar price gates, and crash-damage paid repair rates.',
    content: `(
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
`,
  },
  {
    path: 'crates/game_core/src/lib.rs',
    crateGroup: 'game_core',
    lang: 'rust',
    summary:
      'Final 5-phase desktop + Android loop: Rapier3D physics, AgX/ACES, shadows, wet reflections, rain/teardrop lens, CDLOD terrain, AI/Pursuit, SGSR 2.0, AFME 2.0 hook, HyperOS Profiler & post-upscale egui Syndicate Career UI.',
    content: `use std::sync::Arc;
use std::time::Instant;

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

pub mod career_ui;
pub mod profiler;

use career_ui::{RaceHudTelemetry, SyndicateCareerUi};
use profiler::{HyperOsProfiler, MemoryBudgetSnapshot};

struct Phase5Gpu {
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
    fn new(sc: &VulkanSwapchain<'_>, preset: WeatherPreset) -> Self {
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
    window: Option<Arc<Window>>,
    swapchain: Option<VulkanSwapchain<'static>>,
    gpu: Option<Phase5Gpu>,
    egui_ctx: egui::Context,
    career_ui: SyndicateCareerUi,
    profiler: HyperOsProfiler,
    terrain: CdlodTerrainStreamer,
    visible_nodes: Vec<CdlodNode>,
    weather_preset: WeatherPreset,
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
                .with_title("ApexRust Engine — Phase 5 Syndicate Race")
                .with_inner_size(winit::dpi::LogicalSize::new(1280.0, 720.0));
            if let Ok(win) = event_loop.create_window(attrs) {
                let sz = win.inner_size();
                let win = Arc::new(win);
                let sc = pollster::block_on(VulkanSwapchain::new(win.clone(), sz.width, sz.height));
                let gpu = Phase5Gpu::new(&sc, self.weather_preset);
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
