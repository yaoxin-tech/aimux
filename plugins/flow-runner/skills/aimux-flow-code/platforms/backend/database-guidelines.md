# 后端数据库与 ORM 规范

## 1. MyBatis-Plus 使用规范

### 1.1 实体类定义

```java
@Data
@TableName("ord_order")
public class Order {

    @TableId(type = IdType.ASSIGN_ID)  // 雪花算法ID
    private Long id;

    private String orderNo;

    private Long storeId;

    @TableField(fill = FieldFill.INSERT)
    private LocalDateTime createTime;

    @TableField(fill = FieldFill.INSERT_UPDATE)
    private LocalDateTime updateTime;

    @TableLogic  // 逻辑删除
    private Integer isDeleted;

    @Version  // 乐观锁
    private Integer version;
}
```

### 1.2 Mapper 接口

```java
@Mapper
public interface OrderMapper extends BaseMapper<Order> {

    // 复杂查询使用XML定义
    List<OrderVO> selectOrderList(@Param("query") OrderQuery query);

    // 简单查询可使用注解
    @Select("SELECT * FROM ord_order WHERE store_id = #{storeId} AND status = #{status}")
    List<Order> selectByStoreAndStatus(@Param("storeId") Long storeId,
                                        @Param("status") Integer status);
}
```

### 1.3 Service 层使用

```java
@Service
public class OrderServiceImpl extends ServiceImpl<OrderMapper, Order>
    implements OrderService {

    // 使用 LambdaQueryWrapper
    public List<Order> listByStore(Long storeId) {
        return lambdaQuery()
            .eq(Order::getStoreId, storeId)
            .eq(Order::getIsDeleted, 0)
            .orderByDesc(Order::getCreateTime)
            .list();
    }

    // 使用 LambdaUpdateWrapper
    public boolean updateStatus(Long orderId, Integer status) {
        return lambdaUpdate()
            .eq(Order::getId, orderId)
            .set(Order::getStatus, status)
            .update();
    }
}
```

## 2. 查询规范

### 2.1 禁止操作

| 禁止 | 原因 | 替代方案 |
|------|------|---------|
| SELECT * | 性能问题 | 明确指定字段 |
| 无索引全表扫描 | 慢查询 | 添加索引或优化 |
| 循环内查询 | N+1问题 | 批量查询 |
| 大事务 | 锁表 | 拆分事务 |

### 2.2 分页查询

```java
// 使用 MyBatis-Plus 分页
public IPage<OrderVO> pageOrders(OrderQuery query) {
    Page<Order> page = new Page<>(query.getPage(), query.getSize());
    return baseMapper.selectOrderPage(page, query);
}
```

### 2.3 批量操作

```java
// 批量插入
public boolean batchInsert(List<OrderItem> items) {
    return saveBatch(items, 500);  // 每批500条
}

// 批量更新
public boolean batchUpdate(List<OrderItem> items) {
    return updateBatchById(items, 500);
}
```

## 3. 事务管理

### 3.1 事务注解使用

```java
@Service
public class OrderServiceImpl {

    // 标准事务
    @Transactional(rollbackFor = Exception.class)
    public void createOrder(CreateOrderRequest request) {
        // 业务逻辑
    }

    // 只读事务（查询优化）
    @Transactional(readOnly = true)
    public OrderVO getOrderDetail(Long orderId) {
        // 查询逻辑
    }
}
```

### 3.2 事务原则

| 原则 | 说明 |
|------|------|
| 事务粒度最小化 | 只包含必要的数据库操作 |
| 避免长事务 | 不在事务中做RPC调用 |
| 明确回滚异常 | rollbackFor = Exception.class |
| 事务传播行为 | 默认 REQUIRED，按需调整 |

### 3.3 分布式事务

```java
// 使用 Seata AT 模式
@GlobalTransactional(rollbackFor = Exception.class)
public void createOrderWithInventory(CreateOrderRequest request) {
    // 1. 创建订单
    orderMapper.insert(order);

    // 2. 扣减库存（远程调用）
    inventoryFeignClient.deduct(request.getItems());
}
```

## 4. 数据安全

### 4.1 防 SQL 注入

```java
// 正确：使用参数化查询
@Select("SELECT * FROM ord_order WHERE order_no = #{orderNo}")
Order selectByOrderNo(@Param("orderNo") String orderNo);

// 错误：字符串拼接
@Select("SELECT * FROM ord_order WHERE order_no = '" + orderNo + "'")
```

### 4.2 数据权限

```java
// 数据权限拦截器
@Component
public class DataPermissionInterceptor implements InnerInterceptor {

    @Override
    public void beforeQuery(Executor executor, MappedStatement ms,
            Object parameter, RowBounds rowBounds,
            ResultHandler resultHandler, BoundSql boundSql) {
        // 自动添加门店ID条件
        String storeId = SecurityUtils.getCurrentStoreId();
        // 修改SQL添加条件
    }
}
```

## 5. 代码生成

### 5.1 代码生成器配置

使用 MyBatis-Plus Generator 生成基础代码：
- Entity 实体类
- Mapper 接口
- Mapper XML
- Service 接口
- Service 实现类
- Controller（可选）

### 5.2 生成后必做

- [ ] 检查字段类型映射
- [ ] 添加业务注释
- [ ] 补充验证注解
- [ ] 添加索引注解
