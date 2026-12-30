/** 所有輸入裝置都轉成這組指令,每軸 -1..1。 */
export interface ExcavatorCommand {
  /** + 小臂伸出 */ stick: number;
  /** + 車身左轉 */ swing: number;
  /** + 大臂抬起 */ boom: number;
  /** + 鏟斗捲入 */ bucket: number;
  /** + 前進 */ drive: number;
  /** + 履帶左轉 */ turn: number;
}
export interface TruckCommand {
  /** + 前進 */ drive: number;
  /** + 左轉 */ steer: number;
  /** + 車斗升起 */ bed: number;
  /** 無人駕駛時煞停 */ brake?: boolean;
}
export const idleTruckCommand = (): TruckCommand => ({ drive: 0, steer: 0, bed: 0 });
export interface DozerCommand {
  /** + 前進 */ drive: number; /** + 左轉 */ turn: number;
  /** + 推土刀升起 */ blade: number;
}
export const idleDozerCommand = (): DozerCommand => ({ drive: 0, turn: 0, blade: 0 });
export interface LoaderCommand {
  /** + 前進 */ drive: number; /** + 左轉 */ steer: number;
  /** + 舉臂 */ arm: number; /** + 鏟斗捲起 */ tilt: number;
  brake?: boolean;
}
export const idleLoaderCommand = (): LoaderCommand => ({ drive: 0, steer: 0, arm: 0, tilt: 0 });
export interface RollerCommand {
  /** + 前進 */ drive: number; /** + 左轉 */ steer: number;
  /** + 開始振動,- 停止振動;0 維持原狀 */ shake: number;
  brake?: boolean;
}
export const idleRollerCommand = (): RollerCommand => ({ drive: 0, steer: 0, shake: 0 });
export interface GraderCommand {
  /** + 前進 */ drive: number; /** + 左轉 */ steer: number;
  /** + 刮刀升起 */ blade: number; /** + 刮刀左端往後轉,土往左排 */ angle: number;
  brake?: boolean;
}
export const idleGraderCommand = (): GraderCommand => ({ drive: 0, steer: 0, blade: 0, angle: 0 });
export interface TankerCommand {
  /** + 前進 */ drive: number; /** + 左轉 */ steer: number;
  /** + 開始灑水,- 停止灑水;0 維持原狀 */ spray: number;
  brake?: boolean;
}
export const idleTankerCommand = (): TankerCommand => ({ drive: 0, steer: 0, spray: 0 });
export const idleCommand = (): ExcavatorCommand =>
  ({ stick: 0, swing: 0, boom: 0, bucket: 0, drive: 0, turn: 0 });
/** 破碎錘:底盤與手臂和挖土機相同 */
export interface BreakerCommand extends ExcavatorCommand { /** 1 為敲擊 */ hit: number }
/** 吊車 */
export interface CraneCommand {
  /** + 前進 */ drive: number; /** + 左轉 */ steer: number;
  /** + 上車身左轉 */ swing: number; /** + 吊臂伸長 */ extend: number; /** + 吊臂抬起 */ boom: number; /** + 吊鉤上升 */ hoist: number;
  /** + 吊物左轉 */ spin: number; /** 1 為掛上或放開,只送一步 */ hook: number;
  brake?: boolean;
}
/** 破壞球 */
export interface WreckerCommand {
  /** + 前進 */ drive: number; /** + 履帶左轉 */ turn: number;
  /** + 上車身左轉 */ swing: number; /** + 吊臂抬起 */ boom: number; /** + 鋼球上升 */ hoist: number;
  /** 0–1,用拉索把球往車身拉;放開就盪出去 */ pull: number;
}
export const idleWreckerCommand = (): WreckerCommand => ({ drive: 0, turn: 0, swing: 0, boom: 0, hoist: 0, pull: 0 });
export const idleCraneCommand = (): CraneCommand => ({ drive: 0, steer: 0, swing: 0, extend: 0, boom: 0, hoist: 0, spin: 0, hook: 0 });
export const idleBreakerCommand = (): BreakerCommand => ({ ...idleCommand(), hit: 0 });
