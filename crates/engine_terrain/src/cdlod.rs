use std::collections::HashMap;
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
