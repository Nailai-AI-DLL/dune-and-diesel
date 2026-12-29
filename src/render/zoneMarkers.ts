import * as THREE from 'three/webgpu';
import { box, mat } from './parts';

/** 卸土區四角的高旗桿,遠處也看得到方向;地面邊框由地形網格上色。 */
export function zoneMarkers(zone: { x: number; z: number; half: number }) {
  const group = new THREE.Group(), pole = mat(0xf1ece0), flag = mat(0xd9622b, 0.9, 0);
  flag.side = THREE.DoubleSide;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = zone.x + sx * (zone.half + 0.4), z = zone.z + sz * (zone.half + 0.4);
    group.add(box(0.12, 6, 0.12, x, 3, z, pole), box(1.7, 1, 0.04, x + 0.9, 5.4, z, flag));
  }
  group.traverse((o) => { if (o instanceof THREE.Mesh) o.castShadow = true; });
  return group;
}
