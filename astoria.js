// Real Astoria, Queens, New York - built from OpenStreetMap data.
// (c) OpenStreetMap contributors, ODbL.
// Proof of concept: one real neighbourhood, built from the real OSM
// footprints, heights and road lines in astoria-data.js. It sits
// alongside the procedural city; it does not replace it. Facade detail
// is procedural; the footprints, heights, roads and shop names are real.
// Author: Moshood Sodiq Olasunkanmi
import * as THREE from 'three';
import { ASTORIA_DATA } from './astoria-data.js';
import { addBoxCollider } from './player.js';

// The clip the data was fetched in, in local metres (north is -z,
// east is +x). Roads that run past the edge are clipped to this rect
// here, because the OSM API returns a way whole when any of its nodes
// falls inside the box.
export const ASTORIA_CLIP = { x0: -300, x1: 300, z0: -127, z1: 127 };
// Spawn on 30th Avenue, the main avenue through the clip, facing
// south-east along it toward Steinway Street. (Forward is
// (-sin yaw, -cos yaw), so yaw -2.12 faces south-east.)
export const ASTORIA_SPAWN = { x: -30, z: -6, yaw: -2.12 };
// The parked car waits at the kerb on 30th Avenue, facing south-east
// along it, so the drive out runs forward toward the south edge.
// (A car faces (sin yaw, cos yaw): yaw 1.02 faces south-east. The
// player's yaw for the same facing is -2.12, because the camera looks
// along -Z while the car model faces +Z.)
export const ASTORIA_CAR_SPOT = { x: -24.9, z: -13.4, yaw: 1.02 };

// ---------- Geometry builder ----------
// Accumulates quads and whole THREE geometries into one BufferGeometry,
// so the whole neighbourhood renders in a handful of draw calls.
class GeoBuilder {
  constructor() {
    this.pos = []; this.nor = []; this.uv = []; this.col = [];
    this.idx = []; this.v = 0; this.hasColor = false;
  }
  addQuad(a, b, c, d, n, uvs, color) {
    const base = this.v;
    for (const p of [a, b, c, d]) this.pos.push(p[0], p[1], p[2]);
    for (let i = 0; i < 4; i++) this.nor.push(n[0], n[1], n[2]);
    if (uvs) for (const t of uvs) this.uv.push(t[0], t[1]);
    else for (let i = 0; i < 4; i++) this.uv.push(0, 0);
    if (color) {
      this.hasColor = true;
      for (let i = 0; i < 4; i++) this.col.push(color[0], color[1], color[2]);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.v += 4;
  }
  addGeometry(geo, matrix, color) {
    const p = geo.attributes.position;
    const n = geo.attributes.normal;
    const u = geo.attributes.uv;
    const base = this.v;
    const v3 = new THREE.Vector3();
    const n3 = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v3.fromBufferAttribute(p, i);
      if (matrix) v3.applyMatrix4(matrix);
      this.pos.push(v3.x, v3.y, v3.z);
      if (n) {
        n3.fromBufferAttribute(n, i);
        if (matrix) n3.transformDirection(matrix);
        this.nor.push(n3.x, n3.y, n3.z);
      } else this.nor.push(0, 1, 0);
      if (u) this.uv.push(u.getX(i), u.getY(i));
      else this.uv.push(0, 0);
      if (color) {
        this.hasColor = true;
        this.col.push(color[0], color[1], color[2]);
      }
    }
    if (geo.index) {
      const ia = geo.index.array;
      for (let i = 0; i < ia.length; i++) this.idx.push(ia[i] + base);
    } else {
      for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    }
    this.v += p.count;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.hasColor) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return g;
  }
}

// ---------- Facade textures ----------
// One canvas tile per material: a base colour, floor bands, a grid of
// framed windows with sills, some lit. The tile stands for 12 m wide
// by 9 m tall (repeat 1/12, 1/9), so windows sit about 3 m apart, the
// way they do on a real Astoria rowhouse. The emissive canvas holds
// only the lit windows, so at night just the windows glow.
function astoriaFacadeTexture(base, cols, rows, lit) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  const e = document.createElement('canvas');
  e.width = 256; e.height = 256;
  const eg = e.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  eg.fillStyle = '#000000'; eg.fillRect(0, 0, 256, 256);
  g.fillStyle = 'rgba(0,0,0,0.12)';
  for (let r = 0; r <= rows; r++) g.fillRect(0, (r * 256) / rows - 2, 256, 4);
  const cw = 256 / cols, ch = 256 / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const x = col * cw + cw * 0.18, y = r * ch + ch * 0.2;
      const w = cw * 0.64, h = ch * 0.55;
      g.fillStyle = 'rgba(255,255,255,0.85)';
      g.fillRect(x - 2, y - 2, w + 4, h + 4);
      const isLit = Math.random() < lit;
      g.fillStyle = isLit ? '#ffd27a' : '#2a3542';
      g.fillRect(x, y, w, h);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(x - 2, y + h + 2, w + 4, 3);
      if (isLit) { eg.fillStyle = '#ffca6a'; eg.fillRect(x, y, w, h); }
    }
  }
  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1 / 12, 1 / 9);
  const emissiveMap = new THREE.CanvasTexture(e);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.repeat.set(1 / 12, 1 / 9);
  return { map, emissiveMap };
}

function facadeMaterial(base, cols, rows, lit) {
  const tex = astoriaFacadeTexture(base, cols, rows, lit);
  return new THREE.MeshStandardMaterial({
    map: tex.map,
    emissiveMap: tex.emissiveMap,
    emissive: 0xffc46b,
    emissiveIntensity: 0,
    roughness: 0.9,
    metalness: 0.05,
  });
}

// Facade material by OSM building type. Garages get a plain concrete
// material with no windows.
const FACADE_BY_TYPE = {
  apartments: () => facadeMaterial('#8a5a44', 5, 4, 0.25),
  terrace: () => facadeMaterial('#b8a88a', 4, 3, 0.3),
  yes: () => facadeMaterial('#5a6a7a', 6, 5, 0.2),
  retail: () => facadeMaterial('#a88a5a', 4, 2, 0.4),
};
const GARAGE_MAT = new THREE.MeshStandardMaterial({ color: 0x7a7a76, roughness: 0.95 });
const ROOF_MAT = new THREE.MeshStandardMaterial({ color: 0x3f3f44, roughness: 0.95 });
const GROUND_MAT = new THREE.MeshStandardMaterial({ color: 0x8a8a80, roughness: 1 });
const ASPHALT_MAT = new THREE.MeshStandardMaterial({ color: 0x2e2e33, roughness: 1 });
const PATH_MAT = new THREE.MeshStandardMaterial({ color: 0x9a9a92, roughness: 1 });
const DASH_MAT = new THREE.MeshBasicMaterial({ color: 0xd8c25a });
const FURNITURE_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });

// ---------- Small helpers ----------
function polyCentroid(poly) {
  let cx = 0, cz = 0;
  for (const p of poly) { cx += p[0]; cz += p[1]; }
  return [cx / poly.length, cz / poly.length];
}

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1];
    const xj = poly[j][0], zj = poly[j][1];
    if ((zi > z) !== (zj > z)) {
      const xAtZ = ((xj - xi) * (z - zi)) / (zj - zi) + xi;
      if (x < xAtZ) inside = !inside;
    }
  }
  return inside;
}

function pointInAnyBuilding(x, z, buildings) {
  for (const b of buildings) {
    if (pointInPoly(x, z, b.poly)) return true;
  }
  return false;
}

// Cohen-Sutherland clip of one segment against the clip rect.
// Returns [x0, z0, x1, z1] or null when the segment misses the rect.
function clipSegment(x0, z0, x1, z1) {
  const C = ASTORIA_CLIP;
  const INSIDE = 0, LEFT = 1, RIGHT = 2, TOP = 4, BOTTOM = 8;
  const code = (x, z) => {
    let c = INSIDE;
    if (x < C.x0) c |= LEFT;
    else if (x > C.x1) c |= RIGHT;
    if (z < C.z0) c |= TOP;
    else if (z > C.z1) c |= BOTTOM;
    return c;
  };
  let a = [x0, z0], b = [x1, z1];
  let c0 = code(a[0], a[1]), c1 = code(b[0], b[1]);
  for (let i = 0; i < 8; i++) {
    if ((c0 | c1) === 0) return [a[0], a[1], b[0], b[1]];
    if (c0 & c1) return null;
    const c = c0 ? c0 : c1;
    let x, z;
    if (c & TOP) {
      z = C.z0;
      x = a[0] + ((b[0] - a[0]) * (C.z0 - a[1])) / (b[1] - a[1]);
    } else if (c & BOTTOM) {
      z = C.z1;
      x = a[0] + ((b[0] - a[0]) * (C.z1 - a[1])) / (b[1] - a[1]);
    } else if (c & RIGHT) {
      x = C.x1;
      z = a[1] + ((b[1] - a[1]) * (C.x1 - a[0])) / (b[0] - a[0]);
    } else {
      x = C.x0;
      z = a[1] + ((b[1] - a[1]) * (C.x0 - a[0])) / (b[0] - a[0]);
    }
    if (c === c0) { a = [x, z]; c0 = code(x, z); }
    else { b = [x, z]; c1 = code(x, z); }
  }
  return null;
}

// One road strip for a segment, at height y, in the given builder.
function addRoadQuad(builder, x0, z0, x1, z1, w, y) {
  const dx = x1 - x0, dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.05) return;
  const px = (-dz / len) * (w / 2), pz = (dx / len) * (w / 2);
  builder.addQuad(
    [x0 + px, y, z0 + pz], [x1 + px, y, z1 + pz],
    [x1 - px, y, z1 - pz], [x0 - px, y, z0 - pz],
    [0, 1, 0],
    [[0, 0], [len, 0], [len, w], [0, w]]
  );
}

// Dashed centre line along a segment: a 3 m dash every 6 m.
function addDashes(builder, x0, z0, x1, z1) {
  const dx = x1 - x0, dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 6) return;
  const ux = dx / len, uz = dz / len;
  const px = -uz * 0.09, pz = ux * 0.09;
  let d = 1.5;
  while (d + 1.5 <= len) {
    const cx0 = x0 + ux * (d - 1.5), cz0 = z0 + uz * (d - 1.5);
    const cx1 = x0 + ux * (d + 1.5), cz1 = z0 + uz * (d + 1.5);
    builder.addQuad(
      [cx0 + px, 0.04, cz0 + pz], [cx1 + px, 0.04, cz1 + pz],
      [cx1 - px, 0.04, cz1 - pz], [cx0 - px, 0.04, cz0 - pz],
      [0, 1, 0], null
    );
    d += 6;
  }
}

// Wall quads for one building footprint, into the given builder.
// UV u runs along each wall in metres, v is the height in metres, so
// the facade tile (12 m by 9 m) repeats at real-world scale.
function addBuildingWalls(builder, poly, h) {
  const pts = poly.slice();
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  if (pts.length < 3) return;
  const cen = polyCentroid(pts);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    let nx = -dz / len, nz = dx / len;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    if ((mx - cen[0]) * nx + (mz - cen[1]) * nz < 0) { nx = -nx; nz = -nz; }
    let A = a, B = b;
    if ((-dz) * nx + dx * nz < 0) { A = b; B = a; }
    builder.addQuad(
      [A[0], 0, A[1]], [B[0], 0, B[1]],
      [B[0], h, B[1]], [A[0], h, A[1]],
      [nx, 0, nz],
      [[0, 0], [len, 0], [len, h], [0, h]]
    );
  }
}

// Flat roof for one building footprint, into the given builder.
function addBuildingRoof(builder, poly, h) {
  const pts = poly.slice();
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  if (pts.length < 3) return;
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], -pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], -pts[i][1]);
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  const m = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
  m.setPosition(0, h, 0);
  builder.addGeometry(geo, m, null);
  geo.dispose();
}

// Points along a polyline every `step` metres, offset `offset` metres
// to the left of the direction of travel. Used for street trees and lamps.
function samplePolyline(pts, step, offset, start) {
  const out = [];
  let acc = 0, next = start === undefined ? step / 2 : start;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.01) continue;
    const ux = dx / len, uz = dz / len;
    const lx = -uz, lz = ux;
    while (next <= acc + len) {
      const t = next - acc;
      out.push([a[0] + ux * t + lx * offset, a[1] + uz * t + lz * offset]);
      next += step;
    }
    acc += len;
  }
  return out;
}

// A shop sign board: a dark board with a gold frame and the real shop
// name, mounted flat on the nearest wall of the nearest building.
function shopBoardTexture(name) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 160;
  const g = c.getContext('2d');
  g.fillStyle = '#1a2a44'; g.fillRect(0, 0, 512, 160);
  g.strokeStyle = '#ffd166'; g.lineWidth = 6; g.strokeRect(6, 6, 500, 148);
  g.fillStyle = '#ffffff';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = 44;
  g.font = 'bold ' + size + 'px sans-serif';
  while (g.measureText(name).width > 470 && size > 16) {
    size -= 2;
    g.font = 'bold ' + size + 'px sans-serif';
  }
  g.fillText(name, 256, 84);
  return new THREE.CanvasTexture(c);
}

function nearestWallPoint(x, z, buildings) {
  let best = null;
  for (const b of buildings) {
    const poly = b.poly;
    const cen = polyCentroid(poly);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], c = poly[(i + 1) % poly.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const L2 = dx * dx + dz * dz;
      let t = L2 === 0 ? 0 : (((x - a[0]) * dx + (z - a[1]) * dz) / L2);
      t = Math.max(0, Math.min(1, t));
      const px = a[0] + t * dx, pz = a[1] + t * dz;
      const d = Math.hypot(x - px, z - pz);
      if (!best || d < best.d) {
        const len = Math.sqrt(L2) || 1;
        let nx = -dz / len, nz = dx / len;
        const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
        if ((mx - cen[0]) * nx + (mz - cen[1]) * nz < 0) { nx = -nx; nz = -nz; }
        best = { d, x: px, z: pz, nx, nz };
      }
    }
  }
  return best;
}

// ---------- The builder ----------
// Builds the real Astoria group from ASTORIA_DATA and adds it to the
// scene. Returns the group plus everything the game needs to walk it:
// colliders, walk bounds, spawn, car spot, window materials for the
// night glow, and a meta summary for the harness probe.
export function buildAstoriaReal(scene) {
  const data = ASTORIA_DATA;
  const group = new THREE.Group();
  group.name = 'astoriaReal';
  const colliders = [];
  const windowMats = [];
  const lampMats = [];
  const meta = {
    source: data.source,
    bbox: data.bbox,
    buildings: 0,
    buildingTypes: {},
    heights: { min: Infinity, max: -Infinity, mean: 0 },
    roads: 0,
    namedRoads: [],
    shops: data.shops.length,
    shopBoards: 0,
    trees: 0,
    lamps: 0,
    colliders: 0,
  };

  // Ground: one concrete plane over the whole clip.
  const ground = new GeoBuilder();
  ground.addQuad(
    [ASTORIA_CLIP.x0, 0, ASTORIA_CLIP.z0], [ASTORIA_CLIP.x1, 0, ASTORIA_CLIP.z0],
    [ASTORIA_CLIP.x1, 0, ASTORIA_CLIP.z1], [ASTORIA_CLIP.x0, 0, ASTORIA_CLIP.z1],
    [0, 1, 0], [[0, 0], [600, 0], [600, 254], [0, 254]]
  );
  const groundMesh = new THREE.Mesh(ground.build(), GROUND_MAT);
  groundMesh.receiveShadow = true;
  groundMesh.name = 'astoriaGround';
  group.add(groundMesh);

  // Roads: asphalt for real streets (width 7 m and up), concrete for
  // footways and service ways, dashed centre lines on the streets.
  const roadBuilder = new GeoBuilder();
  const pathBuilder = new GeoBuilder();
  const dashBuilder = new GeoBuilder();
  const namedRoads = new Set();
  for (const road of data.roads) {
    const pts = road.pts;
    const isStreet = road.w >= 7;
    for (let i = 0; i < pts.length - 1; i++) {
      const seg = clipSegment(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
      if (!seg) continue;
      const len = Math.hypot(seg[2] - seg[0], seg[3] - seg[1]);
      if (len < 0.05) continue;
      if (isStreet) {
        addRoadQuad(roadBuilder, seg[0], seg[1], seg[2], seg[3], road.w, 0.02);
        addDashes(dashBuilder, seg[0], seg[1], seg[2], seg[3]);
      } else {
        addRoadQuad(pathBuilder, seg[0], seg[1], seg[2], seg[3], road.w, 0.02);
      }
      meta.roads++;
    }
    if (road.name) namedRoads.add(road.name);
  }
  meta.namedRoads = [...namedRoads].sort();
  const roadMesh = new THREE.Mesh(roadBuilder.build(), ASPHALT_MAT);
  roadMesh.receiveShadow = true;
  roadMesh.name = 'astoriaRoads';
  group.add(roadMesh);
  const pathMesh = new THREE.Mesh(pathBuilder.build(), PATH_MAT);
  pathMesh.receiveShadow = true;
  pathMesh.name = 'astoriaPaths';
  group.add(pathMesh);
  const dashMesh = new THREE.Mesh(dashBuilder.build(), DASH_MAT);
  dashMesh.name = 'astoriaDashes';
  group.add(dashMesh);

  // Buildings: walls per facade material (merged), one merged roof
  // mesh, and an AABB box collider per building, shrunk 0.3 m a side
  // so a diagonal building's box does not spill onto the street.
  const wallBuilders = {};
  const roofBuilder = new GeoBuilder();
  let heightSum = 0;
  for (const b of data.buildings) {
    const pts = b.poly.slice();
    if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    if (pts.length < 3 || !(b.h > 0)) continue;
    const type = b.type || 'yes';
    const isGarage = type === 'garage' || type === 'garages';
    const key = isGarage ? 'garage' : type;
    if (!wallBuilders[key]) wallBuilders[key] = new GeoBuilder();
    addBuildingWalls(wallBuilders[key], pts, b.h);
    addBuildingRoof(roofBuilder, pts, b.h);
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const p of pts) {
      x0 = Math.min(x0, p[0]); z0 = Math.min(z0, p[1]);
      x1 = Math.max(x1, p[0]); z1 = Math.max(z1, p[1]);
    }
    addBoxCollider(colliders, x0 + 0.3, z0 + 0.3, x1 - 0.3, z1 - 0.3);
    meta.buildings++;
    meta.buildingTypes[type] = (meta.buildingTypes[type] || 0) + 1;
    meta.heights.min = Math.min(meta.heights.min, b.h);
    meta.heights.max = Math.max(meta.heights.max, b.h);
    heightSum += b.h;
  }
  if (meta.buildings > 0) meta.heights.mean = Math.round((heightSum / meta.buildings) * 100) / 100;
  for (const key of Object.keys(wallBuilders)) {
    let mat;
    if (key === 'garage') mat = GARAGE_MAT;
    else {
      const maker = FACADE_BY_TYPE[key] || FACADE_BY_TYPE.yes;
      mat = maker();
      windowMats.push(mat);
    }
    const mesh = new THREE.Mesh(wallBuilders[key].build(), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'astoriaWalls-' + key;
    group.add(mesh);
  }
  const roofMesh = new THREE.Mesh(roofBuilder.build(), ROOF_MAT);
  roofMesh.castShadow = true;
  roofMesh.name = 'astoriaRoofs';
  group.add(roofMesh);
  meta.colliders = colliders.length;

  // Shop boards: the real shop name on the nearest building wall.
  for (const shop of data.shops) {
    if (!shop.name) continue;
    const wall = nearestWallPoint(shop.x, shop.z, data.buildings);
    if (!wall || wall.d > 12) continue;
    const tex = shopBoardTexture(shop.name);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7 });
    const board = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.75, 0.08), mat);
    board.position.set(wall.x + wall.nx * 0.08, 2.8, wall.z + wall.nz * 0.08);
    board.rotation.y = Math.atan2(wall.nx, wall.nz);
    board.name = 'astoriaShop-' + shop.name;
    group.add(board);
    meta.shopBoards++;
  }

  // Street trees and lamps along 30th Avenue, on the sidewalks, never
  // inside a building. One merged vertex-coloured mesh for all of them.
  const avenue = data.roads.find((r) => r.name === '30th Avenue');
  if (avenue) {
    const clipped = [];
    for (let i = 0; i < avenue.pts.length - 1; i++) {
      const seg = clipSegment(avenue.pts[i][0], avenue.pts[i][1], avenue.pts[i + 1][0], avenue.pts[i + 1][1]);
      if (seg) clipped.push([seg[0], seg[1]], [seg[2], seg[3]]);
    }
    const furn = new GeoBuilder();
    const treePts = samplePolyline(clipped, 40, 6, 20).concat(samplePolyline(clipped, 40, -6, 40));
    for (const p of treePts) {
      if (pointInAnyBuilding(p[0], p[1], data.buildings)) continue;
      const trunk = new THREE.CylinderGeometry(0.12, 0.18, 2.4, 6);
      let m = new THREE.Matrix4().makeTranslation(p[0], 1.2, p[1]);
      furn.addGeometry(trunk, m, [0.35, 0.22, 0.12]);
      trunk.dispose();
      const canopy = new THREE.SphereGeometry(1.5, 8, 6);
      m = new THREE.Matrix4().makeTranslation(p[0], 3.4, p[1]);
      furn.addGeometry(canopy, m, [0.2, 0.45, 0.2]);
      canopy.dispose();
      meta.trees++;
      // Solid: the trunk is a real obstacle on the sidewalk, so the
      // player cannot walk through it. The box is the trunk itself;
      // resolveMove adds the player's own radius. Added after
      // meta.colliders is set (buildings only), so that count stays 334.
      colliders.push({ x0: p[0] - 0.25, z0: p[1] - 0.25, x1: p[0] + 0.25, z1: p[1] + 0.25 });
    }
    const lampPts = samplePolyline(clipped, 60, 6.5, 30).concat(samplePolyline(clipped, 60, -6.5, 60));
    // Lamp glow: the merged furniture mesh cannot glow, so each lamp
    // also gets a halo sprite and a pool of light on the pavement.
    // The materials are returned in `lamps` for the act's time-of-day
    // switch (off in daylight, on at dusk and night), the same shape
    // makeStreetLight registers in act2.js.
    const glowCanvas = document.createElement('canvas'); glowCanvas.width = 128; glowCanvas.height = 128;
    const gctx = glowCanvas.getContext('2d');
    const grad = gctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,233,168,1)');
    grad.addColorStop(0.4, 'rgba(255,217,160,0.45)');
    grad.addColorStop(1, 'rgba(255,217,160,0)');
    gctx.fillStyle = grad; gctx.fillRect(0, 0, 128, 128);
    const glowTex = new THREE.CanvasTexture(glowCanvas);
    for (const p of lampPts) {
      if (pointInAnyBuilding(p[0], p[1], data.buildings)) continue;
      const post = new THREE.CylinderGeometry(0.07, 0.09, 4.6, 6);
      let m = new THREE.Matrix4().makeTranslation(p[0], 2.3, p[1]);
      furn.addGeometry(post, m, [0.15, 0.15, 0.16]);
      post.dispose();
      const head = new THREE.SphereGeometry(0.22, 8, 6);
      m = new THREE.Matrix4().makeTranslation(p[0], 4.7, p[1]);
      furn.addGeometry(head, m, [1.0, 0.8, 0.4]);
      head.dispose();
      meta.lamps++;
      const glowMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffe9a8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      const glow = new THREE.Sprite(glowMat);
      glow.scale.set(3.6, 3.6, 1); glow.position.set(p[0], 4.7, p[1]); group.add(glow);
      const poolMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      const pool = new THREE.Mesh(new THREE.CircleGeometry(3.6, 24), poolMat);
      pool.rotation.x = -Math.PI / 2; pool.position.set(p[0], 0.06, p[1]); group.add(pool);
      lampMats.push({ headMat: null, glowMat, poolMat });
      // Solid: the lamp post is a real obstacle on the sidewalk, like
      // the tree trunks above.
      colliders.push({ x0: p[0] - 0.2, z0: p[1] - 0.2, x1: p[0] + 0.2, z1: p[1] + 0.2 });
    }
    if (meta.trees > 0 || meta.lamps > 0) {
      const furnMesh = new THREE.Mesh(furn.build(), FURNITURE_MAT);
      furnMesh.castShadow = true;
      furnMesh.name = 'astoriaFurniture';
      group.add(furnMesh);
    }
  }

  group.visible = false;
  if (scene) scene.add(group);
  const bounds = { x: [ASTORIA_CLIP.x0, ASTORIA_CLIP.x1], z: [ASTORIA_CLIP.z0, ASTORIA_CLIP.z1] };
  return {
    group,
    colliders,
    bounds,
    spawn: { ...ASTORIA_SPAWN },
    carSpot: { ...ASTORIA_CAR_SPOT },
    windowMats,
    lamps: lampMats,
    meta,
  };
}
