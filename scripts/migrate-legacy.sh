#!/usr/bin/env bash
# 0.7.0 P1-c 历史任务迁移: 调 POST /api/fde/delivery/migrate-legacy, 打印报告。
#
# 用法:
#   scripts/migrate-legacy.sh                 # 演练(dryRun, 不写库), 打印「将要」的数字
#   scripts/migrate-legacy.sh --apply         # 实跑(写库); 跑完 orphan 必须为 0, 再跑一次 archived/attached 应为 0
#   scripts/migrate-legacy.sh --apply --project 12 --project 34   # 只迁这几个项目
#
# 环境变量:
#   FDE_API_BASE   后端地址, 默认 http://localhost:3005
#   FDE_TOKEN      ADMIN 的登录 token / fde_ API Key(必须是 ADMIN)
#   FDE_DEV_USER   没有 FDE_TOKEN 时用开发登录(后端需 DEV_LOGIN=true, 仅本地), 例如 admin
#
# 只在你确认过的库上跑: 它改的是后端 DATABASE_URL 指向的那个库。
set -euo pipefail

BASE="${FDE_API_BASE:-http://localhost:3005}"
BASE="${BASE%/}"
DRY=true
PROJECTS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --apply) DRY=false ;;
    --project) shift; PROJECTS+=("${1:?--project 需要项目 id}") ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) echo "未知参数: $1" >&2; exit 2 ;;
  esac
  shift
done

command -v node >/dev/null || { echo "需要 node(用来拼 JSON / 打印报告)" >&2; exit 2; }

TOKEN="${FDE_TOKEN:-}"
if [ -z "$TOKEN" ]; then
  if [ -z "${FDE_DEV_USER:-}" ]; then
    echo "请设置 FDE_TOKEN(ADMIN), 或本地开发库用 FDE_DEV_USER=admin 走开发登录" >&2
    exit 2
  fi
  LOGIN_BODY=$(node -e 'process.stdout.write(JSON.stringify({ username: process.argv[1] }))' "$FDE_DEV_USER")
  TOKEN=$(curl -fsS -X POST "$BASE/api/auth/dev-login" -H 'Content-Type: application/json' -d "$LOGIN_BODY" \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);if(j.code!==0){console.error("开发登录失败: "+j.message);process.exit(1)}process.stdout.write(j.data.token)})')
fi

BODY=$(node -e '
  const [dry, ...ids] = process.argv.slice(1)
  const b = { dryRun: dry === "true" }
  if (ids.length) b.projectIds = ids
  process.stdout.write(JSON.stringify(b))
' "$DRY" ${PROJECTS[@]+"${PROJECTS[@]}"})

echo "→ POST $BASE/api/fde/delivery/migrate-legacy $BODY"
RESP=$(curl -sS -X POST "$BASE/api/fde/delivery/migrate-legacy" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$BODY" -w $'\n%{http_code}')
CODE="${RESP##*$'\n'}"
JSON="${RESP%$'\n'*}"

printf '%s' "$JSON" | node -e '
let s = ""
process.stdin.on("data", d => s += d).on("end", () => {
  let j
  try { j = JSON.parse(s) } catch { console.error("HTTP " + process.argv[1] + " 非 JSON 响应:\n" + s); process.exit(1) }
  if (j.code !== 0) { console.error("HTTP " + process.argv[1] + " 失败: " + (j.message || JSON.stringify(j))); process.exit(1) }
  const r = j.data
  console.log("")
  console.log(r.dryRun ? "== 演练(dryRun, 未写库) ==" : "== 已执行 ==")
  console.log("项目 projects     : " + r.projects + "（新建 LEGACY " + r.legacyCreated + " / 复用 " + r.legacyReused + "）")
  console.log("归档 archived     : " + r.archived)
  console.log("挂文档 attached   : " + r.attached)
  console.log("孤儿 orphan       : " + r.orphan + "（迁移前未挂文档的历史任务 " + r.orphanBefore + "）")
  if (r.details.length) {
    console.log("")
    console.log("项目明细:")
    for (const d of r.details) {
      console.log("  #" + d.projectId + " " + d.projectCode + " " + d.projectName + " → " + (d.docNo || "(将新建)") + (d.docCreated ? " 新建" : " 复用") + "  归档 " + d.archived + "  挂上 " + d.attached)
    }
  }
  if (!r.dryRun && r.orphan !== 0) { console.error("\n✗ orphan 不为 0, 请检查"); process.exit(3) }
})' "$CODE"
