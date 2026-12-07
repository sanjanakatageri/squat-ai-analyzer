# Barbell Squat Biomechanics Analyzer

A consumer-facing AI squat analysis application built against the supplied **Starting Strength Low-Bar Squat Reference Document** (Reference Pages 1–35 / Combined PDF Pages 4–38).

## Quick Start (VS Code)

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (typically `http://localhost:5173`).

## One-Command Live Deployment (Shareable Link)

```bash
npx vercel --prod
```

## Architecture & Key Design Decisions

1. **Decoupled Document-Derived Agent Skill (`src/skills/squat_standards.json`)**:
   - Extracts every rule from the reference document with explicit page and figure citations (`Ref p. 1–35`).
   - Can be inspected and modified live in the UI ("Inspect / Edit Agent Skill") or edited directly in JSON without touching application code.
   - Explicitly classifies criteria into `side_view_assessable: true`, `partial`, or `false` (e.g., 30° toe-out, shoulder-width stance, and lateral knee tracking cannot be measured from a 2D side profile and return `Cannot Assess`).

2. **Client-Side Computer Vision (`src/engine/squatAgent.js`)**:
   - Uses `@mediapipe/tasks-vision` (`pose_landmarker_heavy`) in WebGL/WebAssembly.
   - Zero backend dependencies, zero per-video API cost ($0.00/video), and complete video privacy.
   - Distinguishes **observed anatomical joints** (hip crease, knee/patella, ankle, shoulder, ear) from **estimated anchors** (low-bar position inferior to scapular spine, midfoot balance point) both in data and on the synchronized video overlay.

3. **Uncertainty & Occlusion Handling**:
   - If landmark visibility drops below `0.65` (e.g., 45-lb bumper plates occluding the hip crease at bottom depth), the criterion reports `Cannot Assess` rather than fabricating measurements.
