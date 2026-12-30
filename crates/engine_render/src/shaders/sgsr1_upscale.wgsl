struct SgsrParams {
    viewport_info: vec4<f32>, // xy = inv_render_res, zw = render_res
    edge_threshold: f32,
    edge_sharpness: f32,
};

@group(0) @binding(0) var src_tex: texture_2d<f32>;
@group(0) @binding(1) var src_sampler: sampler;
@group(0) @binding(2) var<uniform> params: SgsrParams;

fn fast_luma(c: vec3<f32>) -> f32 {
    return c.g * 0.5 + (c.r + c.b) * 0.25;
}

@fragment
fn fs_sgsr1(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
    let inv = params.viewport_info.xy;
    let center = textureSampleLevel(src_tex, src_sampler, uv, 0.0).rgb;

    let n = textureSampleLevel(src_tex, src_sampler, uv + vec2<f32>(0.0, -inv.y), 0.0).rgb;
    let s = textureSampleLevel(src_tex, src_sampler, uv + vec2<f32>(0.0,  inv.y), 0.0).rgb;
    let e = textureSampleLevel(src_tex, src_sampler, uv + vec2<f32>( inv.x, 0.0), 0.0).rgb;
    let w = textureSampleLevel(src_tex, src_sampler, uv + vec2<f32>(-inv.x, 0.0), 0.0).rgb;

    let lc = fast_luma(center);
    let ln = fast_luma(n);
    let ls = fast_luma(s);
    let le = fast_luma(e);
    let lw = fast_luma(w);

    let dx = abs(le - lw);
    let dy = abs(ln - ls);
    let edge = max(dx, dy);

    let neighbor_avg = (n + s + e + w) * 0.25;
    let sharpened = center + (center - neighbor_avg) * (params.edge_sharpness * 0.35);

    let min_c = min(center, min(min(n, s), min(e, w)));
    let max_c = max(center, max(max(n, s), max(e, w)));
    let clamped = clamp(sharpened, min_c, max_c);

    let weight = smoothstep(params.edge_threshold, params.edge_threshold * 4.0, edge);
    let out_rgb = mix(center, clamped, weight);
    return vec4<f32>(out_rgb, 1.0);
}
