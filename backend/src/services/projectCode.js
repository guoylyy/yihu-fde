// 项目编号生成 (v1.5.0 从 routes/fde/projects.js 抽出共享)
// 抽出原因: 方案确认后自动立项也要建项目, 必须与手工建项目用同一套编号规则,
// 否则库里会出现第三种项目编号格式
import prisma from '../lib/prisma.js'

/** 同前缀编号里取最大序号(按数字比, 不按字符串: 'PRJ-2026-9999' 不能排在 'PRJ-2026-10000' 前面) */
export function maxSeq(codes, prefix) {
  let max = 0
  for (const c of codes) {
    if (typeof c !== 'string' || !c.startsWith(prefix)) continue
    const rest = c.slice(prefix.length)
    if (/^\d+$/.test(rest)) max = Math.max(max, Number(rest))
  }
  return max
}

/**
 * 生成下一个项目编号: {PROJECT_CODE_PREFIX}-{year}-{seq:至少 4 位补零}, 前缀默认 PRJ
 * 0.8.15: 序号过 9999 后按字符串取「最大」会一直取到 9999 → 生成已存在的 10000(P2002 撞号); 改成按长度再按字典序取, 等价于按数字取
 */
export async function nextProjectCode() {
  const year = new Date().getFullYear()
  const prefix = `${process.env.PROJECT_CODE_PREFIX || 'PRJ'}-${year}-`
  const like = prefix.replace(/[\\%_]/g, m => '\\' + m) + '%'
  const rows = await prisma.$queryRaw`SELECT code FROM projects WHERE code LIKE ${like} ORDER BY CHAR_LENGTH(code) DESC, code DESC LIMIT 5`
  return prefix + String(maxSeq(rows.map(r => r.code), prefix) + 1).padStart(4, '0')
}
