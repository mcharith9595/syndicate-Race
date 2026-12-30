struct Sgsr2ConvertParams {
    render_size_inv: vec4<f32>,    // xy = render_size, zw = 1 / render_size
    velocity_scale_pad: vec4<f32>, // xy = cam motion delta uv, z = speed_norm, w = frame_index
    depth_clip_params: vec4<f32>,  // x = clip_threshold, y = luma_weight, z = min_clip, w = max_clip
};

@group(0) @binding(0) var scene_tex: texture_2d<f32>;
@group(0) @binding(1) var scene_sampler: sampler;
@group(0) @binding(2) var<uniform> params: Sgsr2ConvertParams;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_sgsr2_convert(@builtin(vertex_index) vid: u32) -> VsOut {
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

fn rgb_to_ycocg(c: vec3<f32>) -> vec3<f32> {
    let y = dot(c, vec3<f32>(0.25, 0.5, 0.25));
    let co = dot(c, vec3<f32>(0.5, 0.0, -0.5));
    let cg = dot(c, vec3<f32>(-0.25, 0.5, -0.25));
    return vec3<f32>(y, co, cg);
}

@fragment
fn fs_sgsr2_convert(in: VsOut) -> @location(0) vec4<f32> {
    let inv = params.render_size_inv.zw;
    let c = textureSampleLevel(scene_tex, scene_sampler, in.uv, 0.0).rgb;
    let n = textureSampleLevel(scene_tex, scene_sampler, in.uv + vec2<f32>(0.0, -inv.y), 0.0).rgb;
    let s = textureSampleLevel(scene_tex, scene_sampler, in.uv + vec2<f32>(0.0,  inv.y), 0.0).rgb;
    let e = textureSampleLevel(scene_tex, scene_sampler, in.uv + vec2<f32>( inv.x, 0.0), 0.0).rgb;
    let w = textureSampleLevel(scene_tex, scene_sampler, in.uv + vec2<f32>(-inv.x, 0.0), 0.0).rgb;

    let ycc = rgb_to_ycocg(c);
    let yn = rgb_to_ycocg(n).x;
    let ys = rgb_to_ycocg(s).x;
    let ye = rgb_to_ycocg(e).x;
    let yw = rgb_to_ycocg(w).x;

    // Estimate local edge discontinuity as a proxy for depth-clip & disocclusion weight
    let max_diff = max(max(abs(ycc.x - yn), abs(ycc.x - ys)), max(abs(ycc.x - ye), abs(ycc.x - yw)));
    let motion_len = length(params.velocity_scale_pad.xy) + params.velocity_scale_pad.z * 0.08;
    let clip_factor = clamp(
        (max_diff * params.depth_clip_params.y + motion_len) / max(params.depth_clip_params.x, 0.001),
        params.depth_clip_params.z,
        params.depth_clip_params.w,
    );

    return vec4<f32>(ycc, clip_factor);
}
