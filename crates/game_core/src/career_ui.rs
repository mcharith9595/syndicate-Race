use engine_pursuit::{HeatLevel, PursuitPhase};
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
                            "Stage {} · Wallet: ₹{} (${:.0} USD)",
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
                        ui.label(format!("Bounty: ₹{} (${:.0})", hud.bounty, inr_to_usd(hud.bounty, self.inr_per_usd)));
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
                            "Crash Damage: {:.0}% · Repair: ₹{} (${:.0} USD)",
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
                                "#{} {} — {} ({} · ₹{} / ${:.0})",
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
