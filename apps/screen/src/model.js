import * as T from 'three';
import { makeMaterials, seededRandom } from './materials.js';

// Group identical shapes by material so the panel supports, doors and insulators
// share draw calls. All transforms are in the same local coordinate system.
function batches(scene, materials) {
  const box = new T.BoxGeometry();
  const cylinder = new T.CylinderGeometry(.5, .5, 1, 12);
  const plane = new T.PlaneGeometry();
  const foliage = new T.IcosahedronGeometry(.5, 0);
  const groups = new Map();
  let deviceCode = null;
  const transform = new T.Object3D();
  const up = new T.Vector3(0, 1, 0);

  function put(shape, material, color, x, y, z, w, h, d, rotation = 0) {
    const key = shape.id + '/' + material.id;
    if (!groups.has(key)) groups.set(key, { shape, material, instances: [] });
    transform.position.set(x, y, z);
    transform.scale.set(w, h, d);
    if (typeof rotation !== 'number') transform.quaternion.copy(rotation);
    else transform.rotation.set(rotation, 0, 0);
    transform.updateMatrix();
    groups.get(key).instances.push({ matrix: transform.matrix.clone(), color: new T.Color(color), deviceCode });
  }

  function rod(material, color, a, b, diameter) {
    const start = new T.Vector3(...a);
    const end = new T.Vector3(...b);
    const middle = start.clone().lerp(end, .5);
    const orientation = new T.Quaternion().setFromUnitVectors(up, end.clone().sub(start).normalize());
    put(cylinder, material, color, ...middle, diameter, start.distanceTo(end), diameter, orientation);
  }

  function finish() {
    for (const { shape, material, instances } of groups.values()) {
      const mesh = new T.InstancedMesh(shape, material, instances.length);
      mesh.receiveShadow = !material.isMeshBasicMaterial;
      mesh.castShadow = mesh.receiveShadow && material !== materials.grass;
      mesh.userData.deviceCodes = instances.map(item => item.deviceCode);
      instances.forEach(({ matrix, color }, i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, color);
      });
      scene.add(mesh);
    }
  }
  return {
    box: (...args) => put(box, ...args),
    cylinder: (material, color, x, y, z, d, h) => put(cylinder, material, color, x, y, z, d, h, d),
    plane: (material, x, y, z, w, h, angle) => put(plane, material, 0xffffff, x, y, z, w, h, 1, angle),
    foliage: (...args) => put(foliage, ...args),
    setDevice(code) { deviceCode = code; },
    rod, finish
  };
}

const steel = 0x8b9ea5;
const frost = 0xe6ebed;
const slate = 0x465866;
const gold = 0xf1b64a;

function makeLandscape(scene, b, m, random, site) {
  const { box, cylinder, foliage } = b;
  box(m.grass, site.pond ? 0x758e6e : 0x869353, 0, -.35, 0, 880, .62, 880);
  // Uneven ridges around the plateau remain visible when orbiting at cabinet height.
  const land = new T.PlaneGeometry(1150, 1150, 160, 160).rotateX(-Math.PI / 2);
  const vertices = land.getAttribute('position');
  const colors = [];
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i);
    const z = vertices.getZ(i);
    const distance = Math.hypot(x, z);
    const ramp = T.MathUtils.smoothstep(distance, 150, 360);
    const relief = 66 + 24 * Math.sin(x * .036 + z * .007) + 16 * Math.sin(z * .056)
      + 9 * Math.cos((x + z) * .092) + 12 * random();
    const height = -2 + ramp * relief;
    vertices.setY(i, height);
    const color = new T.Color(0x4f7352).lerp(new T.Color(0x99a891), Math.max(0, height / 105));
    colors.push(...color.multiplyScalar(.8 + .25 * random()));
  }
  land.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  land.computeVertexNormals();
  scene.add(new T.Mesh(land, new T.MeshStandardMaterial({ vertexColors: true, roughness: 1 })));

  function tree(x, z, h) {
    cylinder(m.matte, 0x674932, x, h * .3, z, h * .067, h * .62);
    for (let i = 0; i < 4; i++) {
      const r = h * (.37 + random() * .32);
      const leaf = new T.Color(0x466e3b).lerp(new T.Color(0x86a442), random());
      foliage(m.matte, leaf, x + h * .16 * Math.cos(i * 2.1), h * (.65 + random() * .25),
        z + h * .16 * Math.sin(i * 2.1), r, r * 1.23, r, random() * 3);
    }
  }
  for (let i = 0; i < 620; i++) {
    const angle = random() * Math.PI * 2;
    const radius = 124 + 52 * random();
    tree(Math.cos(angle) * radius, Math.sin(angle) * radius, 3 + 9 * random());
  }
  for (let x = -95; x < 98; x += 5 + random() * 7) {
    tree(x, -43, 3 + random() * 4);
    if (Math.abs(x) > 16) tree(x, 45, 3 + random() * 2);
  }
  for (let z = -36; z < 37; z += 6) tree(49, z, 3 + random() * 2.5);
}

function makeFields(b, m, site) {
  const tilt = .39;
  function table(x, z, detailed) {
    b.box(m.metal, 0xdfe5ed, x, 1.69, z, 19.2, .14, 4.85, tilt);
    b.plane(m.solar, x, 1.77, z + .032, 19.1, 4.76, -Math.PI / 2 + tilt);
    if (!detailed) {
      for (const dx of [-6, 6]) b.box(m.metal, steel, x + dx, .82, z, .18, 1.69, .19);
      return;
    }
    b.plane(m.contact, x, .005, z, 28, 9, -Math.PI / 2);
    for (let i = -8; i <= 8; i += 4) {
      b.box(m.metal, steel, x + i, .81, z, .117, 1.62, .117);
      b.rod(m.metal, steel, [x + i, .65, z], [x + i, 2.34, z - 1.92], .09);
      b.cylinder(m.matte, 0xc4c2b3, x + i, .12, z, .4, .3);
    }
  }
  for (let x = -99; x <= -11; x += 22) {
    for (const z of site.rows) {
      if (site.pond && x < -55 && z > 0) continue;
      const offset = site.pond && z > 0 ? -4 : 0;
      table(x + offset, z, true);
    }
  }
  for (let x = -99; x < 100; x += 22) {
    for (let row = 0; row < 8; row++) {
      if (Math.hypot(x, 51 + row * 7) > 123) continue;
      for (const side of [-1, 1]) {
        if (site.pond && side > 0 && x >= -55 && x <= 55 && row < 4) continue;
        table(x, side * (51 + row * 7), row < 2);
      }
    }
  }
}

function makeRoads(b, m, site) {
  const { box, rod } = b;
  function road(x, z, length, vertical = false) {
    const width = 5.8;
    const line = (s, t, y, w, l, color) => box(m.gravel, color, x + (vertical ? t : s), y,
      z + (vertical ? s : t), vertical ? w : l, .06, vertical ? l : w);
    line(0, 0, vertical ? .052 : .04, width, length, 0x606a72);
    for (const sign of [-1, 1]) {
      line(0, sign * 2.68, .09, .105, length, frost);
      line(0, sign * 2.97, .1, .19, length, 0xc4c6bd);
    }
    for (let d = -length / 2 + 2; d < length / 2 - 1; d += 5) line(d, 0, .105, .085, 2.55, gold);
  }
  for (const z of [-39, 39]) road(0, z, 221);
  for (const z of site.lanes) road(-55, z, 110);
  if (site.pond) road(-70, 23, 25, true);
  road(.8, 0, 76, true);
  road(44, 0, 76, true);
  road(22, 2, 37);
  box(m.gravel, 0xb5c0bf, 22, .018, 0, 36.4, .06, 66);
  for (const z of [-34, 34]) {
    for (let i = 4; i <= 40; i += 2) box(m.metal, steel, i, .68, z, .085, 1.36, .085);
    for (const y of [.43, .86, 1.29]) rod(m.metal, slate, [4, y, z], [40, y, z], .055);
  }

  // Low site lamps share one transparent pool material at night.
  for (const z of [-23, 5, 30]) {
    for (const x of [-2.5, 40.3]) {
      b.cylinder(m.metal, slate, x, 3, z, .14, 6);
      const side = x > 0 ? -1 : 1;
      rod(m.metal, steel, [x, 5.9, z], [x + side * 1.65, 6.28, z], .11);
      box(m.light, frost, x + side * 1.7, 6.28, z, .85, .12, .35);
      b.plane(m.pool, x + side * 3, .17, z, 13, 13, -Math.PI / 2);
    }
  }
}

function makeDevice(b, m, placement) {
  const { x, z, type, width, height, depth } = placement;
  const block = (color, dx, y, dz, w, h, d, material = m.metal) =>
    b.box(material, color, x + dx, y, z + dz, w, h, d);
  const post = (color, dx, y, dz, diameter, h) =>
    b.cylinder(m.metal, color, x + dx, y, z + dz, diameter, h);
  const bar = (color, from, to, diameter) => b.rod(m.metal, color,
    [x + from[0], from[1], z + from[2]], [x + to[0], to[1], z + to[2]], diameter);
  b.plane(m.contact, x, .075, z, (width + 1.35) * 2.3, (depth + 1) * 2.3, -Math.PI / 2);
  block(0xc0c6c2, 0, .14, 0, width + 1.35, .32, depth + 1, m.gravel);
  block(slate, 0, .4, 0, width, .21, depth);
  for (const side of [-1, 1]) {
    post(gold, side * (width / 2 + .37), .77, depth / 2, .17, .95);
    post(slate, side * (width / 2 + .37), .91, depth / 2, .18, .18);
  }
  if (type === '主变') {
    block(steel, 0, 2.14, 0, 7.6, 3.3, 4.9);
    block(0xaab7bd, 0, 3.84, 0, 8, .27, 5.25);
    for (const side of [-1, 1]) {
      for (let i = -14; i <= 14; i++) {
        block(0x8498a3, i * .245, 2, side * 2.88, .108, 2.4, .95);
      }
      for (const y of [.89, 3]) block(slate, 0, y, side * 3.31, 7.2, .14, .17);
      bar(steel, [side * 3.85, 2, 0], [side * 3.85, 5, -2], .27);
    }
    bar(0xc2cfd1, [-3.8, 5.1, -2], [3.8, 5.1, -2], 1.3);
    for (const dx of [-2.35, 0, 2.35]) {
      post(0x413830, dx, 5.58, .95, .27, 3.2);
      for (let i = 0; i < 12; i++) post(0x663f2e, dx, 4.29 + .217 * i, .95, .76 - i * .018, .1);
      post(0xe9c177, dx, 7.19, .95, .37, .42);
      bar(slate, [dx, 7.26, .95], [dx, 8.3, -4.5], .065);
    }
    block(frost, 4, 2.28, 1.8, .85, 1.7, 1.15);
  } else if (type === '气象站') {
    post(frost, 0, 4.63, 0, .2, 8.9);
    for (const y of [5.4, 7.2, 8.85]) {
      bar(steel, [-1.33, y, 0], [1.33, y, 0], .095);
      post(steel, -1.19, y + .19, 0, .09, .42);
      post(frost, -1.19, y + .49, 0, .54, .17);
      post(frost, 1.19, y + .17, 0, .27, .39);
    }
    block(0xd9e1e5, 0, 2.1, .27, 1.1, 1.6, .48);
    block(0x1f4972, 0, 4.18, .43, 1.6, .13, 1.15);
    for (const s of [-1, 1]) bar(steel, [s * 1.3, .47, 0], [0, 3.68, 0], .08);
  } else {
    const accent = type === '逆变器' ? 0x138f90 : type === 'SVG' ? 0x476b99 : 0x42705c;
    const front = depth / 2;
    block(frost, 0, (height + .32) / 2, 0, width - .25, height - .64, depth - .27);
    block(0xc8d2d5, 0, height - .1, 0, width + .18, .2, depth + .12);
    block(accent, 0, height - .36, 0, width, .26, depth);
    const doors = type === '逆变器' ? 3 : 5;
    const spacing = (width - .4) / doors;
    for (let i = 0; i < doors; i++) {
      const dx = (i - (doors - 1) / 2) * spacing;
      block(0xd0d9db, dx, 1.57, front - .095, spacing - .06, 2.05, .1);
      block(0x2e4048, dx, 1.08, front - .03, spacing * .74, .77, .06);
      for (let j = 0; j < 6; j++) block(steel, dx, .81 + j * .11, front + .02, spacing * .7, .035, .07);
      block(slate, dx + spacing * .34, 1.74, front, .05, .29, .065);
      if (i === 0) {
        block(accent, dx, 2.14, front - .03, .87, .56, .09);
        block(0x172630, dx, 2.19, front + .03, .52, .26, .045);
        block(0x72e6bb, dx, 2.19, front + .06, .38, .12, .023, m.light);
      } else {
        block(0xeab738, dx, 2.1, front - .03, .32, .36, .09);
        block(slate, dx, 2.1, front + .025, .045, .2, .02);
      }
    }
    for (const s of [-1, 1]) {
      for (let i = 0; i < 14; i++) block(steel, s * (width / 2 - .08), 1.18 + .09 * i, 0, .14, .042, depth * .63);
    }
    if (type === 'SVG') {
      for (const dx of [-2.5, 0, 2.5]) {
        post(steel, dx, height + .05, 0, 1.64, .21);
        post(slate, dx, height + .167, 0, 1.43, .05);
        for (let i = -3; i <= 3; i++) block(steel, dx + i * .17, height + .2, 0, .042, .043, 1);
      }
    }
  }
}

function makeSubstation(b, m) {
  const { box, rod, cylinder } = b;
  // Busbars and ceramic bushings behind the transformer.
  for (const z of [-25, -15.5]) {
    for (const x of [23, 37]) {
      cylinder(m.metal, steel, x, 4.3, z, .21, 8.6);
      cylinder(m.matte, 0xb6b6aa, x, .47, z, .8, .94);
    }
    box(m.metal, steel, 30, 8.4, z, 14.65, .34, .38);
    for (const dx of [-2.35, 0, 2.35]) {
      cylinder(m.metal, 0x573a2c, 30 + dx, 8.91, z, .26, .96);
      for (let j = 0; j < 5; j++) cylinder(m.metal, 0x68482f, 30 + dx, 8.62 + j * .17, z, .45, .09);
      rod(m.metal, slate, [30 + dx, 9.4, z], [30 + dx, 8.3, -15.5], .072);
    }
  }
  // Control building, recessed glazing, parapets and rooftop ventilation.
  b.plane(m.contact, 12, .075, -24, 29, 19, -Math.PI / 2);
  box(m.matte, frost, 12, 3.2, -24, 14, 6.4, 8);
  for (const y of [2, 4.9]) {
    for (const z of [-28, -20]) box(m.glass, frost, 12, y, z, 13, 1.72, .09);
    for (const x of [5, 19]) box(m.glass, frost, x, y, -24, .09, 1.72, 7);
    for (let x = 6; x < 19; x += 1.5) box(m.metal, steel, x, y, -19.85, .085, 1.72, .27);
    for (let z = -27; z <= -21; z += 1.5) box(m.metal, steel, 19.09, y, z, .3, 1.72, .09);
    box(m.matte, 0xc7d2d5, 12, y + 1.02, -24, 14.6, .17, 8.5);
  }
  box(m.metal, 0x287782, 12, 6.41, -24, 14.2, .35, 8.2);
  for (const x of [8, 11, 14, 17]) {
    box(m.metal, 0xc0cacc, x, 6.96, -25, 1.97, .79, 1.9);
    cylinder(m.metal, slate, x, 7.4, -25, 1.36, .11);
  }
  box(m.glass, frost, 12, 1.54, -19.83, 3, 3.06, .24);
  box(m.matte, frost, 12, 3.18, -19.22, 4, .17, 1.9);

  for (const z of [9, 19]) {
    for (let x = 16; x <= 36; x += 4) {
      box(m.metal, steel, x, 1.09, z, .95, 2, .94);
      cylinder(m.metal, 0x4a5b69, x, 2.75, z, .18, 1.35);
      for (let i = 0; i < 6; i++) cylinder(m.metal, 0x654536, x, 2.19 + i * .19, z, .47, .1);
    }
    rod(m.metal, steel, [16, 3.4, z], [36, 3.4, z], .085);
  }
}

function makePylons(b, m) {
  const towers = [-120, -43, 34, 111];
  const z = -34;
  const sides = [-1, 1];
  for (const x of towers) {
    const levels = [[0, 3.3], [6, 2.3], [12, 1.5], [17, 1], [21, .88], [25, .62], [29, .2]];
    for (let i = 1; i < levels.length; i++) {
      const [y, r] = levels[i - 1];
      const [next, s] = levels[i];
      for (const u of sides) {
        for (const v of sides) {
          const start = [x + u * r, y, z + v * r];
          b.rod(m.metal, steel, start, [x + u * s, next, z + v * s], .19);
          b.rod(m.metal, steel, start, [x - u * s, next, z + v * s], .09);
          b.rod(m.metal, steel, start, [x + u * s, next, z - v * s], .09);
          b.rod(m.metal, steel, start, [x - u * r, y, z + v * r], .104);
        }
      }
    }
    for (const [y, r] of [[17, 6.4], [21, 5.6], [25, 4.4]]) {
      for (const side of sides) {
        const out = z + r * side;
        for (const offset of [-.6, .6]) {
          b.rod(m.metal, steel, [x + offset, y, z], [x, y, out], .16);
          b.rod(m.metal, steel, [x + offset, y + 2, z], [x, y, out], .14);
        }
        b.cylinder(m.metal, 0x456457, x, y - .68, out, .29, 1.33);
        if (x === towers.at(-1)) continue;
        const point = t => [x + 77 * t, y - 1.3 - 11 * t * (1 - t), out];
        for (let i = 0; i < 14; i++) b.rod(m.metal, 0x32414b, point(i / 14), point((i + 1) / 14), .062);
      }
    }
  }
}

// Two shallow retention basins, a divider and service walkways in front of the
// staggered arrays. Reflective water uses the same generated sky as the glass.
function makeBasins(b, m) {
  const edge = 0xb4beb9;
  for (const x of [-26, 26]) {
    b.box(m.gravel, edge, x, .09, 62, 50, .26, 25);
    b.box(m.water, 0xc3effa, x, .24, 62, 48, .08, 23);
    for (const side of [-1, 1]) {
      b.box(m.matte, edge, x, .46, 62 + side * 11.7, 49, .57, .42);
      b.box(m.matte, edge, x + side * 24.25, .46, 62, .5, .57, 23.5);
    }
  }
  b.box(m.gravel, 0x8e998f, 0, .05, 62, 2.2, .26, 29);
  for (let z = 51; z < 74; z += 2) {
    b.box(m.metal, steel, .92, .87, z, .078, 1.36, .078);
  }
  for (const y of [.9, 1.5]) b.rod(m.metal, steel, [.92, y, 51], [.92, y, 73], .071);
}

export function makeStation(scene, site, materials = makeMaterials()) {
  const b = batches(scene, materials);
  makeLandscape(scene, b, materials, seededRandom(site.seed), site);
  makeFields(b, materials, site);
  makeRoads(b, materials, site);
  if (site.pond) makeBasins(b, materials);
  makeSubstation(b, materials);
  makePylons(b, materials);
  for (const item of site.placements) {
    b.setDevice(item.code);
    makeDevice(b, materials, { ...item, x: item.x * site.side });
  }
  b.finish();
  scene.scale.x = site.side;
  scene.updateMatrixWorld(true);
}
