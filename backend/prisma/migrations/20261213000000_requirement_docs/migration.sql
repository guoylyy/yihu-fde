-- 0.7.0 P1-a FDE 定位重构: 需求文档 → 功能 → 实现细节。
--   新表 requirement_doc / doc_comment / doc_approval / delivery_log; tasks 增 requirement_doc_id / doc_item_no / plan_bucket。
--   不建外键(与 okr_* 表一致); 只加列/建表, 不动已有数据。由 prisma migrate diff 生成。
-- AlterTable
ALTER TABLE `tasks` ADD COLUMN `doc_item_no` VARCHAR(50) NULL,
    ADD COLUMN `plan_bucket` VARCHAR(20) NULL,
    ADD COLUMN `requirement_doc_id` BIGINT NULL;

-- CreateTable
CREATE TABLE `requirement_doc` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `project_id` BIGINT NOT NULL,
    `doc_no` VARCHAR(20) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `title` VARCHAR(200) NOT NULL,
    `doc_type` VARCHAR(10) NOT NULL,
    `original_file` VARCHAR(500) NULL,
    `original_name` VARCHAR(255) NULL,
    `content_md` LONGTEXT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    `legacy_slot` VARCHAR(10) NULL,
    `submitted_by` BIGINT NULL,
    `submitted_at` DATETIME(3) NULL,
    `created_by` BIGINT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    INDEX `requirement_doc_project_id_idx`(`project_id`),
    INDEX `requirement_doc_status_idx`(`status`),
    UNIQUE INDEX `requirement_doc_project_id_doc_no_key`(`project_id`, `doc_no`),
    UNIQUE INDEX `requirement_doc_project_id_legacy_slot_key`(`project_id`, `legacy_slot`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `doc_comment` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `doc_id` BIGINT NOT NULL,
    `doc_version` INTEGER NOT NULL,
    `anchor_type` VARCHAR(20) NOT NULL DEFAULT 'DOC',
    `anchor_ref` VARCHAR(255) NULL,
    `parent_id` BIGINT NULL,
    `author_id` BIGINT NOT NULL,
    `body` TEXT NOT NULL,
    `resolved_at` DATETIME(3) NULL,
    `resolved_by` BIGINT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `doc_comment_doc_id_idx`(`doc_id`),
    INDEX `doc_comment_parent_id_idx`(`parent_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `doc_approval` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `doc_id` BIGINT NOT NULL,
    `doc_version` INTEGER NOT NULL,
    `action` VARCHAR(20) NOT NULL,
    `operator_id` BIGINT NOT NULL,
    `operator_name` VARCHAR(100) NOT NULL,
    `decided_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `comment` TEXT NULL,

    INDEX `doc_approval_doc_id_idx`(`doc_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `delivery_log` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `function_id` BIGINT NOT NULL,
    `event` VARCHAR(20) NOT NULL,
    `occurred_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `operator_id` BIGINT NULL,
    `note` VARCHAR(500) NULL,

    INDEX `delivery_log_function_id_idx`(`function_id`),
    INDEX `delivery_log_occurred_at_idx`(`occurred_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `tasks_requirement_doc_id_idx` ON `tasks`(`requirement_doc_id`);

