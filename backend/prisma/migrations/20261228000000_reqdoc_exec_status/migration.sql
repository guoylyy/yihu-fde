-- 0.8.8 需求文档执行状态(老板 12-26: 评审状态之外, 执行状态也要管起来; 谁提的 / 谁批的 / 谁执行)
--   exec_status  NOT_STARTED 待开始 / IN_PROGRESS 进行中 / LAUNCHED 已上线
--   launched_at  实际上线日期(标「已上线」时填); owner_id 执行负责人(users.id)
ALTER TABLE `requirement_doc` ADD COLUMN `exec_status` VARCHAR(20) NOT NULL DEFAULT 'NOT_STARTED',
    ADD COLUMN `launched_at` DATE NULL,
    ADD COLUMN `owner_id` BIGINT NULL;

CREATE INDEX `requirement_doc_project_id_exec_status_idx` ON `requirement_doc`(`project_id`, `exec_status`);

-- 存量: 已批准的 = 进行中; 负责人默认取项目负责人(项目没有就留空)
UPDATE `requirement_doc` SET `exec_status` = 'IN_PROGRESS' WHERE `status` = 'APPROVED' AND `exec_status` = 'NOT_STARTED';
UPDATE `requirement_doc` d JOIN `projects` p ON p.id = d.project_id
   SET d.owner_id = p.manager_id
 WHERE d.status = 'APPROVED' AND d.owner_id IS NULL AND p.manager_id IS NOT NULL;
