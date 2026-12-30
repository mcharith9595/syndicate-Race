use glam::{Mat4, Vec3, Vec4};
use serde::{Deserialize, Serialize};

/// Active simulation tier inside the forward-skewed player bubble.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ConfinementZone {
    /// Immediate forward frustum & close radius: LOD0-1, Pacejka + joint suspension, full PBR, rain.
    Zone0Immediate,
    /// Mid-range visible bubble: LOD2-3, simplified shadow/lighting, throttled physics sub-step.
    Zone1MidRange,
    /// Behind camera or outside bubble: zero GPU draws/shaders/joints; pure 1D spline math tick.
    OutOfBubbleSpline,
    /// Static prop or unloaded terrain chunk eligible for immediate hibernation/eviction.
    Hibernated,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfinementConfig {
    pub zone0_radius_m: f32,
    pub zone1_radius_m: f32,
    /// Skew center forward along camera/velocity vector so rear space isn't simulated needlessly.
    pub forward_skew_m: f32,
    pub hysteresis_m: f32,
    /// Rear-hemisphere cos(half_angle) cutoff for strict behind-camera culling.
    pub rear_cull_cos_threshold: f32,
    pub max_zone0_vehicles: usize,
    pub enable_hiz_occlusion: bool,
}

impl Default for ConfinementConfig {
    fn default() -> Self {
        Self {
            zone0_radius_m: 135.0,
            zone1_radius_m: 340.0,
            forward_skew_m: 68.0,
            hysteresis_m: 14.0,
            rear_cull_cos_threshold: -0.25,
            max_zone0_vehicles: 16,
            enable_hiz_occlusion: true,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Frustum {
    pub planes: [Vec4; 6],
}

impl Frustum {
    pub fn from_view_proj(vp: Mat4) -> Self {
        let (r0, r1, r2, r3) = (vp.row(0), vp.row(1), vp.row(2), vp.row(3));
        let raw = [r3 + r0, r3 - r0, r3 + r1, r3 - r1, r2, r3 - r2];
        let mut planes = [Vec4::ZERO; 6];
        for (i, p) in raw.iter().enumerate() {
            let len = p.truncate().length().max(1e-6);
            planes[i] = *p / len;
        }
        Self { planes }
    }

    #[inline]
    pub fn intersects_aabb(&self, center: Vec3, half: Vec3) -> bool {
        for plane in &self.planes {
            let n = plane.truncate();
            let radius = half.x * n.x.abs() + half.y * n.y.abs() + half.z * n.z.abs();
            if n.dot(center) + plane.w < -radius {
                return false;
            }
        }
        true
    }
}

/// Evaluates whether an active racer/police unit stays in 3D simulation or drops to 1D spline math.
#[inline]
pub fn classify_entity(
    cfg: &ConfinementConfig,
    player_pos: Vec3,
    player_fwd: Vec3,
    entity_pos: Vec3,
    entity_half_extents: Vec3,
    frustum: &Frustum,
    is_dynamic_agent: bool,
    previous: ConfinementZone,
) -> ConfinementZone {
    let bubble_center = player_pos + player_fwd.normalize_or_zero() * cfg.forward_skew_m;
    let to_entity = entity_pos - player_pos;
    let dist_bubble = entity_pos.distance(bubble_center);

    let fwd_dot = player_fwd.normalize_or_zero().dot(to_entity.normalize_or_zero());
    let close_rear_safety = to_entity.length_squared() < (28.0 * 28.0);
    let in_frustum = frustum.intersects_aabb(entity_pos, entity_half_extents);

    // Immediately drop anything behind the camera beyond close safety radius
    if fwd_dot < cfg.rear_cull_cos_threshold && !close_rear_safety {
        return if is_dynamic_agent {
            ConfinementZone::OutOfBubbleSpline
        } else {
            ConfinementZone::Hibernated
        };
    }

    let z0_limit = if previous == ConfinementZone::Zone0Immediate {
        cfg.zone0_radius_m + cfg.hysteresis_m
    } else {
        cfg.zone0_radius_m
    };

    let z1_limit = if previous == ConfinementZone::Zone1MidRange {
        cfg.zone1_radius_m + cfg.hysteresis_m
    } else {
        cfg.zone1_radius_m
    };

    if dist_bubble <= z0_limit && (in_frustum || close_rear_safety) {
        ConfinementZone::Zone0Immediate
    } else if dist_bubble <= z1_limit && in_frustum {
        ConfinementZone::Zone1MidRange
    } else if is_dynamic_agent {
        ConfinementZone::OutOfBubbleSpline
    } else {
        ConfinementZone::Hibernated
    }
}
