import * as THREE from 'three';

/** Width and depth in metres of what the sun's shadow map covers (its camera is set to match in arena.ts). */
export const SHADOW_SPAN = 16;
export const SHADOW_NEAR = 1;
export const SHADOW_FAR = 40;

/**
 * Soft shadows. A shadow is sharp where it touches what casts it and blurs with distance, as under a hazy sun.
 * Looks for anything in the way over a small disc first: ground wholly in the light or wholly in shade is done
 * after those five looks. Along an edge it then judges how far up the thing in the way is, and blurs to suit.
 * `shadow.radius` is how many looks that blur takes; 1 keeps the plain narrow edge.
 */
const SOFT = /* glsl */`
  float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
    vec3 at = shadowCoord.xyz / shadowCoord.w;
    // How the surface itself slopes across the shadow map, so that it never shades itself.
    vec3 dx = dFdx( at ), dy = dFdy( at );
    float det = dx.x * dy.y - dx.y * dy.x;
    vec2 slope = abs( det ) > 1e-14 ? vec2( dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z ) / det : vec2( 0.0 );
    slope = clamp( slope, vec2( -0.9 ), vec2( 0.9 ) );
    at.z += shadowBias;
    if ( any( lessThan( at, vec3( 0.0 ) ) ) || any( greaterThan( at, vec3( 1.0 ) ) ) ) return 1.0;
    float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2, lit = 0.0;
    // At a fixed level of detail: otherwise the driver cannot skip the looks that are not needed.
    #define LOOK( off, rise ) textureLod( shadowMap, vec3( at.xy + ( off ), at.z + dot( slope, off ) - ( rise ) ), 0.0 )
    if ( shadowRadius < 1.5 ) {
      for ( int i = 0; i < 5; i ++ ) lit += LOOK( vogelDiskSample( i, 5, phi ) / shadowMapSize, 0.0 );
      return mix( 1.0, lit * 0.2, shadowIntensity );
    }
    const float WIDE = 0.065 / SPAN;
    lit = LOOK( vec2( 0.0 ), 0.0 );
    for ( int i = 0; i < 4; i ++ ) lit += LOOK( vogelDiskSample( i, 4, phi ) * WIDE, 0.0 );
    if ( lit > 4.99 ) return 1.0;
    if ( lit < 0.01 ) return 1.0 - shadowIntensity;
    float low = 0.0, high = 0.0;
    for ( int i = 1; i < 4; i += 2 ) {
      vec2 off = vogelDiskSample( i, 4, phi ) * WIDE;
      low += 1.0 - LOOK( off, 0.22 / DEEP );
      high += 1.0 - LOOK( off, 0.9 / DEEP );
    }
    float blocked = max( 0.4 * ( 5.0 - lit ), max( low, 0.25 ) );
    float height = ( 0.08 * ( blocked - low ) + 0.5 * max( low - high, 0.0 ) + 2.1 * high ) / blocked;
    float blur = clamp( height * 0.034, 0.008, 0.07 ) / SPAN;
    int n = int( shadowRadius );
    lit = 0.0;
    for ( int i = 0; i < n; i ++ ) lit += LOOK( vogelDiskSample( i, n, phi ) * blur, 0.0 );
    return mix( 1.0, lit / float( n ), shadowIntensity );
  }`;

const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
const from = chunk.indexOf('float getShadow( sampler2DShadow'), to = chunk.indexOf('#elif defined( SHADOWMAP_TYPE_VSM )', from);
if (from < 0 || to < 0) throw new Error('three.js shadow shader changed: cannot find getShadow');
THREE.ShaderChunk.shadowmap_pars_fragment = chunk.slice(0, from)
  + SOFT.replaceAll('SPAN', SHADOW_SPAN.toFixed(1)).replaceAll('DEEP', (SHADOW_FAR - SHADOW_NEAR).toFixed(1))
  + '\n\t' + chunk.slice(to);

// Nothing facing away from the sun needs to ask whether the sun reaches it. (Skin lets light round the edge, so not quite edge-on.)
const ASK = '( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]';
if (!THREE.ShaderChunk.lights_fragment_begin.includes(ASK)) throw new Error('three.js light shader changed: cannot find the sun');
THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin
  .replace(ASK, ASK.replace('receiveShadow )', 'receiveShadow && dot( geometryNormal, directLight.direction ) > - 0.4 )'));
