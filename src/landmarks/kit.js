// landmarks/kit.js: small shared helpers for landmark builders. Read-only for landmark agents (one agent per builder
// file; nobody edits this one while they run).

// The footprint (building.rings: [[x, z], ...] per ring, outer first) as a THREE.Shape, holes included.
export function footprintShape(THREE, rings, inset = 0) {
  const toV = r => r.map(([x, z]) => new THREE.Vector2(x, z));
  const shape = new THREE.Shape(toV(rings[0]));
  for (const h of rings.slice(1)) shape.holes.push(new THREE.Path(toV(h)));
  return shape;
}

// A prism over the footprint from y0 to y1 (world metres). Shape (x, z) is rotated so the prism stands up.
export function prism(THREE, rings, y0, y1) {
  return new THREE.ExtrudeGeometry(footprintShape(THREE, rings), { depth: y1 - y0, bevelEnabled: false, curveSegments: 1 })
    .rotateX(Math.PI / 2).translate(0, y1, 0);
}

// The stand-in every new landmark starts from: walls and a flat roof over the real footprint, one draw call.
export function placeholder({ THREE, building, paint, mergeGeometries, material }, wall = '#e3d3b5', roof = '#b9ae9c') {
  const { rings, base, top } = building;
  const geo = mergeGeometries([paint(prism(THREE, rings, base - 0.5, top), wall), paint(prism(THREE, rings, top, top + 0.25), roof)]);
  return new THREE.Mesh(geo, material);
}
