# 后端安全规范

## 1. 认证授权

### 1.1 认证方式

| 方式 | 适用场景 |
|------|---------|
| JWT Token | Web端、移动端 |
| Session | 内部管理系统 |
| API Key | 第三方对接 |

### 1.2 JWT 规范

```java
// Token 结构
{
  "header": {
    "alg": "HS256",
    "typ": "JWT"
  },
  "payload": {
    "userId": 10001,
    "username": "zhangsan",
    "storeId": "S001",
    "roles": ["CASHIER"],
    "exp": 1704067200,
    "iat": 1704060000
  }
}
```

**Token 安全要求**
| 要求 | 说明 |
|------|------|
| 有效期 | Access Token 2小时 |
| 刷新 | Refresh Token 7天 |
| 存储 | 客户端安全存储 |
| 传输 | HTTPS + Authorization Header |

### 1.3 权限模型 (RBAC)

```
用户 -> 角色 -> 权限 -> 资源
```

| 层级 | 示例 |
|------|------|
| 用户 | 张三、李四 |
| 角色 | 店长、收银员、服务员 |
| 权限 | order:create, order:view |
| 资源 | /api/v1/orders |

## 2. 输入校验

### 2.1 校验原则

| 原则 | 说明 |
|------|------|
| 白名单优先 | 只允许合法输入 |
| 服务端校验 | 不信任客户端校验 |
| 类型校验 | 严格类型检查 |
| 长度限制 | 限制输入长度 |
| 格式校验 | 正则匹配格式 |

### 2.2 常见校验

```java
@Data
public class CreateUserRequest {

    @NotBlank
    @Size(min = 2, max = 20)
    @Pattern(regexp = "^[\\u4e00-\\u9fa5a-zA-Z]+$", message = "姓名只能包含中文和字母")
    private String name;

    @NotBlank
    @Pattern(regexp = "^1[3-9]\\d{9}$", message = "手机号格式不正确")
    private String phone;

    @Email(message = "邮箱格式不正确")
    private String email;

    @NotBlank
    @Size(min = 8, max = 20)
    @Pattern(regexp = "^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d).+$",
             message = "密码必须包含大小写字母和数字")
    private String password;
}
```

## 3. SQL 注入防护

### 3.1 防护措施

| 措施 | 说明 |
|------|------|
| 参数化查询 | MyBatis 使用 #{} |
| 禁止拼接 | 不使用 ${} 拼接用户输入 |
| 白名单 | 动态排序字段使用枚举 |
| 最小权限 | 数据库账号最小权限 |

### 3.2 代码示例

```java
// 正确：参数化查询
@Select("SELECT * FROM ord_order WHERE order_no = #{orderNo}")
Order selectByOrderNo(@Param("orderNo") String orderNo);

// 错误：字符串拼接（SQL注入风险）
@Select("SELECT * FROM ord_order WHERE order_no = '${orderNo}'")
Order selectByOrderNo(@Param("orderNo") String orderNo);

// 动态排序字段处理
public enum OrderSortField {
    CREATE_TIME("create_time"),
    AMOUNT("total_amount");

    private final String column;
}

// 使用枚举而非直接使用用户输入
String sortColumn = OrderSortField.valueOf(sortField).getColumn();
```

## 4. XSS 防护

### 4.1 防护措施

| 措施 | 实现 |
|------|------|
| 输入过滤 | 过滤特殊字符 |
| 输出转义 | HTML 实体编码 |
| CSP 头 | Content-Security-Policy |
| HttpOnly | Cookie 设置 HttpOnly |

### 4.2 过滤器实现

```java
@Component
public class XssFilter implements Filter {

    @Override
    public void doFilter(ServletRequest request, ServletResponse response,
            FilterChain chain) throws IOException, ServletException {
        chain.doFilter(new XssHttpServletRequestWrapper(
            (HttpServletRequest) request), response);
    }
}

public class XssHttpServletRequestWrapper extends HttpServletRequestWrapper {

    @Override
    public String getParameter(String name) {
        String value = super.getParameter(name);
        return value != null ? HtmlUtils.htmlEscape(value) : null;
    }
}
```

## 5. 敏感数据处理

### 5.1 数据分类

| 级别 | 数据类型 | 处理方式 |
|------|---------|---------|
| L1-极敏感 | 密码、支付密码 | 加密存储，不可逆 |
| L2-敏感 | 身份证、银行卡 | 加密存储，可逆 |
| L3-一般 | 手机号、地址 | 脱敏展示 |

### 5.2 加密存储

```java
// 密码：BCrypt 不可逆加密
String encodedPassword = passwordEncoder.encode(rawPassword);

// 敏感数据：AES 可逆加密
@Service
public class CryptoService {

    public String encrypt(String plainText) {
        // AES-256-GCM 加密
    }

    public String decrypt(String cipherText) {
        // AES-256-GCM 解密
    }
}
```

### 5.3 数据脱敏

```java
public class DesensitizeUtils {

    // 手机号：138****8000
    public static String phone(String phone) {
        if (phone == null || phone.length() != 11) return phone;
        return phone.substring(0, 3) + "****" + phone.substring(7);
    }

    // 身份证：110***********1234
    public static String idCard(String idCard) {
        if (idCard == null || idCard.length() < 15) return idCard;
        return idCard.substring(0, 3) + "***********" + idCard.substring(idCard.length() - 4);
    }

    // 银行卡：6222 **** **** 1234
    public static String bankCard(String bankCard) {
        if (bankCard == null || bankCard.length() < 8) return bankCard;
        return bankCard.substring(0, 4) + " **** **** " + bankCard.substring(bankCard.length() - 4);
    }
}
```

## 6. 接口安全

### 6.1 防重放攻击

```java
// 请求签名验证
public boolean verifySign(HttpServletRequest request) {
    String timestamp = request.getHeader("X-Timestamp");
    String nonce = request.getHeader("X-Nonce");
    String sign = request.getHeader("X-Sign");

    // 1. 验证时间戳（5分钟有效）
    if (System.currentTimeMillis() - Long.parseLong(timestamp) > 300000) {
        return false;
    }

    // 2. 验证nonce唯一性（Redis存储）
    if (redisTemplate.hasKey("nonce:" + nonce)) {
        return false;
    }
    redisTemplate.opsForValue().set("nonce:" + nonce, "1", 5, TimeUnit.MINUTES);

    // 3. 验证签名
    String expectedSign = generateSign(request, timestamp, nonce);
    return expectedSign.equals(sign);
}
```

### 6.2 限流配置

```java
// Sentinel 限流规则
@SentinelResource(value = "createOrder",
    blockHandler = "createOrderBlockHandler")
public OrderVO createOrder(CreateOrderRequest request) {
    // 业务逻辑
}

public OrderVO createOrderBlockHandler(CreateOrderRequest request, BlockException e) {
    throw new BusinessException("系统繁忙，请稍后重试");
}
```

## 7. 安全检查清单

- [ ] 所有接口需要认证（除登录、注册等）
- [ ] 敏感操作需要权限校验
- [ ] 用户输入全部校验
- [ ] SQL 使用参数化查询
- [ ] 敏感数据加密存储
- [ ] 日志不记录敏感信息
- [ ] HTTPS 传输
- [ ] 密码强度校验
- [ ] 登录失败次数限制
- [ ] 会话超时设置
