import { idleBreakerCommand, idleCommand, idleCraneCommand, idleDozerCommand, idleGraderCommand, idleLoaderCommand, idleRollerCommand, idleTankerCommand, idleTruckCommand, idleWreckerCommand, type BreakerCommand, type CraneCommand, type DozerCommand, type ExcavatorCommand, type GraderCommand, type LoaderCommand, type RollerCommand, type TankerCommand, type TruckCommand, type WreckerCommand } from '../sim/command';

/** 標準手把配置中用到的欄位。 */
export interface PadSnapshot { axes: readonly number[]; buttons: readonly boolean[] }
export const PAD = { Y: 3, LB: 4, RB: 5, RT: 7, VIEW: 8, MENU: 9, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 } as const;

/** 本遊戲會用到的鍵;只攔截這些鍵的瀏覽器預設行為。 */
export const GAME_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyI', 'KeyJ', 'KeyK', 'KeyL', 'KeyC', 'KeyH', 'KeyE', 'KeyR', 'KeyM', 'KeyP', 'KeyT', 'Space', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'ShiftLeft', 'ShiftRight',
]);

const clamp1 = (v: number) => Math.min(1, Math.max(-1, v));

export function deadzone(v: number, dz: number): number {
  const m = Math.abs(v);
  return m <= dz ? 0 : Math.sign(v) * Math.min(1, (m - dz) / (1 - dz));
}

/** ISO 配置。左手:小臂+迴轉;右手:大臂+鏟斗。Shift / LB 讓左手改為行走。 */
export function excavatorCommand(keys: ReadonlySet<string>, pad: PadSnapshot | null, dz: number): ExcavatorCommand {
  const axis = (pos: string, neg: string) => (keys.has(pos) ? 1 : 0) - (keys.has(neg) ? 1 : 0);
  const cmd = idleCommand();
  const left = (forward: number, turnLeft: number, driving: boolean) => {
    if (driving) { cmd.drive += forward; cmd.turn += turnLeft; }
    else { cmd.stick += forward; cmd.swing += turnLeft; }
  };
  const driving = keys.has('ShiftLeft') || keys.has('ShiftRight') || !!pad?.buttons[PAD.LB];
  left(axis('KeyW', 'KeyS'), axis('KeyA', 'KeyD'), driving);
  cmd.boom = axis('KeyK', 'KeyI');
  cmd.bucket = axis('KeyJ', 'KeyL');
  if (pad) {
    const a = (i: number) => deadzone(pad.axes[i] ?? 0, dz);
    left(-a(1), -a(0), driving);
    cmd.boom += a(3);
    cmd.bucket -= a(2);
  }
  for (const k of Object.keys(cmd) as (keyof ExcavatorCommand)[]) cmd[k] = clamp1(cmd[k]) || 0;
  return cmd;
}

/** 破碎錘:兩手與挖土機相同;按住空白鍵(手把 RT 或 RB)敲擊。 */
export function breakerCommand(keys: ReadonlySet<string>, pad: PadSnapshot | null, dz: number): BreakerCommand {
  return { ...idleBreakerCommand(), ...excavatorCommand(keys, pad, dz), hit: keys.has('Space') || pad?.buttons[PAD.RT] || pad?.buttons[PAD.RB] ? 1 : 0 };
}

/** 吊車。左手:迴轉+伸縮;右手:吊鉤升降+吊臂起伏(往後拉為升起)。Shift / LB 讓左手改為開車、右手左右改為轉動吊物。掛鉤另由按下的瞬間觸發。 */
export function craneCommand(keys: ReadonlySet<string>, pad: PadSnapshot | null, dz: number): CraneCommand {
  const t = truckCommand(keys, pad, dz), e = excavatorCommand(keys, null, dz), side = clamp1(e.bucket - deadzone(pad?.axes[2] ?? 0, dz)) || 0;
  const driving = keys.has('ShiftLeft') || keys.has('ShiftRight') || !!pad?.buttons[PAD.LB], cmd = { ...idleCraneCommand(), hoist: t.bed };
  if (driving) Object.assign(cmd, { drive: t.drive, steer: t.steer, spin: side }); else Object.assign(cmd, { extend: t.drive, swing: t.steer, boom: side });
  return { ...cmd, brake: !cmd.drive };
}

/** 破壞球。左手:迴轉,往後拉為收拉索;右手:鋼球升降+吊臂起伏。空白鍵(手把 RT)也是收拉索,放開就盪出去。Shift / LB 讓左手改為行走。 */
export function wreckerCommand(keys: ReadonlySet<string>, pad: PadSnapshot | null, dz: number): WreckerCommand {
  const t = truckCommand(keys, pad, dz), e = excavatorCommand(keys, null, dz), driving = keys.has('ShiftLeft') || keys.has('ShiftRight') || !!pad?.buttons[PAD.LB];
  const cmd = { ...idleWreckerCommand(), hoist: t.bed, boom: clamp1(e.bucket - deadzone(pad?.axes[2] ?? 0, dz)) || 0, pull: keys.has('Space') || pad?.buttons[PAD.RT] ? 1 : 0 };
  if (driving) Object.assign(cmd, { drive: t.drive, turn: t.steer }); else Object.assign(cmd, { swing: t.steer, pull: Math.max(cmd.pull, -t.drive) });
  return cmd;
}

/** 卡車:左手開車,右手推拉控制車斗(往後拉為升起,與大臂抬起同向)。 */
export function truckCommand(keys: ReadonlySet<string>, pad: PadSnapshot | null, dz: number): TruckCommand {
  const axis = (pos: string, neg: string) => (keys.has(pos) ? 1 : 0) - (keys.has(neg) ? 1 : 0);
  const a = (i: number) => deadzone(pad?.axes[i] ?? 0, dz), cmd = idleTruckCommand();
  cmd.drive = clamp1(axis('KeyW', 'KeyS') - a(1)) || 0;
  cmd.steer = clamp1(axis('KeyA', 'KeyD') - a(0)) || 0;
  cmd.bed = clamp1(axis('KeyK', 'KeyI') + a(3)) || 0;
  return cmd;
}

/** 推土機:左手開車,右手推拉控制推土刀。 */
export function dozerCommand(keys: ReadonlySet<string>, pad: PadSnapshot | null, dz: number): DozerCommand {
  const t = truckCommand(keys, pad, dz);
  return { ...idleDozerCommand(), drive: t.drive, turn: t.steer, blade: t.bed };
}
/** 裝載機:左手開車,右手與挖土機相同,上下控制舉臂、左右控制鏟斗。 */
export function loaderCommand(keys: ReadonlySet<string>, pad: PadSnapshot | null, dz: number): LoaderCommand {
  const t = truckCommand(keys, pad, dz), e = excavatorCommand(keys, pad, dz);
  return { ...idleLoaderCommand(), drive: t.drive, steer: t.steer, arm: e.boom, tilt: e.bucket };
}

/** 壓路機:左手開車;右手往前推開始振動,往後拉停止。 */
export function rollerCommand(keys: ReadonlySet<string>, pad: PadSnapshot | null, dz: number): RollerCommand {
  const t = truckCommand(keys, pad, dz);
  return { ...idleRollerCommand(), drive: t.drive, steer: t.steer, shake: -t.bed || 0 };
}

/** 灑水車:左手開車;右手往前推開始灑水,往後拉停止。 */
export function tankerCommand(keys: ReadonlySet<string>, pad: PadSnapshot | null, dz: number): TankerCommand {
  const t = truckCommand(keys, pad, dz);
  return { ...idleTankerCommand(), drive: t.drive, steer: t.steer, spray: -t.bed || 0 };
}

/** 平地機:左手開車;右手上下升降刮刀,左右決定土往哪一側排。 */
export function graderCommand(keys: ReadonlySet<string>, pad: PadSnapshot | null, dz: number): GraderCommand {
  const t = truckCommand(keys, pad, dz), e = excavatorCommand(keys, pad, dz);
  return { ...idleGraderCommand(), drive: t.drive, steer: t.steer, blade: e.boom, angle: e.bucket };
}

/** 長按計時:按滿指定秒數觸發一次,放開後才能再觸發。 */
export class HoldTimer {
  private held = 0;
  private fired = false;
  constructor(private seconds: number) {}
  update(down: boolean, dt: number): boolean {
    if (!down) { this.held = 0; this.fired = false; return false; }
    this.held += dt;
    if (this.fired || this.held < this.seconds) return false;
    return (this.fired = true);
  }
  get progress() { return this.fired ? 0 : Math.min(1, this.held / this.seconds); }
}
