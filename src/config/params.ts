/** 所有可調數值集中在此。均為調參起點,手感由試玩決定。角度一律用弧度。 */
const deg = Math.PI / 180;

export const params = {
  sim: { hz: 60, maxStepsPerFrame: 6 },
  world: { size: 128, /** 大於最大伸距,鏟斗不會伸出地圖 */ edgeMargin: 11 },
  excavator: {
    /** 大臂根部,相對於上車身中心(r 向前、y 向上) */
    boomPivot: { r: 0.1, y: 1.9 },
    boomLength: 5.7,
    stickLength: 2.9,
    bucketLength: 1.45,
    bucketWidth: 1.2,
    trackGauge: 2.4,
    /** 鏟斗不得進入的車身範圍:半徑與高度 */
    bodyRadius: 2.4,
    bodyHeight: 3,
    limits: {
      /** 大臂仰角 */
      boom: { min: -40 * deg, max: 60 * deg },
      /** 小臂相對大臂的內折角,越小越伸直 */
      stick: { min: 30 * deg, max: 145 * deg },
      /** 鏟斗相對小臂的捲入角 */
      bucket: { min: -30 * deg, max: 135 * deg },
    },
    speed: {
      swing: 60 * deg, boom: 30 * deg, stick: 40 * deg, bucket: 70 * deg,
      drive: 5 / 3.6, turn: 30 * deg,
    },
    /** 爬坡上限,以及開始減速的緩衝角度 */ maxSlope: 30 * deg, slopeEase: 8 * deg,
    /** 車身貼合地形的反應速度(每秒) */ settleRate: 8,
    trackHalfLength: 1.65,
    /** 含車尾迴轉的半徑,用於與卡車保持距離;鏟斗對卡車的碰撞半徑 */ clearRadius: 2.9, bucketRadius: 0.7,
    /** 從靜止到全速、從全速到靜止的秒數 */
    ramp: { start: 0.25, stop: 0.15, driveStart: 0.5, driveStop: 0.3 },
    initial: { boom: 38 * deg, stick: 95 * deg, bucket: 55 * deg },
  },
  truck: {
    start: { x: 7.5, z: 1, heading: 0 },
    /** 外框:車尾、車頭、半寬、駕駛室後緣與高度(公尺,r 向前) */
    rear: -3.4, front: 3.9, halfWidth: 1.3, cabRear: 1.9, cabHeight: 2.9,
    /** 軸距、後軸位置;貼地取樣的半長與半輪距 */
    wheelbase: 4.2, rearAxle: -1.8, halfLength: 2.7, halfTrack: 1.05,
    bed: {
      /** 後方轉軸位置 */ hinge: { r: -3.3, y: 1.3 },
      /** 內部寬、長與斗壁高 */ width: 2.3, length: 4.7, wall: 1,
      capacity: 10, maxAngle: 50 * deg,
      /** 升到此角度開始卸土、到此角度全部卸光 */ spillStart: 18 * deg, spillEnd: 45 * deg,
      /** 卸土速度上限(立方公尺/秒)與反應時間 */ pourMax: 4, pourTime: 0.6,
      /** 鏟斗倒土時,偏離車斗多少公尺內會被略微導入 */ assist: 1.2,
      /** 滿溢的土落在車側多遠,太近會流到輪下 */ spillOut: 1.2,
    },
    speed: { drive: 30 / 3.6, reverse: 10 / 3.6, /** 車斗升起時 */ bedUp: 2, bed: 14 * deg },
    /** 加速、煞車、放開油門滑行到停止的秒數 */ ramp: { start: 3, brake: 1.6, coast: 3 },
    maxSteer: 34 * deg, steerRate: 70 * deg, /** 到此速度時可轉角度減半 */ steerFade: 6,
    maxSlope: 20 * deg, /** 輪下地面起伏上限 */ maxRough: 0.5,
    settleRate: 8, edgeMargin: 5,
  },
  dozer: {
    start: { x: -14, z: 6, heading: 0 },
    halfLength: 1.6, halfTrack: 1, /** 履帶寬 */ shoe: 0.55, bodyHeight: 3,
    /** 平面避讓圓:沿車身的位置、左右位置與半徑 */ discs: [{ r: -1, w: 0, radius: 1.6 }, { r: 0.7, w: 0, radius: 1.6 }, { r: 2.2, w: 1, radius: 0.75 }, { r: 2.2, w: -1, radius: 0.75 }],
    blade: {
      /** 離車身中心多遠、寬、高 */ reach: 2.5, width: 3.4, height: 1.25,
      /** 刀刃相對履帶底面的升降範圍 */ min: -0.3, max: 0.95, initial: 0.6, /** 放開時多近會自動齊平 */ snap: 0.1,
      /** 自動控深:每次最多切入硬土多深;低於 hug 的刀高在車身傾到 hugSlope 時收回 */ maxCut: 0.22, hug: 0.3, hugSlope: 8 * deg,
      /** 坡度跟隨速度(每秒),越小推得越平 */ hold: 1.2,
      /** 刀前土堆達此體積算滿載;土堆的前坡 */ capacity: 3.5, heapSlope: 0.6, /** 阻力:每公尺切深、滿載 */ resistance: 1.4, loadResistance: 0.6, minSpeed: 0.3,
    },
    speed: { drive: 8 / 3.6, reverse: 9 / 3.6, turn: 35 * deg, lift: 0.7 },
    ramp: { start: 0.6, stop: 0.35 },
    maxSlope: 30 * deg, maxRough: 0.6, settleRate: 8, edgeMargin: 5,
  },
  loader: {
    start: { x: -9.5, z: -12, heading: 0 },
    wheelbase: 3.1, rearAxle: -1.55, halfLength: 1.9, halfTrack: 0.98, wheelRadius: 0.72, bodyHeight: 3.1,
    discs: [{ r: -1.9, w: 0, radius: 1.3 }, { r: -0.4, w: 0, radius: 1.3 }, { r: 1.05, w: 0, radius: 1.3 }],
    armPivot: { r: 0.9, y: 1.9 }, armLength: 2.6,
    bucket: { width: 2.7, /** 斗刃相對轉軸 */ lip: { u: 1.15, v: -0.27 }, radius: 0.45, capacity: 2.5, spillStart: -18 * deg, spillEnd: -42 * deg, pourMax: 5, pourTime: 0.3 },
    limits: { arm: { min: -42 * deg, max: 43 * deg }, tilt: { min: -50 * deg, max: 45 * deg }, /** 鏟斗比此角度更朝下時不鏟土 */ scoop: -12 * deg },
    initial: { arm: -25 * deg, tilt: 0 },
    /** 斗刃最多壓入硬土多深 */ bite: 0.12,
    resistance: 0.9, minSpeed: 0.2,
    speed: { drive: 20 / 3.6, reverse: 15 / 3.6, arm: 24 * deg, tilt: 55 * deg },
    ramp: { start: 1.8, brake: 0.9, coast: 1.2 },
    maxSteer: 38 * deg, steerRate: 80 * deg, steerFade: 5,
    maxSlope: 25 * deg, maxRough: 0.5, settleRate: 8, edgeMargin: 5,
  },
  roller: {
    start: { x: 9, z: -13, heading: 0 },
    /** 中折轉向:前後車架在 hitch 處相接;前段帶著鋼輪左右擺。position 皆沿車身向前 */
    wheelbase: 2.8, rearAxle: -1.35, hitch: 0.1, halfLength: 1.6, halfTrack: 0.86, wheelRadius: 0.7,
    drum: { radius: 0.75, width: 2.1 },
    bodyHeight: 2.9, discs: [{ r: -1.9, w: 0, radius: 1.15 }, { r: -0.7, w: 0, radius: 1.2 }],
    /** 前段的避讓圓,位置相對 hitch */ front: { bodyHeight: 1.6, discs: [{ r: 1.4, w: 0.5, radius: 0.85 }, { r: 1.4, w: -0.5, radius: 0.85 }] },
    /** 鋼輪一次壓到的長度;地面與鋼輪差超過 reach 的格子壓不到 */ patch: 0.8, reach: 0.4,
    /** 薄於此厚度的鬆土不算障礙,直接壓過去 */ crush: 0.45,
    /** 壓過一次:rate 越大壓得越實,depth 為壓得到的鬆土厚度,level 越大整得越平,shave 為壓碎硬土凸起的速度(公尺/公尺) */
    still: { rate: 0.35, depth: 0.15, level: 1, shave: 0 },
    shaking: { rate: 1.1, depth: 0.5, level: 2.5, shave: 0.03 },
    /** 振動啟動與停止的秒數 */ spin: 0.5,
    speed: { drive: 10 / 3.6, /** 振動時的速度上限 */ shaking: 6 / 3.6 },
    ramp: { start: 1.2, brake: 0.6, coast: 0.8 },
    maxSteer: 35 * deg, steerRate: 45 * deg, steerFade: 8,
    maxSlope: 24 * deg, maxRough: 0.5, settleRate: 8, edgeMargin: 5,
  },
  grader: {
    start: { x: 16, z: -2, heading: 0 },
    /** 前輪轉向;後方雙軸的中心在 rearAxle,兩輪各離中心 tandem */
    wheelbase: 5.2, rearAxle: -2.6, tandem: 0.7, halfLength: 2.6, halfTrack: 1, wheelRadius: 0.6,
    bodyHeight: 3.1, discs: [{ r: -3, w: 0, radius: 1.3 }, { r: -1.3, w: 0, radius: 1.25 }, { r: 0.25, w: 1, radius: 0.9 }, { r: 0.25, w: -1, radius: 0.9 }, { r: 2.2, w: 0, radius: 1.2 }],
    /** 車架底離地高度與檢查位置,土堆比這高就過不去 */ belly: { clear: 0.95, at: [0.9, 1.6, 2.3, 3] },
    /** 薄於此厚度的鬆土不算障礙 */ crush: 0.4,
    blade: {
      /** 離車身中心多遠、寬、高 */ reach: 0.25, width: 3.7, height: 0.62,
      min: -0.15, max: 0.45, initial: 0.35, /** 放開時多近會自動齊平 */ snap: 0.06, maxAngle: 35 * deg, initialAngle: 25 * deg,
      /** 基準面跟隨車身的速度(每秒),越小刮得越平;最多偏離車身多少 */ hold: 5, float: 0.2, /** 車身側傾在此以內時,刀面自動保持水平 */ level: 6 * deg,
      /** 每次最多切入硬土多深 */ maxCut: 0.12, /** 刀前滿了之後,土落在刀端外側多遠,太近會被後輪壓上去 */ spill: 0.7, /** 刀前土堆的前坡;達此體積算滿載 */ heapSlope: 0.7, capacity: 1.2,
      /** 阻力:每公尺切深、滿載 */ resistance: 2.2, loadResistance: 0.35, minSpeed: 0.35,
    },
    speed: { drive: 16 / 3.6, /** 刀放低時 */ grading: 8 / 3.6, lift: 0.45, angle: 35 * deg },
    ramp: { start: 1.6, brake: 0.8, coast: 1 },
    maxSteer: 38 * deg, steerRate: 60 * deg, steerFade: 6,
    maxSlope: 24 * deg, maxRough: 0.55, settleRate: 8, edgeMargin: 6,
  },
  tanker: {
    start: { x: -5, z: -9.5, heading: 0 },
    /** 底盤與駕駛室和卡車相同 */
    rear: -3.4, front: 3.9, halfWidth: 1.3, cabRear: 1.9, cabHeight: 2.9,
    wheelbase: 4.2, rearAxle: -1.8, halfLength: 2.7, halfTrack: 1.05,
    bodyHeight: 2.9, discs: [{ r: -2.4, w: 0, radius: 1.4 }, { r: -0.9, w: 0, radius: 1.4 }, { r: 0.6, w: 0, radius: 1.4 }, { r: 2.6, w: 0, radius: 1.4 }],
    spray: {
      /** 噴嘴位置:沿車身與離地高度 */ r: -3.55, y: 0.95,
      /** 水落在噴嘴後方多遠(中心)、涵蓋的寬與前後長 */ reach: 1.6, width: 6.5, length: 2,
      /** 淋濕的速度(每秒);開得越慢淋得越濕 */ rate: 4,
      /** 從全濕到全乾的分鐘數 */ dry: 10,
      /** 水壓上升與下降的秒數 */ spin: 0.6,
    },
    speed: { drive: 25 / 3.6, reverse: 10 / 3.6 },
    ramp: { start: 3.2, brake: 1.7, coast: 3 },
    maxSteer: 34 * deg, steerRate: 70 * deg, steerFade: 6,
    maxSlope: 20 * deg, maxRough: 0.5, settleRate: 8, edgeMargin: 5,
  },
  breaker: {
    /** 正對岩石露頭,不在任何機具的正前方 */ start: { x: 21, z: 4, heading: 0 },
    /** 底盤、大臂、小臂與挖土機相同;bucket 各欄指破碎錘,長度量到鋼釺尖 */
    boomPivot: { r: 0.1, y: 1.9 }, boomLength: 5.7, stickLength: 2.9, bucketLength: 2.2, bucketWidth: 0.56,
    trackGauge: 2.4, bodyRadius: 2.4, bodyHeight: 3,
    limits: { boom: { min: -40 * deg, max: 60 * deg }, stick: { min: 30 * deg, max: 145 * deg }, bucket: { min: -30 * deg, max: 110 * deg } },
    speed: { swing: 50 * deg, boom: 30 * deg, stick: 40 * deg, bucket: 60 * deg, drive: 5 / 3.6, turn: 30 * deg },
    maxSlope: 30 * deg, slopeEase: 8 * deg, settleRate: 8, trackHalfLength: 1.65, halfLength: 1.65, halfTrack: 1.2,
    clearRadius: 2.9, bucketRadius: 0.4,
    ramp: { start: 0.25, stop: 0.15, driveStart: 0.5, driveStop: 0.3 },
    initial: { boom: 38 * deg, stick: 95 * deg, bucket: 33 * deg },
    hammer: {
      /** 每秒敲幾下 */ rate: 8, /** 敲擊力道升降的秒數 */ spin: 0.12,
      /** 敲碎一處要幾秒:岩石、水泥塊、碎石層、硬土、沙 */ rock: 1.5, concrete: 1, gravel: 0.6, soil: 0.35, sand: 0.15,
      /** 一次敲碎的半徑與中央深度 */ radius: 0.9, depth: 0.45,
      /** 鋼釺離地多近算頂住;多近時按著敲擊會自動往下壓 */ touch: 0.08, follow: 0.7,
      /** 鋼釺最多偏離垂直多少還敲得動 */ lean: 60 * deg,
    },
  },
  crane: {
    /** 在大家的後方,不在任何機具的正前方 */ start: { x: 1.5, z: -17.5, heading: 0 },
    rear: -3.5, front: 3.4, halfWidth: 1.3, wheelbase: 3.9, rearAxle: -1.95, halfLength: 2.5, halfTrack: 1.05, wheel: 0.68,
    bodyHeight: 2.3, discs: [{ r: -2.1, w: 0, radius: 1.45 }, { r: 0, w: 0, radius: 1.45 }, { r: 2.1, w: 0, radius: 1.45 }],
    /** 配重,跟著上車身轉 */ tail: { r: -2, radius: 1.35, base: 1.4, top: 2.7 },
    /** 吊臂根部,相對於迴轉中心 */ boomPivot: { r: -1.1, y: 2.65 },
    initial: { boom: 48 * deg, extend: 7.6, rope: 4.6 },
    limits: { boom: { min: 12 * deg, max: 72 * deg }, extend: { min: 7.6, max: 17.5 }, rope: { min: 1.2, max: 34 } },
    speed: { drive: 14 / 3.6, reverse: 8 / 3.6, /** 吊著東西時的行駛上限 */ carry: 7 / 3.6, swing: 26 * deg, boom: 13 * deg, extend: 1.7, rope: 1.8, spin: 35 * deg },
    /** drive 相關同其他輪車;slow 為迴轉、起伏、伸縮的起停秒數,start、stop 為捲揚 */
    ramp: { start: 0.35, stop: 0.25, slow: 0.8, brake: 1.3, coast: 2.2 },
    hook: {
      /** 晃動每秒消退的比例;越大停得越快 */ damp: 0.9, /** 吊索垂直長度 */ sling: 1.5,
      /** 吊鉤離物件多近算掛得到:水平與垂直 */ grab: { flat: 1.4, up: 2.2 },
    },
    maxSteer: 34 * deg, steerRate: 45 * deg, steerFade: 7,
    maxSlope: 20 * deg, maxRough: 0.45, settleRate: 7, edgeMargin: 5,
  },
  wrecker: {
    /** 正對測試牆;西側空地,不在任何機具的正前方 */ start: { x: -23, z: 14.5, heading: 0 },
    halfLength: 2.3, halfTrack: 1.45, shoe: 0.75, clearRadius: 3.1, bodyHeight: 3.3,
    /** 吊臂根部,相對於迴轉中心 */ boomPivot: { r: 1.1, y: 1.85 }, boomLength: 14,
    /** 球離吊臂至少多遠 */ boomGap: 0.45,
    /** 拉索出口;min 為最多拉到多近 */ lead: { r: 1.9, y: 2.0, min: 2.2 },
    initial: { boom: 52 * deg, rope: 9 },
    limits: { boom: { min: 32 * deg, max: 74 * deg }, rope: { min: 2, max: 16 } },
    speed: { drive: 3.6 / 3.6, turn: 18 * deg, swing: 32 * deg, boom: 10 * deg, rope: 2.2, /** 拉索收回 */ pull: 2.6 },
    /** start、stop 為履帶;slew 為迴轉與起伏的起停秒數;winch 為捲揚 */
    ramp: { start: 0.6, stop: 0.4, slew: 0.7, winch: 0.3 },
    ball: { radius: 0.6, mass: 3200, /** 每秒消掉多少速度;越小盪得越久 */ damp: 0.06 },
    maxSlope: 16 * deg, maxRough: 0.45, settleRate: 7, edgeMargin: 5,
  },
  /** 測試牆:預先切好的水泥構件。strength 為撞多快(公尺/秒)會壞 */
  wall: {
    /** 建物中心;正面朝 -z */ x: -23, z: 29.2, heading: 0,
    bays: 3, bay: 3.2, /** 前後幾跨 */ rows: 2, storeys: 2, storey: 3, column: 0.5, beam: { high: 0.5, deep: 0.4 }, panel: 0.22, /** 樓板厚 */ slab: 0.2, /** 埋進地下 */ footing: 0.45,
    strength: { panel: 1.9, beam: 2.7, column: 3.2, slab: 1.9 },
    /** 底層柱子剩這麼多根以下,其餘的也撐不住 */ brace: 5, /** 掉落的水泥砸壞下方構件的力道 */ fall: 0.5,
    /** 小於這個體積(立方公尺)就碎成碎石 */ small: 0.08, /** 掉下來撞多快會再斷成兩塊 */ snap: 5.5,
    density: 2400,
  },
  /** 可吊的物件。start 為 [x, z, 長軸方向],依序往上疊 */
  cargo: {
    pipe: { half: 2.5, radius: 0.45, flat: 0, tall: 0, grip: 0.3, start: [[2, -9.4, 90 * deg], [2, -8.48, 90 * deg], [2, -7.56, 90 * deg], [2, -8.94, 90 * deg], [2, -8.02, 90 * deg]] },
    beam: { half: 3, radius: 0.04, flat: 0.16, tall: 0.16, grip: 0.8, start: [[-3.2, -17.8, 0], [-3.9, -17.8, 0], [-3.2, -17.8, 0], [-3.9, -17.8, 0]] },
  },
  /** 場外卸土區:倒在此處的土會慢慢消失。inset 為離地圖邊緣的距離 */
  zone: { size: 20, inset: 10, /** 每秒沉降公尺 */ sinkRate: 0.08 },
  recover: {
    /** 長按秒數 */ hold: 1,
    grid: 0.5, /** 比爬坡上限再保守多少 */ slopeReserve: 1.5 * deg,
    /** 相連地面至少要有全場最大一片的這個比例才算脫困 */ minShare: 0.25,
    /** 原地已是平地時,至少移開多遠 */ minMove: 8,
    maxSlope: 8 * deg, maxRough: 0.15,
    /** 裝載機拉回時的姿勢 */ carry: { arm: -20 * deg, tilt: 35 * deg },
    /** 拉回時的手臂姿勢,鏟斗朝上以保留載土 */ arm: { boom: 45 * deg, stick: 100 * deg, bucket: 128 * deg },
  },
  soil: {
    /** 格子大小(公尺) */ cell: 0.25,
    /** 地面以下多深是挖不動的岩盤;要用破碎錘敲碎才能再往下 */ bedrock: 12, /** 破碎錘最深敲到這裡 */ deepest: 18,
    /** 地圖最外圈不可挖的寬度 */ border: 1,
    /** 硬土挖起後的膨脹係數 */ swell: 1.25,
    looseSlope: 35 * deg, hardSlope: 65 * deg,
    /** 崩落整體快慢的倍率 */ slideSpeed: 1,
    /** 各土質的挖掘阻力倍率與陡壁角度(硬土用 hardSlope) */
    sandResistance: 0.45, gravelResistance: 1.6, sandSlope: 45 * deg, gravelSlope: 55 * deg,
    /** 每步滑落超出量的比例與上限(公尺) */ slideRate: 0.25, slideMax: 0.03,
    /** 超出量很大時改按此比例滑落,避免來不及散開而堆成柱 */ steepRate: 0.12, crumbleMax: 0.04,
    /** 高差小於此值視為穩定 */ settle: 0.003,
    maxCellsPerStep: 8000,
    gravity: 9.8,
    /** 落土散開的半徑 */ spread: 0.35,
  },
  dig: {
    /** 鏟斗容量,鬆土立方公尺 */ capacity: 1,
    /** 挖掘時的最低速度比例 */ minSpeed: 0.25,
    /** 每公尺切入深度的阻力;鬆土相對硬土的阻力;滿斗後的倍率 */
    resistance: 1.6, looseResistance: 0.35, fullResistance: 1.6,
    /** 斗背可壓入硬土的深度,避免小凸起就卡住 */ backTolerance: 0.1,
    /** 開口傾斜到此角度開始掉土、到此角度全部倒光 */ spillStart: 75 * deg, spillEnd: 125 * deg,
    /** 倒土速度上限(立方公尺/秒)與反應時間 */ pourMax: 2.2, pourTime: 0.25,
    /** 側移或倒推時,鬆土撥到多遠;埋得比此厚度深就不撥 */ pushAhead: 0.6, pushDepth: 0.6,
  },
  camera: {
    distance: 14, minDistance: 6, maxDistance: 40,
    pitch: 20 * deg, minPitch: -5 * deg, maxPitch: 85 * deg,
    yawOffset: 28 * deg,
    /** 鏡頭跟隨車身迴轉的速度(每秒),越大越緊 */
    follow: 2.5,
    /** 換車時鏡頭移過去的速度(每秒) */ switchSpeed: 5,
    dragSensitivity: 0.005, padYawSpeed: 90 * deg, padZoomSpeed: 1.2,
    fov: 50, cabFov: 68, minCabFov: 35, maxCabFov: 85,
  },
  /** 1 為預設強度;震動合計最大約 0.32° 與 2 公分;glass 為駕駛艙玻璃的髒污 */
  feel: { shake: 1, dust: 1, glass: 1 },
  audio: { volume: 0.6, engine: 0.8, hydraulics: 0.8, soil: 1 },
  input: { padDeadzone: 0.15 },
};
export type Params = typeof params;
