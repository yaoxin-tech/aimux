# Python目录结构规范

## 1. 项目整体结构

### 1.1 FastAPI项目结构

```
myproject/
├── app/                          # 应用主目录
│   ├── __init__.py
│   ├── main.py                   # 应用入口
│   ├── api/                      # API路由层
│   │   ├── __init__.py
│   │   ├── deps.py              # 依赖注入
│   │   └── v1/                  # API版本
│   │       ├── __init__.py
│   │       ├── users.py         # 用户路由
│   │       ├── orders.py        # 订单路由
│   │       └── ...
│   ├── core/                     # 核心配置
│   │   ├── __init__.py
│   │   ├── config.py            # 配置管理
│   │   ├── security.py          # 安全相关
│   │   └── events.py            # 生命周期事件
│   ├── models/                   # 数据库模型
│   │   ├── __init__.py
│   │   ├── base.py              # 基类定义
│   │   ├── user.py
│   │   └── order.py
│   ├── schemas/                  # Pydantic模型
│   │   ├── __init__.py
│   │   ├── base.py              # 基础Schema
│   │   ├── user.py              # 用户相关Schema
│   │   └── order.py             # 订单相关Schema
│   ├── services/                 # 业务逻辑层
│   │   ├── __init__.py
│   │   ├── user_service.py
│   │   └── order_service.py
│   ├── crud/                     # 数据库操作层
│   │   ├── __init__.py
│   │   ├── base.py              # CRUD基类
│   │   ├── user.py
│   │   └── order.py
│   ├── db/                       # 数据库配置
│   │   ├── __init__.py
│   │   ├── session.py           # 会话管理
│   │   └── base_class.py        # 声明基类
│   ├── utils/                    # 工具函数
│   │   ├── __init__.py
│   │   ├── datetime_util.py
│   │   └── string_util.py
│   └── middleware/               # 中间件
│       ├── __init__.py
│       ├── cors.py
│       └── logging.py
├── alembic/                      # 数据库迁移
│   ├── versions/
│   └── env.py
├── alembic.ini                   # Alembic配置文件
├── tests/                        # 测试目录
│   ├── __init__.py
│   ├── conftest.py              # pytest配置
│   ├── test_api/
│   ├── test_services/
│   └── test_crud/
├── scripts/                      # 脚本文件
│   ├── init_db.py
│   └── run_tests.sh
├── docs/                         # 文档
├── logs/                         # 日志目录
├── .env                          # 环境变量
├── .env.example                  # 环境变量示例
├── requirements.txt              # 依赖（生产）
├── requirements-dev.txt          # 依赖（开发）
├── pyproject.toml                # 项目配置
└── README.md
```

### 1.2 Django项目结构

```
myproject/
├── config/                       # 项目配置
│   ├── __init__.py
│   ├── settings/
│   │   ├── __init__.py
│   │   ├── base.py              # 基础配置
│   │   ├── development.py       # 开发配置
│   │   └── production.py        # 生产配置
│   ├── urls.py                  # 根URL配置
│   ├── wsgi.py
│   └── asgi.py
├── apps/                         # 应用目录
│   ├── __init__.py
│   ├── users/                    # 用户应用
│   │   ├── __init__.py
│   │   ├── models.py
│   │   ├── views.py
│   │   ├── serializers.py       # DRF序列化器
│   │   ├── urls.py
│   │   ├── admin.py
│   │   ├── apps.py
│   │   ├── tests.py
│   │   └── services.py          # 业务逻辑
│   └── orders/                   # 订单应用
│       └── ...
├── common/                       # 公共模块
│   ├── __init__.py
│   ├── models.py                # 抽象基类
│   ├── views.py                 # 通用视图
│   └── utils.py
├── templates/                    # 模板文件
├── static/                       # 静态文件
├── media/                        # 上传文件
├── tests/                        # 测试目录
├── scripts/                      # 脚本
├── manage.py
├── requirements.txt
└── pyproject.toml
```

## 2. 模块命名规范

| 模块 | 用途 | 命名规则 |
|------|------|---------|
| api | 路由层 | 名词复数，如`users.py` |
| models | 数据库模型 | 单数名词，如`user.py` |
| schemas | Pydantic模型 | 按业务模块，如`user.py` |
| services | 业务逻辑 | `xxx_service.py` |
| crud | 数据访问 | 单数名词，如`user.py` |
| utils | 工具函数 | 按功能，如`datetime_util.py` |
| middleware | 中间件 | 按功能，如`auth.py` |

## 3. 类命名规范

### 3.1 基础命名

| 类型 | 后缀 | 示例 |
|------|------|------|
| 数据库模型 | 无（基类可加Model） | User / Order / BaseModel |
| Pydantic Schema | Schema / Create / Update / Response | UserSchema / UserCreate / UserUpdate / UserResponse |
| 服务类 | Service | UserService / OrderService |
| CRUD类 | CRUD / 无 | UserCRUD / crud_user |
| 工具类 | 无 | DateUtil / StringUtil |
| 异常类 | Exception | BusinessException / ValidationException |
| 枚举类 | 无（基类Enum） | UserStatus / OrderType |

### 3.2 函数命名

| 操作 | 前缀 | 示例 |
|------|------|------|
| 查询单个 | get_ / fetch_ | get_user_by_id |
| 查询列表 | list_ / get_all_ | list_users / get_all_active_users |
| 分页查询 | paginate_ | paginate_users |
| 新增 | create_ | create_user |
| 修改 | update_ | update_user |
| 删除 | delete_ / remove_ | delete_user |
| 判断 | is_ / has_ / can_ | is_active / has_permission |
| 转换 | to_ / from_ | to_dict / from_orm |

## 4. 文件组织原则

```python
# 1. 导入顺序（从上到下）
# 标准库
import os
from datetime import datetime
from typing import Optional, List

# 第三方库
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

# 本地模块
from app.core.config import settings
from app.db.session import get_db
from app.models.user import User
from app.schemas.user import UserCreate, UserResponse
from app.services.user_service import user_service

# 2. __all__ 定义（可选但推荐）
__all__ = ["router", "get_user", "create_user"]

# 3. 常量定义
DEFAULT_PAGE_SIZE = 20
MAX_PAGE_SIZE = 100

# 4. 类/函数定义
class UserService:
    ...

# 5. 实例创建（如需）
user_service = UserService()
```
