-- 0.7.7 需求文档移除 / 作废: 草稿 / 已驳回软删(deleted_by), 已批准走作废审批(doc_void_request), 通过后 VOIDED 并记作废信息;
-- 功能解除绑定时 tasks.detached_doc_id 记原文档, from_voided_doc 标「来源文档已作废」
-- AlterTable
ALTER TABLE `tasks` ADD COLUMN `detached_doc_id` BIGINT NULL,
    ADD COLUMN `from_voided_doc` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `requirement_doc` ADD COLUMN `deleted_by` BIGINT NULL,
    ADD COLUMN `void_handle_functions` VARCHAR(10) NULL,
    ADD COLUMN `void_reason` TEXT NULL,
    ADD COLUMN `voided_at` DATETIME(3) NULL,
    ADD COLUMN `voided_by` BIGINT NULL;

-- CreateTable
CREATE TABLE `doc_void_request` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `doc_id` BIGINT NOT NULL,
    `doc_version` INTEGER NOT NULL,
    `reason` TEXT NOT NULL,
    `handle_functions` VARCHAR(10) NOT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    `pending_slot` VARCHAR(10) NULL,
    `requested_by` BIGINT NOT NULL,
    `requested_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `decided_by` BIGINT NULL,
    `decided_at` DATETIME(3) NULL,
    `decide_comment` TEXT NULL,
    `self_approved` BOOLEAN NOT NULL DEFAULT false,
    `affected` JSON NULL,

    INDEX `doc_void_request_doc_id_idx`(`doc_id`),
    UNIQUE INDEX `doc_void_request_doc_id_pending_slot_key`(`doc_id`, `pending_slot`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `tasks_detached_doc_id_idx` ON `tasks`(`detached_doc_id`);

