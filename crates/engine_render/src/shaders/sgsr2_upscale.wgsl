struct Sgsr2UpscaleParams {
    display_size_inv: vec4<f32>,    // xy = display_size, zw = 1 / display_size
    render_size_inv: vec4<f32>,     // xy = render_size, zw = 1 / render_size
    jitter_and_blend: vec4<f32>,    // xy = jitter_uv, z = history_weight, w = motion_scale
    sharpness_and_flags: vec4<f32>, // x = sharpen_amount, y = enable_sharpen (0/1), z = time_s, w = reset_history
};

@group(0) @binding(0) var convert_tex: texture_2d<f32>;
@group(0) @binding(1) var history_tex: texture_2d<f32>;
@group(0) @binding(2) var linear_sampler: sampler;
@group(0) @binding(3) var<uniform> params: Sgsr2UpscaleParams;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_sgsr2_upscale(@builtin(vertex_index) vid: u32) -> VsOut {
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

fn ycocg_to_rgb(ycc: vec3<f32>) -> vec3<f32> {
    let t = ycc.x - ycc.z;
    let r = t + ycc.y;
    let g = ycc.x + ycc.z;
    let b = t - ycc.y;
    return clamp(vec3<f32>(r, g, b), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn lanczos2_weight(x: f32) -> f32 {
    let ax = abs(x);
    if ax < 1e-4 {
        return 1.0;
    }
    if ax >= 2.0 {
        return 0.0;
    }
    let px = 3.14159265 * ax;
    return (sin(px) / px) * (sin(px * 0.5) / (px * 0.5));
}

@fragment
fn fs_sgsr2_upscale(in: VsOut) -> @location(0) vec4<f32> {
    let inv = params.render_size_inv.zw;
    let sample_uv = clamp(in.uv + params.jitter_and_blend.xy, vec2<f32>(0.0), vec2<f32>(1.0));

    let center_pack = textureSampleLevel(convert_tex, linear_sampler, sample_uv, 0.0);
    let clip_factor = center_pack.a;

    // Lightweight 4-tap cross Lanczos reconstruction in YCoCg space
    let f = fract(sample_uv * params.render_size_inv.xy) - 0.5;
    let n = textureSampleLevel(convert_tex, linear_sampler, sample_uv + vec2<f32>(0.0, -inv.y), 0.0).rgb;
    let s = textureSampleLevel(convert_tex, linear_sampler, sample_uv + vec2<f32>(0.0,  inv.y), 0.0).rgb;
    let e = textureSampleLevel(convert_tex, linear_sampler, sample_uv + vec2<f32>( inv.x, 0.0), 0.0).rgb;
    let w = textureSampleLevel(convert_tex, linear_sampler, sample_uv + vec2<f32>(-inv.x, 0.0), 0.0).rgb;

    let wc = lanczos2_weight(length(f));
    let wn = lanczos2_weight(abs(f.y + 1.0));
    let ws = lanczos2_weight(abs(f.y - 1.0));
    let we = lanczos2_weight(abs(f.x - 1.0));
    let ww = lanczos2_weight(abs(f.x + 1.0));
    let w_sum = max(wc + wn + ws + we + ww, 1e-4);
    var current_ycc = (center_pack.rgb * wc + n * wn + s * ws + e * we + w * ww) / w_sum;

    // Neighborhood min/max clamp prevents temporal ghosting around high-speed silhouettes
    let min_ycc = min(center_pack.rgb, min(min(n, s), min(e, w)));
    let max_ycc = max(center_pack.rgb, max(max(n, s), max(e, w)));
    current_ycc = clamp(current_ycc, min_ycc, max_ycc);

    let current_rgb = ycocg_to_rgb(current_ycc);
    let hist_rgb = textureSampleLevel(history_tex, linear_sampler, in.uv, 0.0).rgb;
    let min_rgb = ycocg_to_rgb(min_ycc);
    let max_rgb = ycocg_to_rgb(max_ycc);
    let clamped_hist = clamp(hist_rgb, min_rgb, max_rgb);

    // Disable history blend on first frame or after resize/weather snap
    let reset = params.sharpness_and_flags.w > 0.5;
    let base_alpha = select(params.jitter_and_blend.z * (1.0 - clip_factor * 0.65), 0.0, reset);
    var out_rgb = mix(current_rgb, clamped_hist, clamp(base_alpha, 0.0, 0.90));

    // Optional RCAS-style adaptive sharpening prior to native-res HUD composition
    if params.sharpness_and_flags.y > 0.5 {
        let avg_rgb = ycocg_to_rgb((n + s + e + w) * 0.25);
        let detail = out_rgb - avg_rgb;
        out_rgb = clamp(out_rgb + detail * params.sharpness_and_flags.x, vec3<f32>(0.0), vec3<f32>(1.0));
    }

    return vec4<f32>(out_rgb, 1.0);
}
