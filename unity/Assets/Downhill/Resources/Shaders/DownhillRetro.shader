// Gritty retro look, applied when the low-resolution scene texture is drawn to the screen:
// fisheye barrel distortion, hard pixels, posterised colour with ordered (Bayer) dithering,
// colour drained by tension, blood wash, the "torn in half" split and a vignette.
Shader "Downhill/Retro"
{
    Properties
    {
        _MainTex ("Scene", 2D) = "black" {}
    }
    SubShader
    {
        Tags { "Queue"="Overlay" "RenderType"="Overlay" }
        Pass
        {
            ZTest Always ZWrite Off Cull Off Blend Off
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.0
            #include "UnityCG.cginc"

            sampler2D _MainTex;
            float4 _Res;        // xy = internal resolution
            float _Levels;
            float _Tension;
            float _TimeS;
            float _Fisheye;
            float _RetroOn;
            float _Blood;
            float _Split;
            float _Aspect;
            float _OutLinear;   // 1 when the project is in Linear colour space (hardware re-encodes)

            struct appdata { float4 vertex : POSITION; float2 uv : TEXCOORD0; };
            struct v2f { float4 pos : SV_POSITION; float2 uv : TEXCOORD0; };

            v2f vert (appdata v)
            {
                v2f o;
                o.pos = UnityObjectToClipPos(v.vertex);
                o.uv = v.uv;
                return o;
            }

            float Bayer(float2 p)
            {
                int x = (int)fmod(p.x, 4.0);
                int y = (int)fmod(p.y, 4.0);
                const float m[16] = { 0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5 };
                return m[x + y * 4] / 16.0 - 0.5;
            }

            float4 frag (v2f i) : SV_Target
            {
                float2 vUv = i.uv;
                float2 uv = vUv;
                // fisheye: barrel distortion of a wide render (centre magnified, edges squeezed in)
                float2 d0 = (uv - 0.5) * float2(_Aspect, 1.0);
                float r2 = dot(d0, d0);
                float rmax2 = 0.25 * (_Aspect * _Aspect + 1.0);
                d0 *= (1.0 + _Fisheye * r2) / (1.0 + _Fisheye * rmax2);
                uv = d0 / float2(_Aspect, 1.0) + 0.5;
                // torn in half (kill animation)
                if (_Split > 0.0)
                {
                    float gap = abs(vUv.x - 0.5 + sin(vUv.y * 30.0) * 0.01);
                    if (gap < _Split * 0.08)
                    {
                        float3 g = float3(0.05, 0.0, 0.0);
                        return float4(_OutLinear > 0.5 ? pow(g, 2.2) : g, 1);
                    }
                    uv.y += (vUv.x < 0.5 ? 1.0 : -1.0) * _Split * 0.12;
                    uv.x += (vUv.x < 0.5 ? -1.0 : 1.0) * _Split * 0.04;
                }
                // creature close: the image wobbles
                uv.x += sin(uv.y * 40.0 + _TimeS * 6.0) * 0.0015 * _Tension;
                float3 c = tex2D(_MainTex, uv).rgb;
                c = pow(max(c, 0.0), 1.0 / 2.2); // linear -> display
                c = pow(c, 1.15);                // crush shadows a little
                float l = dot(c, float3(0.299, 0.587, 0.114));
                c = lerp(float3(l, l, l), c, 0.85 - _Tension * 0.35); // drain colour as it gets close
                c.r += _Tension * 0.06 * l;
                c = lerp(c, float3(l * 0.9, 0.0, 0.0) + float3(0.18, 0.0, 0.0), _Blood);
                if (_RetroOn > 0.5)
                {
                    float2 px = floor(vUv * _Res.xy);
                    c += Bayer(px) / _Levels;
                    c = floor(c * _Levels + 0.5) / _Levels;
                }
                float2 d = vUv - 0.5;
                c *= 1.0 - dot(d, d) * (1.3 + _Tension * 1.4);
                c = saturate(c);
                if (_OutLinear > 0.5) c = pow(c, 2.2); // the sRGB back buffer encodes it again
                return float4(c, 1);
            }
            ENDCG
        }
    }
}
