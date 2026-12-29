# three.js r188: what changed for this engine and its games

Read with `three-r187-notes.md`. Everything below was met while moving the vault80.com games and demos from r186/r187 to r188 on 27 December 2026.

## Build files

- The WebGPU build is now three files plus one: `three.core.js`, `three.nodes.js` (new, the node system), `three.webgpu.js`, `three.tsl.js`. Both `three.webgpu.js` and `three.tsl.js` import `./three.nodes.js`, so a vendored copy must carry it or every import hangs with no error in the console (the module graph never resolves).

## Renamed or changed APIs we use

- `PostProcessing` is deprecated: use `RenderPipeline` (same constructor and `outputNode`).
- `DenoiseNode`: `denoise(input, depth, normal, camera)` became `denoise(input, { depth, normal, camera })`. The old positional form throws "Screen space needs depth and camera". The blur radius is gone; the filter has a `quality` option (`'fast'` or `'quality'`).
- `SkyMesh` / `SkyNode`: `turbidity` is deprecated. Multiply `mieCoefficient` by turbidity / 2 instead (a page that animated turbidity now keeps its own number and writes the product).
- TSL `directionToColor()` → `packNormalToRGB()`, `colorToDirection()` → `unpackRGBToNormal()` (deprecated with a warning since r187).
- `PCFSoftShadowMap` is gone on the WebGPU renderer: use `PCFShadowMap`.
- `builtinGIContext(ao, gi)` → `builtinIndirectDiffuseContext(vec4(gi, 1))`: one vec4, with the coverage in alpha, and no occlusion argument; `trackTimestamp` → the GPU timer.

- `ssr()` outputs reflected radiance with its coverage in alpha and no BRDF. Do not add it to the image: trace `reprojectedBeauty(beautyPass, prePass)` and give the beauty pass `builtinIndirectSpecularContext(...)`, so the materials shade it. The `environmentNode` option is gone (the material's own environment fills the gaps). Code in the `water` skill.
- `TemporalReprojectNode.setHistory()` → `setHistoryTexture()`.
- `lightProbeGridIrradiance()` is no longer exported: write the lookup with `evaluateGridIrradiance()`. Code in the `indirect-lighting` skill.
- `compileAsync()` keeps the render target, MRT and context with each queued item and restores the renderer before it yields, so the r187 traps (two calls at once, a render target left set) are gone. Read in the source, not measured.

## Lighting changes that alter the look

- Ambient occlusion in standard and physical materials is multi-bounce now and noticeably weaker. Compensate with SSAONode `intensity` or GTAONode `scale`, never with `aoMapIntensity` above 1.
- `AmbientLight` and `HemisphereLight` add specular to standard and physical materials. A hemisphere fill under an environment map may need lowering.
- `iblIrradiance` is gone; environment irradiance goes into `irradiance`, so rough env-lit surfaces shift slightly.

## A regression and its workaround

A material that reads `viewportDepthTexture` / `viewportLinearDepth` or `viewportSharedTexture` now has those nodes' framebuffer copies run during the shadow pass as well. The shadow target has no colour buffer, so the copy throws inside the renderer (first "Cannot read properties of undefined (reading 'type')", then a backend WeakMap error), and because three nulls `scene.background` for the shadow pass and the throw skips the restore, the page goes on with a null background. Workaround used on the ocean page: wrap `renderer.copyFramebufferToTexture` and, when the current render target has no colour textures, create the texture without copying (`renderer._textures.updateTexture(tex)` with `_renderTarget` cleared) and return; the colour pass copies as before.

## Housekeeping

- Canvas 2D contexts that are read back with `getImageData` want `{ willReadFrequently: true }` or Chrome warns on every atlas build.
