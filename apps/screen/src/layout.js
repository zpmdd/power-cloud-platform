import { Vector3 } from 'three';

// Local coordinates of the fictional model. These are not survey or map coordinates.
export const placements = [
  ['D1', '逆变器', -33, -15, 5, 3.2, 3.2],
  ['D2', '逆变器', -11, -15, 5, 3.2, 3.2],
  ['D3', '逆变器', -33, 15, 5, 3.2, 3.2],
  ['D4', '逆变器', -11, 15, 5, 3.2, 3.2],
  ['D5', '箱变', 11, -11, 7, 3.5, 4.5],
  ['D6', '主变', 30, -11, 10, 7.4, 7],
  ['D7', '气象站', 8, 22, 3, 9.3, 3],
  ['D8', 'SVG', 26, 14, 9, 3.7, 4.5]
].map(([code, type, x, z, width, height, depth]) => ({ code, type, x, z, width, height, depth }));

export function matchDevices(devices) {
  const entries = new Map();
  for (const item of devices) {
    const code = item.id.split('-').at(-1);
    const placement = placements.find(p => p.code === code && p.type === item.type);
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
export function viewpoint(view, usableWidth, canvasHeight) {
  const shot = typeof view === 'string' ? presets[view] : {
    center: [view.x, view.height * .23, view.z],
    width: Math.max(view.width * 2.35, view.height * 1.65),
    height: Math.max(view.height * 2.45, view.width * 1.95),
    pitch: view.type === '气象站' ? .23 : .39,
    yaw: .52
  };
  const target = new Vector3(...shot.center);
  const span = Math.max(shot.height, shot.width * canvasHeight / Math.max(1, usableWidth));
  const distance = span / (2 * Math.tan(fov * Math.PI / 360));
  const eye = new Vector3().setFromSphericalCoords(distance, Math.PI / 2 - shot.pitch, shot.yaw);
  return { target, eye: eye.add(target) };
}
