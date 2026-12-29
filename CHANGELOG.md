# Changelog

All notable changes to this catalog are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). The current version lives in `version.json`.

## [Unreleased]

### Added

- `ngin`, in a new `engine` category: a complete code-first Three.js 0.187 WebGPU game
  engine shipped as source (the former NGIN sandbox engine from vault80.com). Engine
  loop, Jolt 1.1.0 CharacterVirtual player with swimming, first and third person cameras,
  R6 figure, cars, bus, truck and towing Kenworth, boats and buoyancy volumes, look-at
  interaction with carry and inventory, 16-texel procedural block textures and a material
  library, environment presets with SunLight cascades, day and night, rain, snow,
  particles, SSAO, GLB placement with colliders. Examples: a starter, the full sandbox
  and an infinite chunk-streamed voxel world (worker meshing with baked
  AO, colliders on an inner ring, `removeStatic` for unloading). The module handbook is
  in `references/`. Added `physics.removeStatic(id)` and a camera-wrapping cloud field to
  the engine for unbounded worlds.

- `greenhouse`: a geometry skill for pressurised agricultural domes and tiered
  hydroponic grow rows. Two registered models (`greenhouse-dome`, `grow-row`), a
  concentric-bay `layoutRows` helper, a whole-scene `createGreenhouse` helper, and a
  `greenhouseMaterials` wrapper for transmission glazing and double-sided leaves. The
  dome includes the ribbed envelope, tension ring, airlock, catwalk, drained floor and
  nutrient core; the row includes trays, substrate, crops, LED bars, drip manifold and
  tank. Distribution pipework is deliberately left to the `pipes` kit through the feed
  points the layout returns. Includes `references/space-greenhouse-systems.md` on the
  precedents and measurements.

## [0.0.5] - 2026-10-31

### Added

- A `lighting` category with two skills. `lighting` is the general light skill: the three
  layers (illumination, emission, fixtures), base and local light rules with cutoffs, the r187
  `ClusteredLighting` setup and its limits (what is clustered, the silent fallbacks, capacity),
  placement rules of thumb. `indirect-lighting` covers the r187 `LightProbeGrid` (sizing,
  spacing, bake options, ranged bakes, priority) and `LightMapper` with `unwrapUVs` (uv1 atlas,
  samples, what the map stores, counting nothing twice). Neither has been run; the values are
  the r187 examples' settings and are marked as such.
- `engineered-environments`: a Drawing at scale section with the r187 `MeshletDrawingPipeline`
  as a one-line option: what it does, what qualifies and what falls back, LOD chains and far
  materials, static shadows, when it pays, how to check.
- `water`: a Reflections section comparing environment-only, screen-space reflections and the
  planar mirror, with the r187 `ssr()` recipe (MRT scene pass, `reflectNonMetals: true` for
  water, roughness as blur, the stochastic and denoised path, limits).

### Changed

- `megacity` and `station-maglev` point to `lighting` for clustered fixtures and to
  `indirect-lighting` for the bounce; `megacity` lists the meshlet pipeline under Performance.
- `ocean-water`: When to use names screen-space reflections as the alternative to the mirror for
  low, short-range views.
- `snow-weather`, `ocean-water`, `card-grass`: the warm-up advice is rewritten for r187. One plain
  `compileAsync(scene, camera)` with no render target set covers the scene pass and the HalfFloat mirrors
  (builds and pipelines are keyed by attachment state); shadow and reflector passes still need one real
  render behind the loader. Two measured traps are recorded: `compileAsync` is not re-entrant, and a compile
  with a render target set leaves that target on the renderer between items. The two mirror scripts set
  `texture.colorSpace = LinearSRGBColorSpace` on their targets so the pipeline keys match the compile.

## [0.0.4] - 2026-10-31

### Changed

- Target moved to Three.js 0.187.0 (r187). Every `three/tsl`, `three/webgpu` and
  `three/addons` import in the shipped scripts and in the SKILL.md snippets resolves against
  0.187.0; none of the r187 migration items (custom light registration, PMREM on cube render
  targets, struct storage buffers as arrays, `pixelationPass` size, iridescence thickness
  range) is used by any skill. The PMREM `fromScene` call in `photo-sky` is unchanged.
- `ocean-water`: the nested-pass pitfall now says that r187 shares node builds across call
  depths (three.js #35014), so the first-sight stall it describes is mostly gone; the
  top-level mirror pass stays as the layout the kit is built around.

## [0.0.3] - 2026-10-30

### Added

- One-line install for every skills-aware agent (Cursor, Codex, Copilot, Claude Code and
  others) at the top of the README Quick Start:
  `npx skills@latest add wolffe/three.js-skills`, with the skills.sh listing.

### Fixed

- `character-input` and `pipes` were missing from `npx skills add` installs and from the
  skills.sh listing: their `description` contained an unquoted `: `, which is not valid
  YAML. The values are now quoted, so all 26 skills install.

## [0.0.2] - 2026-10-28

### Added

- `pipes` ships `scripts/procedural-models.js`, the library `pipe-rack.js` registers with,
  so the kit runs as shipped.
- `threejs-director`, a router skill that reads a request, picks the specialist skills
  and fixes their order.
- Claude Code plugin manifest and self-hosted marketplace in `.claude-plugin/`, so the
  catalog installs with `/plugin marketplace add wolffe/three.js-skills`.
- Quick Start, Usage Patterns, Workflow Pipelines, Project Structure and Documentation
  sections in the README.
- `SKILLS_GUIDE.md` with the catalog tree and decision trees; `CONTRIBUTING.md`.
- `scripts/sync-skills.mjs`, which mirrors `skills/` into the folders Claude Code, Cursor
  and Codex read when the repo is opened directly; the mirrors are generated and
  ignored by git. A Claude Code hook and a pre-commit hook run it on every change.
- `scripts/validate-skills.mjs` and a GitHub Actions workflow that runs it on push.

### Changed

- Skills are grouped into category folders, `skills/<category>/<name>/` (`orchestration`,
  `materials`, `geometry`, `environments`, `character`, `outdoor`, `physics`); shipped
  source files moved into each skill's `scripts/` folder and `make-atlas.md` into
  `card-grass/references/`, so the layout matches the contributing rules of
  awesome-gamedev-agent-skills. The copy commands and the mirrors drop the category
  level, so an installed skill's folder name is unchanged.
- `megacity` and `station-maglev` trimmed under 500 lines; formatting only, no
  measurement or rule changed.
- `convert-sky.mjs` answers `--help`.
- `scripts/validate-skills.mjs` also enforces the upstream rules: the 500-line limit, the
  allowed skill-folder entries, front matter limited to `name` and `description` with
  their length and character limits, resolving `scripts/`, `references/` and `assets/`
  paths and markdown links, and the skill lists in the plugin manifests.
- `.claude-plugin/plugin.json` and `marketplace.json` list every skill folder explicitly.

## [0.0.1] - 2026-10-26

### Added

- Initial catalog of 25 skills in `skills/`, merged from three separate collections:
  materials, geometry and environments; the character kit; and the outdoor kits
  (sky and weather, ground cover, water, terrain shading, physics).
- Merged root `README.md` with one table per category.
- Social preview image in `_assets/`.

## 2026-12-26

- Removed the `pipes` skill at the owner's word; its kernel `procedural-models.js` now ships inside `greenhouse/scripts` and the pipework guidance points at `procedural-geometry`
- Skills target three r188 (27 Dec 2026); `references/three-r188-notes.md` in the ngin skill lists the API changes met on the way and a shadow-pass regression with its workaround; the lighting skill has an r188 section

## 2026-12-29

- Every import and addon option in the skills checked against the three 0.188.0 package
- `water`: screen-space reflections rewritten for r188, where the materials shade them
- `indirect-lighting`: light map and live preview code rewritten for r188
- `ngin`: mined blocks in the voxel world no longer stay visible or come back
- `greenhouse`: pipework example no longer uses the removed `pipes` skill
- Warm-up notes updated: r188 fixed the two `compileAsync` traps
