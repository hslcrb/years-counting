"""Orthographic lacquer single for the 9:16 edit. Blender 4.3, Linux.
blender -b -t 2 -P reel/vinyl.py -- /tmp/vinyl.png [resolution] [samples]
Typeface: Nimbus Sans (fonts-urw-base35), Open Sans (fonts-open-sans).
"""

import sys
from math import cos, pi, sin
from pathlib import Path

import bpy
import numpy as np

args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
path = Path(args[0] if args else "vinyl.png").resolve()
bpy.ops.wm.read_factory_settings(use_empty=True)
s = bpy.context.scene
s.render.engine = "CYCLES"
s.cycles.samples = int(args[2]) if len(args) > 2 else 10
s.cycles.use_denoising = False
s.cycles.use_adaptive_sampling = False
s.cycles.max_bounces = 1
s.cycles.use_light_tree = False
s.render.threads_mode = "FIXED"
s.render.threads = 2
s.render.film_transparent = True
s.view_settings.view_transform = "Standard"
s.render.resolution_x = s.render.resolution_y = int(args[1]) if len(args) > 1 else 1800
s.render.resolution_percentage = 100
s.render.image_settings.file_format = "PNG"
s.render.image_settings.color_mode = "RGBA"
s.render.filepath = str(path)
rng = np.random.default_rng(2027)
bpy.ops.object.camera_add(location=(0, 0, 4))
cam = bpy.context.object
cam.data.type = "ORTHO"
cam.data.ortho_scale = 2.04545
s.camera = cam


def material(name, color=None, grain=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes = m.node_tree.nodes
    link = m.node_tree.links.new
    nodes.clear()
    out = nodes.new("ShaderNodeOutputMaterial")
    emit = nodes.new("ShaderNodeEmission")
    link(emit.outputs[0], out.inputs["Surface"])
    if color is not None:
        emit.inputs["Color"].default_value = (*color, 1)
    else:
        attr = nodes.new("ShaderNodeAttribute")
        attr.attribute_name = "Reflection"
        link(attr.outputs[0], emit.inputs[0])
    if grain:
        loc = nodes.new("ShaderNodeTexCoord")
        n = nodes.new("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value = 620
        n.inputs["Detail"].default_value = 1.8
        link(loc.outputs["Object"], n.inputs["Vector"])
        strength = nodes.new("ShaderNodeMath")
        strength.operation = "MULTIPLY_ADD"
        strength.inputs[1].default_value = grain
        strength.inputs[2].default_value = 1 - grain / 2
        link(n.outputs[0], strength.inputs[0])
        link(strength.outputs[0], emit.inputs[1])
    return m


def mesh(name, verts, faces, mat):
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, [], faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    s.collection.objects.link(obj)
    data.materials.append(mat)
    return obj


def lathe(name, profile, mat, colors, n=600):
    # Interpolate the analytic reflection continuously on the turned surface.
    a = np.arange(n) * 2 * pi / n
    vertices, rows = [], []
    for r, z, *params in profile:
        vertices.append(np.stack([r * np.cos(a), r * np.sin(a), np.full(n, z)], axis=1))
        rows.append(colors(a, r, *params))
    indices = np.arange((len(profile) - 1) * n)
    side = np.where(indices % n == n - 1, indices - n + 1, indices + 1)
    faces = np.stack([indices, indices + n, side + n, side], axis=1)
    obj = mesh(name, np.concatenate(vertices).tolist(), faces.tolist(), mat)
    attr = obj.data.color_attributes.new("Reflection", "FLOAT_COLOR", "POINT")
    rgba = np.ones((len(profile) * n, 4), dtype=np.float32)
    rgba[:, :3] = np.concatenate(rows)
    attr.data.foreach_set("color", rgba.ravel())
    return obj


def glint(a, axis, spread):
    return np.exp((np.cos(a - axis) - 1) / spread**2)[:, None]


def lacquer(a, r, gain, rim=0):
    # Long, soft streaks come from grazing incidence on the raised groove wall.
    # Apply the wedge in object space. A compositor may rotate just the label.
    t = a + 0.029 * np.cos(r * 7)
    base = np.array([0.0014, 0.0021, 0.0054])
    reflection = glint(t, 2.25, 0.26) * [0.073, 0.104, 0.161]
    reflection += glint(t, 2.11, 0.094) * [0.187, 0.239, 0.328]
    reflection += glint(t, 2.19, 0.029) * [0.107, 0.154, 0.22]
    reflection += glint(t, 2.49, 0.065) * [0.024, 0.068, 0.20]
    reflection += glint(t, 2.76, 0.095) * [0.014, 0.020, 0.055]
    reflection += glint(t, 1.24, 0.065) * [0.014, 0.037, 0.094]
    reflection += glint(t, -0.91, 0.19) * [0.068, 0.107, 0.198]
    reflection += glint(t, -0.8, 0.085) * [0.119, 0.197, 0.335]
    reflection += glint(t, -0.54, 0.036) * [0.033, 0.045, 0.084]
    reflection += glint(t, -2.41, 0.165) * [0.008, 0.030, 0.095]
    reflection += glint(t, -2.31, 0.026) * [0.017, 0.053, 0.16]
    reflection += glint(t, 0.54, 0.23) * [0.008, 0.017, 0.047]
    reflection += glint(t, 0.45, 0.035) * [0.024, 0.040, 0.08]
    reflection += glint(t, -1.7, 0.09) * [0.025, 0.028, 0.037]
    reflection += [0.0038, 0.005, 0.012]
    reflection *= (0.95 + 0.13 * sin(10 * r)) * gain
    return (
        base
        + reflection
        + rim * (glint(t, 2.6, 0.73) + glint(t, -0.35, 0.53) + 0.095) * [0.51, 0.70, 1.0]
    )


# A six-band microgroove pressing, lead-out, raised lip and visible center hole.
profile = [
    (0.022, -0.015, 0.12),
    (0.0223, 0.003, 0.4),
    (0.024, 0.004, 0.25),
    (0.383, 0.003, 0.12),
    (0.387, 0.005, 0.6),
    (0.39, 0.006, 1.3, 0.18),
    (0.393, 0.001, 0.21),
    (0.402, 0.001, 0.3),
    (0.403, 0.002, 0.52, 0.21),
    (0.405, 0.001, 0.09),
    (0.434, 0.001, 0.26),
    (0.436, 0.002, 0.4, 0.25),
    (0.437, 0.001, 0.08),
    (0.442, 0.001, 0.78),
    (0.443, 0.001, 0.1),
]
for k in range(145):
    r = 0.445 + 0.00365 * k
    g = rng.uniform(0.66, 1.39)
    if k in (15, 38, 65, 82, 112, 134):
        profile.extend([(r, 0.002, 0.11), (r + 0.0007, 0.002, 1.8, 0.27), (r + 0.0018, 0.001, 0.05)])
    else:
        profile.extend(
            [(r, 0.0018, 0.38 * g), (r + 0.0013, 0.002, 1.25 * g), (r + 0.0021, 0.001, 1.11 * g)]
        )
profile.extend(
    [
        (0.976, 0.002, 0.25),
        (0.977, 0.002, 1.1),
        (0.979, 0.002, 0.18),
        (0.983, 0.002, 0.13),
        (0.984, 0.002, 1.0, 0.27),
        (0.986, 0.003, 0.27),
        (0.99, 0.005, 0.18),
        (0.992, 0.007, 1.2, 0.5),
        (0.994, 0.008, 0.21),
        (0.996, 0.007, 0.08),
        (0.997, 0.005, 0.77, 0.52),
        (0.999, 0.003, 0.4, 0.1),
        (1.0, -0.007, 0.47, 0.08),
        (1.0, -0.015, 0.09),
        (0.022, -0.015, 0.1),
    ]
)
lathe("01 • Cut lacquer", profile, material("Directional lacquer", grain=0.33), lacquer)


def blue(a, r, pale):
    color = np.array([0.007, 0.054, 0.82]) + glint(a, 2.5, 1.15) * [0.021, 0.093, 0.16]
    color += glint(a, -1.2, 0.65) * [0.001, -0.013, -0.29]
    return (1.0 - pale) * color + pale * np.array([0.70, 0.91, 1.0])


paper = [
    (0.0223, 0.007, 0.08),
    (0.0234, 0.008, 0.73),
    (0.025, 0.009, 0),
    (0.338, 0.009, 0.0),
    (0.365, 0.009, 0.07),
    (0.375, 0.009, 0.35),
    (0.381, 0.009, 0.80),
    (0.383, 0.008, 0.35),
    (0.385, 0.003, 0.02),
]
lathe("02 • Cobalt label", paper, material("Cobalt paper", grain=0.95), blue)
white = material("Frost white", (0.94, 0.98, 1.0))
ice = material("Ice foil", (0.39, 0.68, 1.0))
ink = material("Ink", (0.001, 0.008, 0.095))


def band(r, w, mat=white):
    verts, faces = [], []
    count = 640
    for j in range(count):
        a = 2 * pi * j / count
        for p in [r - w / 2, r + w / 2]:
            verts.append((cos(a) * p, sin(a) * p, 0.010))
        faces.append((2 * j, 2 * j + 1, (2 * j + 3) % (count * 2), (2 * j + 2) % (count * 2)))
    mesh("Label • concentric rule", verts, faces, mat)


band(0.365, 0.0024)
band(0.349, 0.00125, ice)
band(0.064, 0.0021, ice)
band(0.058, 0.001, ice)
band(0.026, 0.0026, ink)
band(0.032, 0.0015, white)


def polygon(name, xy, mat):
    mesh(name, [(x, y, 0.011) for x, y in xy], [tuple(range(len(xy)))], mat)


def line(x, y, w, h, mat):
    polygon("Label • rule", [(x - w, y - h), (x + w, y - h), (x + w, y + h), (x - w, y + h)], mat)


def star(x, y, r, mat=white):
    polygon(
        "Label • twinkle",
        [
            (
                x + r * cos(j * pi / 4) * (1 if j % 2 == 0 else 0.29),
                y + r * sin(j * pi / 4) * (1 if j % 2 == 0 else 0.29),
            )
            for j in range(8)
        ],
        mat,
    )


fonts = {
    k: bpy.data.fonts.load(v)
    for k, v in [
        ("sans", "/usr/share/fonts/opentype/urw-base35/NimbusSans-Bold.otf"),
        ("heavy", "/usr/share/fonts/truetype/open-sans/OpenSans-ExtraBold.ttf"),
    ]
}


def text(body, x, y, width, tracking=1, face="sans", mat=white):
    bpy.ops.object.text_add(location=(x, y, 0.012))
    o = bpy.context.object
    o.name = "Letterpress • " + body
    o.data.font = fonts[face]
    o.data.body = body
    o.data.space_character = tracking
    o.data.align_x = "CENTER"
    o.data.align_y = "CENTER"
    o.data.resolution_u = 14
    o.data.materials.append(mat)
    bpy.context.view_layer.update()
    scale = width / o.dimensions.x
    bounds = np.asarray(o.bound_box)
    o.location.x -= scale * (bounds[:, 0].min() + bounds[:, 0].max()) / 2
    o.location.y -= scale * (bounds[:, 1].min() + bounds[:, 1].max()) / 2
    o.scale = (scale, scale, scale)


text("NEW YEAR", 0, 0.259, 0.225, 1.55)
text("2027", 0, 0.151, 0.485, 0.954, "heavy")
for k in [-1, 1]:
    line(0.213 * k, 0.038, 0.105, 0.0008, ice)
    line(0.213 * k, -0.038, 0.105, 0.0008, ice)
text("SIDE A", -0.212, 0, 0.134, 1.23)
text("00 : 00", 0.212, 0, 0.134, 1.15)
text("SEOUL", 0, -0.137, 0.267, 1.42)
text("THE FIRST SONG", 0, -0.192, 0.237, 1.32, "sans", ice)
for j in range(3):
    star((j - 1) * 0.065, -0.267, 0.03 if j == 1 else 0.015)
for k in [-1, 1]:
    star(k * 0.162, 0.259, 0.0135)
    star(k * 0.202, -0.139, 0.0185)
bpy.ops.render.render(write_still=True)
