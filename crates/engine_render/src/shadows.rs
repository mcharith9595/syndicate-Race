use bytemuck::{Pod, Zeroable};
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
