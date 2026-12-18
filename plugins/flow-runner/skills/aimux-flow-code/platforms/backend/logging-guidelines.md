# 后端日志规范

## 1. 日志框架

### 1.1 技术选型

- 日志门面：SLF4J
- 日志实现：Logback
- 日志格式：JSON 结构化

### 1.2 日志依赖

```xml
<!-- Spring Boot 默认包含 -->
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-logging</artifactId>
</dependency>
```

## 2. 日志级别

### 2.1 级别定义

| 级别 | 用途 | 示例 |
|------|------|------|
| ERROR | 系统错误，需要立即关注 | 数据库连接失败、第三方服务异常 |
| WARN | 潜在问题，需要注意 | 重试成功、配置缺失使用默认值 |
| INFO | 关键业务信息 | 订单创建、支付完成、用户登录 |
| DEBUG | 调试信息 | 方法入参、中间结果 |
| TRACE | 详细追踪 | 很少使用 |

### 2.2 级别配置

| 环境 | 默认级别 |
|------|---------|
| 开发环境 | DEBUG |
| 测试环境 | DEBUG |
| 预发环境 | INFO |
| 生产环境 | INFO |

## 3. 日志格式

### 3.1 标准格式

```json
{
  "timestamp": "2024-01-01T10:00:00.000+08:00",
  "level": "INFO",
  "traceId": "abc123",
  "spanId": "def456",
  "service": "order-service",
  "thread": "http-nio-8080-exec-1",
  "logger": "c.c.o.s.i.OrderServiceImpl",
  "message": "订单创建成功",
  "context": {
    "orderId": "O20240101001",
    "storeId": "S001",
    "amount": 99.00
  }
}
```

### 3.2 Logback 配置

```xml
<configuration>
    <property name="LOG_PATTERN"
              value='{"timestamp":"%d{yyyy-MM-dd HH:mm:ss.SSS}","level":"%level","traceId":"%X{traceId}","service":"${spring.application.name}","thread":"%thread","logger":"%logger{36}","message":"%msg"}%n'/>

    <appender name="CONSOLE" class="ch.qos.logback.core.ConsoleAppender">
        <encoder>
            <pattern>${LOG_PATTERN}</pattern>
        </encoder>
    </appender>

    <appender name="FILE" class="ch.qos.logback.core.rolling.RollingFileAppender">
        <file>logs/${spring.application.name}.log</file>
        <rollingPolicy class="ch.qos.logback.core.rolling.TimeBasedRollingPolicy">
            <fileNamePattern>logs/${spring.application.name}.%d{yyyy-MM-dd}.log</fileNamePattern>
            <maxHistory>30</maxHistory>
        </rollingPolicy>
        <encoder>
            <pattern>${LOG_PATTERN}</pattern>
        </encoder>
    </appender>

    <root level="INFO">
        <appender-ref ref="CONSOLE"/>
        <appender-ref ref="FILE"/>
    </root>
</configuration>
```

## 4. 日志使用

### 4.1 基础用法

```java
@Slf4j
@Service
public class OrderServiceImpl implements OrderService {

    public OrderVO createOrder(CreateOrderRequest request) {
        log.info("开始创建订单, storeId={}, itemCount={}",
            request.getStoreId(), request.getItems().size());

        try {
            Order order = doCreate(request);
            log.info("订单创建成功, orderId={}, amount={}",
                order.getOrderNo(), order.getTotalAmount());
            return convert(order);
        } catch (Exception e) {
            log.error("订单创建失败, request={}", request, e);
            throw e;
        }
    }
}
```

### 4.2 日志原则

| 原则 | 说明 |
|------|------|
| 使用占位符 | `log.info("id={}", id)` 而非字符串拼接 |
| 包含上下文 | 记录关键业务字段 |
| 避免敏感信息 | 不记录密码、完整手机号 |
| 适度记录 | 避免过多日志影响性能 |

### 4.3 必须记录的场景

| 场景 | 级别 | 内容 |
|------|------|------|
| 用户登录 | INFO | 用户ID、登录方式 |
| 订单创建 | INFO | 订单号、金额、门店 |
| 支付完成 | INFO | 订单号、支付方式、金额 |
| 接口调用 | DEBUG | 入参、出参、耗时 |
| 异常发生 | ERROR | 异常信息、堆栈、上下文 |
| 外部调用 | INFO | 目标服务、耗时、结果 |

## 5. 链路追踪

### 5.1 TraceId 传递

```java
// 过滤器自动添加 TraceId
@Component
public class TraceIdFilter implements Filter {

    @Override
    public void doFilter(ServletRequest request, ServletResponse response,
            FilterChain chain) throws IOException, ServletException {
        String traceId = ((HttpServletRequest) request).getHeader("X-Trace-Id");
        if (StringUtils.isEmpty(traceId)) {
            traceId = UUID.randomUUID().toString().replace("-", "");
        }
        MDC.put("traceId", traceId);
        try {
            chain.doFilter(request, response);
        } finally {
            MDC.clear();
        }
    }
}
```

### 5.2 Feign 调用传递

```java
@Component
public class FeignTraceInterceptor implements RequestInterceptor {

    @Override
    public void apply(RequestTemplate template) {
        String traceId = MDC.get("traceId");
        if (StringUtils.isNotEmpty(traceId)) {
            template.header("X-Trace-Id", traceId);
        }
    }
}
```

## 6. 日志采集

### 6.1 采集架构

```
应用日志 -> Filebeat -> Kafka -> Logstash -> Elasticsearch -> Kibana
```

### 6.2 查询示例

```
# 查询某个订单的所有日志
traceId: "abc123" AND orderId: "O20240101001"

# 查询错误日志
level: "ERROR" AND service: "order-service"

# 查询慢请求
duration: >1000
```

## 7. 禁止事项

| 禁止 | 原因 |
|------|------|
| System.out.println | 无法统一管理 |
| e.printStackTrace() | 输出到标准错误，不规范 |
| 循环内打印日志 | 性能问题 |
| 记录敏感信息 | 安全问题 |
| 生产使用 DEBUG | 日志量过大 |
