"""
OFFLINE ONLY Blender Python (bpy) procedural vehicle LOD0-LOD3 generator.
Reads wheelbase/dimensions and outputs compact glTF (.glb) used identically by player and AI.
Run:
    blender --background --python tools/blender_gen/generate_vehicle_lods.py -- --id ferrari_f40 --w 1.97 --h 1.12 --l 4.36
"""
import os
import sys
import bpy
import bmesh


def parse_args():
    args = {"id": "coupe_template", "w": 1.94, "h": 1.24, "l": 4.52, "out": "assets/models"}
    if "--" in sys.argv:
        tokens = sys.argv[sys.argv.index("--") + 1 :]
        it = iter(tokens)
        for key in it:
            if key == "--id": args["id"] = next(it)
            elif key == "--w": args["w"] = float(next(it))
            elif key == "--h": args["h"] = float(next(it))
            elif key == "--l": args["l"] = float(next(it))
            elif key == "--out": args["out"] = next(it)
    return args


def build_body(name: str, w: float, h: float, l: float):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= w
        v.co.y *= l
        v.co.z = (v.co.z + 0.5) * (h * 0.56) + 0.16
    top_faces = [f for f in bm.faces if f.normal.z > 0.8]
    ret = bmesh.ops.extrude_face_region(bm, geom=top_faces)
    for g in ret["geom"]:
        if isinstance(g, bmesh.types.BMVert):
            g.co.z += h * 0.44
            g.co.x *= 0.80
            g.co.y *= 0.48 if g.co.y > 0.0 else 0.72
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.07, segments=2, affect="EDGES", clamp_overlap=True)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    return obj


def emit_lod(base, label: str, ratio: float, offset_x: float):
    dup = base.copy()
    dup.data = base.data.copy()
    dup.name = label
    dup.location.x = offset_x
    bpy.context.collection.objects.link(dup)
    if ratio < 1.0:
        mod = dup.modifiers.new(name="LOD_Dec", type="DECIMATE")
        mod.ratio = ratio
        bpy.context.view_layer.objects.active = dup
        bpy.ops.object.modifier_apply(modifier=mod.name)


def main():
    a = parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    os.makedirs(a["out"], exist_ok=True)
    lod0 = build_body(f"{a['id']}_LOD0", a["w"], a["h"], a["l"])
    emit_lod(lod0, f"{a['id']}_LOD1", 0.50, 3.0)
    emit_lod(lod0, f"{a['id']}_LOD2", 0.24, 6.0)
    emit_lod(lod0, f"{a['id']}_LOD3", 0.10, 9.0)
    out_glb = os.path.join(a["out"], f"{a['id']}_lod.glb")
    bpy.ops.export_scene.gltf(filepath=out_glb, export_format="GLB", export_apply=True)
    print(f"Exported LOD0-LOD3 blueprint to {out_glb}")


if __name__ == "__main__":
    main()
