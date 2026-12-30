struct GradeParams {
    exposure_ev: f32,
    contrast: f32,
    saturation: f32,
    vignette: f32,
    lift: vec4<f32>,
    gamma: vec4<f32>,
    gain: vec4<f32>,
    operator_and_pad: vec4<u32>, // x: 0 = AgX, 1 = ACES Fitted
};

@group(0) @binding(0) var hdr_tex: texture_2d<f32>;
@group(0) @binding(1) var hdr_sampler: sampler;
@group(0) @binding(2) var<uniform> params: GradeParams;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_fullscreen(@builtin(vertex_index) vid: u32) -> VsOut {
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

fn agx_default_contrast_approx(x: vec3<f32>) -> vec3<f32> {
    let x2 = x * x;
    let x4 = x2 * x2;
    return 15.5 * x4 * x2
         - 40.14 * x4 * x
         + 31.96 * x4
         - 6.868 * x2 * x
         + 0.4298 * x2
         + 0.1191 * x
         - 0.00232;
}

fn tonemap_agx(color_in: vec3<f32>) -> vec3<f32> {
    let agx_mat = mat3x3<f32>(
        vec3<f32>(0.84247906, 0.04232824, 0.04237565),
        vec3<f32>(0.07843360, 0.87846864, 0.07843360),
        vec3<f32>(0.07922375, 0.07916613, 0.87914297),
    );
    let agx_inv = mat3x3<f32>(
        vec3<f32>( 1.19687900, -0.05289685, -0.05297163),
        vec3<f32>(-0.09802088,  1.15190313, -0.09804345),
        vec3<f32>(-0.09902974, -0.09896118,  1.15107368),
    );

    let min_ev = -12.47393;
    let max_ev = 4.026069;

    var c = max(agx_mat * max(color_in, vec3<f32>(0.0)), vec3<f32>(1e-6));
    c = clamp(log2(c), vec3<f32>(min_ev), vec3<f32>(max_ev));
    c = (c - min_ev) / (max_ev - min_ev);
    c = agx_default_contrast_approx(c);

    // Subtle AgX punch look
    let luma = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
    c = pow(max(c, vec3<f32>(0.0)), vec3<f32>(1.08));
    c = luma + 1.12 * (c - luma);
    return clamp(agx_inv * c, vec3<f32>(0.0), vec3<f32>(1.0));
}

fn tonemap_aces_fitted(x: vec3<f32>) -> vec3<f32> {
    let a = 2.51;
    let b = 0.03;
    let c = 2.43;
    let d = 0.59;
    let e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn apply_color_grade(rgb_in: vec3<f32>) -> vec3<f32> {
    var c = max(rgb_in + params.lift.rgb, vec3<f32>(0.0));
    c = c * params.gain.rgb;
    c = pow(max(c, vec3<f32>(0.0)), 1.0 / max(params.gamma.rgb, vec3<f32>(0.2)));
    c = (c - 0.5) * params.contrast + 0.5;
    let luma = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
    c = mix(vec3<f32>(luma), c, params.saturation);
    return clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_tonemap(in: VsOut) -> @location(0) vec4<f32> {
    let hdr = textureSampleLevel(hdr_tex, hdr_sampler, in.uv, 0.0).rgb;
    let exposed = hdr * exp2(params.exposure_ev);

    var mapped: vec3<f32>;
    if params.operator_and_pad.x == 1u {
        mapped = tonemap_aces_fitted(exposed);
    } else {
        mapped = tonemap_agx(exposed);
    }

    var graded = apply_color_grade(mapped);
    let centered = in.uv - vec2<f32>(0.5, 0.5);
    let vig = 1.0 - smoothstep(0.32, 0.85, length(centered)) * params.vignette;
    graded *= vig;

    return vec4<f32>(graded, 1.0);
}
