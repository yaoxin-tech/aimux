# Python API开发规范

## 1. FastAPI规范

### 1.1 路由定义

```python
from fastapi import APIRouter, Depends, HTTPException, Query, Path, status
from typing import List, Optional

from app.api.deps import get_current_user, get_db
from app.schemas.user import UserCreate, UserUpdate, UserResponse, UserListResponse
from app.services.user_service import user_service

router = APIRouter(
    prefix="/users",
    tags=["用户管理"],
    responses={401: {"description": "未认证"}},
)


@router.get(
    "",
    response_model=UserListResponse,
    summary="获取用户列表",
    description="分页查询用户列表，支持按关键词搜索",
)
async def list_users(
    keyword: Optional[str] = Query(None, description="搜索关键词"),
    page: int = Query(1, ge=1, description="页码"),
    size: int = Query(20, ge=1, le=100, description="每页数量"),
    current_user: dict = Depends(get_current_user),
    db = Depends(get_db),
):
    """
    获取用户列表。

    - keyword: 支持按用户名或邮箱搜索
    - page: 从1开始计数
    - size: 默认20条，最大100条
    """
    result = await user_service.list_users(
        db=db,
        keyword=keyword,
        page=page,
        size=size,
    )
    return UserListResponse(
        items=result.items,
        total=result.total,
        page=page,
        size=size,
    )


@router.post(
    "",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
    summary="创建用户",
)
async def create_user(
    data: UserCreate,
    current_user: dict = Depends(get_current_user),
    db = Depends(get_db),
):
    """创建新用户。"""
    return await user_service.create_user(db, data)


@router.get(
    "/{user_id}",
    response_model=UserResponse,
    summary="获取用户详情",
    responses={
        404: {"description": "用户不存在"},
    },
)
async def get_user(
    user_id: int = Path(..., ge=1, description="用户ID"),
    db = Depends(get_db),
):
    """根据ID获取用户详情。"""
    user = await user_service.get_user_by_id(db, user_id)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="用户不存在",
        )
    return user


@router.put(
    "/{user_id}",
    response_model=UserResponse,
    summary="更新用户",
)
async def update_user(
    data: UserUpdate,
    user_id: int = Path(..., ge=1),
    current_user: dict = Depends(get_current_user),
    db = Depends(get_db),
):
    """更新用户信息。"""
    return await user_service.update_user(db, user_id, data)


@router.delete(
    "/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="删除用户",
)
async def delete_user(
    user_id: int = Path(..., ge=1),
    current_user: dict = Depends(get_current_user),
    db = Depends(get_db),
):
    """删除用户（软删除）。"""
    await user_service.delete_user(db, user_id)
    return None
```

### 1.2 依赖注入 (deps.py)

```python
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.db.session import async_session
from app.services.auth_service import auth_service

oauth2_scheme = OAuth2PasswordBearer(tokenUrl=f"{settings.API_V1_STR}/auth/login")


async def get_db():
    """获取数据库会话。"""
    async with async_session() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()


async def get_current_user(token: str = Depends(oauth2_scheme)):
    """获取当前登录用户。"""
    user = await auth_service.get_user_from_token(token)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="无效的认证凭证",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


async def get_current_active_user(
    current_user: dict = Depends(get_current_user),
):
    """获取当前活跃用户。"""
    if not current_user.get("is_active"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="用户已被禁用",
        )
    return current_user


async def require_admin(
    current_user: dict = Depends(get_current_user),
):
    """要求管理员权限。"""
    if not current_user.get("is_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="需要管理员权限",
        )
    return current_user
```

## 2. Pydantic Schema规范

```python
from datetime import datetime
from typing import Optional, List

from pydantic import BaseModel, Field, EmailStr, field_validator, ConfigDict


# 基础Schema（共享字段）
class BaseSchema(BaseModel):
    """基础Schema。"""

    model_config = ConfigDict(from_attributes=True, populate_by_name=True)


class TimestampMixin(BaseSchema):
    """时间戳混入。"""
    created_at: datetime = Field(..., description="创建时间")
    updated_at: datetime = Field(..., description="更新时间")


# 请求Schema
class UserCreate(BaseSchema):
    """创建用户请求。"""
    name: str = Field(..., min_length=2, max_length=50, description="用户名")
    email: EmailStr = Field(..., description="邮箱")
    age: Optional[int] = Field(None, ge=0, le=150, description="年龄")
    phone: Optional[str] = Field(None, pattern=r"^1[3-9]\d{9}$", description="手机号")

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        """验证用户名。"""
        if not v.strip():
            raise ValueError("用户名不能为空")
        return v.strip()


class UserUpdate(BaseSchema):
    """更新用户请求。"""
    name: Optional[str] = Field(None, min_length=2, max_length=50)
    age: Optional[int] = Field(None, ge=0, le=150)
    phone: Optional[str] = None


# 查询参数Schema
class UserQueryParams(BaseSchema):
    """用户查询参数。"""
    keyword: Optional[str] = None
    status: Optional[str] = Field(None, pattern="^(active|inactive|deleted)$")
    page: int = Field(1, ge=1)
    size: int = Field(20, ge=1, le=100)


# 响应Schema
class UserResponse(TimestampMixin):
    """用户响应。"""
    id: int = Field(..., description="用户ID")
    name: str = Field(..., description="用户名")
    email: str = Field(..., description="邮箱")
    age: Optional[int] = Field(None, description="年龄")
    phone: Optional[str] = Field(None, description="手机号")
    is_active: bool = Field(True, description="是否激活")


class UserListResponse(BaseSchema):
    """用户列表响应。"""
    items: List[UserResponse] = Field(default_factory=list, description="用户列表")
    total: int = Field(..., ge=0, description="总记录数")
    page: int = Field(..., ge=1, description="当前页码")
    size: int = Field(..., ge=1, description="每页数量")


# 分页基础Schema（可复用）
class PaginationParams(BaseSchema):
    """分页参数。"""
    page: int = Field(1, ge=1, description="页码")
    size: int = Field(20, ge=1, le=100, description="每页数量")

    @property
    def offset(self) -> int:
        """计算偏移量。"""
        return (self.page - 1) * self.size


class PaginatedResponse(BaseSchema):
    """分页响应基类。"""
    total: int = Field(..., ge=0, description="总记录数")
    page: int = Field(..., ge=1, description="当前页码")
    size: int = Field(..., ge=1, description="每页数量")
    pages: int = Field(..., ge=0, description="总页数")
```

## 3. 统一响应格式

```python
from typing import Generic, TypeVar, Optional, Any
from pydantic import BaseModel
from fastapi import Response
from fastapi.responses import JSONResponse

T = TypeVar("T")


class ResponseWrapper(BaseModel, Generic[T]):
    """统一响应包装器。"""
    code: int = Field(0, description="业务状态码，0表示成功")
    message: str = Field("success", description="状态描述")
    data: Optional[T] = Field(None, description="业务数据")


# 分页响应
class PageData(BaseModel, Generic[T]):
    """分页数据结构。"""
    items: List[T] = Field(default_factory=list, description="数据列表")
    total: int = Field(..., ge=0, description="总记录数")
    page: int = Field(..., ge=1, description="当前页码")
    size: int = Field(..., ge=1, description="每页数量")


# 响应构建函数
def success_response(data: Any = None, message: str = "success"):
    """成功响应。"""
    return ResponseWrapper(data=data, message=message)


def error_response(code: int, message: str, status_code: int = 400, data: Any = None):
    """错误响应。"""
    return JSONResponse(
        status_code=status_code,
        content=ResponseWrapper(code=code, message=message, data=data).model_dump(),
    )


def created_response(data: Any = None, message: str = "创建成功"):
    """创建成功响应。"""
    return ResponseWrapper(data=data, message=message)
```

## 4. 错误处理

```python
from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.response import error_response


async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    """处理HTTP异常。"""
    return error_response(
        code=exc.status_code,
        message=exc.detail,
    )


async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """处理参数验证异常。"""
    errors = exc.errors()
    messages = []
    for error in errors:
        field = ".".join(str(x) for x in error["loc"])
        msg = error["msg"]
        messages.append(f"{field}: {msg}")

    return error_response(
        code=400,
        message=f"参数验证失败: {', '.join(messages)}",
    )


async def business_exception_handler(request: Request, exc: BusinessError):
    """处理业务异常。"""
    return error_response(
        code=exc.code if hasattr(exc, "code") else 500,
        message=exc.message if hasattr(exc, "message") else str(exc),
    )


async def general_exception_handler(request: Request, exc: Exception):
    """处理通用异常。"""
    # 记录日志
    logger.exception("Unhandled exception")

    return error_response(
        code=500,
        message="服务器内部错误",
    )


# 在main.py中注册
app.add_exception_handler(StarletteHTTPException, http_exception_handler)
app.add_exception_handler(RequestValidationError, validation_exception_handler)
app.add_exception_handler(BusinessError, business_exception_handler)
app.add_exception_handler(Exception, general_exception_handler)
```

## 5. 中间件规范

```python
import time
import uuid
from typing import Callable

from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware


class RequestIDMiddleware(BaseHTTPMiddleware):
    """请求ID中间件。"""

    async def dispatch(self, request: Request, call_next: Callable):
        request_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
        request.state.request_id = request_id

        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        return response


class TimingMiddleware(BaseHTTPMiddleware):
    """请求耗时中间件。"""

    async def dispatch(self, request: Request, call_next: Callable):
        start_time = time.time()
        response = await call_next(request)
        process_time = time.time() - start_time
        response.headers["X-Process-Time"] = str(process_time)
        return response


class LoggingMiddleware(BaseHTTPMiddleware):
    """请求日志中间件。"""

    async def dispatch(self, request: Request, call_next: Callable):
        # 记录请求开始
        logger.info(
            f"Request started: {request.method} {request.url.path}",
            extra={
                "request_id": getattr(request.state, "request_id", None),
                "method": request.method,
                "path": request.url.path,
            }
        )

        response = await call_next(request)

        # 记录请求结束
        logger.info(
            f"Request completed: {request.method} {request.url.path} - {response.status_code}",
            extra={
                "request_id": getattr(request.state, "request_id", None),
                "status_code": response.status_code,
            }
        )
        return response


# 在main.py中注册
app.add_middleware(RequestIDMiddleware)
app.add_middleware(TimingMiddleware)
app.add_middleware(LoggingMiddleware)
```

## 6. 路由注册规范

```python
# app/api/v1/__init__.py
from fastapi import APIRouter

from app.api.v1 import users, orders, auth

api_router = APIRouter()
api_router.include_router(auth.router, tags=["认证"])
api_router.include_router(users.router, tags=["用户"])
api_router.include_router(orders.router, tags=["订单"])


# app/main.py
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import api_router
from app.core.config import settings

def create_application() -> FastAPI:
    app = FastAPI(
        title=settings.PROJECT_NAME,
        description=settings.PROJECT_DESCRIPTION,
        version=settings.VERSION,
        docs_url="/docs" if settings.DEBUG else None,
        redoc_url="/redoc" if settings.DEBUG else None,
    )

    # CORS
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.ALLOWED_HOSTS,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # 注册路由
    app.include_router(
        api_router,
        prefix=settings.API_V1_STR,
    )

    return app


app = create_application()
```
