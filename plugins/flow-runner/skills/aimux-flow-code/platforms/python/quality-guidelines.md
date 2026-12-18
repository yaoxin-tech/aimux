# Python代码质量规范

## 1. 代码风格

### 1.1 基础规范

| 规范 | 说明 |
|------|------|
| 缩进 | 4个空格 |
| 行宽 | 不超过100字符（推荐88字符，black默认） |
| 编码 | UTF-8 |
| 换行 | Unix风格 (LF) |
| 引号 | 单引号或双引号统一，推荐双引号 |

### 1.2 命名规范

| 类型 | 规则 | 示例 |
|------|------|------|
| 类名 | 大驼峰 (PascalCase) | UserService, OrderModel |
| 函数名 | 小写下划线 (snake_case) | create_user, get_order_by_id |
| 变量名 | 小写下划线 | user_list, order_count |
| 常量名 | 全大写下划线 | MAX_RETRY_COUNT, DEFAULT_TIMEOUT |
| 模块名 | 小写下划线 | user_service.py, string_util.py |
| 包名 | 小写，简短 | app, utils, services |
| 私有属性 | 单下划线前缀 | _internal_cache, _validate_input |
| 强私有 | 双下划线前缀 | __private_method |

### 1.3 注释规范

```python
"""
模块级文档字符串。

描述模块的用途、主要类和函数。
"""

from typing import Optional


class UserService:
    """
    用户服务类。

    处理用户相关的业务逻辑，包括创建、查询、更新和删除用户。

    Attributes:
        db_session: 数据库会话对象
        cache_client: 缓存客户端

    Example:
        >>> service = UserService(db_session)
        >>> user = service.create_user({"name": "张三"})
    """

    def __init__(self, db_session):
        self.db_session = db_session

    def create_user(self, data: dict) -> "User":
        """
        创建新用户。

        Args:
            data: 用户数据字典，必须包含name和email字段

        Returns:
            创建成功的User对象

        Raises:
            ValueError: 当数据验证失败时
            IntegrityError: 当数据库约束冲突时
        """
        ...

    def _validate_email(self, email: str) -> bool:
        """验证邮箱格式（私有方法）。"""
        ...


def calculate_total(items: list[dict]) -> float:
    """
    计算订单总金额。

    Args:
        items: 订单项列表，每项包含price和quantity

    Returns:
        订单总金额

    Raises:
        ValueError: 当items为空或包含无效数据时
    """
    ...
```

**注释原则**
- 所有公共模块、类、方法必须有文档字符串
- 使用Google风格或NumPy风格的docstring
- 复杂逻辑添加行内注释，解释"为什么"而非"是什么"
- TODO/FIXME标注待处理事项，格式：`# TODO: 说明内容`

## 2. 类型注解

### 2.1 强制要求

```python
from datetime import datetime
from typing import TypedDict


# 函数参数和返回值必须添加类型注解
# Python 3.10+ 使用内置类型和 X | Y 语法
def get_user_by_id(user_id: int) -> dict | None:
    """根据ID查询用户。"""
    ...


# 复杂类型使用完整的类型注解
def process_order(
    items: list[dict[str, int | str | float]],
    user_id: int,
    created_at: datetime | None = None
) -> dict:
    """处理订单。"""
    ...


# 使用TypedDict定义字典结构（推荐）
class UserDict(TypedDict):
    id: int
    name: str
    email: str
    age: int | None
```

### 2.2 类型检查配置

```toml
# pyproject.toml
[tool.mypy]
python_version = "3.12"
warn_return_any = true
warn_unused_configs = true
disallow_untyped_defs = true
disallow_incomplete_defs = true
check_untyped_defs = true
disallow_untyped_decorators = true
warn_redundant_casts = true
warn_unused_ignores = true
warn_no_return = true
warn_unreachable = true
strict_equality = true
```

## 3. 代码规范

### 3.1 函数设计

| 原则 | 说明 |
|------|------|
| 单一职责 | 一个函数只做一件事 |
| 行数限制 | 函数不超过50行 |
| 参数限制 | 参数不超过4个，过多使用dataclass封装 |
| 嵌套限制 | 嵌套不超过3层 |
| 返回值 | 单一返回值，复杂数据使用dataclass或NamedTuple |

```python
# 推荐：使用dataclass封装多个参数
from dataclasses import dataclass

@dataclass
class CreateUserParams:
    name: str
    email: str
    age: Optional[int] = None
    phone: Optional[str] = None


def create_user(params: CreateUserParams) -> User:
    """创建用户。"""
    ...


# 不推荐：过多参数
def create_user_bad(
    name: str,
    email: str,
    age: Optional[int] = None,
    phone: Optional[str] = None,
    address: Optional[str] = None
) -> User:
    ...
```

### 3.2 早返回原则

```python
# 推荐：早返回，减少嵌套
def process_order(order_id: int) -> dict:
    order = get_order(order_id)
    if not order:
        raise OrderNotFoundError(f"Order {order_id} not found")

    if order.status == OrderStatus.CANCELLED:
        raise OrderCancelledError("Order already cancelled")

    return _process_valid_order(order)


# 不推荐：层层嵌套
def process_order_bad(order_id: int) -> dict:
    order = get_order(order_id)
    if order:
        if order.status != OrderStatus.CANCELLED:
            return _process_valid_order(order)
        else:
            raise OrderCancelledError("Order already cancelled")
    else:
        raise OrderNotFoundError(f"Order {order_id} not found")
```

### 3.3 列表推导与生成器

```python
# 推荐：列表推导（简单场景）
active_users = [u for u in users if u.is_active]

# 推荐：生成器表达式（大数据集）
total = sum(u.age for u in users if u.is_active)

# 推荐：使用生成器函数
def get_active_users(users):
    """惰性获取活跃用户。"""
    for user in users:
        if user.is_active:
            yield user


# 不推荐：过于复杂的列表推导
# 使用普通循环代替
```

### 3.4 空值处理

```python
from typing import Optional

# 推荐：使用Optional和None检查

def get_user_name(user: Optional[User]) -> str:
    if user is None:
        return "Unknown"
    return user.name


# 推荐：使用条件表达式
name = user.name if user else "Unknown"
# 或
name = getattr(user, "name", "Unknown")


# 推荐：使用类型安全的默认值
from dataclasses import dataclass, field

@dataclass
class Order:
    items: list[Item] = field(default_factory=list)
```

## 4. 异常处理

```python
from typing import NoReturn


# 推荐：自定义异常类
class BusinessError(Exception):
    """业务异常基类。"""

    def __init__(self, message: str, code: str = "BUSINESS_ERROR"):
        self.message = message
        self.code = code
        super().__init__(message)


class ValidationError(BusinessError):
    """参数验证错误。"""

    def __init__(self, message: str):
        super().__init__(message, code="VALIDATION_ERROR")


# 推荐：异常处理模式
def get_user_or_raise(user_id: int) -> User:
    """获取用户，不存在则抛出异常。"""
    user = user_repository.get(user_id)
    if user is None:
        raise NotFoundError(f"User {user_id} not found")
    return user


# 推荐：使用contextlib处理可忽略异常
from contextlib import suppress

with suppress(FileNotFoundError):
    os.remove("temp_file.txt")


# 不推荐：捕获所有异常
try:
    do_something()
except Exception:  # 过于宽泛
    pass
```

## 5. 静态检查工具

### 5.1 推荐工具配置

```toml
# pyproject.toml 完整配置

[tool.black]
line-length = 88
target-version = ["py312"]
include = "\.pyi?$"

[tool.ruff]
target-version = "py312"
line-length = 88
select = [
    "E",  # pycodestyle errors
    "W",  # pycodestyle warnings
    "F",  # Pyflakes
    "I",  # isort
    "N",  # pep8-naming
    "C",  # flake8-comprehensions
    "B",  # flake8-bugbear
    "UP", # pyupgrade
]
ignore = ["E501"]  # 行长度由black处理

[tool.ruff.pydocstyle]
convention = "google"

[tool.isort]
profile = "black"
line_length = 88

[tool.pytest.ini_options]
testpaths = ["tests"]
python_files = "test_*.py"
python_classes = "Test*"
python_functions = "test_*"
addopts = "-v --tb=short"
```

### 5.2 必须修复的问题

| 级别 | 类型 | 示例 |
|------|------|------|
| Error | 语法错误 | SyntaxError, IndentationError |
| Error | 未定义变量 | F821 undefined name |
| Error | 导入错误 | F401 imported but unused |
| Warning | 可变默认参数 | B006 mutable default argument |
| Warning | 未使用变量 | F841 local variable never used |

## 6. 单元测试

### 6.1 测试规范

```python
import pytest
from unittest.mock import Mock, patch
from datetime import datetime

from app.services.user_service import UserService
from app.schemas.user import UserCreate


class TestUserService:
    """用户服务测试。"""

    @pytest.fixture
    def user_service(self, db_session):
        """创建用户服务实例。"""
        return UserService(db_session)

    @pytest.fixture
    def sample_user_data(self):
        """示例用户数据。"""
        return {
            "name": "张三",
            "email": "zhangsan@example.com",
            "age": 25
        }

    def test_create_user_success(self, user_service, sample_user_data):
        """测试创建用户-成功场景。"""
        # Arrange
        params = UserCreate(**sample_user_data)

        # Act
        result = user_service.create_user(params)

        # Assert
        assert result.name == "张三"
        assert result.email == "zhangsan@example.com"
        assert result.id is not None

    def test_create_user_duplicate_email(self, user_service, sample_user_data):
        """测试创建用户-邮箱已存在。"""
        # Arrange
        params = UserCreate(**sample_user_data)
        user_service.create_user(params)  # 先创建一次

        # Act & Assert
        with pytest.raises(ValueError, match="Email already exists"):
            user_service.create_user(params)

    def test_get_user_by_id_not_found(self, user_service):
        """测试查询用户-用户不存在。"""
        # Act & Assert
        with pytest.raises(NotFoundError):
            user_service.get_user_by_id(99999)


# 使用parametrize进行参数化测试
@pytest.mark.parametrize("input_age,expected", [
    (17, False),
    (18, True),
    (65, True),
    (66, False),
])
def test_is_valid_age(input_age, expected):
    """测试年龄验证。"""
    assert UserService.is_valid_age(input_age) == expected
```

### 6.2 测试原则

| 原则 | 说明 |
|------|------|
| 命名清晰 | `test_被测方法_场景_预期结果` |
| 独立性 | 每个测试独立，不依赖执行顺序 |
| 单一职责 | 一个测试只验证一个概念 |
| 覆盖率 | 核心业务代码 > 80% |
| 使用fixture | 复用测试数据和依赖 |
| 使用mock | 隔离外部依赖 |

### 6.3 测试目录结构

```
tests/
├── conftest.py              # pytest配置和共享fixture
├── unit/                    # 单元测试
│   ├── test_services/
│   ├── test_crud/
│   └── test_utils/
├── integration/             # 集成测试
│   ├── test_api/
│   └── test_db/
└── e2e/                     # 端到端测试
    └── test_workflows/
```

## 7. 代码审查清单

### 7.1 功能正确性
- [ ] 业务逻辑是否正确
- [ ] 边界条件是否处理
- [ ] 异常情况是否处理
- [ ] 类型注解是否完整

### 7.2 代码质量
- [ ] 命名是否清晰（变量、函数、类）
- [ ] 逻辑是否简洁，避免嵌套过深
- [ ] 是否有重复代码（提取函数/类）
- [ ] 是否符合DRY原则

### 7.3 性能
- [ ] 是否有N+1查询问题
- [ ] 是否处理大数据集（使用生成器）
- [ ] 是否有内存泄漏风险
- [ ] 缓存使用是否合理

### 7.4 安全
- [ ] 输入是否验证和清洗
- [ ] SQL注入风险（使用ORM参数化）
- [ ] 敏感数据是否脱敏
- [ ] 权限控制是否到位
