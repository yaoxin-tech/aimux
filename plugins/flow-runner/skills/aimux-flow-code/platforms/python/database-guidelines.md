# Python数据库规范

## 1. ORM模型定义 (SQLAlchemy)

```python
from datetime import datetime, timezone
from typing import Optional, List

from sqlalchemy import (
    Column, Integer, String, DateTime, Boolean, ForeignKey,
    Index, Text, Numeric, Enum as SQLEnum, UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, validates
from sqlalchemy.sql import func

from app.core.utils import generate_uuid


class Base(DeclarativeBase):
    """声明基类（SQLAlchemy 2.x 推荐方式）。"""
    pass


class BaseModel(Base):
    """ORM模型基类。"""

    __abstract__ = True

    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    created_at = Column(DateTime, default=func.now(), nullable=False)
    updated_at = Column(DateTime, default=func.now(), onupdate=func.now(), nullable=False)
    is_deleted = Column(Boolean, default=False, nullable=False, comment="软删除标记")

    def __repr__(self):
        return f"<{self.__class__.__name__}(id={self.id})>"

    def to_dict(self) -> dict:
        """转换为字典。"""
        return {
            c.name: getattr(self, c.name)
            for c in self.__table__.columns
        }


# ==================== 模型定义示例 ====================

class User(BaseModel):
    """用户模型。"""

    __tablename__ = "users"
    __table_args__ = (
        Index("ix_users_email", "email", unique=True),
        Index("ix_users_phone", "phone"),
        {"comment": "用户表"},
    )

    # 基本信息
    uuid = Column(String(32), unique=True, default=generate_uuid, nullable=False)
    email = Column(String(255), unique=True, nullable=False, comment="邮箱")
    phone = Column(String(20), unique=True, nullable=True, comment="手机号")
    name = Column(String(50), nullable=False, comment="用户名")
    avatar = Column(String(500), nullable=True, comment="头像URL")

    # 认证
    password_hash = Column(String(255), nullable=False, comment="密码哈希")
    is_active = Column(Boolean, default=True, nullable=False, comment="是否激活")
    is_admin = Column(Boolean, default=False, nullable=False, comment="是否管理员")

    # 关联
    orders: List["Order"] = relationship("Order", back_populates="user")
    addresses: List["Address"] = relationship("Address", back_populates="user")

    @validates("email")
    def validate_email(self, key, email):
        """验证邮箱格式。"""
        if "@" not in email:
            raise ValueError("无效的邮箱格式")
        return email.lower()

    @validates("name")
    def validate_name(self, key, name):
        """验证用户名。"""
        if not name or len(name.strip()) < 2:
            raise ValueError("用户名至少2个字符")
        return name.strip()


class Address(BaseModel):
    """地址模型。"""

    __tablename__ = "addresses"
    __table_args__ = {"comment": "地址表"}

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(50), nullable=False, comment="收货人")
    phone = Column(String(20), nullable=False, comment="联系电话")
    province = Column(String(50), nullable=False, comment="省份")
    city = Column(String(50), nullable=False, comment="城市")
    district = Column(String(50), nullable=False, comment="区县")
    detail = Column(String(255), nullable=False, comment="详细地址")
    is_default = Column(Boolean, default=False, nullable=False, comment="是否默认")

    # 关联
    user: User = relationship("User", back_populates="addresses")


class Order(BaseModel):
    """订单模型。"""

    __tablename__ = "orders"
    __table_args__ = (
        Index("ix_orders_user_id", "user_id"),
        Index("ix_orders_status", "status"),
        Index("ix_orders_created_at", "created_at"),
        {"comment": "订单表"},
    )

    # 订单信息
    order_no = Column(String(32), unique=True, nullable=False, comment="订单编号")
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, comment="用户ID")
    status = Column(
        SQLEnum("pending", "paid", "shipped", "completed", "cancelled"),
        default="pending",
        nullable=False,
        comment="订单状态",
    )

    # 金额
    total_amount = Column(Numeric(10, 2), nullable=False, default=0, comment="总金额")
    discount_amount = Column(Numeric(10, 2), default=0, comment="优惠金额")
    pay_amount = Column(Numeric(10, 2), nullable=False, default=0, comment="实付金额")

    # 收货信息
    receiver_name = Column(String(50), nullable=False, comment="收货人")
    receiver_phone = Column(String(20), nullable=False, comment="收货电话")
    receiver_address = Column(String(500), nullable=False, comment="收货地址")

    # 备注
    remark = Column(Text, nullable=True, comment="订单备注")

    # 关联
    user: User = relationship("User", back_populates="orders")
    items: List["OrderItem"] = relationship("OrderItem", back_populates="order")


class OrderItem(BaseModel):
    """订单项模型。"""

    __tablename__ = "order_items"
    __table_args__ = (
        Index("ix_order_items_order_id", "order_id"),
        {"comment": "订单项表"},
    )

    order_id = Column(Integer, ForeignKey("orders.id", ondelete="CASCADE"), nullable=False)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False, comment="商品ID")
    product_name = Column(String(200), nullable=False, comment="商品名称（快照）")
    product_image = Column(String(500), nullable=True, comment="商品图片（快照）")
    price = Column(Numeric(10, 2), nullable=False, comment="单价")
    quantity = Column(Integer, nullable=False, default=1, comment="数量")

    # 关联
    order: Order = relationship("Order", back_populates="items")
```

## 2. 数据库会话管理

```python
from contextlib import asynccontextmanager
from typing import AsyncGenerator

from sqlalchemy.ext.asyncio import (
    AsyncSession, create_async_engine, async_sessionmaker
)
from sqlalchemy.orm import sessionmaker

from app.core.config import settings


# 异步引擎
async_engine = create_async_engine(
    settings.ASYNC_DATABASE_URL,
    echo=settings.DEBUG,
    future=True,
    pool_pre_ping=True,
    pool_size=20,
    max_overflow=10,
)

# 会话工厂
AsyncSessionLocal = async_sessionmaker(
    async_engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autocommit=False,
    autoflush=False,
)


@asynccontextmanager
async def get_db_session() -> AsyncGenerator[AsyncSession, None]:
    """
    数据库会话上下文管理器。

    Usage:
        async with get_db_session() as session:
            result = await session.execute(query)
    """
    session = AsyncSessionLocal()
    try:
        yield session
        await session.commit()
    except Exception:
        await session.rollback()
        raise
    finally:
        await session.close()


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI依赖注入用。"""
    async with get_db_session() as session:
        yield session


# 事务装饰器
def transactional(func):
    """自动事务管理装饰器。"""
    @wraps(func)
    async def wrapper(*args, **kwargs):
        async with get_db_session() as session:
            kwargs["session"] = session
            return await func(*args, **kwargs)
    return wrapper
```

## 3. CRUD操作基类

```python
from typing import Type, TypeVar, Generic, List, Optional, Any
from datetime import datetime

from sqlalchemy import select, update, delete, func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.exc import IntegrityError

from app.core.errors import NotFoundError, AlreadyExistsError, DatabaseError

ModelType = TypeVar("ModelType", bound=BaseModel)


class CRUDBase(Generic[ModelType]):
    """CRUD操作基类。"""

    def __init__(self, model: Type[ModelType]):
        self.model = model

    async def get(self, session: AsyncSession, id: int) -> Optional[ModelType]:
        """根据ID查询（包含软删除）。"""
        result = await session.execute(
            select(self.model).where(self.model.id == id)
        )
        return result.scalar_one_or_none()

    async def get_or_raise(self, session: AsyncSession, id: int) -> ModelType:
        """查询或抛出异常。"""
        obj = await self.get(session, id)
        if obj is None:
            raise NotFoundError(self.model.__name__, id)
        return obj

    async def get_active(self, session: AsyncSession, id: int) -> Optional[ModelType]:
        """查询未删除的记录。"""
        result = await session.execute(
            select(self.model)
            .where(self.model.id == id)
            .where(self.model.is_deleted.is_(False))
        )
        return result.scalar_one_or_none()

    async def get_multi(
        self,
        session: AsyncSession,
        *,
        skip: int = 0,
        limit: int = 100,
        filters: Optional[dict] = None,
    ) -> List[ModelType]:
        """批量查询。"""
        query = select(self.model).where(self.model.is_deleted.is_(False))

        if filters:
            for key, value in filters.items():
                if hasattr(self.model, key):
                    query = query.where(getattr(self.model, key) == value)

        query = query.offset(skip).limit(limit)
        result = await session.execute(query)
        return result.scalars().all()

    async def count(
        self,
        session: AsyncSession,
        filters: Optional[dict] = None,
    ) -> int:
        """计数。"""
        query = select(func.count(self.model.id)).where(self.model.is_deleted.is_(False))

        if filters:
            for key, value in filters.items():
                if hasattr(self.model, key):
                    query = query.where(getattr(self.model, key) == value)

        result = await session.execute(query)
        return result.scalar()

    async def create(
        self,
        session: AsyncSession,
        obj_in: dict,
    ) -> ModelType:
        """创建记录。"""
        try:
            db_obj = self.model(**obj_in)
            session.add(db_obj)
            await session.flush()
            await session.refresh(db_obj)
            return db_obj
        except IntegrityError as e:
            await session.rollback()
            raise AlreadyExistsError(self.model.__name__)

    async def update(
        self,
        session: AsyncSession,
        id: int,
        obj_in: dict,
    ) -> ModelType:
        """更新记录。"""
        await self.get_or_raise(session, id)

        # 过滤空值和id
        update_data = {k: v for k, v in obj_in.items() if v is not None and k != "id"}
        update_data["updated_at"] = datetime.now(timezone.utc)

        await session.execute(
            update(self.model)
            .where(self.model.id == id)
            .values(**update_data)
        )
        await session.flush()

        return await self.get(session, id)

    async def delete(self, session: AsyncSession, id: int, soft: bool = True) -> None:
        """删除记录。"""
        if soft:
            # 软删除
            await session.execute(
                update(self.model)
                .where(self.model.id == id)
                .values(is_deleted=True, updated_at=datetime.now(timezone.utc))
            )
        else:
            # 硬删除
            await session.execute(
                delete(self.model).where(self.model.id == id)
            )
        await session.flush()


# 实例化使用
user_crud = CRUDBase(User)
order_crud = CRUDBase(Order)
```

## 4. 复杂查询

```python
from sqlalchemy import and_, or_, not_, desc, asc
from sqlalchemy.orm import selectinload, joinedload


class OrderRepository:
    """订单仓储（复杂查询示例）。"""

    def __init__(self, session: AsyncSession):
        self.session = session

    async def get_order_with_items(self, order_id: int) -> Optional[Order]:
        """查询订单及订单项。"""
        result = await self.session.execute(
            select(Order)
            .options(selectinload(Order.items))
            .where(Order.id == order_id)
            .where(Order.is_deleted.is_(False))
        )
        return result.scalar_one_or_none()

    async def search_orders(
        self,
        user_id: Optional[int] = None,
        status: Optional[str] = None,
        keyword: Optional[str] = None,
        start_date: Optional[datetime] = None,
        end_date: Optional[datetime] = None,
        page: int = 1,
        size: int = 20,
    ) -> tuple[List[Order], int]:
        """搜索订单。"""
        # 构建查询条件
        conditions = [Order.is_deleted.is_(False)]

        if user_id:
            conditions.append(Order.user_id == user_id)
        if status:
            conditions.append(Order.status == status)
        if keyword:
            conditions.append(
                or_(
                    Order.order_no.ilike(f"%{keyword}%"),
                    Order.receiver_name.ilike(f"%{keyword}%"),
                )
            )
        if start_date:
            conditions.append(Order.created_at >= start_date)
        if end_date:
            conditions.append(Order.created_at <= end_date)

        # 查询数据
        query = (
            select(Order)
            .options(joinedload(Order.user))
            .where(and_(*conditions))
            .order_by(desc(Order.created_at))
        )

        # 分页
        count_query = select(func.count(Order.id)).where(and_(*conditions))
        total = (await self.session.execute(count_query)).scalar()

        data_query = query.offset((page - 1) * size).limit(size)
        result = await self.session.execute(data_query)

        return result.scalars().all(), total

    async def get_user_statistics(self, user_id: int) -> dict:
        """获取用户订单统计。"""
        from sqlalchemy import case

        # 聚合查询
        result = await self.session.execute(
            select(
                func.count(Order.id).label("total_orders"),
                func.sum(Order.pay_amount).label("total_amount"),
                func.count(
                    case((Order.status == "completed", Order.id))
                ).label("completed_orders"),
            )
            .where(Order.user_id == user_id)
            .where(Order.is_deleted.is_(False))
        )

        row = result.one()
        return {
            "total_orders": row.total_orders or 0,
            "total_amount": float(row.total_amount or 0),
            "completed_orders": row.completed_orders or 0,
        }

    async def bulk_update_status(
        self,
        order_ids: List[int],
        new_status: str,
    ) -> int:
        """批量更新状态。"""
        result = await self.session.execute(
            update(Order)
            .where(Order.id.in_(order_ids))
            .where(Order.is_deleted.is_(False))
            .values(status=new_status, updated_at=datetime.now(timezone.utc))
        )
        await self.session.flush()
        return result.rowcount
```

## 5. 数据库迁移 (Alembic)

### 5.1 基本命令

```bash
# 初始化
alembic init alembic

# 创建迁移
alembic revision --autogenerate -m "create users table"

# 升级
alembic upgrade head

# 降级
alembic downgrade -1

# 查看历史
alembic history --verbose

# 查看当前版本
alembic current
```

### 5.2 迁移文件示例

```python
# alembic/versions/xxxx_create_users_table.py
"""create users table

Revision ID: xxxx
Revises:
Create Date: 2024-01-01 00:00:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'xxxx'
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    """升级。"""
    op.create_table(
        'users',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('uuid', sa.String(32), nullable=False),
        sa.Column('email', sa.String(255), nullable=False),
        sa.Column('name', sa.String(50), nullable=False),
        sa.Column('password_hash', sa.String(255), nullable=False),
        sa.Column('is_active', sa.Boolean(), default=True, nullable=False),
        sa.Column('is_admin', sa.Boolean(), default=False, nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('updated_at', sa.DateTime(), nullable=False),
        sa.Column('is_deleted', sa.Boolean(), default=False, nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('uuid'),
        sa.UniqueConstraint('email'),
    )
    op.create_index('ix_users_created_at', 'users', ['created_at'])


def downgrade():
    """降级。"""
    op.drop_index('ix_users_created_at', table_name='users')
    op.drop_table('users')
```

## 6. 性能优化

```python
# 1. 延迟加载 vs 立即加载
from sqlalchemy.orm import selectinload, joinedload, lazyload

# 立即加载（推荐用于一对一/少量关联）
query = select(Order).options(joinedload(Order.user))

# selectin加载（推荐用于一对多）
query = select(User).options(selectinload(User.orders))

# 延迟加载（默认，按需加载）
query = select(User)  # orders在访问时才加载


# 2. 批量操作
from sqlalchemy.dialects.postgresql import insert

# 批量插入（PostgreSQL）
stmt = insert(User).values([
    {"name": "张三", "email": "zhangsan@example.com"},
    {"name": "李四", "email": "lisi@example.com"},
])


# 3. 查询优化
# 只查询需要的列
query = select(User.id, User.name)

# 使用yield_per流式处理大数据
result = await session.stream(query)
async for row in result.yield_per(100):
    process(row)


# 4. 连接池配置
engine = create_async_engine(
    DATABASE_URL,
    pool_size=20,           # 连接池大小
    max_overflow=10,        # 最大溢出连接
    pool_pre_ping=True,     # 连接前ping检测
    pool_recycle=3600,      # 连接回收时间
)
```
