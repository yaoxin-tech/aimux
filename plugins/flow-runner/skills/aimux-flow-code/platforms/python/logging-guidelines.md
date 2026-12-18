# Python日志规范

## 1. 日志配置

```python
import logging
import sys
from pathlib import Path
from logging.handlers import RotatingFileHandler
from pythonjsonlogger import jsonlogger

from app.core.config import settings


def configure_logging():
    """配置日志系统。"""

    # 创建logs目录
    log_dir = Path("logs")
    log_dir.mkdir(exist_ok=True)

    # 根日志配置
    root_logger = logging.getLogger()
    root_logger.setLevel(settings.LOG_LEVEL)

    # 清除已有处理器
    root_logger.handlers = []

    # 格式化器
    # 开发环境：文本格式
    dev_formatter = logging.Formatter(
        fmt="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S"
    )

    # 生产环境：JSON格式
    json_formatter = jsonlogger.JsonFormatter(
        "%(asctime)s %(levelname)s %(name)s %(message)s "
        "%(request_id)s %(user_id)s %(duration_ms)d",
        rename_fields={"asctime": "timestamp", "levelname": "level"},
    )

    # 控制台处理器
    console_handler = logging.StreamHandler(sys.stdout)
    console_handler.setLevel(logging.DEBUG)
    console_handler.setFormatter(
        json_formatter if settings.ENV == "production" else dev_formatter
    )
    root_logger.addHandler(console_handler)

    # 文件处理器（按大小轮转）
    file_handler = RotatingFileHandler(
        filename=log_dir / "app.log",
        maxBytes=10 * 1024 * 1024,  # 10MB
        backupCount=5,
        encoding="utf-8",
    )
    file_handler.setLevel(logging.INFO)
    file_handler.setFormatter(json_formatter)
    root_logger.addHandler(file_handler)

    # 错误日志单独文件
    error_handler = RotatingFileHandler(
        filename=log_dir / "error.log",
        maxBytes=10 * 1024 * 1024,
        backupCount=5,
        encoding="utf-8",
    )
    error_handler.setLevel(logging.ERROR)
    error_handler.setFormatter(json_formatter)
    root_logger.addHandler(error_handler)

    # 第三方库日志级别调整
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
    logging.getLogger("sqlalchemy.engine").setLevel(logging.WARNING if not settings.DEBUG else logging.INFO)


# 全局logger实例
logger = logging.getLogger("app")
```

## 2. 日志使用规范

### 2.1 日志级别

| 级别 | 使用场景 |
|------|---------|
| DEBUG | 开发调试，详细执行流程 |
| INFO | 正常业务操作，关键节点记录 |
| WARNING | 非预期但可恢复的情况 |
| ERROR | 业务错误，需要关注处理 |
| CRITICAL | 严重错误，系统可能不可用 |

```python
# DEBUG：详细的调试信息
logger.debug(f"Processing order {order_id}, params: {params}")

# INFO：关键业务节点
logger.info(f"Order created successfully: order_id={order_id}, user_id={user_id}")

# WARNING：需要注意的非预期情况
logger.warning(f"Payment retry {retry_count} for order {order_id}")

# ERROR：业务错误
logger.error(f"Payment failed: order_id={order_id}, error={error_msg}")

# CRITICAL：严重错误
logger.critical(f"Database connection lost: {error}")
```

### 2.2 结构化日志

```python
from contextvars import ContextVar
from typing import Any
import time

# 请求上下文
request_context: ContextVar[dict] = ContextVar("request_context", default={})


def get_logger_extra(extra: dict = None) -> dict:
    """获取包含上下文的额外信息。"""
    ctx = request_context.get()
    result = {
        "request_id": ctx.get("request_id"),
        "user_id": ctx.get("user_id"),
        "trace_id": ctx.get("trace_id"),
    }
    if extra:
        result.update(extra)
    return result


# 使用结构化日志
class OrderService:
    def create_order(self, data: dict) -> Order:
        """创建订单。"""
        extra = get_logger_extra({"order_data": data})

        logger.info("Creating order", extra=extra)

        try:
            order = self._do_create(data)
            logger.info(
                "Order created",
                extra=get_logger_extra({"order_id": order.id, **extra})
            )
            return order
        except Exception as e:
            logger.error(
                f"Failed to create order: {e}",
                extra=get_logger_extra({"error": str(e), **extra}),
                exc_info=True,
            )
            raise
```

## 3. 上下文追踪

```python
import uuid
from contextlib import contextmanager

from app.core.logger import request_context


@contextmanager
def log_context(request_id: str = None, user_id: int = None, **kwargs):
    """日志上下文管理器。"""
    token = request_context.set({
        "request_id": request_id or str(uuid.uuid4()),
        "user_id": user_id,
        "start_time": time.time(),
        **kwargs
    })
    try:
        yield
    finally:
        request_context.reset(token)


# 在FastAPI中使用
from fastapi import Request

@app.middleware("http")
async def logging_middleware(request: Request, call_next):
    """日志中间件。"""
    request_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
    user_id = getattr(request.state, "user_id", None)

    with log_context(request_id=request_id, user_id=user_id):
        logger.info(
            f"Request started: {request.method} {request.url.path}",
            extra=get_logger_extra({
                "method": request.method,
                "path": request.url.path,
            })
        )

        start_time = time.time()
        response = await call_next(request)
        duration = (time.time() - start_time) * 1000

        logger.info(
            f"Request completed: {request.method} {request.url.path}",
            extra=get_logger_extra({
                "method": request.method,
                "path": request.url.path,
                "status_code": response.status_code,
                "duration_ms": duration,
            })
        )

        response.headers["X-Request-ID"] = request_id
        return response
```

## 4. 性能日志

```python
from functools import wraps
from time import perf_counter
from typing import Callable


def log_execution_time(func: Callable) -> Callable:
    """记录函数执行时间。"""
    @wraps(func)
    def wrapper(*args, **kwargs):
        start = perf_counter()
        try:
            return func(*args, **kwargs)
        finally:
            duration = (perf_counter() - start) * 1000
            logger.debug(
                f"{func.__name__} executed in {duration:.2f}ms",
                extra=get_logger_extra({
                    "function": func.__name__,
                    "duration_ms": duration,
                })
            )
    return wrapper


class TimedLogger:
    """上下文管理器方式计时。"""

    def __init__(self, name: str, threshold_ms: float = 100):
        self.name = name
        self.threshold_ms = threshold_ms
        self.start = None

    def __enter__(self):
        self.start = perf_counter()
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        duration = (perf_counter() - self.start) * 1000

        if duration > self.threshold_ms:
            logger.warning(
                f"{self.name} took {duration:.2f}ms (threshold: {self.threshold_ms}ms)",
                extra=get_logger_extra({
                    "operation": self.name,
                    "duration_ms": duration,
                    "threshold_ms": self.threshold_ms,
                })
            )
        else:
            logger.debug(
                f"{self.name} took {duration:.2f}ms",
                extra=get_logger_extra({
                    "operation": self.name,
                    "duration_ms": duration,
                })
            )


# 使用
@log_execution_time
def process_order(order_id: int):
    ...


# 或
with TimedLogger("database_query", threshold_ms=500):
    result = db.execute(query)
```

## 5. 审计日志

```python
from enum import Enum
from datetime import datetime, timezone


class AuditAction(str, Enum):
    """审计操作类型。"""
    CREATE = "create"
    UPDATE = "update"
    DELETE = "delete"
    LOGIN = "login"
    LOGOUT = "logout"
    EXPORT = "export"


class AuditLogger:
    """审计日志记录器。"""

    def __init__(self, logger: logging.Logger):
        self.logger = logger

    def log(
        self,
        action: AuditAction,
        resource_type: str,
        resource_id: Any,
        user_id: int,
        before: dict = None,
        after: dict = None,
        extra: dict = None,
    ):
        """记录审计日志。"""
        log_data = {
            "type": "audit",
            "action": action.value,
            "resource_type": resource_type,
            "resource_id": resource_id,
            "user_id": user_id,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "before": before,
            "after": after,
        }
        if extra:
            log_data.update(extra)

        self.logger.info("Audit log", extra={"audit": log_data})


# 使用
audit_logger = AuditLogger(logger)

# 记录修改
audit_logger.log(
    action=AuditAction.UPDATE,
    resource_type="Order",
    resource_id=order.id,
    user_id=current_user.id,
    before={"status": "pending"},
    after={"status": "paid"},
    extra={"payment_method": "alipay"},
)
```

## 6. 日志轮转与清理

```python
from logging.handlers import TimedRotatingFileHandler
import os
import gzip
import shutil
from datetime import datetime, timedelta


def setup_timed_rotating_log():
    """按时间轮转的日志配置。"""
    handler = TimedRotatingFileHandler(
        filename="logs/app.log",
        when="midnight",      # 每天午夜轮转
        interval=1,
        backupCount=30,       # 保留30天
        encoding="utf-8",
    )
    handler.suffix = "%Y-%m-%d"  # 文件名后缀格式
    return handler


class CompressedRotatingFileHandler(RotatingFileHandler):
    """压缩轮转日志文件。"""

    def doRollover(self):
        """轮转时压缩旧文件。"""
        if self.stream:
            self.stream.close()
            self.stream = None

        if os.path.exists(self.baseFilename):
            # 轮转文件名
            dfn = self.rotation_filename(self.baseFilename + ".1")
            if os.path.exists(dfn):
                os.remove(dfn)
            os.rename(self.baseFilename, dfn)

            # 压缩
            with open(dfn, "rb") as f_in:
                with gzip.open(f"{dfn}.gz", "wb") as f_out:
                    shutil.copyfileobj(f_in, f_out)
            os.remove(dfn)

        self.stream = self._open()


def cleanup_old_logs(log_dir: str, days: int = 30):
    """清理过期日志文件。"""
    cutoff = datetime.now() - timedelta(days=days)

    for filename in os.listdir(log_dir):
        filepath = os.path.join(log_dir, filename)
        if os.path.isfile(filepath):
            file_time = datetime.fromtimestamp(os.path.getmtime(filepath))
            if file_time < cutoff:
                os.remove(filepath)
                logger.info(f"Cleaned up old log file: {filename}")
```
