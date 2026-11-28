// lilith-glow.hlsl: Windows Terminal pixel shader for the lilith profile.
// Neon bloom on bright colours, a soft vignette and faint CRT scanlines.
// Used via "experimental.pixelShaderPath" in the lilith profile fragment. Tweak the knobs below; save; the terminal reloads it.

Texture2D shaderTexture;
SamplerState samplerState;

cbuffer PixelShaderSettings {
    float  Time;
    float  Scale;
    float2 Resolution;
    float4 Background;
};

// ---- knobs
#define BLOOM_STRENGTH  0.55   // how much the bright pinks glow
#define BLOOM_RADIUS    3.0    // glow spread, in pixels (times the DPI scale)
#define BLOOM_THRESHOLD 0.35   // only colours brighter than this glow
#define VIGNETTE        0.28   // corner darkening (0 = off)
#define SCANLINES       0.045  // scanline depth (0 = off)
#define TINT            float3(1.0, 0.35, 0.55) // glow leans rose

float lum(float3 c) { return dot(c, float3(0.299, 0.587, 0.114)); }

float3 bright(float2 uv) {
    float4 s = shaderTexture.Sample(samplerState, uv);
    float l = lum(s.rgb);
    return s.rgb * saturate((l - BLOOM_THRESHOLD) / (1.0 - BLOOM_THRESHOLD));
}

float4 main(float4 pos : SV_POSITION, float2 tex : TEXCOORD) : SV_TARGET
{
    float4 color = shaderTexture.Sample(samplerState, tex);
    float2 px = (BLOOM_RADIUS * max(Scale, 1.0)) / Resolution;

    // two rings of 8 taps: a cheap, soft bloom
    float3 glow = 0;
    [unroll] for (int i = 0; i < 8; i++) {
        float a = i * 0.785398;
        float2 d = float2(cos(a), sin(a));
        glow += bright(tex + d * px) * 0.6;
        glow += bright(tex + d * px * 2.2) * 0.4;
    }
    glow /= 8.0;
    glow *= lerp(float3(1, 1, 1), TINT, 0.35) * BLOOM_STRENGTH;

    float3 rgb = color.rgb + glow;
    float a = max(color.a, saturate(lum(glow) * 1.5));

    // vignette
    float2 c = tex - 0.5;
    float v = 1.0 - VIGNETTE * smoothstep(0.25, 0.75, dot(c, c) * 2.0);
    rgb *= v;

    // scanlines, one dark line every 3 device pixels
    rgb *= 1.0 - SCANLINES * (0.5 + 0.5 * sin(pos.y * 2.0944));

    return float4(rgb, a);
}
