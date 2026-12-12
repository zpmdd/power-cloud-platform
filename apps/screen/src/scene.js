import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { fov, matchDevices, viewpoint } from './layout.js';
import { makeSky } from './materials.js';
import { makeStation } from './model.js';

function lighting(scene, renderer, materials) {
  const ambient = new T.HemisphereLight(0xdcefff, 0x9e987a);
  const sun = new T.DirectionalLight(0xffe5bc);
  sun.position.set(-96, 82, 51);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -98, right: 98, top: 90, bottom: -90, near: 1, far: 300 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = .047;
  sun.shadow.bias = -.00012;
  sun.shadow.radius = 1.35;
  scene.add(ambient, sun);
  const sky = makeSky();
  scene.environment = sky;
  const lamps = [[-20, 7, -12], [20, 7, -8], [10, 8, 18]].map(position => {
    const lamp = new T.PointLight(0xffd896, 0, 32, 2);
    lamp.position.set(...position);
    scene.add(lamp);
    return lamp;
  });
  return night => {
    scene.background = night ? new T.Color(0x091832) : sky;
    scene.fog = new T.FogExp2(night ? 0x0a1a32 : 0xbad3da, night ? .0046 : .0031);
    scene.environmentIntensity = night ? .08 : .56;
    ambient.intensity = night ? .61 : 1.34;
    ambient.color.set(night ? 0x82b6ff : 0xdcefff);
    sun.color.set(night ? 0xaabfff : 0xffe7c6);
    sun.intensity = night ? .42 : 2.8;
    materials.pool.visible = night;
    materials.glass.emissive.set(night ? 0xffd597 : 0x000000);
    materials.glass.emissiveIntensity = night ? .9 : 0;
    for (const lamp of lamps) lamp.intensity = night ? 260 : 0;
    renderer.shadowMap.needsUpdate = true;
  };
}

export function createScene(host, layer, onSelect, onClear, onState) {
  const renderer = new T.WebGLRenderer({ antialias: true });
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', '光伏电站三维示意，可拖动旋转、缩放、点选设备');
  host.append(canvas);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(fov, 1, .22, 1100);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.zoomSpeed = .92;
  controls.minDistance = 4;
  controls.maxDistance = 255;
  controls.minPolarAngle = .12;
  controls.maxPolarAngle = Math.PI / 2 - .09;
  const materials = makeStation(scene);
  const setLighting = lighting(scene, renderer, materials);
  setLighting(false);

  const ring = new T.Mesh(
    new T.RingGeometry(.957, 1, 72),
    new T.MeshBasicMaterial({ side: T.DoubleSide, toneMapped: false })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.visible = false;
  scene.add(ring);
  const ray = new T.Raycaster();
  const center = document.querySelector('.stage-center');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let night = false;
  let selectedId;
  let markers = [];
  let shot = 'all';
  let flight;
  let pendingFrame;
  let lost = false;
  let width, height, bounds;

  function projectLabels() {
    if (layer.hidden) return;
    const taken = [];
    for (const { device, anchor, element } of markers) {
      const active = device.id === selectedId;
      const point = anchor.clone().project(camera);
      const x = Math.round((1 + point.x) * width / 2);
      const y = Math.round((1 - point.y) * height / 2);
      const inside = Math.abs(point.z) <= 1 &&
        x > bounds.left + 44 && x < bounds.right - 44 &&
        y > bounds.top + 90 && y < bounds.bottom - 32;
      const overlaps = taken.some(([tx, ty]) => Math.abs(tx - x) < 98 && Math.abs(ty - y) < 56);
      const visible = inside && (selectedId ? active : !overlaps);
      element.hidden = !visible;
      if (visible) {
        element.style.transform = `translate(${x}px, ${y}px)`;
        taken.push([x, y]);
      }
    }
  }

  // No idle animation loop. Moving the camera, changing light or receiving new
  // devices schedules a frame. Static shadows are reused when the camera moves.
  function schedule() {
    if (!lost && !pendingFrame && !document.hidden) pendingFrame = requestAnimationFrame(draw);
  }
  function draw(now) {
    pendingFrame = null;
    if (lost || document.hidden) return;
    if (flight) {
      const p = T.MathUtils.clamp((now - flight.start) / 800, 0, 1);
      const t = p * p * (3 - 2 * p);
      camera.position.lerpVectors(flight.eye, flight.to.eye, t);
      controls.target.lerpVectors(flight.target, flight.to.target, t);
      controls.update();
      if (p >= 1) flight = null;
      else schedule();
    }
    renderer.render(scene, camera);
    projectLabels();
  }

  function move(to, animate) {
    if (animate && !reduced.matches) {
      flight = { eye: camera.position.clone(), target: controls.target.clone(), start: performance.now(), to };
    } else {
      flight = null;
      camera.position.copy(to.eye);
      controls.target.copy(to.target);
      controls.update();
    }
    schedule();
  }

  function resize() {
    const hostBox = host.getBoundingClientRect();
    const centerBox = center.getBoundingClientRect();
    width = Math.round(hostBox.width);
    height = Math.round(hostBox.height);
    if (!width || !height) return;
    bounds = {
      left: centerBox.left - hostBox.left, right: centerBox.right - hostBox.left,
      top: centerBox.top - hostBox.top, bottom: centerBox.bottom - hostBox.top,
      width: centerBox.width
    };
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(devicePixelRatio, Math.sqrt(2700000 / (width * height))));
    renderer.setSize(width, height, false);
    if (shot) move(viewpoint(shot, bounds.width, height), false);
    else schedule();
  }

  function setDevices(devices) {
    selectedId = null;
    ring.visible = false;
    layer.replaceChildren();
    const slots = matchDevices(devices);
    markers = [];
    for (const device of devices) {
      const placement = slots.get(device.id);
      if (!placement) continue;
      const element = document.createElement('button');
      element.className = 'tag';
      element.dataset.status = device.status;
      element.setAttribute('aria-pressed', 'false');
      element.append(device.name, document.createElement('i'));
      element.onclick = () => onSelect(device.id);
      layer.append(element);
      const anchor = new T.Vector3(placement.x, placement.height, placement.z);
      markers.push({ element, device, placement, anchor });
    }
    markers.sort((a, b) => Number(b.device.status === 'warning') - Number(a.device.status === 'warning'));
    schedule();
  }

  function focus(id) {
    const marker = markers.find(item => item.device.id === id);
    for (const item of markers) item.element.setAttribute('aria-pressed', String(item === marker));
    selectedId = id;
    ring.visible = Boolean(marker);
    if (marker) {
      const { placement: p, device } = marker;
      ring.position.set(p.x, .345, p.z);
      ring.scale.set(p.width * .76, p.depth * .85, 1);
      ring.material.color.set(device.status === 'warning' ? 0xffc66c : 0x64f9da);
      shot = p;
    } else {
      shot = 'all';
    }
    move(viewpoint(shot, bounds.width, height), true);
  }

  const zoom = factor => {
    shot = null;
    const offset = camera.position.clone().sub(controls.target);
    const distance = T.MathUtils.clamp(offset.length() * factor, controls.minDistance, controls.maxDistance);
    const target = controls.target.clone();
    move({ eye: offset.setLength(distance).add(target), target }, false);
  };

  // Use the first visible surface, including non-device occluders. Picking through
  // a panel or the control building must not open a cabinet hidden behind it.
  let down;
  canvas.addEventListener('pointerdown', event => {
    down = event.isPrimary && event.button === 0 ? event : null;
  });
  canvas.addEventListener('pointercancel', () => { down = null; });
  canvas.addEventListener('pointerup', event => {
    if (!down || down.pointerId !== event.pointerId ||
        Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 5) return;
    down = null;
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2(
      (event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2
    ), camera);
    const hit = ray.intersectObjects(scene.children, false).find(item => item.object.material.visible && item.object !== ring);
    const code = hit?.object.userData.deviceCodes?.[hit.instanceId];
    const marker = markers.find(m => m.placement.code === code);
    if (marker) onSelect(marker.device.id);
    else if (selectedId) onClear();
  });

  controls.addEventListener('start', () => { flight = null; shot = null; });
  controls.addEventListener('change', schedule);
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    lost = true;
    onState('三维场景已中断，正在等待图形设备恢复');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false;
    setLighting(night);
    onState('');
    resize();
  });
  document.addEventListener('visibilitychange', schedule);
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  observer.observe(center);
  resize();
  return {
    setDevices, focus, resize, zoom,
    view(name) {
      selectedId = null;
      ring.visible = false;
      for (const item of markers) item.element.setAttribute('aria-pressed', 'false');
      shot = name;
      move(viewpoint(name, bounds.width, height), true);
    },
    toggleLight() {
      night = !night;
      setLighting(night);
      schedule();
      return night;
    }
  };
}
