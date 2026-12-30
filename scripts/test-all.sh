# 全套測試分三組並行,並核對每個檔都有跑到。用法:zsh scripts/test-all.sh(在專案資料夾執行)
cd ${1:-.}; o=$(mktemp -d)
a=(daylight crane save fleet i18n devices input haul); b=(cycle breaker cabs feel grader excavator cab machine); c=(roller scenery simple siteFile soil soilLoad tanker wrecker)
n=$(ls tests/*.test.ts | wc -l); [[ $n -eq $((${#a}+${#b}+${#c})) ]] || { echo "檔數不符:$n"; exit 1; }
for g in a b c; do npx vitest run --maxWorkers=2 --testTimeout=60000 ${${(P)g}/%/.test.ts} > $o/$g.txt 2>&1 & done; wait
grep -hE "×|FAIL|Error:|Tests|Test Files" $o/*.txt | cut -c1-240
