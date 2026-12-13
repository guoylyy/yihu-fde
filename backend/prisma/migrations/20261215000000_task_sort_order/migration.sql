-- 0.7.0 P2-a 功能清单排序: 需求文档内功能的显示顺序(同一文档内从 0 递增)。
-- 存量全是 0, 读取时按 (sort_order, id) 排, 与原来按 id 的顺序一致
ALTER TABLE `tasks` ADD COLUMN `sort_order` INTEGER NOT NULL DEFAULT 0;
CREATE INDEX `tasks_requirement_doc_id_sort_order_idx` ON `tasks`(`requirement_doc_id`, `sort_order`);
