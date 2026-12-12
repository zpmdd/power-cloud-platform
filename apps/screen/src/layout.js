import { Vector3 } from 'three';

// Fictional sites use model units only. World-space positions are shared by
// the labels, camera and selection ring, while the mesh builder uses local X.
const equipment = [
  ['D1', '逆变器', 5, 3.2, 3.2],
  ['D2', '逆变器', 5, 3.2, 3.2],
  ['D3', '逆变器', 5, 3.2, 3.2],
  ['D4', '逆变器', 5, 3.2, 3.2],
  ['D5', '箱变', 7, 3.5, 4.5],
  ['D6', '主变', 10, 7.4, 7],
  ['D7', '气象站', 3, 9.3, 3],
  ['D8', 'SVG', 9, 3.7, 4.5]
];

function layout(id, side, points, rows, lanes, seed, pond) {
  const placements = equipment.map(([code, type, width, height, depth], index) => {
    const [x, z] = points[index];
    return { code, type, width, height, depth, x, z };
  });
  return { id, side, placements, rows, lanes, seed, pond };
}

const sites = new Map([
  ['S1', layout('S1', 1,
    [[-33, -15], [-11, -15], [-33, 15], [-11, 15], [11, -11], [30, -11], [8, 22], [26, 14]],
    [-33, -26, -5, 2, 9, 26, 33], [-10, 20], 360, false)],
  ['S2', layout('S2', -1,
    [[10, -19], [32, -19], [14, 10], [35, 10], [-13, -10], [-30, -11], [-7, 24], [-23, 14]],
    [-32, -25, -7, 0, 21, 28, 34], [-14, 15], 594, true)]
]);

// A third, schematic yard for the local trial catalogue. Geometry contains
// only slot codes. Never cache a trial station's device records in this template.
const trialYard = layout(null, 1,
  [[-31, -8], [-10, -8], [-27, 21], [-12, 21], [13, -8], [29, -10], [10, 17], [29, 25]],
  [-32, -25, -19, 0, 7, 28, 34], [-13.5, 15.5], 782, false);

export function isTrialStation(station) {
  return station?.trial === true && typeof station.id === 'string' && /^T[0-9a-f]{12}$/.test(station.id);
}

export function stationLayout(id, trial = false) {
  if (trial !== true) return sites.get(id);
  if (isTrialStation({ id, trial })) return { ...trialYard, id, trial: true };
}

export function matchDevices(devices, stationId, trial = false) {
  const entries = new Map();
  const site = stationLayout(stationId, trial);
  if (!site) return entries;
  for (const item of devices) {
    if ((site.trial || item.stationId != null) && item.stationId !== site.id) continue;
    const placement = site.placements.find(p => item.id === `${site.id}-${p.code}` && p.type === item.type);
    if (placement) entries.set(item.id, placement);
  }
  if (site.trial && (entries.size !== site.placements.length || entries.size !== devices.length)) entries.clear();
  return entries;
}

// Only mount a whole yard after checking the visible station and the complete
// roster. A usable but different roster can still populate the list and details.
export function bindStation(station, devices) {
  const site = stationLayout(station?.id, station?.trial);
  if (!site) {
    return { issue: '本站暂无三维布局，未登记对应的虚构示意模型' };
  }
  if (!devices.length) return { issue: '本站暂无设备台账，无法显示三维示意' };
  const slots = matchDevices(devices, site.id, site.trial);
  if (slots.size !== site.placements.length || devices.length !== slots.size) {
    return { issue: '设备台账与虚构布局不匹配，已暂停三维定位' };
  }
  return { site, slots };
}

const presets = {
  all: { center: [0, 4, 2], yaw: .36, pitch: .47, width: 101, height: 75 },
  arrays: { center: [-22, 3, 0], yaw: .42, pitch: .56, width: 68, height: 58 },
  grid: { center: [20, 4, 0], yaw: -.41, pitch: .54, width: 64, height: 57 }
};

export const fov = 44;

// Offset projection rather than moving the target. Orbit, labels and ray picking
// then share the same optical center when only one rail is visible.
export function alignCamera(camera, width, height, left, right) {
  const offset = (width - left - right) / 2;
  camera.aspect = width / height;
  if (Math.abs(offset) > .5) camera.setViewOffset(width, height, offset, 0, width, height);
  else camera.clearViewOffset();
}

export function viewpoint(view, usableWidth, canvasHeight, site, frame = null) {
  const side = site?.side ?? 1;
  const preset = typeof view === 'string';
  const shot = preset ? presets[view] : {
    center: [view.x, view.height * .23, view.z],
    width: Math.max(view.width * 2.35, view.height * 1.65),
    height: Math.max(view.height * 2.45, view.width * 1.95),
    pitch: view.type === '气象站' ? .23 : .39,
    yaw: .52
  };
  const target = new Vector3(...shot.center);
  if (preset) target.x *= side;
  const scale = 2 * Math.tan(fov * Math.PI / 360);
  let span = Math.max(shot.height, shot.width * canvasHeight / Math.max(1, usableWidth));
  if (!preset && frame && frame.bottom > frame.top) {
    // Project the available screen edges onto the vertical through the device.
    // Keep the original shot when the label and base already fit between panels.
    const edge = pixel => {
      const y = .5 - pixel / canvasHeight;
      return y / (Math.cos(shot.pitch) + y * scale * Math.sin(shot.pitch));
    };
    const top = edge(frame.top);
    const bottom = edge(frame.bottom);
    span = Math.max(span, view.height * 1.06 / (top - bottom));
    target.y = Math.min(-bottom * span, Math.max(target.y, view.height - top * span));
  }
  const distance = span / scale;
  const eye = new Vector3().setFromSphericalCoords(distance, Math.PI / 2 - shot.pitch, shot.yaw * side);
  return { target, eye: eye.add(target) };
}
