use std::sync::Arc;
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;
#[cfg(target_arch = "wasm32")]
use web_time::Instant;
#[cfg(target_arch = "wasm32")]
use std::cell::RefCell;
#[cfg(target_arch = "wasm32")]
use std::rc::Rc;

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

#[cfg(target_os = "android")]
mod android_entry;
#[cfg(target_arch = "wasm32")]
pub mod web_entry;
pub mod career_ui;
pub mod profiler;

use career_ui::{RaceHudTelemetry, SyndicateCareerUi};
use profiler::{HyperOsProfiler, MemoryBudgetSnapshot};

pub(crate) struct Phase5Gpu {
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
    pub(crate) fn new(sc: &VulkanSwapchain<'_>, preset: WeatherPreset) -> Self {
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
    pub(crate) window: Option<Arc<Window>>,
    swapchain: Option<VulkanSwapchain<'static>>,
    gpu: Option<Phase5Gpu>,
    #[cfg(target_arch = "wasm32")]
    pub(crate) pending_web_init: Option<Rc<RefCell<Option<(VulkanSwapchain<'static>, Phase5Gpu)>>>>,
    egui_ctx: egui::Context,
    career_ui: SyndicateCareerUi,
    profiler: HyperOsProfiler,
    terrain: CdlodTerrainStreamer,
    visible_nodes: Vec<CdlodNode>,
    pub(crate) weather_preset: WeatherPreset,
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
            #[cfg(target_arch = "wasm32")]
            pending_web_init: None,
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
        #[cfg(target_arch = "wasm32")]
        if self.gpu.is_none() {
            if let Some(slot) = &self.pending_web_init {
                if let Some((sc, gpu)) = slot.borrow_mut().take() {
                    self.swapchain = Some(sc);
                    self.gpu = Some(gpu);
                    self.pending_web_init = None;
                }
            }
        }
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
                .with_title("Syndicate Race — ApexRust Engine")
                .with_inner_size(winit::dpi::LogicalSize::new(1280.0, 720.0));
            if let Ok(win) = event_loop.create_window(attrs) {
                let sz = win.inner_size();
                let win = Arc::new(win);
                #[cfg(not(target_arch = "wasm32"))]
                {
                    let sc = pollster::block_on(VulkanSwapchain::new(win.clone(), sz.width, sz.height));
                    let gpu = Phase5Gpu::new(&sc, self.weather_preset);
                    self.window = Some(win);
                    self.swapchain = Some(sc);
                    self.gpu = Some(gpu);
                }
                #[cfg(target_arch = "wasm32")]
                {
                    use winit::platform::web::WindowExtWebSys;
                    if let Some(canvas) = win.canvas() {
                        if let Some(doc) = web_sys::window().and_then(|w| w.document()) {
                            if let Some(host) = doc.get_element_by_id("apexrust-canvas-host") {
                                let _ = host.append_child(&canvas);
                            }
                        }
                    }
                    let slot = Rc::new(RefCell::new(None));
                    let slot_clone = Rc::clone(&slot);
                    let win_clone = win.clone();
                    let preset = self.weather_preset;
                    let w = sz.width.max(1);
                    let h = sz.height.max(1);
                    self.pending_web_init = Some(slot);
                    self.window = Some(win);
                    wasm_bindgen_futures::spawn_local(async move {
                        let sc = VulkanSwapchain::new(win_clone, w, h).await;
                        let gpu = Phase5Gpu::new(&sc, preset);
                        *slot_clone.borrow_mut() = Some((sc, gpu));
                    });
                }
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

