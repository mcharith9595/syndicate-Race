use std::sync::Arc;
use wgpu::{
    rwh, Backends, Device, DeviceDescriptor, Instance, InstanceDescriptor, Limits, PresentMode,
    Queue, Surface, SurfaceConfiguration, TextureUsages,
};

pub struct VulkanSwapchain<'a> {
    pub surface: Surface<'a>,
    pub device: Device,
    pub queue: Queue,
    pub config: SurfaceConfiguration,
}

impl<'a> VulkanSwapchain<'a> {
    #[cfg(not(target_arch = "wasm32"))]
    pub async fn new<W>(window: Arc<W>, width: u32, height: u32) -> Self
    where
        W: rwh::HasWindowHandle + rwh::HasDisplayHandle + Send + Sync + 'a,
    {
        Self::init_internal(window, width, height, Backends::VULKAN).await
    }

    #[cfg(target_arch = "wasm32")]
    pub async fn new<W>(window: Arc<W>, width: u32, height: u32) -> Self
    where
        W: rwh::HasWindowHandle + rwh::HasDisplayHandle + 'a,
    {
        Self::init_internal(window, width, height, Backends::BROWSER_WEBGPU | Backends::GL).await
    }

    async fn init_internal<W>(window: Arc<W>, width: u32, height: u32, backends: Backends) -> Self
    where
        W: rwh::HasWindowHandle + rwh::HasDisplayHandle + 'a,
    {
        let instance = Instance::new(&InstanceDescriptor {
            backends,
            ..Default::default()
        });

        let surface = instance
            .create_surface(window)
            .expect("Failed to create wgpu surface");

        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                compatible_surface: Some(&surface),
                force_fallback_adapter: false,
            })
            .await
            .expect("No compatible GPU adapter found (Vulkan / WebGPU / WebGL2)");

        let limits = Limits::downlevel_webgl2_defaults().using_resolution(adapter.limits());

        let (device, queue) = adapter
            .request_device(
                &DeviceDescriptor {
                    label: Some("ApexRust GPU Device"),
                    required_features: wgpu::Features::empty(),
                    required_limits: limits,
                    memory_hints: wgpu::MemoryHints::Performance,
                },
                None,
            )
            .await
            .expect("Failed to create wgpu device");

        let caps = surface.get_capabilities(&adapter);
        let format = caps
            .formats
            .iter()
            .copied()
            .find(|f| f.is_srgb())
            .unwrap_or(caps.formats[0]);

        let config = SurfaceConfiguration {
            usage: TextureUsages::RENDER_ATTACHMENT | TextureUsages::COPY_DST,
            format,
            width: width.max(1),
            height: height.max(1),
            present_mode: PresentMode::AutoVsync,
            alpha_mode: caps.alpha_modes[0],
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        };

        surface.configure(&device, &config);

        Self {
            surface,
            device,
            queue,
            config,
        }
    }

    pub fn resize(&mut self, width: u32, height: u32) {
        if width > 0 && height > 0 {
            self.config.width = width;
            self.config.height = height;
            self.surface.configure(&self.device, &self.config);
        }
    }

    pub fn begin_frame(&self) -> Result<(wgpu::SurfaceTexture, wgpu::TextureView), wgpu::SurfaceError> {
        let frame = self.surface.get_current_texture()?;
        let view = frame.texture.create_view(&wgpu::TextureViewDescriptor::default());
        Ok((frame, view))
    }
}
