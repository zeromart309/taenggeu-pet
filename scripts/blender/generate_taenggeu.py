"""Generate workshop assets and studio PNGs with Blender 5.2.

Run: blender -b -t 8 -P scripts/blender/generate_taenggeu.py
Pass -- --models-only to skip rendering.
Blender uses -Y forward. glTF exports +Z forward, +Y up.
"""

import json
from math import atan2, cos, pi, sin, sqrt
from pathlib import Path
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory

import bpy
import bmesh
from mathutils import Vector
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from calibrate_reference import (CALIBRATION, GIANT_MERCH_BODY, REGULAR_BODY, REGULAR_LANDMARKS,
                                 model_point, regular_point)


ROOT = Path(__file__).resolve().parents[2]
MODELS = ROOT / "assets/models"
RENDERS = ROOT / "assets/concept/renders"
GIANT_BOTTOM = 0.078
GIANT_HEIGHT = 1.0655
REGULAR_BOTTOM = (381-352)/328
REGULAR_HEIGHT = 381/328
DEPTH = 0.81
RINGS = 22
SIDES = 48
HEAD = (0.0, 0.0, REGULAR_HEIGHT)
BRIDGE = (0.0, -0.374, 1.016)
TRIANGLE_LIMITS = {
    "taenggeu-fresh": 20000, "taenggeu-giant-30cm": 20000,
    "taenggeu-baked-egg": 32000, "taenggeu-baked-naked": 20000,
    "yellow-jagged-shell": 8000, "polka-dot-cap": 8000, "round-sunglasses": 6000,
}
PALETTE = {
    "fresh": ("FEFCF8", "FBE7AA", "130F0E"),
    "baked": ("DDA36D", "B06424", "522A17"),
}


def rgb(hex_color):
    values = [int(hex_color[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
                 for v in values)


def image(name, pixels, color_space="sRGB"):
    h, w, _ = pixels.shape
    img = bpy.data.images.new(name, width=w, height=h, alpha=True)
    img.colorspace_settings.name = color_space
    img.pixels.foreach_set(np.ascontiguousarray(pixels, dtype=np.float32).ravel())
    img.pack()
    return img


def normal_tile():
    rng = np.random.default_rng(2708)
    height = rng.normal(size=(256, 256))
    height = (height + np.roll(height, 1, 0) + np.roll(height, 1, 1)) / 3
    x = (np.roll(height, 1, 1) - np.roll(height, -1, 1)) * 0.18
    y = (np.roll(height, 1, 0) - np.roll(height, -1, 0)) * 0.18
    length = np.sqrt(1 + x*x + y*y)
    return image("Fine plush pile normal", np.stack(
        (0.5 + x/length/2, 0.5 + y/length/2, 0.5 + 0.5/length, np.ones_like(x)), -1),
        "Non-Color")


def material(name, hex_color, roughness, normal=None, color_map=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader.inputs["Base Color"].default_value = (*rgb(hex_color), 1)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Specular IOR Level"].default_value = 0.27
    if color_map:
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = color_map
        links.new(tex.outputs["Color"], shader.inputs["Base Color"])
    if normal:
        shader.inputs["Sheen Weight"].default_value = 0.19
        shader.inputs["Sheen Roughness"].default_value = 0.8
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = normal
        uv = nodes.new("ShaderNodeUVMap")
        uv.uv_map = "PileUV"
        links.new(uv.outputs["UV"], tex.inputs["Vector"])
        mapping = nodes.new("ShaderNodeNormalMap")
        mapping.uv_map = "PileUV"
        mapping.inputs["Strength"].default_value = 0.63
        links.new(tex.outputs["Color"], mapping.inputs["Color"])
        links.new(mapping.outputs["Normal"], shader.inputs["Normal"])
    return mat


def empty(name, parent=None, location=(0, 0, 0)):
    ob = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(ob)
    ob.parent = parent
    ob.location = location
    return ob


def mesh(name, vertices, faces, mat, parent, uv_rows=None):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    ob = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(ob)
    ob.parent = parent
    data.materials.append(mat)
    for face in data.polygons:
        face.use_smooth = True
    if uv_rows:
        for key, times in (("SurfaceUV", 1), ("PileUV", 5)):
            layer = data.uv_layers.new(name=key)
            for i, uv in enumerate(uv_rows):
                layer.data[i].uv = (uv[0] * times, uv[1] * times)
        data.uv_layers.active_index = 0
    return ob


def ring_mesh(name, rows, mat, parent, reverse=False):
    width = len(rows[0])
    height = len(rows)
    faces, uvs = [], []
    for r in range(height - 1):
        for c in range(width):
            d = (c + 1) % width
            face = (r*width+c, r*width+d, (r+1)*width+d, (r+1)*width+c)
            uv = ((c/width, r/(height-1)), ((c+1)/width, r/(height-1)),
                  ((c+1)/width, (r+1)/(height-1)), (c/width, (r+1)/(height-1)))
            faces.append(face[::-1] if reverse else face)
            uvs.extend(uv[::-1] if reverse else uv)
    return mesh(name, [v for row in rows for v in row], faces, mat, parent, uvs)


def smooth(ob):
    sub = ob.modifiers.new("Smooth plush silhouette", "SUBSURF")
    sub.levels = 1
    sub.render_levels = 1


def thickness(ob, amount, bevel_width):
    shell = ob.modifiers.new("Padded shell backing", "SOLIDIFY")
    shell.thickness = amount
    shell.offset = -1
    shell.use_even_offset = True
    bevel = ob.modifiers.new("Rounded shell lip", "BEVEL")
    bevel.width = bevel_width
    bevel.segments = 2


GIANT_PROFILE = np.array([(1-(y-17)/425, ((r-l)/848)**2)
                          for y,l,r in reversed(GIANT_MERCH_BODY)])
REGULAR_PROFILE = np.array([(1-y/352, ((r-l)/656)**2)
                            for y,l,r in reversed(REGULAR_BODY)])


def dimensions(giant=False):
    return (GIANT_BOTTOM, GIANT_HEIGHT) if giant else (REGULAR_BOTTOM, REGULAR_HEIGHT)


def radius(t, giant=False):
    profile = GIANT_PROFILE if giant else REGULAR_PROFILE
    return np.sqrt(np.interp(t, profile[:,0], profile[:,1]))


def body_point(t, a, offset=0, giant=False):
    r = radius(t, giant)
    bottom, height = dimensions(giant)
    z = bottom+(height-bottom)*t
    return ((r+offset)*sin(a), -(r*DEPTH+offset)*cos(a), z)


def toast_texture():
    # Sample the same longitude and latitude coordinates used by the body UV.
    grid = np.arange(768)/768
    angle = 2*pi*grid[None,:]
    t = (1-np.cos(pi*grid[:,None]))/2
    r = radius(t)
    x, y = r*np.sin(angle), -r*DEPTH*np.cos(angle)
    z = REGULAR_BOTTOM+(REGULAR_HEIGHT-REGULAR_BOTTOM)*t
    front = np.clip((.14-y)/.45,0,1)
    f = np.clip(.21+.42*(1-front)+.3*np.abs(z-.75)+.07*np.cos(8*x+4*z)*np.sin(9*y-5*z),0,1)
    pale = np.array((.96,.68,.41))
    toasted = np.array((.76,.47,.23))
    tint = pale+(toasted-pale)*f[...,None]
    lenses = np.zeros_like(x)
    for key in ("left_tanline", "right_tanline"):
        cx, cz = regular_point(REGULAR_LANDMARKS[key])
        delta = np.sqrt(((x-cx)/.107)**2 + ((z-cz)/.102)**2)
        lenses = np.maximum(lenses, np.clip((1-delta)*20,0,1))
    bridge = np.clip((1-((x+.015)/.050)**4-((z-.997)/.018)**2)*5,0,1)
    imprint = np.maximum(lenses,bridge)*np.clip((-y-.035)/.075,0,1)*.56
    tint += (np.array((1.0,.84,.60))-tint)*imprint[...,None]
    return image("Toasted plush with eyewear tan line", np.dstack((tint,np.ones_like(x))))


def body(parent, mat, giant):
    angles = [2*pi*i/SIDES for i in range(SIDES)]
    latitudes = [(1 - cos(pi*i/RINGS))/2 for i in range(1, RINGS)]
    bottom, height = dimensions(giant)
    rows = [[body_point(t, a, giant=giant) for a in angles] for t in latitudes]
    rows.insert(0, [body_point(0, 0, giant=giant)] * SIDES)
    rows.append([(0, 0, height)] * SIDES)
    ob = ring_mesh("BodyMesh", rows, mat, parent)
    # Weld both poles while retaining the per-corner UVs.
    weld = ob.modifiers.new("Closed poles", "WELD")
    weld.merge_threshold = 0.00001
    smooth(ob)
    return ob


def skirt(parent, mat, baked=False, giant=False):
    angles = [2*pi*i/96 for i in range(96)]
    stops = (0, .017, .055, .13, .26, .41, .58, .75, .88, .95, .985, 1)
    bottom, height = dimensions(giant)
    profile_angles = (0, .55, 1.16, 1.57, 2.04, 2.62, pi)
    profile_height = ((.213,.299,.228,.275,.253,.328,.244) if giant
                      else (.285,.350,.290,.405,.293,.353,.279))
    rows = []
    for v in stops:
        row = []
        for a in angles:
            z = np.interp(min(a, 2*pi-a), profile_angles, profile_height)
            edge = (z-bottom)/(height-bottom)
            t = edge*v
            flare = 0 if giant else .020*abs(sin(a))**6*v**5
            x, y, z = body_point(t, a, .004*sqrt(v)+.007*sin(pi*v)+flare, giant)
            row.append((x, y, z - 0.004*(1-v)))
        rows.append(row)
    ob = ring_mesh("CaramelShell" if baked else "YellowJaggedShell", rows, mat, parent)
    weld = ob.modifiers.new("Closed sitting base", "WELD")
    weld.merge_threshold = 0.00001
    thickness(ob, 0.014, 0.004)
    return ob


def oval(name, xyz, scale, mat, parent, twist=0, foot=False, trim=False):
    segments, rings = (32, 16) if foot else ((16, 9) if trim else (24, 12))
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, location=xyz)
    ob = bpy.context.object
    ob.name = name
    ob.parent = parent
    if foot:
        for vertex in ob.data.vertices:
            vertex.co.z *= abs(vertex.co.z)**-.19 if abs(vertex.co.z) > 1e-5 else 1
    ob.scale = scale
    ob.rotation_euler.z = twist
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    ob.data.materials.append(mat)
    for f in ob.data.polygons:
        f.use_smooth = True
    uv = ob.data.uv_layers[0]
    pile = ob.data.uv_layers.new(name="PileUV")
    for dest, src in zip(pile.data, uv.data):
        dest.uv = 2*src.uv
    return ob


def front(x, z, giant=False):
    bottom, height = dimensions(giant)
    r = radius((z-bottom)/(height-bottom), giant)
    return -DEPTH*sqrt(max(0, r*r-x*x))


def bezier_path(segments, steps=7):
    for p, q, r, s in segments:
        for i in range(steps):
            t = i/steps
            w = 1-t
            yield tuple(w**3*a + 3*w*w*t*b + 3*w*t*t*c + t**3*d
                        for a, b, c, d in zip(p, q, r, s))


def appliqué(name, outline, center, parent, mat, giant):
    # Low domed embroidery with a control loop buried in the plush.
    cx, cz = center
    rows = []
    for scale, depth in ((1, -0.003), (1, 0.002), (0.92, 0.008), (0.69, 0.011),
                         (0.31, 0.012), (0.001, 0.012)):
        row = []
        for x, z in outline:
            x, z = cx+(x-cx)*scale, cz+(z-cz)*scale
            row.append((x, front(x, z, giant)-depth, z))
        rows.append(row)
    return ring_mesh(name, rows, mat, parent, reverse=name == "EyeRight")


def tube(name, points, radii, depth_ratio, mat, parent, closed=False):
    rows = []
    for i, p in enumerate(points):
        prev = points[(i-1) % len(points)] if closed or i else points[0]
        nxt = points[(i+1) % len(points)] if closed or i < len(points)-1 else points[-1]
        tangent = Vector((nxt[0]-prev[0], 0, nxt[2]-prev[2])).normalized()
        normal = Vector((-tangent.z, 0, tangent.x))
        row = []
        for j in range(12):
            a = 2*pi*j/12
            q = Vector(p) + radii[i]*(cos(a)*normal + Vector((0, sin(a)*depth_ratio, 0)))
            row.append(tuple(q))
        rows.append(row)
    if closed:
        rows.append(rows[0])
    ob = ring_mesh(name, rows, mat, parent, reverse=True)
    weld = ob.modifiers.new("Closed joins", "WELD")
    weld.merge_threshold = 0.00001
    return ob


def face(parent, mat, giant):
    ref = CALIBRATION["giant"]["landmarks"] if giant else REGULAR_LANDMARKS

    def point(name):
        return model_point("giant", ref[name]) if giant else regular_point(ref[name])
    outline = list(bezier_path((
        ((-.039, .009), (-.037, .029), (-.019, .044), (.003, .044)),
        ((.003, .044), (.014, .044), (.019, .044), (.025, .047)),
        ((.025, .047), (.033, .050), (.041, .065), (.046, .061)),
        ((.046, .061), (.051, .058), (.043, .045), (.039, .036)),
        ((.039, .036), (.036, .030), (.047, .020), (.044, .002)),
        ((.044, .002), (.041, -.024), (.018, -.042), (-.005, -.04)),
        ((-.005, -.04), (-.032, -.037), (-.046, -.013), (-.039, .009)),
    ), steps=5))
    for sign, label in ((-1, "EyeLeft"), (1, "EyeRight")):
        cx, z = point("left_eye" if sign < 0 else "right_eye")
        xs, zs = (.95, 1.00) if giant else (.94, .96)
        appliqué(label, [(cx+sign*x*xs, z+h*zs) for x,h in outline],
                 (cx, z), parent, mat, giant)
    # A compact embroidered W with a shallow central peak and pill-shaped tips.
    knots = (
        ((-.073, .691), (-.063, .679), (-.058, .667), (-.047, .668)),
        ((-.047, .668), (-.033, .668), (-.014, .694), (-.002, .695)),
        ((-.002, .695), (.008, .696), (.027, .674), (.044, .67)),
        ((.044, .67), (.056, .667), (.063, .678), (.074, .689)),
    )
    cx, cz = point("mouth_center")
    profile = [(cx+x*(1.04 if giant else 1.12), cz+(z-.683)*1.24)
               for x,z in [*bezier_path(knots, steps=5), knots[-1][-1]]]
    points = [(x, front(x,z,giant)-0.005, z) for x,z in profile]
    tube("OmegaSmile", points, [0.0145]*len(points), 0.60, mat, parent)
    for label, (x, y, z) in zip(("Left", "Right"), (points[0], points[-1])):
        oval("SmileTip"+label, (x,y,z), (.0135,.008,.0135), mat, parent)
    x, z = point("mole")
    oval("SignatureMole", (x,front(x,z,giant)-0.005,z), (.009,.006,.0095), mat, parent)


def hood_coordinates(u, v):
    """Parameterize the baked doll's cracked-shell bonnet around its face opening."""
    angle = 2*pi*u
    cx, cz = sin(angle), cos(angle)
    ax = 0.573*cx
    az = 0.205 + (0.416 if cz > 0 else 0.525)*cz
    # Subtle offset and three rounded cracks in the lower edge.
    lower = max(0.0, -cz)**5
    az -= lower * (0.015*cos(9*angle) + 0.005)
    opening = sqrt(ax*ax + az*az)
    colatitude = np.arcsin(opening)
    theta = colatitude + (pi - colatitude)*v
    x_dir = ax/opening * np.sin(theta)
    z_dir = az/opening * np.sin(theta)
    y_dir = -np.cos(theta)
    t = (1+z_dir)/2
    r = radius(t)/np.sqrt(np.maximum(1e-9, 1-z_dir*z_dir))
    padding = 0.017 + 0.006*np.sin(pi*v)
    return ((r+padding)*x_dir, (r*DEPTH+padding)*y_dir,
            REGULAR_BOTTOM+(REGULAR_HEIGHT-REGULAR_BOTTOM)*t+padding*z_dir)


def hood_texture():
    # Place the dots in physical 3D space, then rasterize them into the bonnet UVs.
    side = 640
    coords = np.arange(side)/side
    xz = np.array([hood_coordinates(u, coords) for u in coords]).transpose(1, 2, 0)
    closest = np.full((side, side), 9.0)
    for count, distance, shift in ((12,.07,.22), (15,.22,.64), (14,.37,.17),
                                   (12,.52,.70), (9,.67,.25), (6,.81,.70), (3,.93,.30)):
        for dot in range(count):
            location = hood_coordinates((dot+shift)/count, distance)
            squared = sum((grid-axis)**2 for grid, axis in zip(xz, location))
            closest = np.minimum(closest, squared)
    mask = np.clip((.034-np.sqrt(closest))/.004, 0, 1)
    base = np.array((0.945, 0.808, 0.548))
    dot = np.array((0.989, 0.946, 0.836))
    colors = base + (dot-base)*mask[...,None]
    return image("Cream polka dots", np.dstack((colors, np.ones_like(mask))))


def cap(parent, mat, trim, origin=(0, 0, 0)):
    bands = [i/24 for i in range(25)]
    rows = [[tuple(p-o for p,o in zip(hood_coordinates(i/64, v), origin))
             for i in range(64)] for v in bands]
    ob = ring_mesh("PolkaDotBonnet", rows, mat, parent)
    # Trim the lower hem so the baked body and its caramel skirt stay visible.
    model = bmesh.new()
    model.from_mesh(ob.data)

    def hem_offset(vertex):
        angle = atan2(vertex.co.x+origin[0], -(vertex.co.y+origin[1]))
        return .108*sin(angle)**2 + .016*cos(angle) - .009*cos(6*angle)

    for vertex in model.verts:
        vertex.co.z -= hem_offset(vertex)
    bmesh.ops.bisect_plane(model, geom=[*model.verts, *model.edges, *model.faces],
                           dist=0.00001, plane_co=(0, 0, .345-origin[2]),
                           plane_no=(0,0,1), clear_inner=True)
    for vertex in model.verts:
        vertex.co.z += hem_offset(vertex)
    model.to_mesh(ob.data)
    model.free()
    weld = ob.modifiers.new("Closed rear", "WELD")
    weld.merge_threshold = 0.00001
    thickness(ob, 0.017, 0.005)
    # The official hood closes with two short folded fabric ends.
    for sign, name in ((-1,"Left"), (1,"Right")):
        x, z = .038*sign, .355
        bow = oval("BonnetFold"+name, (x-origin[0], front(x,z)-.025-origin[1],
                                      z-origin[2]), (.048,.019,.024), trim, parent, trim=True)
        bow.rotation_euler.y = .32*sign
    oval("BonnetKnot", (-origin[0],front(0,.361)-.046-origin[1],.361-origin[2]),
         (.024,.018,.024), trim, parent, trim=True)
    return ob


def glasses(parent, materials, origin=(0,0,0)):
    frame, lenses = materials
    ox, oy, oz = origin
    for side, name in ((-1,"Left"), (1,"Right")):
        variant = "baked"
        key = "left_lens" if side < 0 else "right_lens"
        x, z = model_point(variant, CALIBRATION[variant]["landmarks"][key])
        cx, cz = x-ox, z-oz
        cy = -.362-oy
        loop = [(cx+.134*cos(a), cy+side*.040*cos(a), cz+.111*sin(a))
                for a in [2*pi*j/44 for j in range(44)]]
        tube("RoundFrame"+name, loop, [.016]*len(loop), .78, frame, parent, closed=True)
        oval("SmokeLens"+name, (cx,cy+.004,cz), (.131,.013,.109), lenses, parent,
             side*atan2(.040,.134))
        outer = cx + side*.149
        oval("Hinge"+name, (outer,cy+.043,cz+.025), (.020,.028,.020),
             frame, parent, -side*.34)
        hinge = (outer, cy+.047, cz+.025)
        endpoint = (side*.229-ox, -.116-oy, .984-oz)
        middle = ((hinge[0]+endpoint[0])/2, (hinge[1]+endpoint[1])/2, cz+.027)
        arm = [*bezier_path(((hinge, (hinge[0], hinge[1]+.035, hinge[2]),
                              middle, endpoint),), 10), endpoint]
        tube("Temple"+name, arm, [.015]*len(arm), .80, frame, parent)
    bridge = [(x-ox, -.401-oy, 1.033+0.007*(1-(x/.045)**2)-oz)
              for x in np.linspace(-.045,.027,12)]
    tube("NoseBridge", bridge, [.015]*len(bridge), .85, frame, parent)


def character(variant, materials):
    giant = variant == "giant"
    baked = variant.startswith("baked")
    finish = "baked" if baked else "fresh"
    root = empty("TaenggeuRoot")
    group = empty("BodyGroup", root)
    body(group, materials[finish], giant)
    skirt(empty("Slot_Shell", group), materials[finish+"Shell"], baked, giant)
    face(empty("Slot_Face", group), materials[finish+"Thread"], giant)
    head = empty("Anchor_HeadTop", group, (0,0,dimensions(giant)[1]))
    bridge = empty("Anchor_EyeBridge", group, BRIDGE if not giant else (0,-.318,.948))
    foot_material = materials["bakedFoot"] if baked else materials["fresh"]
    for side, label in ((-1, "Left"), (1, "Right")):
        foot_x, foot_z, foot_w, foot_depth = ((.185,.077,.187,.170) if giant
                                             else (.159,.071,.162,.153))
        oval("Foot"+label, (side*foot_x,-.176,foot_z), (foot_w,foot_depth,foot_z),
             foot_material, root, side*.05, foot=True)
        paw = oval("Paw"+label, (side*.24,-.075,.44), (.116,.147,.087),
                   foot_material, root, side*.15)
        paw["retracted"] = True
        empty("Anchor_HeldItem"+label, paw, (side*.065,-.044,0))
    if variant == "baked":
        cap(head, materials["cap"], materials["capTrim"], HEAD)
        glasses(bridge, materials["glasses"], BRIDGE)
    return root


def export(root, path):
    bpy.ops.object.select_all(action="DESELECT")
    root.select_set(True)
    for ob in root.children_recursive:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = root
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", use_selection=True,
                             export_apply=True, export_extras=True, export_animations=False,
                             export_vertex_color="ACTIVE")
    raw = path.read_bytes()
    size, = struct.unpack_from("<I", raw, 12)
    gltf = json.loads(raw[20:20+size])
    count = sum(gltf["accessors"][p["indices"]]["count"]//3
                for m in gltf["meshes"] for p in m["primitives"])
    assert count <= TRIANGLE_LIMITS[path.stem], f"{path.name} exceeds budget: {count:,}"
    assert len({node["name"] for node in gltf["nodes"]}) == len(gltf["nodes"])
    assert len(gltf.get("images", [])) >= (1 if "sunglasses" not in path.name else 0)
    print(f"VERIFIED {path.relative_to(ROOT)} {count:,} triangles", flush=True)


def aim(ob, target):
    ob.rotation_euler = (Vector(target)-ob.location).to_track_quat("-Z", "Y").to_euler()


def studio():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 900
    scene.render.resolution_y = 900
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.exposure = 0.46
    scene.world = bpy.data.worlds.new("Studio ambient")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.48,0.53,0.61,1)
    bg.inputs["Strength"].default_value = 0.28
    bpy.ops.mesh.primitive_plane_add(size=200, location=(0,0,-.001))
    floor = bpy.context.object
    floor.data.materials.append(material("Warm gray seamless", "B5AB9E", .84))
    bpy.ops.object.camera_add()
    camera = bpy.context.object
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 1.48
    scene.camera = camera
    for name, location, energy, size in (
        ("Key softbox", (-3,-4,5), 360, 4),
        ("Fill softbox", (3,-2,2.7), 105, 3),
        ("Rim softbox", (1,3,4), 300, 3),
        ("Rear fill", (-3,2,2.1), 80, 3),
    ):
        lamp = bpy.data.lights.new(name, "AREA")
        lamp.energy, lamp.shape, lamp.size = energy, "DISK", size
        ob = bpy.data.objects.new(name, lamp)
        bpy.context.collection.objects.link(ob)
        ob.location = location
        aim(ob, (0, 0, .65))
    return scene, camera, floor


def render(scene, camera, name, azimuth, rise, directory=RENDERS, target=(0,0,.555)):
    angle = azimuth*pi/180
    camera.location = (target[0]+4*sin(angle), target[1]-4*cos(angle), target[2]+rise)
    aim(camera, target)
    scene.render.filepath = str(directory / (name+".png"))
    bpy.ops.render.render(write_still=True)


def remove_tree(root):
    for ob in [*reversed(root.children_recursive), root]:
        bpy.data.objects.remove(ob, do_unlink=True)


def typing_pose(scene, camera):
    for sign, key in ((-1,"PawLeft"), (1,"PawRight")):
        paw = bpy.data.objects[key]
        paw.location = (sign*.285,-.377,.227+(.066 if sign>0 else 0))
        paw.rotation_euler.x = .48 if sign < 0 else .32
        paw.scale.y = 1.25
    keyboard = empty("Typing verification keyboard")
    board = material("Warm graphite keyboard case", "61554D", .76)
    keycap = material("Ivory typing keycap", "E5D8B9", .85)

    def block(name, center, size, mat):
        bpy.ops.mesh.primitive_cube_add(size=1, location=center)
        ob = bpy.context.object
        ob.name, ob.parent, ob.dimensions = name, keyboard, size
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        bevel = ob.modifiers.new("Soft key edges", "BEVEL")
        bevel.width, bevel.segments = .008, 3
        ob.data.materials.append(mat)

    block("Keyboard case", (0,-.658,.038), (.875,.348,.074), board)
    for row in range(4):
        for col in range(10):
            block("Keycap", ((col-4.5)*.078,-.54-row*.078,.088), (.069,.066,.042), keycap)
    render(scene, camera, "taenggeu-fresh-typing-pose", 25, 1.34, target=(0,-.25,.485))
    remove_tree(keyboard)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    (MODELS / "parts").mkdir(parents=True, exist_ok=True)
    RENDERS.mkdir(parents=True, exist_ok=True)
    pile = normal_tile()
    mats = {}
    for variant, (fabric, shell, thread) in PALETTE.items():
        color_map = toast_texture() if variant == "baked" else None
        mats[variant] = material(variant+" plush", fabric, .92, pile, color_map=color_map)
        mats[variant+"Shell"] = material(variant+" shell plush", shell, .92, pile)
        mats[variant+"Thread"] = material(variant+" embroidery", thread, .87)
    mats["bakedFoot"] = material("Toasted foot plush", "D9A06E", .92, pile)
    mats["cap"] = material("Cream polka-dot plush", "F1CE8C", .93, pile,
                          color_map=hood_texture())
    mats["capTrim"] = material("Buttercream fabric trim", "F4D495", .93, pile)
    mats["glasses"] = (material("Black acetate", "141216", .25),
                       material("Smoked brown lenses", "281C14", .20))
    for filename, attach in (
        ("yellow-jagged-shell", lambda root: skirt(root, mats["freshShell"])),
        ("polka-dot-cap", lambda root: cap(root, mats["cap"], mats["capTrim"], HEAD)),
        ("round-sunglasses", lambda root: glasses(root, mats["glasses"], BRIDGE)),
    ):
        part = empty({"yellow-jagged-shell": "YellowJaggedShellPart",
                      "polka-dot-cap": "PolkaDotCapPart",
                      "round-sunglasses": "RoundSunglassesPart"}[filename])
        attach(part)
        export(part, MODELS / "parts" / (filename+".glb"))
        remove_tree(part)
    wants_renders = "--models-only" not in sys.argv
    if wants_renders:
        scene, camera, floor = studio()
    with TemporaryDirectory(prefix="front-matte-", dir=RENDERS) as temp_dir:
        matte_dir = Path(temp_dir)
        for variant, filename, views in (
            ("fresh", "taenggeu-fresh", (("front",0,0), ("three-quarter",38,.54),
                                       ("side",90,.23), ("back",180,.23))),
            ("baked", "taenggeu-baked-egg", (("front",0,0), ("three-quarter",38,.54))),
            ("baked-naked", "taenggeu-baked-naked", (("front",0,0),)),
            ("giant", "taenggeu-giant-30cm", (("front",0,0), ("back",180,0))),
        ):
            root = character(variant, mats)
            export(root, MODELS / (filename+".glb"))
            if wants_renders:
                for label, angle, rise in views:
                    render(scene, camera, filename+"-"+label, angle, rise)
                floor.hide_render = scene.render.film_transparent = True
                scene.cycles.samples = 8
                if variant != "baked-naked":
                    render(scene, camera, filename, 0, 0, directory=matte_dir)
                if variant == "giant":
                    render(scene, camera, filename+"-back", 180, 0, directory=matte_dir)
                floor.hide_render = scene.render.film_transparent = False
                scene.cycles.samples = 24
                if variant == "fresh":
                    typing_pose(scene, camera)
            remove_tree(root)
        if wants_renders:
            subprocess.run(["python3", str(Path(__file__).with_name("calibrate_reference.py")),
                            str(matte_dir)], check=True)


if __name__ == "__main__":
    main()
