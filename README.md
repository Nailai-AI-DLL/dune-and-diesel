# Dune & Diesel

**試玩:https://nailai-ai-dll.github.io/dune-and-diesel/**(桌機瀏覽器,需要鍵盤與滑鼠)

瀏覽器即時 3D 舒壓挖土沙盒。目前進度:四台機具與地形的手感已由 Cooper 定案;M5 滑鼠簡易模式已由 Cooper 試玩確認;畫面(光線、地面、都市遠景、塵土、機具外觀、四台駕駛艙)已由 Cooper 定案;完整效能實測已完成,目前場地達標(見 `docs/reports/2026-12-28-效能實測.md`);正式版土地大小由 Cooper 定案為 128 公尺;挖過的地形會自動保存,下次打開接著挖(存在這個瀏覽器裡)，也可匯出成檔案備份或換電腦(見 `docs/decisions/2026-12-30-匯出匯入存檔.md`);已加入首頁、選機具、暫停、設定、拍照模式與五種語言(預設英文);都市已加上窗戶深度、最近一圈的立體細節與街道,細節隨畫質設定增減(見 `docs/decisions/2026-12-29-都市細節.md`,待 Cooper 試玩確認);已加入第五台機具壓路機,手感已由 Cooper 定案(見 `docs/decisions/2026-12-29-壓路機.md`);已加入第六台機具平地機,手感已由 Cooper 定案(見 `docs/decisions/2026-12-29-平地機.md`);已加入第七台機具灑水車,手感已由 Cooper 定案(見 `docs/decisions/2026-12-29-灑水車.md`);已加入第八台機具破碎錘與一塊岩石露頭,手感已由 Cooper 定案(見 `docs/decisions/2026-12-29-破碎錘.md`);已加入第九台機具吊車與水管、鋼梁，手感已由 Cooper 定案(見 `docs/decisions/2026-12-30-吊車.md`);已加入第十台機具破壞球與一面測試牆,手感已由 Cooper 定案(見 `docs/decisions/2026-12-30-破壞球與測試牆.md`);測試牆已換成整棟兩層殘破建物,倒塌已由 Cooper 定案(見 `docs/decisions/2026-12-30-殘破建物與倒塌.md`);破碎錘可把水泥塊敲成碎石再裝車載走,拆除循環已接通,手感已由 Cooper 定案(見 `docs/decisions/2026-12-30-拆除循環.md`);可切換白天、黃昏、夜晚,都市亮燈、機具打開工作燈,畫面已由 Cooper 定案(見 `docs/decisions/2026-12-30-夜間施工.md`)。
Esc 開選單;按 1–9、0 換挖土機、卡車、推土機、裝載機、壓路機、平地機、灑水車、破碎錘、吊車、破壞球;T 切換滑鼠簡易模式,P 開調參面板,M 靜音。

```bash
npm install
npm run dev      # 開發伺服器
npm test         # 模擬與輸入測試
zsh scripts/test-all.sh      # 同一套測試分三組並行,約一分半,並核對沒有漏跑的檔
npm run build    # 型別檢查 + 打包
node scripts/savecheck.mjs   # 用真的 Chrome 檢查自動保存
node scripts/filecheck.mjs   # 用真的 Chrome 檢查匯出與匯入
node scripts/playcheck.mjs <網址>   # 檢查已發佈的試玩版
node scripts/menucheck.mjs   # 用真的 Chrome 走一遍流程並檢查五種語言的版面
```

- 規劃與里程碑:`docs/plans/手感原型規劃.md`
- 決策:`docs/decisions/`
- 手感數值:`src/config/params.ts`
- 文字與翻譯:`src/i18n/text.ts`(一句一列,五種語言)
- 網址參數:`?play` 跳過首頁、`?lang=ja` 指定語言、`?webgl` 強制 WebGL2、`?cell=0.125` 改格子大小、`?bench=30` 自動挖掘並量測(可加 `&size=256` 改場地邊長)
- 畫面對照:`node scripts/shots.mjs <資料夾> [webgl] [角度]`,從固定角度拍圖,改畫面前後各拍一次。改塵土或特效時,再用 `DPR=2 node scripts/shots.mjs <資料夾> "" heavy` 量最吃力的情況
- 效能量測:`npm run build && node scripts/bench.mjs 18`(逐一執行,需要 Chrome;可加查詢字串,例如 `300 webgl "dpr=2"`)
