# Animation & interactive media (`animation`)

Static snapshot. Live provider status: `keel playbook animation` or `keel capabilities --domain animation`.

## Procedure
1. Programmatic animation (CSS/SVG/canvas/WebGL) for text, data and diagrams; generative video only for photoreal needs (external).
2. Capture frames at t=0, mid, end and compare; check console errors and fps.

## Providers
- `skill/algorithmic-art`: generative visuals
- `cli/playwright-cli`: frame capture
- `blender`: 3D animation
- `ffmpeg`: frame assembly

## Verify with
`keel check web`, `keel check video`
