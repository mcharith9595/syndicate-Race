import type { BlueprintFile } from './phase1Files';

export const PHASE2_FILES: BlueprintFile[] = [
  {
    path: 'crates/engine_physics/Cargo.toml',
    crateGroup: 'engine_physics',
    lang: 'toml',
    summary: 'Physics crate manifest pinning Rapier3D 0.23 (SIMD), glam 0.29, and serde for deterministic sub-stepping.',
    content: `[package]
name = "engine_physics"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
glam.workspace = true
rapier3d.workspace = true
serde.workspace = true
`,
  },
  {
    path: 'crates/engine_physics/src/pacejka.rs',
    crateGroup: 'engine_physics',
    lang: 'rust',
    summary:
      'Pacejka Magic Formula tire solver with TARMAC_LONG / TARMAC_LAT presets and friction-ellipse combined-slip normalization.',
    content: `#[derive(Debug, Clone, Copy)]
pub struct PacejkaParams {
    pub b: f32, // Stiffness factor
    pub c: f32, // Shape factor
    pub d: f32, // Peak value (normalized friction)
    pub e: f32, // Curvature factor
}

impl PacejkaParams {
    pub const TARMAC_LONG: Self = Self { b: 10.0, c: 1.9, d: 1.15, e: 0.97 };
    pub const TARMAC_LAT: Self  = Self { b: 8.5,  c: 1.65, d: 1.25, e: 0.95 };

    /// Computes Pacejka force scaled by normal load (N) and surface friction multiplier.
    pub fn force(&self, slip: f32, normal_load: f32, surface_mu: f32) -> f32 {
        if normal_load <= 0.0 || surface_mu <= 0.0 {
            return 0.0;
        }
        let bx = self.b * slip;
        let curve = (self.c * (bx - self.e * (bx - bx.atan())).atan()).sin();
        normal_load * self.d * surface_mu * curve
    }
}

/// Combined slip solver using friction-ellipse normalization so longitudinal
/// and lateral forces never exceed the tire's physical grip budget.
pub fn solve_combined_tire(
    slip_ratio: f32,
    slip_angle_rad: f32,
    normal_load: f32,
    surface_mu: f32,
    long_params: &PacejkaParams,
    lat_params: &PacejkaParams,
) -> (f32, f32) {
    let fx_raw = long_params.force(slip_ratio, normal_load, surface_mu);
    let fy_raw = lat_params.force(slip_angle_rad, normal_load, surface_mu);

    let max_grip = (normal_load * surface_mu * long_params.d.max(lat_params.d)).max(1.0);
    let mag = (fx_raw * fx_raw + fy_raw * fy_raw).sqrt();
    if mag > max_grip {
        let scale = max_grip / mag;
        (fx_raw * scale, fy_raw * scale)
    } else {
        (fx_raw, fy_raw)
    }
}
`,
  },
  {
    path: 'crates/engine_physics/src/drivetrain.rs',
    crateGroup: 'engine_physics',
    lang: 'rust',
    summary:
      'Piecewise smooth RPM torque curve, 6-speed auto-shift guardrails, and speed-sensitive Limited-Slip Differential (LSD).',
    content: `#[derive(Debug, Clone)]
pub struct Drivetrain {
    pub rpm: f32,
    pub idle_rpm: f32,
    pub redline_rpm: f32,
    pub gear_ratios: [f32; 6], // 1st..6th
    pub final_drive: f32,
    pub current_gear: usize,
    pub lsd_preload_nm: f32,
    pub lsd_lock_ratio: f32, // 0.0 = open, 1.0 = locked
}

impl Default for Drivetrain {
    fn default() -> Self {
        Self {
            rpm: 950.0,
            idle_rpm: 950.0,
            redline_rpm: 8200.0,
            gear_ratios: [3.20, 2.15, 1.55, 1.22, 1.00, 0.82],
            final_drive: 3.73,
            current_gear: 0,
            lsd_preload_nm: 45.0,
            lsd_lock_ratio: 0.45,
        }
    }
}

impl Drivetrain {
    /// Piecewise smooth torque curve (Nm) peaking around 5,600 RPM.
    pub fn engine_torque_nm(&self, rpm: f32) -> f32 {
        let x = (rpm / self.redline_rpm).clamp(0.0, 1.0);
        let peak_nm = 520.0;
        let bell = 1.0 - ((x - 0.68) / 0.55).powi(2);
        (peak_nm * bell.max(0.28)).max(0.0)
    }

    /// Computes left/right wheel drive torques using a speed-sensitive LSD.
    pub fn compute_wheel_torques(
        &mut self,
        throttle: f32,
        omega_left: f32,
        omega_right: f32,
        wheel_radius: f32,
    ) -> (f32, f32) {
        let ratio = self.gear_ratios[self.current_gear] * self.final_drive;
        let avg_omega = 0.5 * (omega_left + omega_right).abs();
        self.rpm = (avg_omega * ratio * 60.0 / std::f32::consts::TAU)
            .clamp(self.idle_rpm, self.redline_rpm);

        // Simple auto-shift guardrails
        if self.rpm > self.redline_rpm * 0.94 && self.current_gear + 1 < self.gear_ratios.len() {
            self.current_gear += 1;
        } else if self.rpm < self.redline_rpm * 0.36 && self.current_gear > 0 {
            self.current_gear -= 1;
        }

        let engine_tq = self.engine_torque_nm(self.rpm) * throttle.clamp(0.0, 1.0);
        let total_axle_tq = engine_tq * self.gear_ratios[self.current_gear] * self.final_drive;

        // LSD transfers torque away from the faster-spinning wheel
        let omega_diff = omega_left - omega_right;
        let bias = (omega_diff.signum() * self.lsd_preload_nm
            + omega_diff * self.lsd_lock_ratio * 25.0)
            .clamp(-total_axle_tq * 0.45, total_axle_tq * 0.45);

        let left_tq = 0.5 * total_axle_tq - bias;
        let right_tq = 0.5 * total_axle_tq + bias;

        let _ = wheel_radius;
        (left_tq, right_tq)
    }
}
`,
  },
  {
    path: 'crates/engine_physics/src/suspension.rs',
    crateGroup: 'engine_physics',
    lang: 'rust',
    summary:
      'gavlig-style Rapier3D chained revolute wheel assembly (Chassis -> Knuckle -> Wheel) and surface-aware raycast curb/ramp detection.',
    content: `use rapier3d::prelude::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SurfaceType {
    Tarmac,
    Curb,
    Ramp,
    Gravel,
    Grass,
}

impl SurfaceType {
    pub fn friction_scale(self) -> f32 {
        match self {
            SurfaceType::Tarmac => 1.00,
            SurfaceType::Curb   => 0.88,
            SurfaceType::Ramp   => 0.92,
            SurfaceType::Gravel => 0.62,
            SurfaceType::Grass  => 0.48,
        }
    }
}

pub struct WheelRig {
    pub knuckle_body: RigidBodyHandle,
    pub wheel_body: RigidBodyHandle,
    pub steer_joint: ImpulseJointHandle,
    pub spin_joint: ImpulseJointHandle,
    pub is_front: bool,
    pub rest_length: f32,
}

/// Builds a gavlig-style chained revolute wheel assembly:
/// Chassis -> [steer/suspension revolute] -> Knuckle -> [wheel spin revolute] -> Wheel
pub fn attach_chained_wheel(
    bodies: &mut RigidBodySet,
    colliders: &mut ColliderSet,
    joints: &mut ImpulseJointSet,
    chassis: RigidBodyHandle,
    anchor_local: Vector<Real>,
    wheel_radius: Real,
    wheel_width: Real,
    is_front: bool,
) -> WheelRig {
    let chassis_pos = *bodies[chassis].position();
    let wheel_world = chassis_pos.transform_point(&Point::from(anchor_local));

    let knuckle_body = bodies.insert(
        RigidBodyBuilder::dynamic()
            .translation(wheel_world.coords)
            .additional_mass(14.0)
            .can_sleep(false)
            .build(),
    );

    let wheel_body = bodies.insert(
        RigidBodyBuilder::dynamic()
            .translation(wheel_world.coords)
            .additional_mass(18.0)
            .can_sleep(false)
            .build(),
    );

    colliders.insert_with_parent(
        ColliderBuilder::cylinder(wheel_width * 0.5, wheel_radius)
            .rotation(vector![0.0, 0.0, std::f32::consts::FRAC_PI_2])
            .friction(0.0) // Pacejka handles all tire forces manually
            .build(),
        wheel_body,
        bodies,
    );

    // Steering / suspension pivot joint (Y axis)
    let steer_joint_data = RevoluteJointBuilder::new(Vector::y_axis())
        .local_anchor1(Point::from(anchor_local))
        .local_anchor2(Point::origin())
        .limits(if is_front { [-0.58, 0.58] } else { [0.0, 0.0] });
    let steer_joint = joints.insert(chassis, knuckle_body, steer_joint_data, true);

    // Wheel spin joint (X axis)
    let spin_joint_data = RevoluteJointBuilder::new(Vector::x_axis())
        .local_anchor1(Point::origin())
        .local_anchor2(Point::origin());
    let spin_joint = joints.insert(knuckle_body, wheel_body, spin_joint_data, true);

    WheelRig {
        knuckle_body,
        wheel_body,
        steer_joint,
        spin_joint,
        is_front,
        rest_length: 0.38,
    }
}

/// Surface-aware raycast downward from the wheel mount to detect curbs, ramps, and friction scale.
pub fn sample_surface_below(
    query_pipeline: &QueryPipeline,
    bodies: &RigidBodySet,
    colliders: &ColliderSet,
    origin: Point<Real>,
    max_dist: Real,
    exclude_chassis: RigidBodyHandle,
) -> Option<(Real, Vector<Real>, SurfaceType)> {
    let ray = Ray::new(origin, -Vector::y());
    let filter = QueryFilter::default().exclude_rigid_body(exclude_chassis);

    let (_handle, hit) = query_pipeline.cast_ray_and_get_normal(bodies, colliders, &ray, max_dist, true, filter)?;
    let slope_cos = hit.normal.dot(&Vector::y());

    let surface = if slope_cos < 0.90 && slope_cos > 0.55 {
        SurfaceType::Ramp
    } else if slope_cos < 0.985 {
        SurfaceType::Curb
    } else {
        SurfaceType::Tarmac
    };

    Some((hit.time_of_impact, hit.normal, surface))
}
`,
  },
  {
    path: 'crates/engine_render/Cargo.toml',
    crateGroup: 'engine_render',
    lang: 'toml',
    summary: 'Renderer crate manifest with wgpu 24 Vulkan backend, WGSL support, glam, and bytemuck.',
    content: `[package]
name = "engine_render"
version.workspace = true
edition.workspace = true
license.workspace = true

[dependencies]
bytemuck.workspace = true
glam.workspace = true
log.workspace = true
pollster.workspace = true
serde.workspace = true
thiserror.workspace = true
wgpu.workspace = true
winit.workspace = true
`,
  },
  {
    path: 'crates/engine_render/src/lib.rs',
    crateGroup: 'engine_render',
    lang: 'rust',
    summary: 'Exports both Phase 1 SGSR/AFME pacing helpers and Phase 2 live VulkanSwapchain.',
    content: `pub mod swapchain;
pub mod upscaler;

pub use swapchain::VulkanSwapchain;
pub use upscaler::{FrameGenMode, FramePacerConfig, SgsrParams, UpscalerMode};
`,
  },
  {
    path: 'crates/engine_render/src/swapchain.rs',
    crateGroup: 'engine_render',
    lang: 'rust',
    summary:
      'Live wgpu 24.0 Vulkan swapchain supporting desktop and Android (aarch64-linux-android) via wgpu::rwh window handles.',
    content: `use std::sync::Arc;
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
    pub async fn new<W>(window: Arc<W>, width: u32, height: u32) -> Self
    where
        W: rwh::HasWindowHandle + rwh::HasDisplayHandle + Send + Sync + 'a,
    {
        let instance = Instance::new(&InstanceDescriptor {
            backends: Backends::VULKAN,
            ..Default::default()
        });

        let surface = instance
            .create_surface(window)
            .expect("Failed to create Vulkan surface");

        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                compatible_surface: Some(&surface),
                force_fallback_adapter: false,
            })
            .await
            .expect("No Vulkan-compatible GPU adapter found");

        let (device, queue) = adapter
            .request_device(
                &DeviceDescriptor {
                    label: Some("ApexRust Vulkan Device"),
                    required_features: wgpu::Features::empty(),
                    required_limits: Limits::downlevel_webgl2_defaults()
                        .using_resolution(adapter.limits()),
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
`,
  },
  {
    path: 'crates/game_core/Cargo.toml',
    crateGroup: 'game_core',
    lang: 'toml',
    summary: 'Dual desktop binary + Android cdylib crate wiring Rapier3D physics and live wgpu Vulkan swapchain.',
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
    path: 'crates/game_core/src/lib.rs',
    crateGroup: 'game_core',
    lang: 'rust',
    summary:
      'Shared winit 0.30 ApplicationHandler integrating pacejka, drivetrain, suspension (attach_chained_wheel), and VulkanSwapchain::begin_frame.',
    content: `use std::sync::Arc;
use std::time::Instant;

use engine_physics::drivetrain::Drivetrain as VehicleDrivetrain;
use engine_physics::pacejka::{solve_combined_tire, PacejkaParams};
use engine_physics::suspension::{attach_chained_wheel, sample_surface_below, WheelRig};
use engine_physics::DriverControl;
use engine_render::VulkanSwapchain;
use rapier3d::prelude::*;
use winit::application::ApplicationHandler;
use winit::event::{ElementState, KeyEvent, WindowEvent};
use winit::event_loop::{ActiveEventLoop, EventLoop};
use winit::keyboard::{KeyCode, PhysicalKey};
use winit::window::{Window, WindowId};

pub struct GameApp {
    window: Option<Arc<Window>>,
    swapchain: Option<VulkanSwapchain<'static>>,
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
        colliders.insert_with_parent(ColliderBuilder::cuboid(0.95, 0.42, 2.2), chassis, &mut bodies);

        let anchors = [
            (vector![-0.84, -0.34, 1.34], true),
            (vector![0.84, -0.34, 1.34], true),
            (vector![-0.84, -0.34, -1.34], false),
            (vector![0.84, -0.34, -1.34], false),
        ];
        let wheels = anchors.map(|(a, is_front)| {
            attach_chained_wheel(&mut bodies, &mut colliders, &mut joints, chassis, a, 0.34, 0.24, is_front)
        });

        Self {
            window: None,
            swapchain: None,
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
        let integration = IntegrationParameters { dt: FIXED_DT, ..Default::default() };
        while self.accumulator_s >= FIXED_DT {
            self.query.update(&self.colliders);
            let chassis_pos = *self.bodies[self.chassis].position();
            let (tq_l, tq_r) = self.drivetrain.compute_wheel_torques(self.ctrl.throttle, 12.0, 12.0, 0.34);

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

        if let Some(sc) = &mut self.swapchain {
            match sc.begin_frame() {
                Ok((frame, view)) => {
                    let mut encoder = sc.device.create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
                    {
                        let _pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                            label: Some("phase2_clear"),
                            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                                view: &view,
                                resolve_target: None,
                                ops: wgpu::Operations {
                                    load: wgpu::LoadOp::Clear(wgpu::Color { r: 0.04, g: 0.07, b: 0.12, a: 1.0 }),
                                    store: wgpu::StoreOp::Store,
                                },
                            })],
                            depth_stencil_attachment: None,
                            timestamp_writes: None,
                            occlusion_query_set: None,
                        });
                    }
                    sc.queue.submit(Some(encoder.finish()));
                    frame.present();
                }
                Err(wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated) => {
                    let (w, h) = (sc.config.width, sc.config.height);
                    sc.resize(w, h);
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
                .with_title("ApexRust Engine — Phase 2 Live Vulkan")
                .with_inner_size(winit::dpi::LogicalSize::new(1280.0, 720.0));
            if let Ok(win) = event_loop.create_window(attrs) {
                let sz = win.inner_size();
                let win = Arc::new(win);
                self.window = Some(win.clone());
                self.swapchain = Some(pollster::block_on(VulkanSwapchain::new(win, sz.width, sz.height)));
            }
        }
    }

    fn suspended(&mut self, _event_loop: &ActiveEventLoop) {
        self.swapchain = None;
        self.window = None;
    }

    fn window_event(&mut self, event_loop: &ActiveEventLoop, _id: WindowId, event: WindowEvent) {
        match event {
            WindowEvent::CloseRequested => event_loop.exit(),
            WindowEvent::Resized(sz) => {
                if let Some(sc) = &mut self.swapchain {
                    sc.resize(sz.width, sz.height);
                }
            }
            WindowEvent::KeyboardInput {
                event: KeyEvent { physical_key: PhysicalKey::Code(code), state, .. },
                ..
            } => {
                let v = if state == ElementState::Pressed { 1.0 } else { 0.0 };
                match code {
                    KeyCode::KeyW | KeyCode::ArrowUp => self.ctrl.throttle = v,
                    KeyCode::KeyS | KeyCode::ArrowDown => self.ctrl.brake = v,
                    KeyCode::KeyA | KeyCode::ArrowLeft => self.ctrl.steer = if state == ElementState::Pressed { -1.0 } else { 0.0 },
                    KeyCode::KeyD | KeyCode::ArrowRight => self.ctrl.steer = if state == ElementState::Pressed { 1.0 } else { 0.0 },
                    KeyCode::Space => self.ctrl.handbrake = state == ElementState::Pressed,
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
