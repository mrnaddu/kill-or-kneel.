import type * as THREE from 'three';

/**
 * Subsurface scattering. Light goes into skin, wanders about and comes out a little way off, red light furthest.
 * So the edge of shade on a cheek is soft and warm rather than a hard grey line, pores show less in red than in
 * blue, and thin parts with the sun behind them glow. With `ears`, the mesh says how thin it is in `thin`.
 */
export function scatter<T extends THREE.MeshStandardMaterial>(m: T, ears = false): T {
  const before = m.onBeforeCompile, key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => `skin${ears ? '-ears' : ''}|${key}`;
  m.onBeforeCompile = (s, r) => {
    before.call(m, s, r);
    if (ears) {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float thin; varying float vThin;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvThin = thin;');
    }
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${ears ? 'varying float vThin;' : ''}`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
        void RE_Direct_Skin(const in IncidentLight light, const in vec3 at, const in vec3 n, const in vec3 view, const in vec3 coatN, const in PhysicalMaterial material, inout ReflectedLight lit) {
          vec3 rest = lit.directDiffuse;
          RE_Direct_Physical(light, at, n, view, coatN, material, lit);
          vec3 smoothN = normalize(vNormal);
          if (dot(smoothN, n) < 0.0) smoothN = -smoothN;
          vec3 wrap = vec3(0.24, 0.12, 0.08);
          vec3 facing = mix(vec3(dot(n, light.direction)), vec3(dot(smoothN, light.direction)), vec3(0.75, 0.35, 0.1));
          vec3 soaked = saturate((facing + wrap) / (1.0 + wrap));
          soaked *= 1.0 - wrap * 1.4 + wrap * 1.4 * soaked; // falls away gently towards the dark
          lit.directDiffuse = rest + soaked * light.color * BRDF_Lambert(material.diffuseContribution) * 0.97;
        }
        #undef RE_Direct
        #define RE_Direct RE_Direct_Skin`);
    if (!ears) return;
    s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
      if (vThin > 0.01) {
        vec3 sunward = directionalLights[0].direction;
        float through = saturate(-dot(normalize(vNormal), sunward) * faceDirection + 0.25) * (0.35 + 0.65 * pow(saturate(-dot(normalize(vViewPosition), sunward)), 3.0));
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
          // The ear shades its own back: ask about a spot a few centimetres nearer the sun instead.
          vec4 past = vDirectionalShadowCoord[0];
          past.z -= 0.0018;
          if (receiveShadow) through *= getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, 1.0, 0.0, 1.0, past);
        #endif
        reflectedLight.directDiffuse += through * vThin * directionalLights[0].color * material.diffuseContribution * vec3(0.95, 0.2, 0.09);
      }
      #endif`);
  };
  return m;
}
