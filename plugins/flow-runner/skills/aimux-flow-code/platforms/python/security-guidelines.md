# Python安全规范

## 1. 输入验证与清洗

### 1.1 使用Pydantic验证

```python
from pydantic import BaseModel, Field, field_validator, EmailStr
from typing import Optional
import re


class UserRegistration(BaseModel):
    """用户注册请求验证。"""

    username: str = Field(
        ...,
        min_length=3,
        max_length=20,
        pattern=r"^[a-zA-Z0-9_]+$",  # 只允许字母数字下划线
    )
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    phone: Optional[str] = Field(None, pattern=r"^1[3-9]\d{9}$")

    @field_validator("password")
    @classmethod
    def validate_password_strength(cls, v):
        """验证密码强度。"""
        if not re.search(r"[A-Z]", v):
            raise ValueError("密码必须包含至少一个大写字母")
        if not re.search(r"[a-z]", v):
            raise ValueError("密码必须包含至少一个小写字母")
        if not re.search(r"\d", v):
            raise ValueError("密码必须包含至少一个数字")
        return v


class SearchQuery(BaseModel):
    """搜索查询验证。"""

    keyword: str = Field(..., max_length=100)
    page: int = Field(1, ge=1, le=1000)
    size: int = Field(20, ge=1, le=100)

    @field_validator("keyword")
    @classmethod
    def sanitize_keyword(cls, v):
        """清洗关键词，移除控制字符。"""
        # 移除控制字符和零宽字符
        import unicodedata
        v = "".join(c for c in v if unicodedata.category(c)[0] != "C")
        # 注意：SQL注入防护应依赖ORM参数化查询，而非手动过滤关键词
        return v.strip()
```

### 1.2 手动清洗

```python
import html
import bleach
from markupsafe import escape


def sanitize_html(content: str, allowed_tags: list = None) -> str:
    """清洗HTML内容。"""
    if allowed_tags is None:
        allowed_tags = ["p", "br", "strong", "em", "u"]

    return bleach.clean(
        content,
        tags=allowed_tags,
        strip=True,  # 移除不允许的标签而非转义
    )


def sanitize_input(text: str) -> str:
    """通用输入清洗。"""
    if not text:
        return ""

    # HTML实体编码
    text = html.escape(text)

    # 移除控制字符
    text = "".join(char for char in text if ord(char) >= 32)

    return text.strip()


# SQL参数化（永远不要用字符串拼接SQL）
def unsafe_query(user_input):
    """不安全的查询 - 禁止使用。"""
    query = f"SELECT * FROM users WHERE name = '{user_input}'"  # NEVER DO THIS


def safe_query(session, user_input):
    """安全的参数化查询。"""
    from sqlalchemy import text
    query = text("SELECT * FROM users WHERE name = :name")
    result = session.execute(query, {"name": user_input})
```

## 2. 密码安全

```python
from passlib.context import CryptContext
import secrets
import hashlib
import hmac

# 密码哈希上下文
pwd_context = CryptContext(
    schemes=["bcrypt"],
    deprecated="auto",
    bcrypt__rounds=12,  # 工作因子
)


def hash_password(password: str) -> str:
    """哈希密码。"""
    return pwd_context.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """验证密码。"""
    return pwd_context.verify(plain_password, hashed_password)


def generate_secure_token(length: int = 32) -> str:
    """生成安全随机令牌。"""
    return secrets.token_urlsafe(length)


def generate_api_key() -> str:
    """生成API密钥。"""
    return f"ak_{secrets.token_hex(32)}"


# 防时序攻击的比较
def secure_compare(val1: str, val2: str) -> bool:
    """常量时间字符串比较，防时序攻击。"""
    return hmac.compare_digest(val1.encode(), val2.encode())
```

## 3. JWT认证

```python
from datetime import datetime, timedelta, timezone
from typing import Optional

import jwt
from passlib.context import CryptContext
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

from app.core.config import settings

security = HTTPBearer()


class AuthService:
    """认证服务。"""

    def __init__(self):
        self.secret_key = settings.JWT_SECRET_KEY
        self.algorithm = "HS256"
        self.access_token_expire = timedelta(minutes=30)
        self.refresh_token_expire = timedelta(days=7)

    def create_access_token(
        self,
        user_id: int,
        extra_claims: dict = None,
    ) -> str:
        """创建访问令牌。"""
        now = datetime.now(timezone.utc)
        expires = now + self.access_token_expire

        payload = {
            "sub": str(user_id),
            "iat": now,
            "exp": expires,
            "type": "access",
            "jti": secrets.token_hex(16),  # JWT唯一标识
        }

        if extra_claims:
            payload.update(extra_claims)

        return jwt.encode(payload, self.secret_key, algorithm=self.algorithm)

    def create_refresh_token(self, user_id: int) -> str:
        """创建刷新令牌。"""
        now = datetime.now(timezone.utc)
        expires = now + self.refresh_token_expire

        payload = {
            "sub": str(user_id),
            "iat": now,
            "exp": expires,
            "type": "refresh",
            "jti": secrets.token_hex(16),
        }

        return jwt.encode(payload, self.secret_key, algorithm=self.algorithm)

    def decode_token(self, token: str) -> Optional[dict]:
        """解码并验证令牌。"""
        try:
            payload = jwt.decode(
                token,
                self.secret_key,
                algorithms=[self.algorithm],
            )
            return payload
        except jwt.PyJWTError:
            return None

    async def get_current_user(
        self,
        credentials: HTTPAuthorizationCredentials = Depends(security),
    ) -> dict:
        """获取当前用户（FastAPI依赖）。"""
        token = credentials.credentials
        payload = self.decode_token(token)

        if not payload:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="无效的认证凭证",
            )

        if payload.get("type") != "access":
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="令牌类型不正确",
            )

        user_id = int(payload.get("sub"))
        # 从缓存或数据库获取用户信息
        user = await self.get_user_by_id(user_id)

        if not user or not user.is_active:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="用户不存在或已禁用",
            )

        return user


auth_service = AuthService()
get_current_user = auth_service.get_current_user
```

## 4. 权限控制

```python
from enum import Enum
from functools import wraps
from typing import List

from fastapi import HTTPException, status


class Permission(str, Enum):
    """权限枚举。"""
    USER_READ = "user:read"
    USER_WRITE = "user:write"
    USER_DELETE = "user:delete"
    ORDER_READ = "order:read"
    ORDER_WRITE = "order:write"
    ADMIN = "admin:*"


class Role(str, Enum):
    """角色枚举。"""
    USER = "user"
    MANAGER = "manager"
    ADMIN = "admin"


# 角色权限映射
ROLE_PERMISSIONS = {
    Role.USER: [Permission.USER_READ, Permission.ORDER_READ],
    Role.MANAGER: [
        Permission.USER_READ,
        Permission.USER_WRITE,
        Permission.ORDER_READ,
        Permission.ORDER_WRITE,
    ],
    Role.ADMIN: list(Permission),  # 所有权限
}


def check_permission(user: dict, required: Permission) -> bool:
    """检查用户是否有指定权限。"""
    user_role = user.get("role", Role.USER)
    permissions = ROLE_PERMISSIONS.get(user_role, [])
    return required in permissions or Permission.ADMIN in permissions


def require_permission(permission: Permission):
    """权限检查装饰器/依赖。"""
    def dependency(current_user: dict = Depends(get_current_user)):
        if not check_permission(current_user, permission):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="权限不足",
            )
        return current_user
    return dependency


# 对象级权限检查
def check_object_permission(user: dict, obj: Any, action: str) -> bool:
    """检查用户对特定对象的权限。"""
    # 管理员有所有权限
    if user.get("role") == Role.ADMIN:
        return True

    # 用户对自己的资源有读写权限
    if hasattr(obj, "user_id") and obj.user_id == user.get("id"):
        return action in ["read", "write", "update", "delete"]

    return False
```

## 5. 安全防护中间件

```python
from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware
import time
from collections import defaultdict


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """安全响应头中间件。"""

    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)

        # 防止MIME类型嗅探
        response.headers["X-Content-Type-Options"] = "nosniff"

        # XSS保护
        response.headers["X-XSS-Protection"] = "1; mode=block"

        # 点击劫持保护
        response.headers["X-Frame-Options"] = "DENY"

        # HSTS (HTTPS强制)
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"

        # CSP内容安全策略
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self'; "
            "style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: https:; "
            "font-src 'self'; "
            "connect-src 'self';"
        )

        # Referrer策略
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"

        return response


class RateLimitMiddleware(BaseHTTPMiddleware):
    """
    限流中间件（单进程内存版）。

    注意：此实现仅适用于单进程部署。生产环境多实例部署
    应使用 Redis 等分布式存储实现限流（如 slowapi 库）。
    """

    def __init__(self, app, max_requests: int = 100, window: int = 60):
        super().__init__(app)
        self.max_requests = max_requests
        self.window = window
        self.requests = defaultdict(list)

    async def dispatch(self, request: Request, call_next):
        client_ip = request.client.host
        now = time.time()

        # 清理过期请求记录
        self.requests[client_ip] = [
            t for t in self.requests[client_ip]
            if now - t < self.window
        ]

        # 检查限流
        if len(self.requests[client_ip]) >= self.max_requests:
            from fastapi.responses import JSONResponse
            return JSONResponse(
                status_code=429,
                content={"detail": "请求过于频繁，请稍后重试"},
            )

        self.requests[client_ip].append(now)
        return await call_next(request)


class IPWhitelistMiddleware(BaseHTTPMiddleware):
    """IP白名单中间件。"""

    def __init__(self, app, whitelist: list = None):
        super().__init__(app)
        self.whitelist = set(whitelist or [])

    async def dispatch(self, request: Request, call_next):
        client_ip = request.client.host

        if self.whitelist and client_ip not in self.whitelist:
            from fastapi.responses import JSONResponse
            return JSONResponse(
                status_code=403,
                content={"detail": "IP不在白名单中"},
            )

        return await call_next(request)
```

## 6. 敏感数据处理

```python
import re
from typing import Any


def mask_sensitive_data(data: Any, mask_fields: list = None) -> Any:
    """脱敏敏感数据。"""
    if mask_fields is None:
        mask_fields = ["password", "token", "secret", "credit_card", "phone", "email"]

    if isinstance(data, dict):
        result = {}
        for key, value in data.items():
            if any(field in key.lower() for field in mask_fields):
                result[key] = "***"
            else:
                result[key] = mask_sensitive_data(value, mask_fields)
        return result

    if isinstance(data, list):
        return [mask_sensitive_data(item, mask_fields) for item in data]

    if isinstance(data, str):
        # 手机号脱敏
        if re.match(r"^1\d{10}$", data):
            return data[:3] + "****" + data[7:]
        # 邮箱脱敏
        if "@" in data:
            name, domain = data.split("@")
            return name[:2] + "***@" + domain
        # 身份证号脱敏
        if re.match(r"^\d{17}[\dXx]$", data):
            return data[:4] + "**********" + data[14:]

    return data


def encrypt_sensitive_field(value: str, key: bytes) -> str:
    """加密敏感字段。"""
    from cryptography.fernet import Fernet
    f = Fernet(key)
    return f.encrypt(value.encode()).decode()


def decrypt_sensitive_field(encrypted: str, key: bytes) -> str:
    """解密敏感字段。"""
    from cryptography.fernet import Fernet
    f = Fernet(key)
    return f.decrypt(encrypted.encode()).decode()
```

## 7. 文件上传安全

```python
import magic
from pathlib import Path
from typing import BinaryIO


ALLOWED_EXTENSIONS = {"jpg", "jpeg", "png", "gif", "pdf"}
MAX_FILE_SIZE = 10 * 1024 * 1024  # 10MB

# MIME类型白名单
ALLOWED_MIME_TYPES = {
    "image/jpeg",
    "image/png",
    "image/gif",
    "application/pdf",
}


def validate_file_upload(file: BinaryIO, filename: str) -> None:
    """验证文件上传。"""
    # 检查扩展名
    ext = Path(filename).suffix.lower().lstrip(".")
    if ext not in ALLOWED_EXTENSIONS:
        raise ValueError(f"不支持的文件类型: {ext}")

    # 检查文件大小
    file.seek(0, 2)  # 移到文件末尾
    size = file.tell()
    file.seek(0)  # 回到开头

    if size > MAX_FILE_SIZE:
        raise ValueError(f"文件过大，最大允许{MAX_FILE_SIZE/1024/1024}MB")

    # 检查实际MIME类型（防伪造）
    mime = magic.from_buffer(file.read(2048), mime=True)
    file.seek(0)

    if mime not in ALLOWED_MIME_TYPES:
        raise ValueError(f"文件类型不合法: {mime}")

    # 验证扩展名与MIME类型匹配
    mime_to_ext = {
        "image/jpeg": ["jpg", "jpeg"],
        "image/png": ["png"],
        "image/gif": ["gif"],
        "application/pdf": ["pdf"],
    }

    if ext not in mime_to_ext.get(mime, []):
        raise ValueError("文件扩展名与实际类型不匹配")


def generate_safe_filename(original: str) -> str:
    """生成安全的文件名。"""
    import uuid
    ext = Path(original).suffix.lower()
    return f"{uuid.uuid4().hex}{ext}"


def save_upload_file(file: BinaryIO, destination: Path) -> None:
    """安全保存上传文件。"""
    # 确保目标目录存在且安全
    destination = destination.resolve()
    upload_dir = Path("/app/uploads").resolve()

    if not str(destination).startswith(str(upload_dir)):
        raise ValueError("非法的文件路径")

    # 保存文件
    destination.parent.mkdir(parents=True, exist_ok=True)
    with open(destination, "wb") as f:
        for chunk in iter(lambda: file.read(8192), b""):
            f.write(chunk)
```

## 8. 安全配置管理

```python
from pydantic_settings import BaseSettings
from functools import lru_cache


class SecuritySettings(BaseSettings):
    """安全配置。"""

    # JWT
    JWT_SECRET_KEY: str  # 从环境变量读取
    JWT_ALGORITHM: str = "HS256"
    JWT_ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    JWT_REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    # 密码策略
    PASSWORD_MIN_LENGTH: int = 8
    PASSWORD_REQUIRE_UPPERCASE: bool = True
    PASSWORD_REQUIRE_LOWERCASE: bool = True
    PASSWORD_REQUIRE_DIGIT: bool = True
    PASSWORD_REQUIRE_SPECIAL: bool = True

    # 安全头
    ENABLE_SECURITY_HEADERS: bool = True
    ENABLE_CSP: bool = True

    # 限流
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_REQUESTS: int = 100
    RATE_LIMIT_WINDOW: int = 60

    # CORS
    CORS_ALLOW_ORIGINS: list = ["https://example.com"]
    CORS_ALLOW_CREDENTIALS: bool = True

    # 加密
    ENCRYPTION_KEY: str  # 从环境变量读取

    class Config:
        env_file = ".env"
        case_sensitive = True


@lru_cache()
def get_security_settings() -> SecuritySettings:
    return SecuritySettings()


# 敏感配置项永远不要打印或记录
def safe_settings_dict() -> dict:
    """获取安全的配置字典（用于日志等）。"""
    settings = get_security_settings()
    data = settings.model_dump()

    # 脱敏敏感字段
    sensitive_keys = ["secret", "password", "key", "token"]
    for key in data:
        if any(s in key.lower() for s in sensitive_keys):
            data[key] = "***"

    return data
```
