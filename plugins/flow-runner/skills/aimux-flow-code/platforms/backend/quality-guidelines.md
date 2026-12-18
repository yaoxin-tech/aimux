# 后端代码质量规范

## 1. 代码风格

### 1.1 基础规范

| 规范 | 说明 |
|------|------|
| 缩进 | 4个空格 |
| 行宽 | 不超过120字符 |
| 编码 | UTF-8 |
| 换行 | Unix风格 (LF) |

### 1.2 命名规范

| 类型 | 规则 | 示例 |
|------|------|------|
| 类名 | 大驼峰 | OrderService |
| 方法名 | 小驼峰 | createOrder |
| 变量名 | 小驼峰 | orderList |
| 常量名 | 全大写下划线 | MAX_RETRY_COUNT |
| 包名 | 全小写 | com.catering.order |

### 1.3 注释规范

```java
/**
 * 订单服务
 *
 * @author zhangsan
 * @since 1.0.0
 */
public interface OrderService {

    /**
     * 创建订单
     *
     * @param request 创建订单请求
     * @return 订单视图对象
     * @throws BusinessException 库存不足时抛出
     */
    OrderVO createOrder(CreateOrderRequest request);
}
```

**注释原则**
- 类、公共方法必须有 Javadoc
- 复杂逻辑添加行内注释
- 避免无意义注释
- TODO/FIXME 标注待处理事项

## 2. 代码规范

### 2.1 方法设计

| 原则 | 说明 |
|------|------|
| 单一职责 | 一个方法只做一件事 |
| 行数限制 | 方法不超过 80 行 |
| 参数限制 | 参数不超过 5 个 |
| 嵌套限制 | 嵌套不超过 3 层 |

### 2.2 代码整洁

```java
// 正确：早返回，减少嵌套
public OrderVO getOrder(Long orderId) {
    Order order = orderMapper.selectById(orderId);
    if (order == null) {
        throw new BusinessException(ErrorCode.ORDER_NOT_FOUND);
    }
    if (order.getIsDeleted()) {
        throw new BusinessException(ErrorCode.ORDER_DELETED);
    }
    return convert(order);
}

// 错误：层层嵌套
public OrderVO getOrder(Long orderId) {
    Order order = orderMapper.selectById(orderId);
    if (order != null) {
        if (!order.getIsDeleted()) {
            return convert(order);
        } else {
            throw new BusinessException(ErrorCode.ORDER_DELETED);
        }
    } else {
        throw new BusinessException(ErrorCode.ORDER_NOT_FOUND);
    }
}
```

### 2.3 集合操作

```java
// 使用 Stream API
List<Long> dishIds = items.stream()
    .map(OrderItem::getDishId)
    .distinct()
    .collect(Collectors.toList());

// 判空检查
if (CollectionUtils.isEmpty(orders)) {
    return Collections.emptyList();
}

// 避免 NPE
Optional.ofNullable(order.getRemark()).orElse("");
```

## 3. 静态检查

### 3.1 工具配置

| 工具 | 用途 |
|------|------|
| Checkstyle | 代码风格检查 |
| SpotBugs | Bug 模式检测 |
| PMD | 代码问题检测 |
| SonarQube | 综合质量分析 |

### 3.2 必须修复的问题

| 级别 | 类型 | 示例 |
|------|------|------|
| Blocker | 安全漏洞 | SQL注入、XSS |
| Critical | 严重Bug | NPE、资源泄露 |
| Major | 代码异味 | 重复代码、圈复杂度高 |

## 4. 单元测试

### 4.1 测试规范

```java
@ExtendWith(MockitoExtension.class)
class OrderServiceTest {

    @Mock
    private OrderMapper orderMapper;

    @InjectMocks
    private OrderServiceImpl orderService;

    @Test
    @DisplayName("创建订单-正常流程")
    void createOrder_success() {
        // given
        CreateOrderRequest request = buildRequest();
        when(orderMapper.insert(any())).thenReturn(1);

        // when
        OrderVO result = orderService.createOrder(request);

        // then
        assertNotNull(result);
        assertEquals(OrderStatus.CREATED, result.getStatus());
        verify(orderMapper).insert(any());
    }

    @Test
    @DisplayName("创建订单-库存不足")
    void createOrder_inventoryNotEnough() {
        // given
        CreateOrderRequest request = buildRequest();
        when(inventoryService.check(any())).thenReturn(false);

        // when & then
        assertThrows(BusinessException.class,
            () -> orderService.createOrder(request));
    }
}
```

### 4.2 测试原则

| 原则 | 说明 |
|------|------|
| 覆盖率 | 核心业务 > 80% |
| 独立性 | 测试用例相互独立 |
| 可重复 | 任何时候运行结果一致 |
| 快速 | 单测执行快速 |

### 4.3 测试命名

```
方法名_测试场景_预期结果
createOrder_success
createOrder_whenInventoryNotEnough_throwException
```

## 5. 代码审查

### 5.1 审查清单

**功能正确性**
- [ ] 业务逻辑是否正确
- [ ] 边界条件是否处理
- [ ] 异常情况是否处理

**代码质量**
- [ ] 命名是否清晰
- [ ] 逻辑是否简洁
- [ ] 是否有重复代码

**性能**
- [ ] 是否有N+1查询
- [ ] 是否有大对象
- [ ] 是否有死循环风险

**安全**
- [ ] 是否有注入风险
- [ ] 敏感数据是否脱敏
- [ ] 权限控制是否到位

### 5.2 审查流程

```
提交代码 -> 自动检查 -> 人工审查 -> 修改 -> 再次审查 -> 合并
```
