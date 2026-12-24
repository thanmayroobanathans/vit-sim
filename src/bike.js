// bike.js: a low-poly campus bicycle in rig space (faces -Z, ground at y 0), built from ride.js's numbers.
// Four meshes on the shared vertex-colour material: the frame (with saddle and bars), two wheels that spin, and the
// crank with pedals that turns with the rider's legs. About 1.6k triangles, 4 draw calls, shown only while riding.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { solidMaterial, paint } from './look.js';
import { BIKE } from './ride.js';

const FRAME = '#1f6f78', METAL = '#9aa0a6', TYRE = '#1b1b1d', SADDLE = '#2a2421', GRIP = '#2a2421';

// a round tube between two points (z, y) at x
function tube(a, b, r, hex, x = 0, seg = 6) {
  const A = new THREE.Vector3(x, a[1], a[0]), B = new THREE.Vector3(x, b[1], b[0]), len = A.distanceTo(B);
  const g = new THREE.CylinderGeometry(r, r, len, seg, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()));
  g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  return paint(g.toNonIndexed(), hex);
}
const box = (w, h, d, x, y, z, hex) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed(), hex);
const flat = g => { g.deleteAttribute('uv'); g.computeVertexNormals(); return g; };

function wheel(R) { // around its own hub, in the y-z plane
  const parts = [paint(new THREE.TorusGeometry(R - 0.02, 0.028, 5, 20).rotateY(Math.PI / 2).toNonIndexed(), TYRE),
    paint(new THREE.TorusGeometry(R - 0.055, 0.01, 3, 20).rotateY(Math.PI / 2).toNonIndexed(), METAL),
    paint(new THREE.CylinderGeometry(0.03, 0.03, 0.1, 6).rotateZ(Math.PI / 2).toNonIndexed(), METAL)];
  for (let k = 0; k < 6; k++) { // spokes: three thin bars through the hub
    const a = (k * Math.PI) / 6;
    if (k % 2) continue;
    parts.push(tube([Math.sin(a) * (R - 0.06), Math.cos(a) * (R - 0.06)], [-Math.sin(a) * (R - 0.06), -Math.cos(a) * (R - 0.06)], 0.006, METAL, 0, 3));
  }
  return mergeGeometries(parts.map(flat));
}

export function buildBike() {
  const R = BIKE.wheelR, bb = BIKE.bb, rear = [0.52, R], front = [-0.58, R];
  const seat = [0.17, 0.86], head = [-0.44, 0.84], headLow = [-0.47, 0.72];
  const frame = mergeGeometries([
    tube(seat, head, 0.022, FRAME),                       // top tube
    tube(headLow, bb, 0.026, FRAME),                      // down tube
    tube(bb, [seat[0] - 0.01, seat[1] + 0.02], 0.024, FRAME), // seat tube
    tube([head[0] + 0.01, head[1] + 0.04], [headLow[0] - 0.01, headLow[1] - 0.04], 0.03, FRAME), // head tube
    ...[-0.06, 0.06].flatMap(x => [tube(bb, rear, 0.014, FRAME, x), tube(seat, rear, 0.013, FRAME, x), // stays
      tube(headLow, front, 0.014, METAL, x)]),             // fork legs
    tube([seat[0] + 0.02, seat[1]], [seat[0] + 0.03, 0.95], 0.014, METAL), // seat post
    box(0.14, 0.045, 0.26, 0, 0.97, seat[0] + 0.03, SADDLE), // saddle
    tube([head[0], head[1]], [head[0] - 0.02, 1.04], 0.016, METAL), // stem
    paint(new THREE.CylinderGeometry(0.014, 0.014, 0.56, 6).rotateZ(Math.PI / 2).translate(0, 1.04, head[0] - 0.06).toNonIndexed(), METAL), // bar
    ...[-0.25, 0.25].map(x => paint(new THREE.CylinderGeometry(0.02, 0.02, 0.1, 6).rotateZ(Math.PI / 2).translate(x, 1.04, head[0] - 0.06).toNonIndexed(), GRIP)),
    box(0.06, 0.012, 0.3, 0, R + 0.06, rear[0] + 0.02, FRAME), // rear mudguard, a flat strip
    box(0.16, 0.012, 0.22, 0, 0.62, rear[0] - 0.02, METAL),    // carrier
  ].map(flat));
  const crank = mergeGeometries([
    paint(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 10).rotateZ(Math.PI / 2).translate(0.05, 0, 0).toNonIndexed(), METAL), // chainring
    // at crank angle 0 the right (+x) pedal is at the top and the left at the bottom, as in ride.js pedalAt()
    box(0.02, BIKE.crank, 0.03, 0.09, BIKE.crank / 2, 0, METAL), box(0.02, BIKE.crank, 0.03, -0.09, -BIKE.crank / 2, 0, METAL),
    box(0.09, 0.02, 0.06, 0.14, BIKE.crank, 0, TYRE), box(0.09, 0.02, 0.06, -0.14, -BIKE.crank, 0, TYRE), // pedals
  ].map(flat));

  const mat = solidMaterial(), group = new THREE.Group();
  group.add(new THREE.Mesh(frame, mat));
  const wheels = [rear, front].map(p => { const m = new THREE.Mesh(wheel(R), mat); m.position.set(0, p[1], p[0]); group.add(m); return m; });
  const crankMesh = new THREE.Mesh(crank, mat); crankMesh.position.set(0, bb[1], bb[0]); group.add(crankMesh);
  group.visible = false;
  return {
    group,
    // dist: metres ridden this frame (wheel spin); crankA: the crank angle the legs use
    update(dist, crankA) {
      for (const w of wheels) w.rotation.x -= dist / R;
      crankMesh.rotation.x = -crankA; // pedalAt(): the right pedal starts at the top and comes forward
    },
  };
}
