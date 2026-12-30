use engine_physics::SurfaceType;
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
