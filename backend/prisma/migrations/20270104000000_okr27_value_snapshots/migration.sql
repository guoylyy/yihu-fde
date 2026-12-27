-- AlterTable
ALTER TABLE `okr27_periods` ADD COLUMN `value_settled_at` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `okr27_value_snapshots` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `period_id` BIGINT NOT NULL,
    `user_id` BIGINT NOT NULL,
    `method` VARCHAR(1) NOT NULL,
    `hours` DOUBLE NOT NULL DEFAULT 0,
    `amount` DOUBLE NULL,
    `features` INTEGER NOT NULL DEFAULT 0,
    `projects` INTEGER NOT NULL DEFAULT 0,
    `result` JSON NOT NULL,
    `detail` JSON NOT NULL,
    `source` VARCHAR(10) NOT NULL DEFAULT 'SETTLE',
    `settled_at` DATETIME(3) NOT NULL,
    `recalc_by` BIGINT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `okr27_value_snapshots_user_id_idx`(`user_id`),
    UNIQUE INDEX `okr27_value_snapshots_period_id_user_id_key`(`period_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `okr27_value_snapshots` ADD CONSTRAINT `okr27_value_snapshots_period_id_fkey` FOREIGN KEY (`period_id`) REFERENCES `okr27_periods`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

