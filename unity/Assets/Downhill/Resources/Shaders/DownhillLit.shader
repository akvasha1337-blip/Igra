// Vertex-coloured Lambert with the game's own lights, set as shader globals by LightRig:
// hemisphere ambient, a moon, the bar-mounted headlamp (spot), a hand-fill point light,
// and the creature's under-glow. Exponential-squared fog like the web version.
// Deliberately pipeline-agnostic (no URP includes or light loop) so it renders the same in
// URP and the built-in pipeline and does not depend on renderer settings.
Shader "Downhill/Lit"
{
    Properties
    {
        _Color ("Tint", Color) = (1,1,1,1)
        _Emission ("Emission", Color) = (0,0,0,1)
        _Spec ("Wet specular", Range(0,1)) = 0
        [Enum(UnityEngine.Rendering.CullMode)] _Cull ("Cull", Float) = 2
    }
    SubShader
    {
        Tags { "RenderType"="Opaque" "Queue"="Geometry" }
        Pass
        {
            Cull [_Cull]
            ZWrite On
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma target 3.0
            #include "UnityCG.cginc"

            float4 _Color;
            float4 _Emission;
            float _Spec;

            float4 _DH_Sky;        // hemisphere sky colour * intensity
            float4 _DH_GroundCol;  // hemisphere ground colour * intensity
            float4 _DH_MoonDir;    // direction TO the moon (world)
            float4 _DH_MoonCol;
            float4 _DH_LampPos;
            float4 _DH_LampDir;    // unit, where the lamp points
            float4 _DH_LampCol;    // rgb * intensity
            float4 _DH_LampParams; // x = range, y = cos(outer), z = cos(inner), w = decay
            float4 _DH_FillPos;    // w = range
            float4 _DH_FillCol;
            float4 _DH_GlowPos;    // w = range
            float4 _DH_GlowCol;
            float4 _DH_FogCol;     // w = density

            struct appdata { float4 vertex : POSITION; float3 normal : NORMAL; float4 color : COLOR; };
            struct v2f
            {
                float4 pos : SV_POSITION;
                float3 wpos : TEXCOORD0;
                float3 wnrm : TEXCOORD1;
                float4 color : COLOR;
            };

            v2f vert (appdata v)
            {
                v2f o;
                o.pos = UnityObjectToClipPos(v.vertex);
                o.wpos = mul(unity_ObjectToWorld, v.vertex).xyz;
                o.wnrm = UnityObjectToWorldNormal(v.normal);
                o.color = v.color * _Color;
                return o;
            }

            // Three.js physically-correct point/spot falloff: inverse square, windowed by range.
            float Falloff(float d, float range, float decay)
            {
                float att = 1.0 / max(pow(d, decay), 0.01);
                if (range > 0) { float r = saturate(1.0 - pow(d / range, 4)); att *= r * r; }
                return att;
            }

            float4 frag (v2f i, fixed facing : VFACE) : SV_Target
            {
                float3 n = normalize(i.wnrm) * (facing > 0 ? 1 : -1);
                float3 albedo = i.color.rgb;
                float3 V = normalize(_WorldSpaceCameraPos - i.wpos);

                // hemisphere ambient
                float3 light = lerp(_DH_GroundCol.rgb, _DH_Sky.rgb, n.y * 0.5 + 0.5);
                // moon
                light += _DH_MoonCol.rgb * saturate(dot(n, _DH_MoonDir.xyz));

                // headlamp (spot)
                float3 toL = _DH_LampPos.xyz - i.wpos;
                float d = length(toL);
                float3 L = toL / max(d, 1e-4);
                float spot = smoothstep(_DH_LampParams.y, _DH_LampParams.z, dot(-L, _DH_LampDir.xyz));
                float lamp = Falloff(d, _DH_LampParams.x, _DH_LampParams.w) * spot;
                float ndl = saturate(dot(n, L));
                light += _DH_LampCol.rgb * lamp * ndl;
                float3 H = normalize(L + V);
                float3 spec = _DH_LampCol.rgb * lamp * pow(saturate(dot(n, H)), 60) * _Spec * 0.6;

                // hand fill
                toL = _DH_FillPos.xyz - i.wpos; d = length(toL); L = toL / max(d, 1e-4);
                light += _DH_FillCol.rgb * Falloff(d, _DH_FillPos.w, 1.5) * saturate(dot(n, L));

                // creature under-glow
                toL = _DH_GlowPos.xyz - i.wpos; d = length(toL); L = toL / max(d, 1e-4);
                light += _DH_GlowCol.rgb * Falloff(d, _DH_GlowPos.w, 1.4) * saturate(dot(n, L));

                float3 c = albedo * light + spec + _Emission.rgb;

                // FogExp2
                float fd = distance(_WorldSpaceCameraPos, i.wpos) * _DH_FogCol.w;
                float fog = 1.0 - saturate(exp(-fd * fd));
                c = lerp(c, _DH_FogCol.rgb, fog);
                return float4(c, 1);
            }
            ENDCG
        }
    }
}
