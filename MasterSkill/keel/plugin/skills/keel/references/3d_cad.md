# 3D modeling & CAD (`3d_cad`)

Static snapshot. Live provider status: `keel playbook 3d_cad` or `keel capabilities --domain 3d_cad`.

## Procedure
1. Model by script (build123d/Blender bpy); export STL/STEP/OBJ.
2. `keel check geometry FILE --opt bbox=[x,y,z]` (watertight, volume, bbox) and render a turntable; open it.
3. A valid mesh is not an engineering-safe part: say so.

## Providers
- `recipe/blender-python`: bpy scripts
- `validator/three-d`: import + render check
- `workflow/3d-make-and-render`: create+verify
- `build123d`: parametric CAD (not installed)
- `trimesh`: mesh checks

## Verify with
`keel check geometry`, `keel check three_d`
