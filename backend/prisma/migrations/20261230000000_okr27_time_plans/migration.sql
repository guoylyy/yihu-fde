-- 0.8.10 OKR 2.0(2027, okr27) P0-a2: 周时间规划(OKR-06 / 07 / 08 / 09)+ 条目 → KR 关联
-- 一人一周一张规划(唯一 user_id + period_id); 条目整张替换, 删掉的软删(deleted_at)。
-- 「同一规划内 task 唯一」: MySQL 没有部分唯一索引, 用 live_task_id 兜 —— 未删除的 TASK 条目写 task_id, 其余 NULL,
-- (plan_id, live_task_id) 唯一, 多个 NULL 互不冲突(同 requirement_doc.legacy_slot 的做法)

-- CreateTable
CREATE TABLE `okr27_time_plans` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT NOT NULL,
    `period_id` BIGINT NOT NULL,
    `cycle_id` BIGINT NULL,
    `available_hours` DECIMAL(5, 2) NOT NULL,
    `available_reason_type` VARCHAR(20) NULL,
    `available_reason` VARCHAR(200) NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    `submitted_at` DATETIME(3) NULL,
    `late_submit` BOOLEAN NOT NULL DEFAULT false,
    `settled_at` DATETIME(3) NULL,
    `settle_snapshot` JSON NULL,
    `note` VARCHAR(500) NULL,
    `operator_id` BIGINT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `okr27_time_plans_period_id_status_idx`(`period_id`, `status`),
    UNIQUE INDEX `okr27_time_plans_user_id_period_id_key`(`user_id`, `period_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `okr27_time_plan_items` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `plan_id` BIGINT NOT NULL,
    `seq` INTEGER NOT NULL DEFAULT 1,
    `kind` VARCHAR(10) NOT NULL,
    `task_id` BIGINT NULL,
    `live_task_id` BIGINT NULL,
    `requirement_doc_id` BIGINT NULL,
    `project_id` BIGINT NULL,
    `work_category` VARCHAR(20) NULL,
    `kr_id` BIGINT NULL,
    `planned_hours` DECIMAL(5, 2) NULL,
    `expected_output` VARCHAR(200) NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'TODO',
    `status_source` VARCHAR(10) NOT NULL DEFAULT 'AUTO',
    `unassigned_reason` VARCHAR(100) NULL,
    `carried_from_item_id` BIGINT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `okr27_time_plan_items_plan_id_deleted_at_idx`(`plan_id`, `deleted_at`),
    INDEX `okr27_time_plan_items_task_id_idx`(`task_id`),
    INDEX `okr27_time_plan_items_kr_id_idx`(`kr_id`),
    UNIQUE INDEX `okr27_time_plan_items_plan_id_live_task_id_key`(`plan_id`, `live_task_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `okr27_kr_links` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `owner_id` BIGINT NOT NULL,
    `kr_id` BIGINT NOT NULL,
    `target_type` VARCHAR(10) NOT NULL,
    `target_id` BIGINT NOT NULL,
    `source` VARCHAR(10) NOT NULL DEFAULT 'PLAN',
    `plan_id` BIGINT NULL,
    `valid_from` DATE NOT NULL,
    `valid_to` DATE NULL,
    `created_by` BIGINT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `okr27_kr_links_owner_id_target_type_target_id_idx`(`owner_id`, `target_type`, `target_id`),
    INDEX `okr27_kr_links_kr_id_idx`(`kr_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `okr27_time_plans` ADD CONSTRAINT `okr27_time_plans_period_id_fkey` FOREIGN KEY (`period_id`) REFERENCES `okr27_periods`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `okr27_time_plan_items` ADD CONSTRAINT `okr27_time_plan_items_plan_id_fkey` FOREIGN KEY (`plan_id`) REFERENCES `okr27_time_plans`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
