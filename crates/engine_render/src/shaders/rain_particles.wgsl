struct RainParticleParams {
    view_proj: mat4x4<f32>,
    camera_pos_time: vec4<f32>, // xyz = cam pos, w = time_s
    wind_intensity: vec4<f32>,  // xyz = relative velocity (m/s), w = intensity 0..1
    box_extent_pad: vec4<f32>,  // x = radius_m, y = height_m, z = streak_len_m, w = half_width_m
};

@group(0) @binding(0) var<uniform> rain: RainParticleParams;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) alpha: f32,
};

fn hash13(p3_in: vec3<f32>) -> vec3<f32> {
    var p = fract(p3_in * vec3<f32>(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
}

@vertex
fn vs_rain_streak(
    @builtin(vertex_index) vid: u32,
    @builtin(instance_index) iid: u32,
) -> VsOut {
    let radius = rain.box_extent_pad.x;
    let height = rain.box_extent_pad.y;
    let streak_len = rain.box_extent_pad.z;
    let half_w = rain.box_extent_pad.w;
    let intensity = rain.wind_intensity.w;
    let t = rain.camera_pos_time.w;

    let seed = hash13(vec3<f32>(f32(iid) * 0.713, f32(iid) * 1.379, 19.7));
    let active = select(0.0, 1.0, seed.z <= intensity);

    // Wrap particles inside a box centered on the camera so rain never runs out at 300 km/h
    let vel = rain.wind_intensity.xyz + vec3<f32>(0.0, -24.0 - seed.x * 10.0, 0.0);
    let span = vec3<f32>(radius * 2.0, height, radius * 2.0);
    var rel = fract((seed * span + vel * t - rain.camera_pos_time.xyz) / span) * span - span * 0.5;
    let world_base = rain.camera_pos_time.xyz + rel;

    let drop_dir = normalize(vel);
    let to_cam = normalize(rain.camera_pos_time.xyz - world_base + vec3<f32>(0.0, 0.001, 0.0));
    let side = normalize(cross(drop_dir, to_cam) + vec3<f32>(0.001, 0.0, 0.0));

    // Quad made from 2 triangles (6 vertices)
    var corners = array<vec2<f32>, 6>(
        vec2<f32>(-1.0, 0.0), vec2<f32>( 1.0, 0.0), vec2<f32>( 1.0, 1.0),
        vec2<f32>(-1.0, 0.0), vec2<f32>( 1.0, 1.0), vec2<f32>(-1.0, 1.0),
    );
    let c = corners[vid];
    let world_pos = world_base + side * (c.x * half_w) + drop_dir * (c.y * streak_len);

    var out: VsOut;
    out.pos = rain.view_proj * vec4<f32>(world_pos, 1.0);
    out.uv = vec2<f32>(c.x * 0.5 + 0.5, c.y);
    let dist_fade = 1.0 - smoothstep(radius * 0.45, radius, length(rel.xz));
    out.alpha = active * dist_fade * (0.28 + 0.35 * intensity);
    return out;
}

@fragment
fn fs_rain_streak(in: VsOut) -> @location(0) vec4<f32> {
    let across = 1.0 - abs(in.uv.x * 2.0 - 1.0);
    let along = smoothstep(0.0, 0.25, in.uv.y) * smoothstep(1.0, 0.72, in.uv.y);
    let a = across * across * along * in.alpha;
    if a < 0.005 {
        discard;
    }
    return vec4<f32>(vec3<f32>(0.76, 0.84, 0.96), a);
}
