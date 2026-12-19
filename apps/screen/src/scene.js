import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { alignCamera, bindStation, fov, viewpoint } from './layout.js';
import { makeMaterials, makeSky } from './materials.js';
import { makeStation } from './model.js';

function lighting(scene, renderer, materials) {
  const ambient = new T.HemisphereLight(0xdcefff, 0x9e987a);
  const sun = new T.DirectionalLight(0xffe5bc);
  const rim = new T.DirectionalLight(0xbddefe);
  rim.position.set(48, 35, -80);
  sun.position.set(-96, 75, 51);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -98, right: 98, top: 90, bottom: -90, near: 1, far: 300 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = .047;
  sun.shadow.bias = -.00012;
  sun.shadow.radius = 1.35;
  scene.add(ambient, sun, rim);
  const glow = new T.SpriteMaterial({
    map: materials.pool.map, transparent: true, depthWrite: false, toneMapped: false,
    blending: T.AdditiveBlending, opacity: .64
  });
  const fixtures = new T.Group();
  scene.add(fixtures);
  for (const z of [-23, 5, 30]) {
    for (const x of [-.8, 38.6]) {
      const lamp = new T.Sprite(glow);
      lamp.scale.setScalar(3.8);
      lamp.position.set(x, 6.36, z);
      fixtures.add(lamp);
    }
  }
  const sky = makeSky();
  scene.environment = sky;
  const lamps = [[-20, 7, -12], [20, 7, -8], [10, 8, 18]].map(position => {
    const lamp = new T.PointLight(0xffd896, 0, 32, 2);
    lamp.position.set(...position);
    fixtures.add(lamp);
    return lamp;
  });
  return (night, side = 1) => {
    fixtures.scale.x = side;
    scene.background = night ? new T.Color(0x091832) : sky;
    scene.fog = new T.Fog(night ? 0x0c1b38 : 0xc0d6df);
    scene.environmentIntensity = night ? .08 : .52;
    ambient.intensity = night ? .62 : 1.18;
    rim.intensity = night ? .62 : .54;
    rim.color.set(night ? 0x6fa8ff : 0xb6dbff);
    glow.visible = night;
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
  const materials = makeMaterials();
  const models = new Map();
  let station, site, model;
  controls.enabled = false;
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
  const toolbar = center.querySelector('.scene-toolbar');
  const guide = document.getElementById('guide');
  const selection = document.getElementById('selection');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let night = false;
  let selectedId;
  let markers = [];
  let shot = 'all';
  let flight;
  let pendingFrame;
  let lost = false;
  let width, height, bounds;

  function labelTop() {
    if (!site?.trial) return bounds.top + 90;
    return Math.max(bounds.top + 90, guide.getBoundingClientRect().bottom -
      host.getBoundingClientRect().top + T.MathUtils.clamp(height * .072, 52, 98));
  }

  function projectLabels() {
    if (layer.hidden) return;
    const top = labelTop();
    const taken = [];
    for (const { device, anchor, element } of markers) {
      const active = device.id === selectedId;
      const point = anchor.clone().project(camera);
      const x = Math.round((1 + point.x) * width / 2);
      const y = Math.round((1 - point.y) * height / 2);
      const inside = Math.abs(point.z) <= 1 &&
        x > bounds.left + 44 && x < bounds.right - 44 &&
        y > top && y < bounds.bottom - 32;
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
    // Keep the subject clear as we zoom while layering the distant fields and ridges.
    const distance = camera.position.distanceTo(controls.target);
    scene.fog.near = distance * (night ? .58 : .74);
    scene.fog.far = distance + (night ? 185 : 285);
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

  function frameShot() {
    let frame = null;
    if (typeof shot !== 'string' && !selection.hidden) {
      const origin = host.getBoundingClientRect().top;
      frame = {
        top: Math.max(labelTop() + 4, toolbar.getBoundingClientRect().bottom - origin + T.MathUtils.clamp(height * .072, 58, 98)),
        bottom: selection.getBoundingClientRect().top - origin - 12
      };
    }
    return viewpoint(shot, bounds.width, height, site, frame);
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
    alignCamera(camera, width, height, bounds.left, bounds.right);
    renderer.setPixelRatio(Math.min(devicePixelRatio, Math.sqrt(2700000 / (width * height))));
    renderer.setSize(width, height, false);
    if (shot) move(frameShot(), false);
    else schedule();
  }

  function setStation(id, trial) {
    station = { id, trial };
  }

  function setModel(next) {
    if (next?.id === site?.id) return false;
    if (model) scene.remove(model);
    if (!next && !lost) renderer.clear?.();
    site = next;
    model = null;
    controls.enabled = Boolean(site);
    down = null;
    if (site) {
      // Keep the GPU cache bounded to the three unbound geometries, even
      // when a demonstration has many trial stations.
      const key = site.trial ? 'trial' : site.id;
      if (!models.has(key)) {
        const root = new T.Group();
        makeStation(root, site, materials);
        models.set(key, root);
      }
      model = models.get(key);
      scene.add(model);
    }
    setLighting(night, site?.side);
    shot = 'all';
    move(frameShot(), false);
    return true;
  }

  function setDevices(devices, selection) {
    const binding = bindStation(station, devices);
    const changed = setModel(binding.site);
    layer.replaceChildren();
    markers = [];
    for (const device of devices) {
      const placement = binding.slots?.get(device.id);
      if (!placement) continue;
      const element = document.createElement('button');
      element.className = 'tag';
      element.dataset.id = device.id;
      element.dataset.status = device.status;
      element.setAttribute('aria-pressed', 'false');
      element.append(device.name, document.createElement('i'));
      element.onclick = () => onSelect(device.id);
      layer.append(element);
      const anchor = new T.Vector3(placement.x, placement.height, placement.z);
      markers.push({ element, device, placement, anchor });
    }
    markers.sort((a, b) => Number(b.device.status === 'warning') - Number(a.device.status === 'warning'));
    highlight(selection);
    schedule();
    return { changed, issue: binding.issue };
  }

  function highlight(id) {
    const marker = markers.find(item => item.device.id === id);
    for (const item of markers) item.element.setAttribute('aria-pressed', String(item === marker));
    selectedId = id;
    ring.visible = Boolean(marker);
    if (marker) {
      const { placement: p, device } = marker;
      ring.position.set(p.x, .345, p.z);
      ring.scale.set(p.width * .76, p.depth * .85, 1);
      ring.material.color.set(device.status === 'warning' ? 0xffc66c : 0x64f9da);
    }
    return marker;
  }

  function focus(id) {
    const marker = highlight(id);
    if (!marker) return;
    shot = marker.placement;
    move(frameShot(), true);
  }

  const zoom = factor => {
    if (!site) return;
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
    if (!model) return;
    const hit = ray.intersectObjects(model.children, false).find(item =>
      item.object.material.visible && !item.object.material.transparent
    );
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
    setLighting(night, site?.side);
    onState('');
    resize();
  });
  document.addEventListener('visibilitychange', schedule);
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  observer.observe(center);
  resize();
  return {
    setStation, setDevices, focus, resize, zoom,
    pose() {
      if (!site) return;
      const { eye, target } = flight?.to ?? { eye: camera.position, target: controls.target };
      return { eye: eye.toArray(), target: target.toArray() };
    },
    restore(pose) {
      if (!site) return;
      shot = null;
      move({ eye: new T.Vector3(...pose.eye), target: new T.Vector3(...pose.target) }, false);
    },
    view(name) {
      if (!site) return;
      selectedId = null;
      ring.visible = false;
      for (const item of markers) item.element.setAttribute('aria-pressed', 'false');
      shot = name;
      move(frameShot(), true);
    },
    toggleLight() {
      night = !night;
      setLighting(night, site?.side);
      schedule();
      return night;
    }
  };
}
