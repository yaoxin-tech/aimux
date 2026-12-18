# Python开发规范

## 概述

本规范定义Python后端开发标准，适用于FastAPI/Flask/Django等Web框架的项目开发。

## 文档索引

| 文档 | 说明 |
|------|------|
| [目录结构规范](./directory-structure.md) | 项目目录结构约定 |
| [代码质量规范](./quality-guidelines.md) | 代码风格与质量标准 |
| [API开发规范](./api-guidelines.md) | Web API开发规范 |
| [错误处理规范](./error-handling.md) | 异常处理策略 |
| [数据库规范](./database-guidelines.md) | ORM与数据库操作规范 |
| [日志规范](./logging-guidelines.md) | 日志记录规范 |
| [安全规范](./security-guidelines.md) | 安全开发规范 |

## 技术栈推荐

| 场景 | 推荐技术 |
|------|---------|
| Web框架 | FastAPI / Flask / Django |
| ORM | SQLAlchemy 2.x / Django ORM |
| 数据验证 | Pydantic v2 |
| 异步框架 | asyncio / FastAPI原生支持 |
| 数据库迁移 | Alembic / Django Migrations |
| 测试框架 | pytest |
| 代码格式化 | black / ruff |
| 类型检查 | mypy |
| 任务队列 | Celery / RQ |
| 缓存 | redis-py (支持异步，4.2+已内置aioredis) |
