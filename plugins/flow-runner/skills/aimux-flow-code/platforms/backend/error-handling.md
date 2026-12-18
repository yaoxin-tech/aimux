# 后端错误处理规范

## 1. 异常体系设计

### 1.1 异常类层次

```
Exception
└── RuntimeException
    └── BaseException（业务异常基类）
        ├── BusinessException（业务异常）
        ├── ValidationException（校验异常）
        ├── AuthenticationException（认证异常）
        ├── AuthorizationException（授权异常）
        └── RemoteCallException（远程调用异常）
```

### 1.2 基础异常类

```java
@Getter
public class BaseException extends RuntimeException {

    private final Integer code;
    private final String message;

    public BaseException(Integer code, String message) {
        super(message);
        this.code = code;
        this.message = message;
    }

    public BaseException(ErrorCode errorCode) {
        super(errorCode.getMessage());
        this.code = errorCode.getCode();
        this.message = errorCode.getMessage();
    }
}

@Getter
public class BusinessException extends BaseException {

    public BusinessException(String message) {
        super(400000, message);
    }

    public BusinessException(ErrorCode errorCode) {
        super(errorCode);
    }
}
```

### 1.3 错误码枚举

```java
@Getter
@AllArgsConstructor
public enum ErrorCode {

    // 通用错误 100xxx
    SUCCESS(200, "成功"),
    PARAM_ERROR(100001, "参数错误"),
    SYSTEM_ERROR(100002, "系统繁忙，请稍后重试"),

    // 用户模块 200xxx
    USER_NOT_FOUND(200001, "用户不存在"),
    PASSWORD_ERROR(200002, "密码错误"),

    // 订单模块 400xxx
    ORDER_NOT_FOUND(400001, "订单不存在"),
    ORDER_STATUS_ERROR(400002, "订单状态异常"),
    ORDER_ALREADY_PAID(400003, "订单已支付"),
    ORDER_TIMEOUT(400004, "订单已超时"),

    // 库存模块 600xxx
    INVENTORY_NOT_ENOUGH(600001, "库存不足"),
    DISH_OFF_SHELF(600002, "菜品已下架"),
    ;

    private final Integer code;
    private final String message;
}
```

## 2. 全局异常处理

### 2.1 异常处理器

```java
@RestControllerAdvice
@Slf4j
public class GlobalExceptionHandler {

    // 业务异常
    @ExceptionHandler(BusinessException.class)
    public Result<Void> handleBusinessException(BusinessException e) {
        log.warn("业务异常: {}", e.getMessage());
        return Result.fail(e.getCode(), e.getMessage());
    }

    // 参数校验异常
    @ExceptionHandler(MethodArgumentNotValidException.class)
    public Result<Void> handleValidationException(MethodArgumentNotValidException e) {
        String message = e.getBindingResult().getFieldErrors().stream()
            .map(FieldError::getDefaultMessage)
            .collect(Collectors.joining(", "));
        log.warn("参数校验失败: {}", message);
        return Result.fail(ErrorCode.PARAM_ERROR.getCode(), message);
    }

    // 认证异常
    @ExceptionHandler(AuthenticationException.class)
    @ResponseStatus(HttpStatus.UNAUTHORIZED)
    public Result<Void> handleAuthException(AuthenticationException e) {
        return Result.fail(401, "未登录或登录已过期");
    }

    // 权限异常
    @ExceptionHandler(AccessDeniedException.class)
    @ResponseStatus(HttpStatus.FORBIDDEN)
    public Result<Void> handleAccessDeniedException(AccessDeniedException e) {
        return Result.fail(403, "无权限访问");
    }

    // 远程调用异常
    @ExceptionHandler(FeignException.class)
    public Result<Void> handleFeignException(FeignException e) {
        log.error("远程调用异常: {}", e.getMessage());
        return Result.fail(ErrorCode.SYSTEM_ERROR);
    }

    // 兜底异常
    @ExceptionHandler(Exception.class)
    public Result<Void> handleException(Exception e) {
        log.error("系统异常", e);
        return Result.fail(ErrorCode.SYSTEM_ERROR);
    }
}
```

## 3. 异常使用规范

### 3.1 抛出异常

```java
@Service
public class OrderServiceImpl implements OrderService {

    public OrderVO getOrderDetail(Long orderId) {
        Order order = orderMapper.selectById(orderId);

        // 使用错误码抛异常
        if (order == null) {
            throw new BusinessException(ErrorCode.ORDER_NOT_FOUND);
        }

        // 使用自定义消息
        if (order.getStatus() == OrderStatus.CANCELED) {
            throw new BusinessException("订单已取消，无法查看详情");
        }

        return OrderConvert.INSTANCE.toVO(order);
    }
}
```

### 3.2 异常原则

| 原则 | 说明 |
|------|------|
| 尽早失败 | 参数校验在入口处完成 |
| 精确异常 | 使用最具体的异常类型 |
| 有意义的消息 | 错误消息清晰、可操作 |
| 不吞异常 | 记录日志或向上抛出 |
| 资源清理 | 使用 try-with-resources |

### 3.3 禁止做法

```java
// 禁止：空的catch块
try {
    doSomething();
} catch (Exception e) {
    // 什么都不做
}

// 禁止：捕获后打印再抛出
try {
    doSomething();
} catch (Exception e) {
    e.printStackTrace();
    throw e;
}

// 禁止：使用异常控制流程
try {
    user = userMapper.selectById(id);
} catch (Exception e) {
    user = new User();  // 用异常表示未找到
}
```

## 4. 断言工具

### 4.1 业务断言

```java
public class Assert {

    public static void notNull(Object obj, ErrorCode errorCode) {
        if (obj == null) {
            throw new BusinessException(errorCode);
        }
    }

    public static void notEmpty(Collection<?> collection, ErrorCode errorCode) {
        if (collection == null || collection.isEmpty()) {
            throw new BusinessException(errorCode);
        }
    }

    public static void isTrue(boolean expression, ErrorCode errorCode) {
        if (!expression) {
            throw new BusinessException(errorCode);
        }
    }
}

// 使用
public OrderVO getOrderDetail(Long orderId) {
    Order order = orderMapper.selectById(orderId);
    Assert.notNull(order, ErrorCode.ORDER_NOT_FOUND);
    return OrderConvert.INSTANCE.toVO(order);
}
```

## 5. 错误响应示例

### 5.1 参数校验错误

```json
{
  "code": 100001,
  "message": "门店ID不能为空, 订单项不能为空",
  "data": null,
  "timestamp": 1704067200000
}
```

### 5.2 业务错误

```json
{
  "code": 600001,
  "message": "库存不足",
  "data": null,
  "timestamp": 1704067200000
}
```

### 5.3 系统错误

```json
{
  "code": 100002,
  "message": "系统繁忙，请稍后重试",
  "data": null,
  "timestamp": 1704067200000
}
```
