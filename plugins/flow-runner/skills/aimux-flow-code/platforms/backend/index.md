# 后端开发规范

## 概述

本规范定义连锁餐饮管理系统后端开发标准，技术栈为 Java 17 + Spring Boot 3.x + Spring Cloud + MyBatis-Plus。

## 文档索引

| 文档 | 说明 |
|------|------|
| [目录结构规范](./directory-structure.md) | 项目目录结构约定 |
| [数据库与ORM规范](./database-guidelines.md) | MyBatis-Plus 使用规范 |
| [API开发规范](./api-guidelines.md) | Controller 层开发规范 |
| [错误处理规范](./error-handling.md) | 异常处理策略 |
| [代码质量规范](./quality-guidelines.md) | 代码质量标准 |
| [日志规范](./logging-guidelines.md) | 日志记录规范 |
| [安全规范](./security-guidelines.md) | 安全开发规范 |

## 技术栈

| 组件 | 技术选型 |
|------|---------|
| 基础框架 | Spring Boot 3.x |
| 微服务框架 | Spring Cloud Alibaba |
| ORM框架 | MyBatis-Plus |
| 注册中心 | Nacos |
| 配置中心 | Nacos |
| 服务调用 | OpenFeign |
| 服务网关 | Spring Cloud Gateway |
| 熔断限流 | Sentinel |
| 分布式事务 | Seata |
| 消息队列 | RabbitMQ |
| 缓存 | Redis |
| 搜索引擎 | Elasticsearch |
| 链路追踪 | SkyWalking |
