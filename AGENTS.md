# TaenggeuPet Agent Workflow & Conventions

## Task Lifecycle

1. **Scope & Confirm First**: Before implementing a new milestone or dispatching Orca workers, propose a bounded task list (goal, file boundaries, verification steps, and optional Orca worker split) and wait for user confirmation.
2. **Single-Task Scope**: Keep each task—and each parallel worker—scoped to one coherent deliverable and disjoint files. Defer unrelated refactors.
3. **Orca Parallel Dispatch**: When a confirmed plan splits cleanly across independent domains (e.g. `src-tauri/` native Rust vs. `src/` frontend/stage vs. `scripts/blender/` assets), assign Orca workers (`orca` CLI / `orchestration`) with explicit owned paths and required checks. The coordinator integrates branches, runs end-to-end verification, and owns the final commit.
4. **Verify & Commit Wrap-Up**: Close every completed task by:
   - Running `npm run typecheck`, `npm run build`, `npm run validate:pack -- skins/presets/official-starter`, and `cargo check --manifest-path src-tauri/Cargo.toml` (plus `agent-browser` visual checks when UI or 2.5D/3D rendering changes).
   - Updating [docs/PLAN.md](docs/PLAN.md) if milestone checkboxes changed.
   - Staging and committing clean repository changes on the active branch with zero stray temp files.

## Domain References (Read on Demand)

- **Roadmap & current status**: Read [docs/PLAN.md](docs/PLAN.md) before scoping or prioritizing work.
- **3D/2.5D character fidelity & proportions**: Read [docs/character-design-3d.md](docs/character-design-3d.md) and [scripts/blender/README.md](scripts/blender/README.md) when modifying silhouettes, expressions, animations, lighting, or `.glb` assets.
- **Native desktop, guards & IPC architecture**: Read [docs/architecture-blueprint.md](docs/architecture-blueprint.md) when touching `src-tauri/` or `src/platform/bridge.ts`.
- **Modular slots & `.taengpack` format**: Read [docs/workshop-spec.md](docs/workshop-spec.md) when adding parts, presets, tint channels, or pack validation rules.

## Hard Constraints

- **Preserve character silhouette**: State animations (`idle`, `typing`, `petting`, `privacy`, `sleep`) must express mood via gaze, eyelids/expressions, tilt, and particles without squashing or deforming the calibrated egg outline.
- **3D model provenance**: All `.glb` assets must be generated via Blender (`scripts/blender/generate_taenggeu.py`) and pass `calibrate_reference.py` / `validate-workshop-pack.mjs`.
