/**
 * The water surface: crossing wave trains in the normal, a slow swell in the
 * position, and a planar reflection of the world above the sea plane blended
 * in by Fresnel, so the sheet mirrors the sky and the shore at a grazing
 * angle and shows its own teal when you look straight down. Puddles off the
 * sea plane fall back to the body colour and the sky environment. Foam where
 * the mesher flagged a shore face (vertex colour 1).
 */

import * as THREE from 'three/webgpu';
import {
  color,
  cos,
  float,
  mix,
  mx_noise_float,
  normalView,
  normalize,
  smoothstep,
  positionLocal,
  positionViewDirection,
  positionWorld,
  sin,
  time,
  transformNormalToView,
  uniform,
  vec2,
  vec3,
  vertexColor,
} from 'three/tsl';
import { planarReflectionSample } from './planar-reflection.js';

/**
 * @param {{ reflection: import('./planar-reflection.js').PlanarReflection, planeY: number }} opts
 */
export const createWaterMaterial = ({ reflection, planeY }) => {
  const material = new THREE.MeshStandardNodeMaterial({
    transparent: true,
    roughness: 0.12,
    metalness: 0,
    fog: true,
    depthWrite: false,
  });

  const deep = uniform(new THREE.Color(0x1c4a62));
  const shallow = uniform(new THREE.Color(0x3f8aa0));
  /** The mirror is tinted toward the water so a bright overcast sky never turns the sea grey. */
  const mirrorTint = uniform(new THREE.Color(0x7fb4c8));
  const reflectStrength = uniform(1);
  const foam = color(0xd6e3e8);

  const wx = positionWorld.x;
  const wz = positionWorld.z;
  const t = time;

  // Three wave trains: slope is the derivative of each height term.
  const p1 = wx.mul(0.9).add(wz.mul(0.4)).add(t.mul(1.1));
  const p2 = wx.mul(-0.5).add(wz.mul(1.3)).add(t.mul(0.8));
  const p3 = wx.mul(2.1).add(wz.mul(1.7)).add(t.mul(2.0));
  const c1 = cos(p1).mul(0.06);
  const c2 = cos(p2).mul(0.05);
  const c3 = cos(p3).mul(0.025);
  const slopeX = c1.mul(0.9).add(c2.mul(-0.5)).add(c3.mul(2.1));
  const slopeZ = c1.mul(0.4).add(c2.mul(1.3)).add(c3.mul(1.7));
  material.normalNode = transformNormalToView(normalize(vec3(slopeX.negate(), 1, slopeZ.negate())));

  // normalView is the final view-space normal, after normalNode, since r171.
  const facing = normalView.dot(positionViewDirection).max(0);
  const fresnel = float(1).sub(facing).pow(3);
  // Foam only where the mesher flagged a shore face, and patchy inside that:
  // a pixelated noise on a 4 cells per metre grid, drifting slowly, breaks it up.
  const foamCell = vec3(wx.mul(2).floor().div(2), wz.mul(2).floor().div(2), t.mul(0.12));
  const foamPatch = smoothstep(0.42, 0.62, mx_noise_float(foamCell.mul(vec3(1.7, 1.7, 1))).mul(0.5).add(0.5));
  // Open-water foam: slow drifting patches, broken by the same pixel noise as the shore line.
  const openFoam = smoothstep(0.7, 0.8, mx_noise_float(vec3(wx.mul(0.035).add(t.mul(0.02)), wz.mul(0.035).add(t.mul(0.011)), 4.0)).mul(0.5).add(0.5));
  const foamMask = vertexColor().r.max(openFoam).mul(foamPatch);
  const body = mix(deep, shallow, fresnel.mul(0.5));

  // The mirror is exact only on the sea plane; puddles elsewhere keep the body colour.
  const onPlane = float(1).sub(positionWorld.y.sub(planeY).abs().mul(3)).clamp(0, 1);
  const mirror = planarReflectionSample(reflection, vec2(slopeX, slopeZ).mul(0.08));
  const mirrorAmount = fresnel.mul(0.65).add(0.14).clamp(0, 1).mul(onPlane).mul(reflectStrength);
  const surface = mix(body, mirror.color.rgb.mul(mirrorTint), mirrorAmount);

  material.colorNode = mix(surface, foam, foamMask.mul(0.8));
  material.opacityNode = mix(float(0.82), float(0.97), fresnel).max(foamMask.mul(0.95));
  material.roughnessNode = mix(float(0.1), float(0.85), foamMask);

  // A slow swell, a few centimetres, so the sheet is never still.
  const swell = sin(wx.mul(0.7).add(t.mul(1.3))).mul(sin(wz.mul(0.9).add(t))).mul(0.04);
  material.positionNode = positionLocal.add(vec3(0, swell, 0));

  return Object.assign(material, {
    setColors(deepHex, shallowHex, mirrorHex) {
      deep.value.setHex(deepHex);
      shallow.value.setHex(shallowHex);
      if (mirrorHex != null) mirrorTint.value.setHex(mirrorHex);
    },
    /** 0 turns the mirror off (body colour and sky environment only). */
    setReflection(on) {
      reflectStrength.value = on ? 1 : 0;
    },
  });
};
