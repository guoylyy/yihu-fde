// 删 KR 一律按主键逐条删(0.8.18)。
//
// 不要写 okrKeyResult.deleteMany({ where: { objectiveId } }) 或 deleteMany({ where: { id: { in: [...] } } }):
// 表不大或要删的行占比高时, MySQL 会把这类 DELETE 走成全表扫描, REPEATABLE READ 下给扫到的每一行 KR 加 X 锁,
// 连别人的 KR 也锁上。同时, 删 KR 时外键(okr_updates.kr_id ON DELETE SET NULL)的检查会在 okr_updates.kr_id
// 索引尾部挂一个 S 间隙锁。另一个人此刻正在 completeKr / patchKr: 先 X 锁住自己的 KR, 再往 okr_updates 插一条,
// 插入正好落在这个间隙里。于是两边互等, InnoDB 回滚对方的事务(Prisma P2034), 接口返回 500。
// 后端全量测试里 okr-v5 的 POST /krs/:id/complete 偶发 500 就是这个: 别的测试文件清理数据时
// 按 objective_id 删 KR, 把 okr-v5 正在完成的 KR 锁住了。
//
// 主键等值删除只锁要删的那一行, 碰不到别人的 KR, 等待环也就不存在了。
// db 传 prisma 或事务里的 tx; ids 是 BigInt、数字或数字字符串。

export async function deleteKeyResultsById(db, ids) {
  let n = 0
  for (const id of ids) n += (await db.okrKeyResult.deleteMany({ where: { id: BigInt(id) } })).count
  return n
}
