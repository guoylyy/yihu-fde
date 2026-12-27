-- 0.8.14 OKR 2.0 P1-a: 自评备注 / 主管复核(OKR-17)、周结算卡补充说明(OKR-19)。计划变更留痕(OKR-18)复用 okr_plan_audit(target_type TIME_PLAN / TIME_ITEM), 不改表

-- CreateTable
CREATE TABLE `okr27_kr_notes` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `kr_id` BIGINT NOT NULL,
    `period_id` BIGINT NOT NULL,
    `user_id` BIGINT NOT NULL,
    `content` VARCHAR(500) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `okr27_kr_notes_kr_id_period_id_user_id_key`(`kr_id`, `period_id`, `user_id`),
    INDEX `okr27_kr_notes_user_id_idx`(`user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `okr27_kr_reviews` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `kr_id` BIGINT NOT NULL,
    `period_id` BIGINT NOT NULL,
    `owner_id` BIGINT NOT NULL,
    `auto_progress` DOUBLE NULL,
    `reviewed_progress` DOUBLE NOT NULL,
    `reason` VARCHAR(500) NOT NULL,
    `reviewer_id` BIGINT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `okr27_kr_reviews_kr_id_period_id_created_at_idx`(`kr_id`, `period_id`, `created_at`),
    INDEX `okr27_kr_reviews_owner_id_idx`(`owner_id`),
    INDEX `okr27_kr_reviews_reviewer_id_idx`(`reviewer_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `okr27_weekly_notes` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT NOT NULL,
    `period_id` BIGINT NOT NULL,
    `content` VARCHAR(500) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `okr27_weekly_notes_user_id_period_id_key`(`user_id`, `period_id`),
    INDEX `okr27_weekly_notes_period_id_idx`(`period_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
