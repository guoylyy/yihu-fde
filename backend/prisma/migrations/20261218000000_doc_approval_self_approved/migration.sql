-- 0.7.3 管理员 / 项目负责人 / 总经理可以批准自己提交的需求文档(覆盖需求文档 v1.3 §4.6「同一个人不能既提交又批准」)
-- 自批那条 doc_approval 打标, 审批轨迹里能看出来; 存量全是别人批的, 默认 false
ALTER TABLE `doc_approval` ADD COLUMN `self_approved` BOOLEAN NOT NULL DEFAULT false;
