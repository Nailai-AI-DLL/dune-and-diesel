import { clamp, type Vec3 } from '../sim/chassis';
import { idleWreckerCommand, type WreckerCommand } from '../sim/command';
import type { Wall } from '../sim/rubble';
import { wreckerTip } from '../sim/wrecker';
import { findAim, toward, wrap, type World } from './simple';

export interface WreckerWorld extends World { wall: Wall }
/** 放開後讓球自由擺盪的秒數,這段時間車身不動 */
const FLIGHT = 3.2;
/** 平常跟著游標時消除左右晃動的力道 */
const STEADY = 0.9;
/** 垂著時球離目標多遠;盪出去時剛好在最低點附近撞上 */
const SHORT = 1.3;

/** 從鏡頭往游標方向找牆或地面 */
export function findWall(w: WreckerWorld, from: Vec3, dir: Vec3): Vec3 | null {
  const wall = w.wall.ray(from, dir), ground = findAim(w, from, dir);
  return wall && (!ground || wall.far < Math.hypot(ground.x - from.x, ground.y - from.y, ground.z - from.z)) ? wall : ground;
}

/** 挖土機游標指著的是不是手臂搆得到、要先敲碎的散落水泥塊;遠處與還立著的建物不算 */
export function blockAt(w: WreckerWorld, from: Vec3, dir: Vec3): boolean {
  const q = w.wall.ray(from, dir), g = findAim(w, from, dir), e = w.excavator;
  return !!q && !q.fixed && Math.hypot(q.x - e.x, q.z - e.z) < 10 && (!g || q.far < Math.hypot(g.x - from.x, g.y - from.y, g.z - from.z) - 0.05);
}

/** 破壞球的滑鼠簡易模式:吊臂與球的高度跟著游標;按住左鍵往後拉,放開就盪出去。只產生一般操作指令。 */
export class WreckerHand {
  /** 目前瞄準的位置 */ spot: Vec3 | null = null;
  private flying = 0; private pulling = false;
  reset() { this.spot = null; this.flying = 0; this.pulling = false; }

  command(w: WreckerWorld, aim: Vec3 | null, hold: boolean, keys: ReadonlySet<string>, dt: number): WreckerCommand {
    const s = w.wrecker, cfg = w.p.wrecker, cmd = idleWreckerCommand(), axis = (pos: string, neg: string) => (keys.has(pos) ? 1 : 0) - (keys.has(neg) ? 1 : 0);
    cmd.drive = axis('KeyW', 'KeyS'); cmd.turn = axis('KeyA', 'KeyD'); cmd.pull = hold ? 1 : 0;
    if (this.pulling && !hold) this.flying = FLIGHT;
    this.pulling = hold; this.flying = Math.max(0, this.flying - dt);
    // 拉著與盪出去時維持按下那一刻的目標
    if (aim && !hold && !this.flying) this.spot = aim;
    const at = this.spot;
    if (!at || this.flying) return cmd;
    const dx = at.x - s.x, dz = at.z - s.z, far = Math.hypot(dx, dz);
    if (far < 2) return cmd;
    // 以臂端實際的方位對準;停在斜坡上時,高處的臂端會往旁邊偏
    const tip = wreckerTip(s, cfg), off = wrap(Math.atan2(dx, dz) - Math.atan2(tip.x - s.x, tip.z - s.z)), h = s.heading + s.swing, side = (s.ballX - tip.x) * Math.cos(h) - (s.ballZ - tip.z) * Math.sin(h);
    cmd.swing = clamp(toward(0, off, 1.8) + (hold ? 0 : (STEADY * side) / Math.max(4, far) / cfg.speed.swing), -1, 1);
    const reach = clamp((far - SHORT - cfg.boomPivot.r) / cfg.boomLength, Math.cos(cfg.limits.boom.max), Math.cos(cfg.limits.boom.min));
    cmd.boom = toward(s.boom, Math.acos(reach), 5);
    const floor = w.terrain.heightAt(tip.x, tip.z) + cfg.ball.radius + 0.35;
    cmd.hoist = toward(tip.y - s.rope, Math.max(floor, at.y), 1.5);
    return cmd;
  }
}
