# Python错误处理规范

## 1. 异常体系设计

```python
from typing import Optional, Any


class BaseError(Exception):
    """
    应用异常基类。

    Attributes:
        code: 错误码
        message: 错误消息
        data: 附加数据
        status_code: HTTP状态码（API场景）
    """

    def __init__(
        self,
        message: str,
        code: str = "INTERNAL_ERROR",
        data: Optional[Any] = None,
        status_code: int = 500,
    ):
        self.message = message
        self.code = code
        self.data = data
        self.status_code = status_code
        super().__init__(self.message)

    def to_dict(self) -> dict:
        """转换为字典。"""
        return {
            "code": self.code,
            "message": self.message,
            "data": self.data,
        }


# ==================== 业务异常 ====================

class BusinessError(BaseError):
    """业务逻辑异常。"""

    def __init__(self, message: str, code: str = "BUSINESS_ERROR", **kwargs):
        super().__init__(message=message, code=code, status_code=400, **kwargs)


class ValidationError(BusinessError):
    """参数验证异常。"""

    def __init__(self, message: str = "参数验证失败", field: Optional[str] = None):
        data = {"field": field} if field else None
        super().__init__(message=message, code="VALIDATION_ERROR", data=data)


class PermissionDeniedError(BusinessError):
    """权限不足异常。"""

    def __init__(self, message: str = "权限不足"):
        super().__init__(message=message, code="PERMISSION_DENIED", status_code=403)


class AuthenticationError(BusinessError):
    """认证失败异常。"""

    def __init__(self, message: str = "认证失败"):
        super().__init__(message=message, code="AUTHENTICATION_FAILED", status_code=401)


# ==================== 资源异常 ====================

class NotFoundError(BaseError):
    """资源不存在异常。"""

    def __init__(self, resource_type: str = "Resource", resource_id: Optional[Any] = None):
        message = f"{resource_type}"
        if resource_id:
            message = f"{resource_type} {resource_id} not found"
        else:
            message = f"{resource_type} not found"

        data = {"resource_type": resource_type, "resource_id": resource_id}
        super().__init__(message=message, code="NOT_FOUND", data=data, status_code=404)


class AlreadyExistsError(BusinessError):
    """资源已存在异常。"""

    def __init__(self, resource_type: str = "Resource", field: Optional[str] = None):
        message = f"{resource_type} already exists"
        if field:
            message = f"{resource_type} with {field} already exists"
        super().__init__(message=message, code="ALREADY_EXISTS")


class ConflictError(BusinessError):
    """资源冲突异常。"""

    def __init__(self, message: str = "资源冲突"):
        super().__init__(message=message, code="CONFLICT", status_code=409)


# ==================== 系统异常 ====================

class DatabaseError(BaseError):
    """数据库操作异常。"""

    def __init__(self, message: str = "数据库操作失败"):
        super().__init__(message=message, code="DATABASE_ERROR", status_code=500)


class ExternalServiceError(BaseError):
    """外部服务调用异常。"""

    def __init__(self, service_name: str, message: str = "外部服务调用失败"):
        super().__init__(
            message=f"{service_name}: {message}",
            code="EXTERNAL_SERVICE_ERROR",
            status_code=502,
        )


class AppTimeoutError(BaseError):
    """超时异常（避免遮盖内置TimeoutError）。"""

    def __init__(self, message: str = "操作超时"):
        super().__init__(message=message, code="TIMEOUT", status_code=504)


class RateLimitError(BaseError):
    """限流异常。"""

    def __init__(self, message: str = "请求过于频繁，请稍后重试"):
        super().__init__(message=message, code="RATE_LIMIT_EXCEEDED", status_code=429)
```

## 2. 异常使用模式

### 2.1 早失败模式

```python
# 推荐：尽早失败，减少嵌套

def process_order(order_id: int, user_id: int):
    """处理订单。"""
    # 验证订单存在
    order = order_repo.get(order_id)
    if order is None:
        raise NotFoundError("Order", order_id)

    # 验证订单状态
    if order.status == OrderStatus.CANCELLED:
        raise BusinessError("订单已取消", code="ORDER_CANCELLED")

    if order.status != OrderStatus.PENDING:
        raise BusinessError(f"订单状态不正确: {order.status}", code="INVALID_ORDER_STATUS")

    # 验证用户权限
    if order.user_id != user_id:
        raise PermissionDeniedError("无权操作此订单")

    # 执行业务逻辑
    return _do_process_order(order)


# 不推荐：深层嵌套
def process_order_bad(order_id: int, user_id: int):
    """处理订单（不推荐写法）。"""
    order = order_repo.get(order_id)
    if order:
        if order.status != OrderStatus.CANCELLED:
            if order.status == OrderStatus.PENDING:
                if order.user_id == user_id:
                    return _do_process_order(order)
                else:
                    raise PermissionDeniedError("无权操作此订单")
            else:
                raise BusinessError(f"订单状态不正确: {order.status}")
        else:
            raise BusinessError("订单已取消")
    else:
        raise NotFoundError("Order", order_id)
```

### 2.2 上下文异常

```python
# 添加上下文信息，便于排查问题

class OrderService:
    def __init__(self, order_id: int):
        self.order_id = order_id
        self._context = {"order_id": order_id}

    def _error(self, message: str, code: str = "ORDER_ERROR"):
        """创建带上下文的异常。"""
        return BusinessError(
            message=message,
            code=code,
            data=self._context.copy()
        )

    def validate_stock(self, items: list):
        """验证库存。"""
        for item in items:
            stock = inventory_service.get_stock(item.product_id)
            if stock < item.quantity:
                error = self._error(
                    message=f"商品 {item.product_id} 库存不足",
                    code="INSUFFICIENT_STOCK"
                )
                error.data = {
                    **self._context,
                    "product_id": item.product_id,
                    "required": item.quantity,
                    "available": stock,
                }
                raise error


# 或使用异常链
from contextlib import contextmanager

@contextmanager
def error_context(**kwargs):
    """异常上下文管理器。"""
    try:
        yield
    except BaseError as e:
        # 添加上下文
        if e.data is None:
            e.data = {}
        e.data.update(kwargs)
        raise


# 使用
with error_context(order_id=order_id, user_id=user_id):
    process_order(order_id, user_id)
```

### 2.3 批量操作异常

```python
from dataclasses import dataclass, field
from typing import List, Generic, TypeVar

T = TypeVar("T")


@dataclass
class BatchResult(Generic[T]):
    """批量操作结果。"""
    success: List[T] = field(default_factory=list)
    failed: List[tuple[T, BaseError]] = field(default_factory=list)

    @property
    def is_all_success(self) -> bool:
        return len(self.failed) == 0

    @property
    def is_all_failed(self) -> bool:
        return len(self.success) == 0


class BatchError(BaseError):
    """批量操作异常。"""

    def __init__(self, result: BatchResult):
        self.result = result
        message = f"批量操作部分失败: {len(result.success)}成功, {len(result.failed)}失败"
        super().__init__(
            message=message,
            code="BATCH_OPERATION_PARTIAL_FAILURE",
            data={
                "success_count": len(result.success),
                "failed_count": len(result.failed),
                "failed_details": [
                    {"item": str(item), "error": err.message}
                    for item, err in result.failed
                ]
            }
        )


def batch_create_users(users_data: list[dict]) -> BatchResult[User]:
    """批量创建用户。"""
    result = BatchResult[User]()

    for data in users_data:
        try:
            user = create_user(data)
            result.success.append(user)
        except BaseError as e:
            result.failed.append((data, e))
        except Exception as e:
            # 捕获非预期异常
            result.failed.append((data, BusinessError(str(e))))

    return result


# 使用
result = batch_create_users(users_data)
if not result.is_all_success:
    if result.is_all_failed:
        raise BatchError(result)
    # 部分失败，记录日志并继续
    logger.warning(f"部分用户创建失败: {len(result.failed)}个")
```

## 3. 异常转换

```python
from functools import wraps
from sqlalchemy.exc import IntegrityError, NoResultFound
import httpx


# 装饰器：自动转换异常
def convert_exceptions(func):
    """将底层异常转换为业务异常。"""
    @wraps(func)
    def wrapper(*args, **kwargs):
        try:
            return func(*args, **kwargs)
        except NoResultFound as e:
            raise NotFoundError(resource_type="User")
        except IntegrityError as e:
            # 解析具体错误
            error_str = str(e.orig)
            if "unique constraint" in error_str.lower():
                raise AlreadyExistsError(resource_type="User", field="email")
            raise DatabaseError(f"数据完整性错误: {error_str}")
        except httpx.TimeoutException:
            raise AppTimeoutError("外部服务调用超时")
        except httpx.HTTPStatusError as e:
            raise ExternalServiceError(
                service_name="payment_service",
                message=f"HTTP {e.response.status_code}"
            )
        except Exception as e:
            # 记录未处理的异常
            logger.exception(f"Unexpected error in {func.__name__}")
            raise
    return wrapper


# 在Repository中使用
class UserRepository:
    @convert_exceptions
    def get_by_id(self, user_id: int) -> User:
        return self.session.query(User).filter_by(id=user_id).one()

    @convert_exceptions
    def create(self, data: dict) -> User:
        user = User(**data)
        self.session.add(user)
        self.session.commit()
        return user
```

## 4. FastAPI异常处理

```python
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.errors import BaseError, NotFoundError, ValidationError
from app.core.logger import logger


def setup_exception_handlers(app: FastAPI):
    """配置异常处理器。"""

    @app.exception_handler(StarletteHTTPException)
    async def http_exception_handler(request: Request, exc: StarletteHTTPException):
        """处理HTTP异常。"""
        logger.warning(
            f"HTTP error {exc.status_code}: {exc.detail}",
            extra={
                "path": request.url.path,
                "method": request.method,
                "status_code": exc.status_code,
            }
        )
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "code": f"HTTP_{exc.status_code}",
                "message": exc.detail,
                "data": None,
            }
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError):
        """处理请求验证异常。"""
        errors = []
        for error in exc.errors():
            field = ".".join(str(x) for x in error["loc"][1:])  # 去掉'body'
            errors.append({
                "field": field,
                "message": error["msg"],
                "type": error["type"],
            })

        logger.warning(
            f"Validation error: {errors}",
            extra={"path": request.url.path, "errors": errors}
        )

        return JSONResponse(
            status_code=422,
            content={
                "code": "VALIDATION_ERROR",
                "message": "请求参数验证失败",
                "data": {"errors": errors},
            }
        )

    @app.exception_handler(BaseError)
    async def business_exception_handler(request: Request, exc: BaseError):
        """处理业务异常。"""
        logger.info(
            f"Business error: {exc.code} - {exc.message}",
            extra={
                "code": exc.code,
                "path": request.url.path,
                "data": exc.data,
            }
        )
        return JSONResponse(
            status_code=exc.status_code,
            content=exc.to_dict()
        )

    @app.exception_handler(Exception)
    async def general_exception_handler(request: Request, exc: Exception):
        """处理未捕获的异常。"""
        request_id = getattr(request.state, "request_id", "unknown")

        logger.exception(
            f"Unhandled exception: {exc}",
            extra={
                "request_id": request_id,
                "path": request.url.path,
                "method": request.method,
            }
        )

        return JSONResponse(
            status_code=500,
            content={
                "code": "INTERNAL_SERVER_ERROR",
                "message": "服务器内部错误",
                "data": {"request_id": request_id} if request_id else None,
            }
        )


# 在main.py中使用
app = FastAPI()
setup_exception_handlers(app)
```

## 5. 错误码规范

```python
from enum import Enum, auto


class ErrorCode(str, Enum):
    """
    错误码规范。

    格式: 模块_功能_错误类型
    示例: AUTH_LOGIN_FAILED, USER_NOT_FOUND

    模块前缀:
    - AUTH: 认证模块
    - USER: 用户模块
    - ORDER: 订单模块
    - PAYMENT: 支付模块
    - SYSTEM: 系统级
    """

    # 通用错误
    SUCCESS = "SUCCESS"
    UNKNOWN_ERROR = "UNKNOWN_ERROR"
    VALIDATION_ERROR = "VALIDATION_ERROR"
    NOT_FOUND = "NOT_FOUND"
    ALREADY_EXISTS = "ALREADY_EXISTS"
    PERMISSION_DENIED = "PERMISSION_DENIED"
    RATE_LIMIT_EXCEEDED = "RATE_LIMIT_EXCEEDED"

    # 认证相关
    AUTH_LOGIN_FAILED = "AUTH_LOGIN_FAILED"
    AUTH_TOKEN_EXPIRED = "AUTH_TOKEN_EXPIRED"
    AUTH_TOKEN_INVALID = "AUTH_TOKEN_INVALID"
    AUTH_PASSWORD_WEAK = "AUTH_PASSWORD_WEAK"
    AUTH_ACCOUNT_LOCKED = "AUTH_ACCOUNT_LOCKED"

    # 用户相关
    USER_NOT_FOUND = "USER_NOT_FOUND"
    USER_ALREADY_EXISTS = "USER_ALREADY_EXISTS"
    USER_EMAIL_EXISTS = "USER_EMAIL_EXISTS"
    USER_PHONE_EXISTS = "USER_PHONE_EXISTS"
    USER_INACTIVE = "USER_INACTIVE"
    USER_DELETED = "USER_DELETED"

    # 订单相关
    ORDER_NOT_FOUND = "ORDER_NOT_FOUND"
    ORDER_ALREADY_PAID = "ORDER_ALREADY_PAID"
    ORDER_CANCELLED = "ORDER_CANCELLED"
    ORDER_STATUS_INVALID = "ORDER_STATUS_INVALID"
    ORDER_INSUFFICIENT_STOCK = "ORDER_INSUFFICIENT_STOCK"

    # 支付相关
    PAYMENT_FAILED = "PAYMENT_FAILED"
    PAYMENT_INSUFFICIENT_BALANCE = "PAYMENT_INSUFFICIENT_BALANCE"
    PAYMENT_TIMEOUT = "PAYMENT_TIMEOUT"

    # 系统相关
    SYSTEM_MAINTENANCE = "SYSTEM_MAINTENANCE"
    SYSTEM_RATE_LIMIT = "SYSTEM_RATE_LIMIT"
    SYSTEM_SERVICE_UNAVAILABLE = "SYSTEM_SERVICE_UNAVAILABLE"


# 错误码映射表
ERROR_MESSAGES = {
    ErrorCode.SUCCESS: "操作成功",
    ErrorCode.UNKNOWN_ERROR: "未知错误",
    ErrorCode.VALIDATION_ERROR: "参数验证失败",
    ErrorCode.NOT_FOUND: "资源不存在",
    ErrorCode.ALREADY_EXISTS: "资源已存在",
    ErrorCode.PERMISSION_DENIED: "权限不足",
    ErrorCode.RATE_LIMIT_EXCEEDED: "请求过于频繁",
    ErrorCode.AUTH_LOGIN_FAILED: "登录失败",
    ErrorCode.USER_NOT_FOUND: "用户不存在",
    ErrorCode.ORDER_NOT_FOUND: "订单不存在",
}


def get_error_message(code: ErrorCode) -> str:
    """获取错误码对应的默认消息。"""
    return ERROR_MESSAGES.get(code, "未知错误")
```

## 6. 日志与监控

```python
# 记录异常详情，便于排查
from contextvars import ContextVar

# 请求上下文
request_context: ContextVar[dict] = ContextVar("request_context", default={})


def log_exception(exc: Exception, level: str = "error"):
    """记录异常。"""
    ctx = request_context.get()

    log_data = {
        "error_type": exc.__class__.__name__,
        "error_message": str(exc),
        "request_id": ctx.get("request_id"),
        "user_id": ctx.get("user_id"),
        "traceback": traceback.format_exc(),
    }

    if isinstance(exc, BaseError):
        log_data["error_code"] = exc.code
        log_data["error_data"] = exc.data

    if level == "error":
        logger.error(f"Exception occurred", extra=log_data)
    elif level == "warning":
        logger.warning(f"Exception occurred", extra=log_data)


# 异常统计（用于监控）
from collections import Counter

exception_counter: Counter = Counter()


def count_exception(exc: Exception):
    """统计异常。"""
    exc_type = exc.__class__.__name__
    if isinstance(exc, BaseError):
        exc_type = f"{exc.__class__.__name__}:{exc.code}"
    exception_counter[exc_type] += 1
```
