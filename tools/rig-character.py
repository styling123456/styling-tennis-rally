"""Blender 5.3: blender -b -P tools/rig-character.py -- gojo input.glb output.glb"""

import argparse
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

CONFIG = {
    'gojo': (1.95, 13000),
    'geto': (1.91, 13000),
    'itadori': (1.73, 3600),
}


def coords(mesh):
    xyz = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
    mesh.vertices.foreach_get('co', xyz)
    return xyz.reshape(-1, 3)


def import_body(path, height, yaw, budget):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    meshes = [obj for obj in bpy.context.scene.objects if obj.type == 'MESH']
    if not meshes:
        raise ValueError('The input contains no character mesh')
    transforms = [Matrix.Rotation(math.radians(yaw), 4, 'Z') @ obj.matrix_world for obj in meshes]
    for obj, transform in zip(meshes, transforms):
        obj.parent = None
        if obj.data.users > 1:
            obj.data = obj.data.copy()
        obj.data.transform(transform)
        obj.matrix_world = Matrix.Identity(4)
    for obj in list(bpy.context.scene.objects):
        if obj not in meshes:
            bpy.data.objects.remove(obj, do_unlink=True)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in meshes:
        obj.select_set(True)
    body = bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    xyz = coords(body.data)
    low, high = xyz.min(axis=0), xyz.max(axis=0)
    center = (high + low) / 2
    center[2] = low[2]
    factor = height / (high[2] - low[2])
    body.data.transform(Matrix.Scale(factor, 4) @ Matrix.Translation(Vector(-center)))
    # Hunyuan splits coincident vertices at UV and normal seams. Decimating
    # these as open boundaries tears holes; Blender stores the UVs per corner.
    topology = bmesh.new()
    topology.from_mesh(body.data)
    bmesh.ops.remove_doubles(topology, verts=list(topology.verts), dist=height * .00004)
    topology.to_mesh(body.data)
    topology.free()
    body.data.update()
    body.data.calc_loop_triangles()
    count = len(body.data.loop_triangles)
    if count > budget:
        modifier = body.modifiers.new('Mobile silhouette', 'DECIMATE')
        modifier.ratio = budget / count
        modifier.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    body.name = 'Character'
    body.vertex_groups.clear()
    body.data.calc_loop_triangles()
    print(f'MESH {count} -> {len(body.data.loop_triangles)} triangles')
    return body


def materials(body, role, height, texture_limit):
    textured = False
    for material in body.data.materials:
        if not material or not material.node_tree:
            continue
        for node in material.node_tree.nodes:
            if node.type != 'TEX_IMAGE' or not node.image:
                continue
            image = node.image
            w, h = image.size
            factor = min(1, texture_limit / max(w, h, 1))
            if factor < 1:
                image.scale(max(1, round(w * factor)), max(1, round(h * factor)))
                image.pack()
            if node.outputs['Color'].is_linked:
                textured = True
    if textured or body.data.color_attributes.active_color:
        return
    if len(body.data.materials) > 1:
        colors = [list(m.diffuse_color[:3]) for m in body.data.materials if m]
        if np.ptp(colors, axis=0).max() > .12:
            return
    # Some geometry-only models have no albedo. Use character colors in linear RGB.
    xyz = coords(body.data) / height
    x, y, z = xyz.T
    cloth = {'gojo': [.032, .040, .09], 'geto': [.024, .034, .065], 'itadori': [.025, .044, .09]}[role]
    color = np.tile([*cloth, 1], (len(xyz), 1)).astype(np.float32)
    def paint(mask, rgb):
        color[mask, :3] = rgb
    skin = [.81, .52, .37]
    paint((z < .09), [.085, .10, .14])
    paint((z < .027), [.45, .49, .52])
    paint((z > .806) & (z < .93), skin)
    paint((np.abs(x) > .31) & (z > .33) & (z < .84), skin)
    paint((z > .885) & ((z > .932) | (y > -.020)),
          {'gojo': [.75, .85, .95], 'geto': [.02, .018, .033], 'itadori': [.69, .21, .25]}[role])
    if role == 'gojo':
        paint((z > .862) & (z < .901), [.013, .016, .028])
    elif role == 'itadori':
        paint((z > .773) & (z < .825) & (np.abs(x) < .146), [.52, .024, .044])
    else:
        paint((z > .53) & (z < .635) & (np.abs(x) < .14), [.24, .15, .061])
    attrs = body.data.color_attributes
    attr = attrs.new(name='CharacterColor', type='BYTE_COLOR', domain='POINT')
    attr.data.foreach_set('color', color.ravel())
    attrs.active_color = attr
    material = bpy.data.materials.new(role + ' colors')
    material.use_nodes = True
    nodes = material.node_tree.nodes
    shader = nodes.get('Principled BSDF')
    vertex_color = nodes.new('ShaderNodeVertexColor')
    vertex_color.layer_name = attr.name
    material.node_tree.links.new(vertex_color.outputs['Color'], shader.inputs['Base Color'])
    shader.inputs['Roughness'].default_value = .8
    body.data.materials.clear()
    body.data.materials.append(material)
    print('MATERIAL geometry-only input, added character palette')


def landmarks(body, height):
    xyz = coords(body.data) / height
    x, y, z = xyz.T
    def middle_y(z0):
        band = (np.abs(x) < .07) & (abs(z - z0) < .04)
        return float(np.median(y[band])) if band.any() else 0.
    def core(z0):
        return Vector((0., middle_y(z0), z0))
    bones = {}
    def add(name, head, tail, parent=None):
        bones[name] = (head * height, tail * height, parent)
    for name, bottom, top, parent in [
        ('Hips', .493, .584, None), ('Spine', .584, .681, 'Hips'),
        ('Chest', .681, .792, 'Spine'), ('Neck', .792, .838, 'Chest'),
        ('Head', .838, .993, 'Neck'),
    ]:
        add(name, core(bottom), core(top), parent)
    for side, sign in [('Right', -1), ('Left', 1)]:
        # In a T/A-pose the extremal points to either side are the fingers.
        spread = sign * x
        arm = (z > .31) & (z < .855) & (spread > .115)
        outer = np.quantile(spread[arm], .995)
        tips = xyz[arm & (spread > outer - .015)]
        tip = Vector(np.median(tips, axis=0))
        shoulder = Vector((sign * .106, middle_y(.77), .769))
        elbow = shoulder.lerp(tip, .443)
        wrist = shoulder.lerp(tip, .805)
        if outer > .23:
            for joint, fraction in [(elbow, .443), (wrist, .805)]:
                band = arm & (abs(spread - abs(joint.x)) < .014) & (abs(z - joint.z) < .12)
                if band.any():
                    measured = Vector(np.median(xyz[band], axis=0))
                    joint.y = measured.y
                    joint.z = .30 * joint.z + .70 * measured.z
        add(side + 'Shoulder', core(.761), shoulder, 'Chest')
        add(side + 'Arm', shoulder, elbow, side + 'Shoulder')
        add(side + 'ForeArm', elbow, wrist, side + 'Arm')
        add(side + 'Hand', wrist, tip, side + 'ForeArm')
        leg = []
        for level in (.505, .278, .065):
            band = (abs(z - level) < .025) & (spread > .012) & (spread < .171)
            sample = np.median(xyz[band], axis=0) if band.any() else [sign * .063, 0., level]
            leg.append(Vector((sample[0], sample[1], level)))
        thigh, knee, ankle = leg
        toe = Vector((ankle.x, ankle.y - .081, .026))
        add(side + 'UpLeg', thigh, knee, 'Hips')
        add(side + 'Leg', knee, ankle, side + 'UpLeg')
        add(side + 'Foot', ankle, toe, side + 'Leg')
    return bones


def rig_body(body, bones, height):
    data = bpy.data.armatures.new('Tennis skeleton')
    arm = bpy.data.objects.new('Athlete', data)
    bpy.context.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    for name, (head, tail, parent) in bones.items():
        bone = data.edit_bones.new(name)
        bone.head, bone.tail = head, tail
        if parent:
            bone.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    xyz = coords(body.data) / height
    x, y, z = xyz.T
    weights = []
    for name, (head, tail, _) in bones.items():
        a, b = np.array(head) / height, np.array(tail) / height
        line = b - a
        t = np.clip((xyz - a) @ line / (line @ line), .07, .93)
        distance = np.sum((xyz - a - t[:, None] * line) ** 2, axis=1)
        sign = -1 if name.startswith('Right') else 1
        if name.endswith(('Arm', 'Hand', 'Shoulder')):
            distance += .065 * np.maximum(.115 - sign * x, 0)
            distance += .08 * np.maximum(z - .835, 0)
        if name.endswith(('Leg', 'Foot')):
            distance += np.where(z < .43, .20 * np.maximum(-sign * x, 0), 0)
        weights.append(-distance / (2 * .035 ** 2))
    logits = np.stack(weights, axis=1)
    nearest = np.argsort(logits, axis=1)[:, -4:]
    top = np.take_along_axis(logits, nearest, axis=1)
    top = np.exp(top - top.max(axis=1, keepdims=True))
    top[top < .008] = 0
    top /= top.sum(axis=1, keepdims=True)
    groups = [body.vertex_groups.new(name=n) for n in bones]
    for i, (indices, values) in enumerate(zip(nearest, top)):
        for group, weight in zip(indices, values):
            if weight:
                groups[group].add([i], float(weight), 'REPLACE')
    body.parent = arm
    modifier = body.modifiers.new('Athlete skin', 'ARMATURE')
    modifier.object = arm
    return arm


def ball_socket(arm, bones):
    wrist, tip, _ = bones['RightHand']
    palm = wrist.lerp(tip, .46)
    # In the resting fist the grip projects away from the thumb, towards play.
    forward = Vector((-.14, -.76, .64)).normalized()
    normal = (tip - wrist).normalized()
    normal = (normal - forward * normal.dot(forward)).normalized()
    blender_y = -normal
    orientation = Matrix([blender_y.cross(forward), blender_y, forward]).transposed().to_4x4()
    orientation.translation = palm
    obj = bpy.data.objects.new('RacketSocket.R', None)
    bpy.context.collection.objects.link(obj)
    obj.parent, obj.parent_type, obj.parent_bone = arm, 'BONE', 'RightHand'
    bpy.context.view_layer.update()
    obj.matrix_world = orientation
    bpy.context.view_layer.update()


# Upper-arm and forearm directions in Blender world space, with -Y towards the net.
GESTURE = {
    'guard':     ((-.55,-.25,-.80), (.30,-.92,.14), (.48,-.23,-.82), (-.38,-.90,.14)),
    'wind':      ((-.86,.31,-.32), (-.32,.90,.22), (.58,-.38,-.58), (.14,-.84,.28)),
    'fore':      ((-.83,-.42,-.33), (-.76,-.57,.21), (.36,.05,-.92), (.34,.22,-.69)),
    'cross':     ((.40,-.88,.23), (.80,-.22,.57), (.35,.10,-.91), (-.45,-.61,-.30)),
    'coil':      ((.32,-.78,-.47), (.87,-.08,.48), (.53,-.44,-.61), (-.31,-.94,.21)),
    'back':      ((.39,-.92,-.11), (.80,-.52,.18), (.72,-.49,-.28), (.30,-.95,.15)),
    'open':      ((-.72,-.49,.44), (-.52,.09,.84), (.47,.32,-.76), (.59,.36,-.56)),
    'trophy':    ((-.82,.28,.47), (.06,.70,.72), (.21,-.29,.94), (.09,-.17,.98)),
    'overhead':  ((-.29,-.33,.89), (-.15,-.30,.96), (.32,-.27,-.85), (-.39,-.80,.21)),
    'cheer':     ((-.38,-.31,-.84), (.56,-.60,.54), (.39,-.29,-.82), (-.52,-.65,.52)),
}

SWINGS = {
    'forehand': [(0,'guard'), (.25,'wind'), (.49,'fore'), (.74,'cross'), (1,'guard')],
    'backhand': [(0,'guard'), (.25,'coil'), (.49,'back'), (.75,'open'), (1,'guard')],
    'serve': [(0,'guard'), (.27,'trophy'), (.51,'overhead'), (.76,'cross'), (1,'guard')],
}


def directions(action, t):
    wave = math.sin(2 * math.pi * t)
    arms = GESTURE['guard']
    if action in SWINGS:
        poses = SWINGS[action]
        for (ta, a), (tb, b) in zip(poses, poses[1:]):
            if t <= tb:
                f = max(0, (t - ta) / (tb - ta))
                arms = tuple(Vector(u).lerp(Vector(v), f) for u, v in zip(GESTURE[a], GESTURE[b]))
                break
    elif action == 'cheer':
        arms = GESTURE['cheer']
    dirs = {}
    for i, (side, sign) in enumerate([('Right', -1), ('Left', 1)]):
        stride = (1 if i == 0 else -1) * wave
        upper, lower = arms[i * 2:i * 2 + 2]
        thigh, shin = (sign * .12, -.13, -1), (sign * .03, .13, -1)
        if action == 'run':
            thigh = (sign * .07, -.10 - .90 * stride, -.91)
            shin = (sign * .025, .26 - .68 * stride + .64 * max(-stride, 0), -.92)
            upper = (sign * .25, .77 * stride, -.87)
            lower = (sign * .13, -.74 + .38 * stride, .15 + .27 * stride)
        elif action == 'idle':
            upper, lower = (sign * .27, .06, -.99), (sign * .22, -.60 - wave * .06, -.80)
        elif action == 'cheer':
            thigh, shin = (sign * .17, -.96, -.19), (sign * .04, .16, -.99)
        else:
            thigh, shin = (sign * .25, -.25, -.94), (sign * .02, .25, -.95)
        dirs.update({side+'Arm':upper, side+'ForeArm':lower, side+'Hand':lower,
                     side+'UpLeg':thigh, side+'Leg':shin, side+'Foot':(sign*.065,-1,.04)})
    dirs['Chest'] = (0, -.16 if action in ('run','ready') else -.04, 1)
    dirs['Head'] = (0, -.025 + wave * .013, 1)
    return dirs


def pose(arm, action, t, frame=None):
    targets = directions(action, t)
    world = {}
    for bone in arm.data.bones:
        pb = arm.pose.bones[bone.name]
        basis = bone.matrix_local.to_quaternion()
        if bone.parent:
            parent = bone.parent
            basis = world[parent.name] @ parent.matrix_local.to_quaternion().inverted() @ basis
        q = Quaternion()
        if bone.name in targets:
            desired = basis.inverted() @ Vector(targets[bone.name]).normalized()
            q = Vector((0, 1, 0)).rotation_difference(desired)
        old = pb.rotation_quaternion.copy()
        q.make_compatible(old)
        pb.rotation_quaternion = q
        world[bone.name] = basis @ q
        if frame is not None and bone.name in targets:
            pb.keyframe_insert('rotation_quaternion', frame=frame, group=bone.name)
    hips = arm.pose.bones['Hips']
    wave = math.cos(2 * math.pi * t)
    bob = {'run': -.040 + .027 * math.cos(4 * math.pi * t),
           'ready': -.038 + .006 * wave, 'idle': .006 * wave}.get(action, -.027)
    hips.location = hips.bone.matrix_local.to_quaternion().inverted() @ Vector((0, 0, bob))
    if frame is not None:
        hips.keyframe_insert('location', frame=frame, group='Hips')
    bpy.context.view_layer.update()


def animate(arm):
    arm.animation_data_create()
    for name, frames in [('idle',48), ('run',18), ('ready',33), ('serve',18), ('forehand',15), ('backhand',15)]:
        clip = bpy.data.actions.new(name)
        clip.use_fake_user = True
        arm.animation_data.action = clip
        for frame in sorted({0, frames, *range(0, frames + 1, 2)}):
            pose(arm, name, frame / frames, frame)
    arm.animation_data.action = None
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('role', choices=CONFIG)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--yaw', type=float, default=0, help='Adjust facing around Blender Z in degrees')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])
    height, budget = CONFIG[args.role]
    body = import_body(args.source, height, args.yaw, budget)
    materials(body, args.role, height, 512 if args.role == 'itadori' else 1024)
    bones = landmarks(body, height)
    arm = rig_body(body, bones, height)
    if args.role == 'itadori':
        pose(arm, 'cheer', 0)
        bpy.context.view_layer.objects.active = body
        bpy.ops.object.modifier_apply(modifier=body.modifiers[-1].name)
        body.parent = None
        body.vertex_groups.clear()
        bpy.data.objects.remove(arm, do_unlink=True)
        body.data.transform(Matrix.Translation((0, 0, -float(coords(body.data)[:, 2].min()))))
    else:
        ball_socket(arm, bones)
        animate(arm)
    bpy.context.scene.render.fps = 30
    args.output.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(args.output), export_format='GLB',
        export_image_format='WEBP', export_image_quality=78, export_vertex_color='ACTIVE',
        export_animations=args.role != 'itadori', export_animation_mode='ACTIONS',
        export_anim_single_armature=True, export_merge_animation='ACTION',
        export_meshopt_compression_enable=True, export_yup=True)
    print(f'{args.role}: {args.output.stat().st_size:,} bytes')


if __name__ == '__main__':
    main()
