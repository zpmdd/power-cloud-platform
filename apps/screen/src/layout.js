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

export const stationLayout = id => sites.get(id);

export function matchDevices(devices, stationId) {
  const entries = new Map();
  const site = stationLayout(stationId);
  if (!site) return entries;
  for (const item of devices) {
    if (item.stationId != null && item.stationId !== stationId) continue;
    const placement = site.placements.find(p => item.id === `${stationId}-${p.code}` && p.type === item.type);
    if (placement) entries.set(item.id, placement);
  }
  return entries;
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
