import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Raycaster, Vector3, Group, MeshStandardMaterial } from 'three';
import { alignCamera, bindStation, fov, matchDevices, stationLayout, viewpoint } from '../src/layout.js';
import { reconcileDevices } from '../src/data.js';
import { makeStation } from '../src/model.js';

function cameraAt(site, view, width, height, usableWidth, frame = null) {
  const { eye, target } = viewpoint(view, usableWidth, height, site, frame);
  const camera = new PerspectiveCamera(fov, width / height, .22, 1100);
  camera.position.copy(eye);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  return camera;
}

function build(site) {
  const root = new Group();
  const keys = ['metal', 'solar', 'matte', 'glass', 'grass', 'gravel', 'light', 'pool', 'contact', 'water'];
  const materials = Object.fromEntries(keys.map(key => [key, new MeshStandardMaterial()]));
  materials.pool.transparent = materials.contact.transparent = true;
  makeStation(root, site, materials);
  return { root, materials };
}

const sites = ['S1', 'S2'].map(stationLayout);
test('虚构站区使用不同模型和对应设备，不能把同号的其他站设备绑定进来', () => {
  for (const site of sites) {
    const other = sites.find(entry => entry !== site);
    const devices = site.placements.map(p => ({ id: site.id + '-' + p.code, type: p.type })).reverse();
    const map = matchDevices(devices, site.id);
    assert.equal(map.size, 8);
    assert.equal(matchDevices(devices, other.id).size, 0);
    assert.equal(matchDevices(devices, 'unknown').size, 0);
    assert.equal(matchDevices([{ ...devices[0], stationId: other.id }], site.id).size, 0);
    for (const p of site.placements) {
      assert.equal(map.get(site.id + '-' + p.code), p);
      assert.notEqual(p.x, other.placements.find(entry => entry.code === p.code).x);
    }
  }
  assert.equal(matchDevices([{ id: 'S1-D2', type: '箱变' }, { id: 'S1-D9', type: '主变' }], 'S1').size, 0);
});

test('站区方阵数量、通道和蓄水池有实物差异，分区镜头与站点朝向一致', () => {
  const summary = sites.map(site => {
    const { root, materials } = build(site);
    const count = material => root.children.find(mesh => mesh.material === material)?.count ?? 0;
    for (const view of ['arrays', 'grid']) {
      const { target } = viewpoint(view, 780, 900, site);
      assert.equal(Math.sign(target.x), view === 'grid' ? site.side : -site.side);
    }
    return { panels: count(materials.solar), basins: count(materials.water), lanes: site.lanes };
  });
  assert.notEqual(summary[0].panels, summary[1].panels);
  assert.notDeepEqual(summary[0].lanes, summary[1].lanes);
  assert.deepEqual(summary.map(item => item.basins), [0, 2]);
});

const trial = { id: 'T123456789abc', trial: true };
const otherTrial = { id: 'T0123456789ab', trial: true };
function roster({ id }) {
  return ['逆变器', '逆变器', '逆变器', '逆变器', '箱变', '主变', '气象站', 'SVG'].map((type, i) => ({
    stationId: id, id: `${id}-D${i + 1}`, type, name: `虚构设备 ${i + 1}`, status: i === 4 ? 'warning' : 'normal'
  }));
}

test('虚构测试站只在可见清单明确标记且编号完整时匹配，不能单凭名字、前缀或链接套用布局', () => {
  for (const station of [
    { id: 'S3', name: '测试站·示例（虚构）' }, { id: trial.id }, { id: trial.id, trial: 'true' },
    { ...trial, id: 'T1' }, { ...trial, id: 'T123456789ABC' }, { ...trial, id: 'T123456789abcd' },
    { ...trial, id: 'S1' }
  ]) {
    const result = bindStation(station, roster(station));
    assert.match(result.issue, /暂无三维布局/);
    assert.equal(result.site, undefined);
    assert.equal(result.slots, undefined);
  }
});

test('试建站使用独立示意布局，换站重建绑定，同名、同类、台账重排不影响编号定位', () => {
  const items = roster(trial);
  const current = bindStation(trial, items);
  const next = bindStation(otherTrial, roster(otherTrial).reverse());
  const reordered = bindStation(trial, items.toReversed().map(item => ({ ...item, name: '虚构设备', status: 'normal' })));
  assert.deepEqual(reordered.slots, current.slots);
  for (const binding of [current, next]) {
    assert.equal(binding.slots.size, 8);
    for (const [id, p] of binding.slots) assert.equal(id, `${binding.site.id}-${p.code}`);
    for (const original of sites) {
      assert.notDeepEqual(binding.site.lanes, original.lanes);
      assert.notDeepEqual(binding.site.rows, original.rows);
      assert.notDeepEqual(binding.site.placements, original.placements);
    }
  }
  assert.equal(current.site.id, trial.id);
  assert.equal(next.site.id, otherTrial.id);
  assert.equal(next.slots.has(items[0].id), false);
  assert.equal(reconcileDevices(items, roster(otherTrial), items[0].id).selectionLost, true);
});

test('编号、归属、类型和整套台账逐一核对，空台账及任一异常均不显示残余模型', () => {
  const items = roster(trial);
  const [first, ...rest] = items;
  assert.match(bindStation(trial, []).issue, /暂无设备台账/);
  for (const bad of [
    rest, [...items, { ...first, id: `${trial.id}-D9` }], [rest[0], ...rest],
    ...[{ stationId: undefined }, { stationId: otherTrial.id }, { id: 'S1-D1' },
      { id: `${trial.id}-D01` }, { type: '主变' }].map(delta => [{ ...first, ...delta }, ...rest]),
    roster(otherTrial), roster(sites[0])
  ]) {
    const result = bindStation(trial, bad);
    assert.equal(result.site, undefined);
    assert.equal(result.slots, undefined);
    assert.match(result.issue, /不匹配/);
    assert.equal(matchDevices(bad, trial.id, true).size, 0);
  }
  assert.ok(reconcileDevices(items, [{ ...first, stationId: undefined }, ...rest], first.id).changed);
  assert.equal(bindStation(sites[0], items).site, undefined);
  const legacy = roster(sites[0]).map(item => ({ ...item, stationId: undefined }));
  assert.equal(bindStation(sites[0], legacy).slots.size, 8);
  assert.equal(bindStation(trial, items).slots.size, 8);
});

for (const site of [...sites, bindStation(trial, roster(trial)).site]) {
  test(`${site.id} 左右单栏、双栏、净览与预览切换后，设备对焦和射线仍在可见区`, () => {
    const { root } = build(site);
    const ray = new Raycaster();
    for (const [w, h, inset, rail] of [[940, 540, 14, 240], [1280, 720, 18, 262], [1920, 1080, 27, 384]]) {
      const camera = new PerspectiveCamera(fov, w / h, .22, 1100);
      for (const [monthly, devices] of [[true, false], [false, true], [false, false], [true, true]]) {
        const left = monthly ? 2 * inset + rail : inset;
        const right = w - (devices ? 2 * inset + rail : inset);
        alignCamera(camera, w, h, left, right);
        const frame = { top: h < 600 ? 212 : 245, bottom: h - 242 };
        for (const p of site.placements) {
          const { eye, target } = viewpoint(p, right - left, h, site, frame);
          camera.position.copy(eye);
          camera.lookAt(target);
          camera.updateMatrixWorld();
          const anchor = new Vector3(p.x, p.height, p.z).project(camera);
          assert.ok(Math.abs((1 + anchor.x) * w - left - right) < .01);
          assert.ok((1 - anchor.y) * h / 2 >= frame.top - .01);
          ray.setFromCamera(new Vector3(p.x, p.height * .63, p.z).project(camera), camera);
          const hit = ray.intersectObjects(root.children, false).find(item => !item.object.material.transparent);
          assert.equal(hit?.object.userData.deviceCodes?.[hit.instanceId], p.code);
        }
      }
    }
  });

  test(`${site.id} 设备近景在超宽、竖屏、横屏和窄屏中为标牌与详情卡留出空间`, () => {
    const { root } = build(site);
    const ray = new Raycaster();
    // Dimensions are CSS pixels in the 3D viewport. The last two values bound
    // the free vertical strip after reserving the toolbar, label and detail UI.
    for (const [w, h, usable, toolbar, bottom] of [
      [3440, 1440, 2384, 307, 1060], [1920, 1080, 1044, 241, 742],
      [1280, 720, 684, 176, 486], [1280, 540, 684, 163, 308],
      [940, 1300, 404, 262, 1014], [390, 447, 374, 110, 259], [320, 370, 304, 110, 181]
    ]) {
      const top = toolbar + (site.trial ? 26 : 0);
      for (const p of site.placements) {
        const camera = cameraAt(site, p, w, h, usable, { top, bottom });
        const project = y => new Vector3(p.x, y, p.z).project(camera);
        const key = `${w} × ${h} · ${p.code}`;
        const anchor = project(p.height);
        assert.ok(Math.abs(anchor.x) * w / 2 < usable / 2 - 44, key);
        assert.ok((1 - anchor.y) * h / 2 >= top - .01, key);
        assert.ok((1 - project(0).y) * h / 2 <= bottom + .01, key);
        ray.setFromCamera(project(p.height * .63), camera);
        const hit = ray.intersectObjects(root.children, false).find(item => !item.object.material.transparent);
        assert.equal(hit?.object.userData.deviceCodes?.[hit.instanceId], p.code, key);
      }
    }
  });

  test(`${site.id} 总览设备锚点都位于面板之间，兼顾窄屏`, () => {
    const sizes = [[1920, 1080, 1044], [1280, 800, 684], [1024, 768, 486], [390, 447, 374]];
    if (site.trial) sizes.push([320, 370, 304], [940, 1300, 404]);
    for (const [w, h, usable] of sizes) {
      const camera = cameraAt(site, 'all', w, h, usable);
      for (const p of site.placements) {
        const point = new Vector3(p.x, p.height, p.z).project(camera);
        assert.ok(Math.abs(point.x) * w / 2 < usable / 2 - 44, `${w} ${p.code}`);
        assert.ok(Math.abs(point.y) < .65 && Math.abs(point.z) <= 1);
      }
    }
  });

  test(`${site.id} 使用实模检查 8 台设备在总览、分区和近景的首个命中面`, () => {
    const { root } = build(site);
    const ray = new Raycaster();
    for (const p of site.placements) {
      for (const view of ['all', p.type === '逆变器' ? 'arrays' : 'grid', p]) {
        const camera = cameraAt(site, view, 1440, 900, 780);
        const point = new Vector3(p.x, p.height * .63, p.z).project(camera);
        assert.ok(Math.abs(point.x) < 1 && Math.abs(point.y) < 1);
        ray.setFromCamera(point, camera);
        const hit = ray.intersectObjects(root.children, false).find(item => !item.object.material.transparent);
        assert.equal(hit?.object.userData.deviceCodes?.[hit.instanceId], p.code, p.code + ' ' + view);
      }
    }
  });
}
