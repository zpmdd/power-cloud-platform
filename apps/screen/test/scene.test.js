import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Raycaster, Vector3, Scene, MeshStandardMaterial } from 'three';
import { fov, matchDevices, placements, viewpoint } from '../src/layout.js';
import { makeStation } from '../src/model.js';

function cameraAt(view, width, height, usableWidth) {
  const { eye, target } = viewpoint(view, usableWidth, height);
  const camera = new PerspectiveCamera(fov, width / height, .22, 1100);
  camera.position.copy(eye);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  return camera;
}

test('两站虚构设备按编号和类型定位，重排不会错位，未知编号不会误指', () => {
  for (const sid of ['S1', 'S2']) {
    const devices = placements.map(p => ({ id: sid + '-' + p.code, type: p.type })).reverse();
    const map = matchDevices(devices);
    assert.equal(map.size, 8);
    for (const p of placements) assert.equal(map.get(sid + '-' + p.code), p);
  }
  assert.equal(matchDevices([{ id: 'S1-D2', type: '箱变' }, { id: 'S1-D9', type: '主变' }]).size, 0);
});

test('总览设备锚点位于两侧面板之间，兼顾窄屏', () => {
  for (const [w, h, usable] of [[1920, 1080, 1044], [1280, 800, 684], [1024, 768, 486], [390, 447, 374]]) {
    const camera = cameraAt('all', w, h, usable);
    for (const p of placements) {
      const point = new Vector3(p.x, p.height, p.z).project(camera);
      assert.ok(Math.abs(point.x) * w / 2 < usable / 2 - 44, `${w} ${p.code}`);
      assert.ok(Math.abs(point.y) < .65 && Math.abs(point.z) <= 1);
    }
  }
});

test('使用实际模型和 Three.js 射线检查 8 台设备在总览及近景的首个命中面', () => {
  const scene = new Scene();
  const keys = ['metal', 'solar', 'matte', 'glass', 'grass', 'gravel', 'light', 'pool', 'contact'];
  const materials = Object.fromEntries(keys.map(key => [key, new MeshStandardMaterial()]));
  materials.pool.visible = false;
  makeStation(scene, materials);
  scene.updateMatrixWorld();
  const ray = new Raycaster();
  for (const p of placements) {
    for (const view of ['all', p]) {
      const camera = cameraAt(view, 1440, 900, 780);
      const point = new Vector3(p.x, p.height * .63, p.z).project(camera);
      ray.setFromCamera(point, camera);
      const hit = ray.intersectObjects(scene.children, false).find(item => item.object.material.visible);
      assert.equal(hit?.object.userData.deviceCodes?.[hit.instanceId], p.code);
    }
  }
});
