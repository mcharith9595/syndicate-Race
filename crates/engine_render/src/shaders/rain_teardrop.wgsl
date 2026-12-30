struct RainLensParams {
    resolution: vec2<f32>,
    time_s: f32,
    speed_kmh: f32,
    rain_intensity: f32,
    wetness: f32,
    rivulet_density: f32,
    refraction_scale: f32,
};

@group(0) @binding(0) var scene_color: texture_2d<f32>;
@group(0) @binding(1) var scene_sampler: sampler;
@group(0) @binding(2) var<uniform> rain: RainLensParams;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_teardrop(@builtin(vertex_index) vid: u32) -> VsOut {
    var pos = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -3.0),
        vec2<f32>(-1.0,  1.0),
        vec2<f32>( 3.0,  1.0),
    );
    var uv = array<vec2<f32>, 3>(
        vec2<f32>(0.0, 2.0),
        vec2<f32>(0.0, 0.0),
        vec2<f32>(2.0, 0.0),
    );
    var out: VsOut;
    out.pos = vec4<f32>(pos[vid], 0.0, 1.0);
    out.uv = uv[vid];
    return out;
}

fn hash21(p: vec2<f32>) -> f32 {
    var q = fract(p * vec2<f32>(123.34, 456.21));
    q += dot(q, q + 45.32);
    return fract(q.x * q.y);
}

fn static_beads(uv: vec2<f32>, t: f32) -> vec2<f32> {
    let grid = uv * vec2<f32>(28.0, 16.0);
    let id = floor(grid);
    let f = fract(grid) - 0.5;
    let rnd = hash21(id);
    let life = fract(t * 0.25 + rnd * 7.1);
    let pulse = smoothstep(0.0, 0.12, life) * smoothstep(1.0, 0.72, life);
    let offset = vec2<f32>((rnd - 0.5) * 0.45, (fract(rnd * 17.3) - 0.5) * 0.45);
    let p = f - offset;
    let d = length(p);
    let mask = smoothstep(0.18, 0.04, d) * pulse * step(1.0 - rain.rain_intensity * 0.85, rnd);
    return normalize(p + vec2<f32>(0.0001)) * mask;
}

fn rivulet_layer(uv: vec2<f32>, scale: vec2<f32>, t: f32, speed_shear: f32) -> vec3<f32> {
    var st = uv;
    let center = uv - vec2<f32>(0.5, 0.52);
    let radial = normalize(center + vec2<f32>(0.0, -0.001));
    st -= radial * speed_shear * t * 0.28;

    let aspect = vec2<f32>(scale.x, scale.y);
    let gv = st * aspect + vec2<f32>(0.0, t * (0.45 + speed_shear * 0.65));
    let id = floor(gv);
    var f = fract(gv) - 0.5;

    let rnd = hash21(id);
    let wobble = sin(gv.y * 5.2 + rnd * 12.6 + t * 0.8) * 0.16 * (1.0 - speed_shear * 0.5);
    let head_y = fract(t * (0.28 + rnd * 0.35) + rnd * 4.3) - 0.5;
    let drop_pos = vec2<f32>(wobble, head_y);
    let delta = f - drop_pos;

    // Slightly stretched teardrop head
    let d = length(vec2<f32>(delta.x, delta.y * 0.72));
    let active = step(1.0 - rain.rain_intensity * rain.rivulet_density, rnd);
    let head = smoothstep(0.24, 0.05, d) * active;

    // Narrow wet trail clearing glass behind the rivulet
    let trail_x = smoothstep(0.11, 0.02, abs(f.x - wobble));
    let trail_y = smoothstep(head_y - 0.02, head_y + 0.38, f.y) * step(f.y, head_y + 0.42);
    let trail = trail_x * trail_y * active;

    let n_xy = normalize(delta + vec2<f32>(0.0001)) * head * 1.35 + vec2<f32>(f.x - wobble, 0.0) * trail * 0.35;
    return vec3<f32>(n_xy, max(head, trail * 0.65));
}

@fragment
fn fs_teardrop(in: VsOut) -> @location(0) vec4<f32> {
    let uv = in.uv;
    if rain.rain_intensity <= 0.001 && rain.wetness <= 0.001 {
        return vec4<f32>(textureSampleLevel(scene_color, scene_sampler, uv, 0.0).rgb, 1.0);
    }

    let speed_shear = clamp((rain.speed_kmh - 60.0) / 220.0, 0.0, 1.0);
    let beads = static_beads(uv, rain.time_s);
    let riv_a = rivulet_layer(uv, vec2<f32>(11.0, 5.5), rain.time_s, speed_shear);
    let riv_b = rivulet_layer(uv + vec2<f32>(0.37, 0.19), vec2<f32>(19.0, 9.0), rain.time_s * 1.25, speed_shear);

    let normal_xy = beads * 0.45 + riv_a.xy * 0.9 + riv_b.xy * 0.55;
    let clear_mask = clamp(max(riv_a.z, riv_b.z) + length(beads) * 0.5, 0.0, 1.0);
    let refr = normal_xy * rain.refraction_scale * (0.4 + rain.wetness * 0.6);

    let uv_r = clamp(uv + refr * 1.06, vec2<f32>(0.0), vec2<f32>(1.0));
    let uv_g = clamp(uv + refr, vec2<f32>(0.0), vec2<f32>(1.0));
    let uv_b = clamp(uv + refr * 0.94, vec2<f32>(0.0), vec2<f32>(1.0));

    let crisp = vec3<f32>(
        textureSampleLevel(scene_color, scene_sampler, uv_r, 0.0).r,
        textureSampleLevel(scene_color, scene_sampler, uv_g, 0.0).g,
        textureSampleLevel(scene_color, scene_sampler, uv_b, 0.0).b,
    );

    // Subtle mist blur on untouched wet windshield areas
    let inv = 2.0 / max(rain.resolution, vec2<f32>(1.0));
    let blur = (
        textureSampleLevel(scene_color, scene_sampler, clamp(uv + vec2<f32>(inv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb +
        textureSampleLevel(scene_color, scene_sampler, clamp(uv - vec2<f32>(inv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb +
        textureSampleLevel(scene_color, scene_sampler, clamp(uv + vec2<f32>(0.0, inv.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb +
        textureSampleLevel(scene_color, scene_sampler, clamp(uv - vec2<f32>(0.0, inv.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb
    ) * 0.25;

    let fog_amount = rain.wetness * 0.28 * (1.0 - clear_mask);
    var color = mix(crisp, blur, fog_amount);

    let n3 = normalize(vec3<f32>(normal_xy, 0.35));
    let spec = pow(max(0.0, dot(n3, normalize(vec3<f32>(0.35, 0.72, 0.58)))), 22.0) * clear_mask * 0.55;
    color += vec3<f32>(0.88, 0.93, 1.0) * spec;

    return vec4<f32>(color, 1.0);
}
