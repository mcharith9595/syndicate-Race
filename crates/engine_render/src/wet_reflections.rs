use bytemuck::{Pod, Zeroable};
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
