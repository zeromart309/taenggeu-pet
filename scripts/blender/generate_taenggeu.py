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
from shutil import copyfile
from tempfile import TemporaryDirectory

import bpy
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree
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
GIANT_BRIDGE = (0.0, -0.318, 0.948)
TRIANGLE_LIMITS = {
    "taenggeu-fresh": 20000, "taenggeu-giant-30cm": 20000,
    "taenggeu-baked-egg": 32000, "taenggeu-baked-naked": 20000,
    "yellow-jagged-shell": 8000, "polka-dot-cap": 8000, "round-sunglasses": 6000,
    "sauna-yangmeori": 8000, "mood-lamp": 8000,
}
TRIANGLE_LIMITS.update({name+"-giant": TRIANGLE_LIMITS[name] for name in (
    "yellow-jagged-shell", "polka-dot-cap", "round-sunglasses", "sauna-yangmeori")})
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


def body(parent, mat, giant, rings=RINGS, sides=SIDES):
    angles = [2*pi*i/sides for i in range(sides)]
    latitudes = [(1 - cos(pi*i/rings))/2 for i in range(1, rings)]
    bottom, height = dimensions(giant)
    rows = [[body_point(t, a, giant=giant) for a in angles] for t in latitudes]
    rows.insert(0, [body_point(0, 0, giant=giant)] * sides)
    rows.append([(0, 0, height)] * sides)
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
            flare = 0 if giant else .007*abs(sin(a))**6*v**5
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
            q = Vector(p) + float(radii[i])*(cos(a)*normal + Vector((0, sin(a)*depth_ratio, 0)))
            row.append(tuple(q))
        rows.append(row)
    if closed:
        rows.append(rows[0])
    ob = ring_mesh(name, rows, mat, parent, reverse=True)
    weld = ob.modifiers.new("Closed joins", "WELD")
    weld.merge_threshold = 0.00001
    return ob


def face(parent, mat, blush, tongue, giant):
    idle = empty("Expr_Idle", parent)
    closed = empty("Expr_Closed", parent)
    happy = empty("Expr_Happy", parent)
    for group in (closed, happy):
        group["hiddenByDefault"] = True

    def stroke(name, profile, width, group):
        points = [(x, front(x,z,giant)-.005, z) for x,z in profile]
        radii = [width] * len(points)
        radii[0] *= .35
        radii[-1] *= .35
        return tube(name, points, radii, .60, mat, group)

    def patch(name, cx, cz, width, height, depth, material, group):
        rows = []
        for scale, lift in ((1, depth*.65), (.70, depth), (.001, depth)):
            rows.append([(x, front(x,z,giant)-lift, z)
                         for i in range(24)
                         for a in [i*2*pi/24]
                         for x,z in [(cx+scale*width*cos(a), cz+scale*height*sin(a))]])
        return ring_mesh(name, rows, material, group)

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
                 (cx, z), idle, mat, giant)
        arc = [(-.048,.020), (-.039,.011), (-.030,.015), (-.023,.001),
               (-.012,-.010), (0,-.014), (.014,-.010), (.026,0), (.037,.016)]
        squint = [(-.045,.031), (-.032,.022), (-.014,.013), (.004,.004),
                  (.018,-.003), (.008,-.007), (-.012,-.013), (-.030,-.020)]
        for group, name, coordinates in ((closed, "Lid", arc), (happy, "Squint", squint)):
            stroke(name+label, [(cx-sign*x*xs, z+h*zs) for x,h in coordinates], .010, group)
        cheek = patch("CheekBlush"+label[3:], cx+sign*.077, z-.109, .051, .028, .003, blush, parent)
        cheek["hiddenByDefault"] = True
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
    for group in (idle, closed):
        suffix = "" if group == idle else "Relaxed"
        tube(suffix+"OmegaSmile", points, [0.0145]*len(points), 0.60, mat, group)
        for label, (x, z) in zip(("Left", "Right"), (profile[0], profile[-1])):
            patch(suffix+"SmileTip"+label, x, z, .0135, .0135, .014, mat, group)
    patch("HappyMouth", cx, cz-.012, .073, .054, .006, mat, happy)
    patch("HappyTongue", cx, cz-.037, .038, .017, .009, tongue, happy)
    x, z = point("mole")
    oval("SignatureMole", (x,front(x,z,giant)-0.005,z), (.009,.006,.0095), mat, parent)


def render_expression(root, expression="Idle", blush=False):
    for ob in root.children_recursive:
        if ob.name.startswith("Expr_"):
            for detail in ob.children:
                detail.hide_render = ob.name != "Expr_"+expression
        elif ob.name.startswith("CheekBlush"):
            ob.hide_render = not blush


def hood_coordinates(u, v, giant=False):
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
    r = radius(t, giant)/np.sqrt(np.maximum(1e-9, 1-z_dir*z_dir))
    padding = 0.017 + 0.006*np.sin(pi*v)
    bottom, height = dimensions(giant)
    return ((r+padding)*x_dir, (r*DEPTH+padding)*y_dir,
            bottom+(height-bottom)*t+padding*z_dir)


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


def cap(parent, mat, trim, origin, giant=False):
    bands = [i/24 for i in range(25)]
    rows = [[tuple(p-o for p,o in zip(hood_coordinates(i/64, v, giant), origin))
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
    hem = .303 if giant else .345
    bmesh.ops.bisect_plane(model, geom=[*model.verts, *model.edges, *model.faces],
                           dist=0.00001, plane_co=(0, 0, hem-origin[2]),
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
        x, z = .038*sign, hem+.010
        bow = oval("BonnetFold"+name, (x-origin[0], front(x,z,giant)-.025-origin[1],
                                      z-origin[2]), (.048,.019,.024), trim, parent, trim=True)
        bow.rotation_euler.y = .32*sign
    oval("BonnetKnot", (-origin[0],front(0,hem+.016,giant)-.046-origin[1],hem+.016-origin[2]),
         (.024,.018,.024), trim, parent, trim=True)
    return ob


def glasses(parent, materials, origin, giant=False):
    frame, lenses = materials
    ox, oy, oz = origin
    bottom, height = dimensions(giant)
    vertical = (height-bottom)/(REGULAR_HEIGHT-REGULAR_BOTTOM)
    wide = 1.12 if giant else 1
    lens_y = -.362 if not giant else front(0, origin[2], True)-.085
    lens_shift = lens_y+.362
    for side, name in ((-1,"Left"), (1,"Right")):
        variant = "baked"
        key = "left_lens" if side < 0 else "right_lens"
        x, z = model_point(variant, CALIBRATION[variant]["landmarks"][key])
        x *= wide
        z = origin[2]+(z-BRIDGE[2])*vertical
        cx, cz = x-ox, z-oz
        cy = lens_y-oy
        loop = [(cx+.134*wide*cos(a), cy+side*.040*cos(a), cz+.111*vertical*sin(a))
                for a in [2*pi*j/44 for j in range(44)]]
        tube("RoundFrame"+name, loop, [.016]*len(loop), .78, frame, parent, closed=True)
        oval("SmokeLens"+name, (cx,cy+.004,cz), (.131*wide,.013,.109*vertical), lenses, parent,
             side*atan2(.040,.134*wide))
        outer = cx + side*.149*wide
        oval("Hinge"+name, (outer,cy+.043,cz+.025), (.020,.028,.020),
             frame, parent, -side*.34)
        hinge = (outer, cy+.047, cz+.025)
        tip_z = origin[2]+(.984-BRIDGE[2])*vertical
        tip_x = side*.229*wide
        tip_y = front(tip_x, tip_z, giant)-.013
        endpoint = (tip_x-ox, tip_y-oy, tip_z-oz)
        middle = ((hinge[0]+endpoint[0])/2, (hinge[1]+endpoint[1])/2, cz+.027)
        arm = [*bezier_path(((hinge, (hinge[0], hinge[1]+.035, hinge[2]),
                              middle, endpoint),), 10), endpoint]
        tube("Temple"+name, arm, [.015]*len(arm), .80, frame, parent)
    bridge = [(x*wide-ox, -.401+lens_shift-oy,
               (1.033-BRIDGE[2]+0.007*(1-(x/.045)**2))*vertical)
              for x in np.linspace(-.045,.027,12)]
    tube("NoseBridge", bridge, [.015]*len(bridge), .85, frame, parent)


def towel(parent, terry, fold, giant):
    bottom, height = dimensions(giant)
    # Fit to the evaluated subdivision surface as well as the digitized profile.
    probe = body(parent, terry, giant)
    bpy.context.view_layer.update()
    surface = BVHTree.FromObject(probe, bpy.context.evaluated_depsgraph_get())
    bpy.data.objects.remove(probe, do_unlink=True)
    angles = [2*pi*i/72 for i in range(72)]
    # The front hem sweeps down towards both rolls and stays above the lashes.
    def hem(a):
        return .735 + .082*max(0, cos(a))**3 - .017*sin(a)*max(0, cos(a))

    def cloth_point(a, v, outside, lift=0):
        t = 1-(1-hem(a))*cos(pi*v/2)
        p = Vector(body_point(t, a, giant=giant))
        radial = Vector((sin(a), -cos(a), 0))
        hit, normal, _, _ = surface.ray_cast(p+.08*radial, -radial, .17)
        if hit is None:
            hit, normal, _, _ = surface.ray_cast(Vector((0,0,height+.05)),
                                                   Vector((0,0,-1)))
        depth = .0024
        if outside:
            depth = .022 + .014*sin(pi*v/2) + .003*cos(8*a)*sin(pi*v)
        return tuple(hit+normal*(depth+lift)-Vector((0,0,height)))

    bands = (0,.065,.15,.27,.4,.53,.65,.76,.85,.92,.965,.99,1)
    rows = [[cloth_point(a, v, True) for a in angles] for v in bands]
    rows += [[cloth_point(a, v, False) for a in angles] for v in reversed(bands)]
    rows.append(rows[0])
    wrap = ring_mesh("CrossedTerryWrap", rows, terry, parent)
    weld = wrap.modifiers.new("Closed crown and hem", "WELD")
    weld.merge_threshold = .00001

    def forehead_fold(name, start, end, lower, upper, lift, material):
        vertices, faces, uvs = [], [], []
        section = ((0,-.006), (.08,.012), (.25,.031), (.5,.028), (.77,.012), (1,-.006))
        width = len(section)
        for i in range(35):
            u = i/34
            a = start+(end-start)*u
            taper = min(1,u*8,(1-u)*8)
            edge = lower*(1-u)+upper*u+.085*sin(pi*u)
            for v, d in section:
                vertices.append(cloth_point(a, edge+v*.32, True, (d+lift)*taper-.004))
            if i:
                for j in range(width-1):
                    start_index = (i-1)*width+j
                    faces.append((start_index,start_index+width,start_index+width+1,start_index+1))
                    uvs.extend((((i-1)/34,j/5),(u,j/5),(u,(j+1)/5),((i-1)/34,(j+1)/5)))
        mesh(name, vertices, faces, material, parent, uvs)

    # Tuck the rising end under the continuous fold that crosses the forehead.
    forehead_fold("TuckedForeheadFold", -1.14, .34, .046, .46, 0, fold)
    forehead_fold("CrossingForeheadFold", -1.03, 1.19, .59, .045, .014, terry)

    for side, label in ((-1,"Left"), (1,"Right")):
        t, a = .812, side*1.05
        x, y, z = body_point(t, a, giant=giant)
        cx, cy, cz = x+side*.042, y-.064, z-height+.013
        bun = oval("TowelRoll"+label, (cx,cy,cz), (.117,.077,.117),
                   terry, parent, trim=True)
        for vert in bun.data.vertices:
            p = vert.co+Vector((cx,cy,cz+height))
            # Shape the hidden back of the roll around the dome.
            hit, normal, _, _ = surface.find_nearest(p)
            clearance = (p-hit).dot(normal)
            if clearance < .006:
                vert.co += normal*(.006-clearance)
        points, radii = [], []
        for u in np.linspace(0, 1, 44):
            angle = 3.65*pi*u-.7
            r = .091*(1-u)+.012*u
            x, z = cx+side*r*cos(angle), cz+r*sin(angle)
            y = cy-.077*sqrt(1-(r/.118)**2)
            points.append((x,y-.004,z))
            radii.append(.020*(.45+.55*min(1,u*13,(1-u)*14)))
        tube("RolledTerrySpiral"+label, points, radii, .64, fold, parent)


def mood_lamp(parent):
    silicone = material("Frosted warm silicone", "FFF8ED", .46)
    shader = silicone.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Emission Color"].default_value = (*rgb("FFF1D3"), 1)
    shader.inputs["Emission Strength"].default_value = .15
    cream = material("Cream lamp shell", "F5DBA0", .58)
    cocoa = material("Cocoa face print", "7A4B28", .75)
    gold = material("Golden star print", "EBC357", .54)
    body(parent, silicone, False, rings=12, sides=32)
    rows = []
    for v in (0,.07,.22,.51,.77,.93,1):
        row = []
        for a in np.linspace(0, 2*pi, 40, endpoint=False):
            lip = .235+.035*cos(5*a)
            row.append(body_point(v*lip, a, .012*sqrt(v)))
        rows.append(row)
    base = ring_mesh("LampCreamShell", rows, cream, parent)
    backing = base.modifiers.new("Rounded shell backing", "SOLIDIFY")
    backing.thickness = .009
    for side, label in ((-1,"Left"), (1,"Right")):
        foot = oval("LampFoot"+label, (side*.166,-.242,.072),
                    (.145,.122,.083), silicone, parent, trim=True)
        for vertex in foot.data.vertices:
            vertex.co.z = max(-.072, vertex.co.z)
        x, z = side*.148, .598
        eye = oval("LampEye"+label, (x,front(x,z)-.004,z),
                   (.046,.014,.046), cocoa, parent, trim=True)
        eye.rotation_euler.z = side*.27
        lash = [(x+side*.043*u, front(x+side*.043*u,z+.052*u)-.009, z+.052*u)
                for u in np.linspace(.35, 1.1, 6)]
        tube("LampLash"+label, lash, [.011]*len(lash), .7, cocoa, parent)
    knots = (
        ((-.084,.528),(-.065,.529),(-.062,.488),(-.046,.496)),
        ((-.046,.496),(-.031,.5),(-.012,.528),(0,.529)),
        ((0,.529),(.016,.529),(.033,.496),(.047,.496)),
        ((.047,.496),(.062,.496),(.066,.526),(.084,.528)),
    )
    smile = [(x,front(x,z)-.007,z) for x,z in [*bezier_path(knots, 4), knots[-1][-1]]]
    tube("LampOmegaSmile", smile, [.015]*len(smile), .7, cocoa, parent)
    oval("LampTearMole", (.202,front(.202,.513)-.007,.513),
         (.011,.008,.011), cocoa, parent, trim=True)
    arc = [(.29+.118*sin(pi*.45*u), .936-.188*u) for u in np.linspace(0,1,18)]
    points = [(x,front(x,z)-.006,z) for x,z in arc]
    tube("LampGoldenArc", points, [.012*sin(pi*(.08+.84*u)) for u in np.linspace(0,1,18)],
         .58, gold, parent)
    x, z = .414, .687
    star = [(x+sin(a)*(.027 if i%2==0 else .010),
             z+cos(a)*(.027 if i%2==0 else .010))
            for i,a in enumerate(np.linspace(0,2*pi,8,endpoint=False))]
    appliqué("LampGoldenStar", star, (x,z), parent, gold, False)
    # Apply the display scale to the payload so its mounting node stays identity.
    for ob in parent.children:
        ob.location *= .48
        for vertex in ob.data.vertices:
            vertex.co *= .48
    backing.thickness *= .48


def character(variant, materials):
    giant = variant == "giant"
    baked = variant.startswith("baked")
    finish = "baked" if baked else "fresh"
    root = empty("TaenggeuRoot")
    group = empty("BodyGroup", root)
    body(group, materials[finish], giant)
    skirt(empty("Slot_Shell", group), materials[finish+"Shell"], baked, giant)
    face(empty("Slot_Face", group), materials[finish+"Thread"],
         materials["blush"], materials["tongue"], giant)
    head = empty("Anchor_HeadTop", group, (0,0,dimensions(giant)[1]))
    bridge = empty("Anchor_EyeBridge", group, GIANT_BRIDGE if giant else BRIDGE)
    foot_material = materials["bakedFoot"] if baked else materials["fresh"]
    for side, label in ((-1, "Left"), (1, "Right")):
        foot_x, foot_z, foot_w, foot_depth = ((.185,.077,.187,.170) if giant
                                             else (.159,.071,.162,.153))
        oval("Foot"+label, (side*foot_x,-.176,foot_z), (foot_w,foot_depth,foot_z),
             foot_material, root, side*.05, foot=True)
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
    names = {node["name"]: node for node in gltf["nodes"]}
    assert not any(name.startswith(("Paw", "Anchor_HeldItem")) for name in names)
    if path.stem.startswith("taenggeu-"):
        def children(name):
            return {gltf["nodes"][index]["name"] for index in names[name]["children"]}

        assert {"BodyGroup", "FootLeft", "FootRight"} <= children("TaenggeuRoot")
        assert {"BodyMesh", "Slot_Shell", "Slot_Face", "Anchor_HeadTop",
                "Anchor_EyeBridge"} == children("BodyGroup")
        assert children("Slot_Shell") <= {"YellowJaggedShell", "CaramelShell"}
    if "sauna" in path.stem:
        assert any("normalTexture" in mat for mat in gltf["materials"])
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


def mount(path, parent=None):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    root, = [ob for ob in bpy.data.objects if ob not in before and ob.parent is None]
    root.parent = parent
    assert root.matrix_basis.is_identity
    return root


def mount_part(name, parent=None):
    return mount(MODELS / "parts" / (name+".glb"), parent)


def verify_floor(*objects):
    for ob in objects:
        floor = min((ob.matrix_world @ vertex.co).z for vertex in ob.data.vertices)
        assert abs(floor) < .00001, f"{ob.name} floor contact: {floor}"


def world_mesh(ob):
    return ([ob.matrix_world @ vertex.co for vertex in ob.data.vertices],
            [tuple(poly.vertices) for poly in ob.data.polygons])


def verify_fit(part, body, face, tolerance):
    bpy.context.view_layer.update()
    skin = BVHTree.FromPolygons(*world_mesh(body))
    details = [BVHTree.FromPolygons(*world_mesh(ob)) for ob in face.children_recursive if ob.type == "MESH"]
    distance = float("inf")
    for ob in part.children_recursive:
        vertices, faces = world_mesh(ob)
        tree = BVHTree.FromPolygons(vertices, faces)
        assert not skin.overlap(tree), f"{part.name} clips {ob.name} into egg"
        assert not any(detail.overlap(tree) for detail in details), f"{part.name} clips the face"
        distance = min(distance, min(skin.find_nearest(vertex)[3] for vertex in vertices))
    assert distance < tolerance, f"{part.name} has lost surface contact: {distance}"
    print(f"FIT {part.name}: clearance {distance:.5f}, no skin or face intersections",
          flush=True)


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
    mats["blush"] = material("Rose cheek blush", "F4889E", .96)
    mats["tongue"] = material("Happy smile tongue", "F6A39E", .90)
    mats["bakedFoot"] = material("Toasted foot plush", "D9A06E", .92, pile)
    mats["cap"] = material("Cream polka-dot plush", "F1CE8C", .93, pile,
                          color_map=hood_texture())
    mats["capTrim"] = material("Buttercream fabric trim", "F4D495", .93, pile)
    mats["glasses"] = (material("Black acetate", "141216", .25),
                       material("Smoked brown lenses", "281C14", .20))
    terry = material("Ivory terrycloth", "F6EAD3", .96, pile)
    roll = material("Rolled terrycloth hem", "F1E4CB", .96, pile)
    starter = ROOT / "skins/presets/official-starter/parts"
    for giant in (False, True):
        head = (0,0,GIANT_HEIGHT) if giant else HEAD
        bridge = GIANT_BRIDGE if giant else BRIDGE
        for filename, name, attach in (
            ("yellow-jagged-shell", "YellowJaggedShellPart",
             lambda root: skirt(root, mats["freshShell"], giant=giant)),
            ("polka-dot-cap", "PolkaDotCapPart",
             lambda root: cap(root, mats["cap"], mats["capTrim"], head, giant)),
            ("round-sunglasses", "RoundSunglassesPart",
             lambda root: glasses(root, mats["glasses"], bridge, giant)),
            ("sauna-yangmeori", "SaunaYangmeoriPart",
             lambda root: towel(root, terry, roll, giant)),
        ):
            part = empty(name)
            path = MODELS / "parts" / (filename+("-giant" if giant else "")+".glb")
            attach(part)
            export(part, path)
            if not giant and filename != "sauna-yangmeori":
                copyfile(path, starter / filename / "model.glb")
            remove_tree(part)
    lamp = empty("MoodLampPart")
    mood_lamp(lamp)
    export(lamp, MODELS / "parts/mood-lamp.glb")
    remove_tree(lamp)
    wants_renders = "--models-only" not in sys.argv
    if wants_renders:
        scene, camera, floor = studio()
    with TemporaryDirectory(prefix="taenggeu-front-matte-") as temp_dir:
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
                render_expression(root)
                for label, angle, rise in views:
                    render(scene, camera, filename+"-"+label, angle, rise)
                if variant in ("fresh", "baked-naked", "giant"):
                    render_expression(root, "Happy", blush=True)
                    render(scene, camera, filename+"-happy", 0,.10)
                    render_expression(root, "Closed")
                    render(scene, camera, filename+"-closed", 0,.10)
                    render_expression(root)
                floor.hide_render = scene.render.film_transparent = True
                scene.cycles.samples = 8
                render(scene, camera, filename, 0, 0, directory=matte_dir)
                if variant == "giant":
                    render(scene, camera, filename+"-back", 180, 0, directory=matte_dir)
                floor.hide_render = scene.render.film_transparent = False
                scene.cycles.samples = 24
            remove_tree(root)
        if wants_renders:
            subprocess.run(["python3", str(Path(__file__).with_name("calibrate_reference.py")),
                            str(matte_dir)], check=True)
            for variant in ("fresh", "baked-naked", "giant"):
                giant = variant == "giant"
                suffix = "-giant" if giant else ""
                base = "taenggeu-"+("giant-30cm" if giant else variant)
                root = mount(MODELS / (base+".glb"))
                render_expression(root)
                group = root.children[0]
                slots = {ob.name: ob for ob in group.children}
                head, eyes = slots["Anchor_HeadTop"], slots["Anchor_EyeBridge"]
                bpy.context.view_layer.update()
                verify_floor(*[ob for ob in root.children if ob.name.startswith("Foot")])
                hat = mount_part("sauna-yangmeori"+suffix, head)
                verify_fit(hat, slots["BodyMesh"], slots["Slot_Face"], .003)
                for label, angle, rise in (("front",0,0), ("three-quarter",38,.54)):
                    render(scene, camera, base+"-sauna-yangmeori"+suffix+"-"+label,
                           angle, rise)
                remove_tree(hat)
                if variant != "baked-naked":
                    shell = slots["Slot_Shell"]
                    for ob in list(shell.children):
                        remove_tree(ob)
                    mount_part("yellow-jagged-shell"+suffix, shell)
                    glasses_part = mount_part("round-sunglasses"+suffix, eyes)
                    verify_fit(glasses_part, slots["BodyMesh"], slots["Slot_Face"], .004)
                    render(scene, camera, base+"-round-sunglasses"+suffix+"-three-quarter", 38,.54)
                    remove_tree(glasses_part)
                    mount_part("polka-dot-cap"+suffix, head)
                    render(scene, camera, base+"-polka-dot-cap"+suffix+"-three-quarter", 38,.54)
                remove_tree(root)
            lamp = mount_part("mood-lamp")
            bpy.context.view_layer.update()
            verify_floor(*[ob for ob in lamp.children if ob.name.startswith("LampFoot")])
            camera.data.ortho_scale = .76
            render(scene, camera, "mood-lamp-front", 0,.15, target=(0,0,.27))
            render(scene, camera, "mood-lamp-three-quarter", 30,.60, target=(0,0,.27))
            remove_tree(lamp)


if __name__ == "__main__":
    main()
