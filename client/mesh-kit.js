import * as T from 'three';

// One geometry library per arena; rigid stadium pieces share instance buffers.
export function makeShapes() {
  const box = new T.BoxGeometry(1, 1, 1);
  const ball = new T.SphereGeometry(1, 14, 10);
  const post = new T.CylinderGeometry(1, 1, 1, 12);
  const taper = new T.CylinderGeometry(0.77, 1, 1, 12);
  const cone = new T.ConeGeometry(1, 1, 7);
  const lowBall = new T.SphereGeometry(1, 7, 5);
  return { box, ball, post, taper, cone, lowBall };
}

export class Batch {
  constructor(shapes) {
    this.shapes = shapes;
    this.byGeometry = new Map();
    this.dummy = new T.Object3D();
  }
  add(shape, x, y, z, sx, sy, sz, color, rx = 0, ry = 0, rz = 0) {
    const geometry = typeof shape === 'string' ? this.shapes[shape] : shape;
    this.dummy.position.set(x, y, z);
    this.dummy.scale.set(sx, sy, sz);
    this.dummy.rotation.set(rx, ry, rz);
    this.dummy.updateMatrix();
    this.put(geometry, color);
  }
  bar(a, b, radius, color) {
    const start = new T.Vector3(...a);
    const end = new T.Vector3(...b);
    const delta = end.clone().sub(start);
    this.dummy.position.copy(start).lerp(end, 0.5);
    this.dummy.scale.set(radius, delta.length(), radius);
    this.dummy.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize());
    this.dummy.updateMatrix();
    this.put(this.shapes.post, color);
  }
  put(geometry, color) {
    if (!this.byGeometry.has(geometry)) this.byGeometry.set(geometry, []);
    this.byGeometry.get(geometry).push([this.dummy.matrix.clone(), color]);
  }
  finish(parent, material) {
    for (const [geometry, items] of this.byGeometry) {
      const mesh = new T.InstancedMesh(geometry, material, items.length);
      const color = new T.Color();
      items.forEach(([matrix, tint], i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, color.set(tint));
      });
      mesh.computeBoundingSphere();
      parent.add(mesh);
    }
    this.byGeometry.clear();
  }
}

export function canvasMap(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'), width, height);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function disposeTree(root) {
  const geometry = new Set(),
    materials = new Set(),
    textures = new Set();
  root.traverse((node) => {
    if (node.geometry) geometry.add(node.geometry);
    if (node.isInstancedMesh) node.dispose();
    if (node.isSkinnedMesh && node.skeleton) node.skeleton.dispose();
    if (node.material) (Array.isArray(node.material) ? node.material : [node.material]).forEach((m) => materials.add(m));
  });
  for (const mat of materials) {
    for (const value of Object.values(mat)) if (value?.isTexture) textures.add(value);
    mat.dispose();
  }
  for (const g of geometry) g.dispose();
  for (const t of textures) t.dispose();
}
