---
name: water
description: Create realistic procedural water and wet surfaces with Three.js TSL on WebGPU. Use for lakes, rivers, reservoirs, canals, puddles, drainage, fountains and wet materials.
---

# Water

Target: Three.js 0.188.0, `three/webgpu` and TSL node materials from `three/tsl`; WebGPU only, no WebGL fallback, no GLSL strings.

## Water response

Think in terms of:

- reflection
- transmission/refraction
- Fresnel
- depth-dependent absorption
- roughness
- normal waves
- surface displacement
- ripples
- foam
- shoreline effects
- flow direction
- interaction with objects

Do not make all water bright blue.

## Scale-specific variants

Distinguish:

- large reservoir/lake water
- canal/river water
- shallow drainage
- puddles
- fountains
- wet concrete
- wet metal

Each has different wave scale, roughness, depth and reflection behaviour.

## Surface

Use layered wave scales:

- large gentle waves for silhouette and broad reflection
- medium waves for visible surface structure
- small normal-scale ripples for highlights

Do not use high-frequency displacement everywhere.

## Depth

Water should generally become visually deeper with depth. Use attenuation and colour response rather than a flat colour overlay.

## Foam

Place foam where physically plausible:

- shorelines
- obstacles
- strong flow
- turbulence
- waterfalls

Do not distribute foam uniformly.

## Wet surfaces

Wet concrete, rails and metal are not the same thing as standing water. For wet surfaces, primarily alter roughness/specular response and add subtle darkening/reflection rather than turning the entire surface transparent.

## Reflections

Three ways, cheapest first. Pick by what has to appear in the water.

| Need | Use |
| --- | --- |
| the sky and a general sense of surroundings | `scene.environment` only: the PMREM from `photo-sky`; nothing on screen reflects |
| the quay, the boats, the bridge above: what is on screen, seen from a low camera | screen-space reflections (below) |
| a horizon view, the sky dome and a distant coast, exact reflections of hidden geometry | the planar mirror in `ocean-water` (one extra scene render per frame) |

Since r188 screen-space reflections are light for the materials, not a layer added on top. A
pre-pass gives depth, normals and roughness, `ssr` traces last frame's image, and the beauty pass
receives the result through its context, so the water shades it with its own Fresnel. Water is a
dielectric, so `reflectNonMetals: true` is required; without it the pass skips every non-metal
surface and the water stays matte. Ripples reach the reflection only through the normal
attachment, so the water material must write its perturbed normal into `normalNode`.

```js
import * as THREE from 'three/webgpu';
import { pass, mrt, normalView, metalness, roughness, velocity, velocityViewZ, screenUV, sample, vec2, vec3, packNormalToOctahedral, unpackOctahedralToNormal, builtinIndirectSpecularContext } from 'three/tsl';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { reprojectedBeauty } from 'three/addons/tsl/display/ReprojectedBeautyNode.js';

const pipeline = new THREE.RenderPipeline(renderer);
const prePass = pass(scene, camera);
prePass.transparent = false;
prePass.setMRT(mrt({ output: packNormalToOctahedral(normalView), metalrough: vec2(metalness, roughness), velocity: vec3(velocity, velocityViewZ) }));
const normalTexture = prePass.getTexture('output');
normalTexture.format = THREE.RGFormat;
normalTexture.minFilter = normalTexture.magFilter = THREE.NearestFilter; // packed normals cannot be filtered
prePass.getTexture('velocity').format = THREE.RGBAFormat;
const packed = prePass.getTextureNode(), depth = prePass.getTextureNode('depth'), mr = prePass.getTextureNode('metalrough');
const normal = sample((uv) => unpackOctahedralToNormal(packed.sample(uv).rg));

const beautyPass = pass(scene, camera);
const reflections = ssr(reprojectedBeauty(beautyPass, prePass), depth, normal, { camera, metalnessNode: mr.r, reflectNonMetals: true });
reflections.maxDistance.value = 1;    // view units a ray may travel; raise for a wide river
reflections.thickness.value = 0.1;    // depth tolerance of a hit
reflections.quality.value = 0.5;      // ray-march steps, 0..1; 0.5 is enough for most scenes
beautyPass.contextNode = builtinIndirectSpecularContext(reflections.getBlurredTextureNode(roughness).sample(screenUV));
pipeline.outputNode = beautyPass;
// each frame: pipeline.render() instead of renderer.render(scene, camera)
```

- **Opaque water only.** Materials with `transparent: true` ignore the context: this is for an opaque
  sheet, and the pre-pass leaves transparent ones out.
- **Roughness is the blur.** Each material reads the reflection blurred by its own roughness
  (`blurQuality` 1 to 3).
  Still water at 0.05 to 0.15 reads as a mirror; wind-ruffled water at 0.3 and above becomes a
  smear, and the mirror in `ocean-water` is cheaper per visible pixel there.
- **Rough water, better.** `stochastic: true` traces GGX rays instead of one mirror ray and needs
  a denoiser: chain `temporalReproject(..., { mode: 'specular',
  accumulate: false })` then `recurrentDenoise(..., { mode: 'specular', accumulate: true })` from
  `three/addons/tsl/display/`, feeding the denoised result back with `setHistoryTexture`. This is
  the `webgpu_postprocessing_ssr_stochastic` example (r188); it costs several passes and is for a hero shot, not a default.
- **Limits.** Nothing off screen reflects: the sky beyond the frame, the camera's own side of a
  bridge, the coast behind the viewer. Where a ray finds nothing the material's own
  environment fills in, so set `scene.environment`. `screenEdgeFade` (0.2) works only with
  `stochastic: true`.
- **Material.** Use a `MeshStandardNodeMaterial` or `MeshPhysicalNodeMaterial` for SSR water so
  `metalness` and `roughness` reach the attachment; an unlit sheet gives the pass nothing to work
  with. The code above was run on r188 with a plain box over a flat sheet; tune the values per scene.
