# VoidTV cards: the void room, made in Blender 5.2 (Bryan, 29 Nov 2026, from pictures: "C, void table"). Licence: GPL-2.0-or-later.
# Everything is made by rule in this file: no bought or downloaded models or pictures.
#   blender --background --factory-startup --python void.py -- space <dir>            the stars and cloud behind every screen
#   blender --background --factory-startup --python void.py -- table <dir>            the table, for a sideways screen
#   blender --background --factory-startup --python void.py -- table-tall <dir>       the table, for an upright screen
# then  python finish.py <dir>  adds the glow of the lights and writes the three .webp files the page loads.
# The stage is 100 by 56.25 units, or 64.5 by 103.2 upright (cards/table.css). Ten units are one Blender unit, and the camera looks
# straight down, so the felt in the picture lies where the page's .felt lies and no seat or card moves.
import bpy, math, random, sys

part, where = sys.argv[sys.argv.index('--') + 1:][:2]
TALL = part == 'table-tall'
W, H = (6.45, 10.32) if TALL else (10.0, 5.625)
FX, FY, FCY = (6.45 * .64 / 2, 10.32 * .62 / 2, 10.32 * .01) if TALL else (3.2, 5.625 * .54 / 2, 0.0)   # .felt: half its size, and how high
D = 15.0
CYAN, PINK = (.035, .50, 1), (1, .055, .48)

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene


def mat(name, color=(0, 0, 0), rough=.5, metal=0.0, coat=0.0, emit=None, power=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value, b.inputs['Metallic'].default_value, b.inputs['Coat Weight'].default_value = rough, metal, coat
    if emit:
        b.inputs['Emission Color'].default_value, b.inputs['Emission Strength'].default_value = (*emit, 1), power
    return m


def oval(name, rx, ry, thick, z, m, flat=1.0):
    """A round bar bent to an oval."""
    c = bpy.data.curves.new(name, 'CURVE')
    c.dimensions, c.bevel_depth, c.bevel_resolution = '3D', thick, 16
    s = c.splines.new('POLY')
    N = 720
    s.points.add(N - 1)
    for i in range(N):
        t = 2 * math.pi * i / N
        s.points[i].co = (rx * math.cos(t), ry * math.sin(t), 0, 1)
    s.use_cyclic_u, s.use_smooth = True, True
    o = bpy.data.objects.new(name, c)
    o.location, o.scale = (0, FCY, z), (1, 1, flat)
    c.materials.append(m)
    sc.collection.objects.link(o)


def light(name, kind, at, power, color, size, spot=None):
    d = bpy.data.lights.new(name, kind)
    d.energy, d.color = power, color
    if kind == 'AREA':
        d.shape, d.size = 'DISK', size
    else:
        d.shadow_soft_size, d.spot_size, d.spot_blend = size, math.radians(spot), 1.0
    o = bpy.data.objects.new(name, d)
    o.location = at
    t = bpy.data.objects.new(name + ' aim', None)
    t.location = (0, FCY, 0)
    sc.collection.objects.link(o)
    sc.collection.objects.link(t)
    k = o.constraints.new('TRACK_TO')
    k.target, k.track_axis, k.up_axis = t, 'TRACK_NEGATIVE_Z', 'UP_Y'


def camera(across, square=False):
    cam = bpy.data.cameras.new('camera')
    if square:
        cam.type, cam.ortho_scale = 'ORTHO', across
    else:
        cam.sensor_fit = 'VERTICAL' if TALL else 'HORIZONTAL'
        cam.angle = 2 * math.atan((across / 2) / D)
    o = bpy.data.objects.new('camera', cam)
    o.location = (0, 0, D)
    sc.collection.objects.link(o)
    sc.camera = o


world = bpy.data.worlds.new('dark')
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (.010, .013, .030, 1)
sc.world = world

if part == 'space':
    camera(16, True)
    sc.render.resolution_x, sc.render.resolution_y = 2560, 1600
    n = bpy.data.materials.new('cloud')
    n.use_nodes = True
    nt = n.node_tree
    nt.nodes.clear()
    co, no, ramp, em, o = (nt.nodes.new(k) for k in ('ShaderNodeTexCoord', 'ShaderNodeTexNoise', 'ShaderNodeValToRGB', 'ShaderNodeEmission', 'ShaderNodeOutputMaterial'))
    no.inputs['Scale'].default_value, no.inputs['Detail'].default_value, no.inputs['Distortion'].default_value = .17, 7, .5
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = .40, (.0018, .0022, .0050, 1)
    e[1].position, e[1].color = .80, (.032, .008, .046, 1)
    e.new(.58).color = (.0066, .0100, .0280, 1)
    nt.links.new(co.outputs['Object'], no.inputs['Vector'])
    nt.links.new(no.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], em.inputs['Color'])
    nt.links.new(em.outputs[0], o.inputs['Surface'])
    bpy.ops.mesh.primitive_plane_add(size=60)
    bpy.context.object.data.materials.append(n)
    # The stars: one mesh of small eight-sided balls, each its own size and colour.
    random.seed(11)
    P, F, K = [], [], []
    for _ in range(520):
        x, y, r = random.uniform(-8.2, 8.2), random.uniform(-5.2, 5.2), .0045 + abs(random.gauss(0, .0070))
        b = len(P)
        P += [(x + r, y, 1), (x - r, y, 1), (x, y + r, 1), (x, y - r, 1), (x, y, 1 + r), (x, y, 1 - r)]
        c = random.choice((0, 0, 0, 1, 2))
        for f in ((0, 2, 4), (2, 1, 4), (1, 3, 4), (3, 0, 4), (2, 0, 5), (1, 2, 5), (3, 1, 5), (0, 3, 5)):
            F.append(tuple(b + i for i in f))
            K.append(c)
    me = bpy.data.meshes.new('stars')
    me.from_pydata(P, [], F)
    for name, c, p in (('star white', (.8, .9, 1), .85), ('star cyan', (.25, .7, 1), .8), ('star pink', (1, .3, .7), .7)):
        me.materials.append(mat(name, emit=c, power=p))
    me.polygons.foreach_set('material_index', K)
    sc.collection.objects.link(bpy.data.objects.new('stars', me))
else:
    camera(H if TALL else W)
    sc.render.resolution_x, sc.render.resolution_y = (1290, 2064) if TALL else (2560, 1440)
    sc.render.film_transparent = True
    felt = mat('felt', (.016, .023, .085), .95)
    nt = felt.node_tree
    co, no, bump = nt.nodes.new('ShaderNodeTexCoord'), nt.nodes.new('ShaderNodeTexNoise'), nt.nodes.new('ShaderNodeBump')
    no.inputs['Scale'].default_value, no.inputs['Detail'].default_value = 300, 6
    bump.inputs['Strength'].default_value, bump.inputs['Distance'].default_value = .5, .02
    nt.links.new(co.outputs['Object'], no.inputs['Vector'])
    nt.links.new(no.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], nt.nodes['Principled BSDF'].inputs['Normal'])
    bpy.ops.mesh.primitive_cylinder_add(vertices=512, radius=1, depth=.1, location=(0, FCY, -.05))
    t = bpy.context.object
    t.scale = (FX + .05, FY + .05, 1)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    t.data.materials.append(felt)
    oval('printed line', FX * .86, FY * .80, .009, .004, mat('printed line', emit=(.05, .50, 1), power=.45), .3)
    oval('rail', FX + .23, FY + .23, .225, .05, mat('rail', (.011, .012, .022), .26, .35, .5), .7)
    oval('cyan light', FX + .015, FY + .015, .026, .17, mat('cyan light', emit=CYAN, power=1.15))
    oval('pink light', FX + .455, FY + .455, .026, .05, mat('pink light', emit=PINK, power=1.15))
    light('lamp', 'SPOT', (0, FCY, 6), 360, (.80, .88, 1), .7, 64)
    light('cyan side', 'AREA', (-7, 5, 3.4), 230, (.12, .55, 1), 7)
    light('pink side', 'AREA', (7, -5, 3.4), 230, (1, .10, .52), 7)

sc.render.engine = 'CYCLES'
sc.cycles.samples, sc.cycles.use_denoising, sc.cycles.seed = (32 if part == 'space' else 160), True, 4
try:
    bpy.ops.preferences.addon_enable(module='cycles')
except Exception:
    pass
cp = bpy.context.preferences.addons['cycles'].preferences
cp.compute_device_type = 'OPTIX'
cp.get_devices()
for d in cp.devices:
    d.use = d.type == 'OPTIX'
sc.cycles.device, sc.cycles.denoiser = 'GPU', 'OPTIX'
sc.view_settings.view_transform = 'Standard'
sc.render.image_settings.file_format, sc.render.image_settings.color_mode = 'PNG', 'RGB' if part == 'space' else 'RGBA'
sc.render.filepath = where + '/' + part + '.png'
bpy.ops.render.render(write_still=True)
print('DONE', part)
