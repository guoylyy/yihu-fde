-- 0.8.6 需求文档时间跨度: 提出时间 / 开始时间 / 上线时间(日历日)。新建时接口层必填, 列可空兼容老文档(列表显示「未填」, ADMIN / 项目负责人补录)
-- AlterTable
ALTER TABLE `requirement_doc` ADD COLUMN `proposed_at` DATE NULL,
    ADD COLUMN `started_at` DATE NULL,
    ADD COLUMN `launch_at` DATE NULL;

-- CreateIndex
CREATE INDEX `requirement_doc_project_id_launch_at_idx` ON `requirement_doc`(`project_id`, `launch_at`);
