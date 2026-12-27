// 0.8.15 项目编号: 序号过 9999 后仍按数字取最大(原来按字符串排, 9999 > 10000, 一直撞号 1004)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { maxSeq, nextProjectCode } from '../../src/services/projectCode.js'
import prisma from '../../src/lib/prisma.js'

test('maxSeq: 按数字取最大, 忽略别的前缀 / 非数字后缀', () => {
  const p = 'PRJ-2026-'
  assert.equal(maxSeq(['PRJ-2026-9999', 'PRJ-2026-10000', 'PRJ-2026-0002'], p), 10000)
  assert.equal(maxSeq(['PRJ-2025-12000', 'PRJ-2026-0007', 'PRJ-2026-abc', 'X-1'], p), 7)
  assert.equal(maxSeq([], p), 0)
})

test('nextProjectCode: 返回库里没有的编号, 格式 PRJ-{年}-{≥4 位}', async () => {
  const code = await nextProjectCode()
  assert.match(code, /^[A-Z]+-\d{4}-\d{4,}$/)
  assert.equal(await prisma.project.count({ where: { code } }), 0)
  await prisma.$disconnect()
})
