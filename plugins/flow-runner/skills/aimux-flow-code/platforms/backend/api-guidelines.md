# 后端 API 开发规范

## 1. Controller 规范

### 1.1 基础结构

```java
@RestController
@RequestMapping("/api/v1/orders")
@RequiredArgsConstructor
@Tag(name = "订单管理")
public class OrderController {

    private final OrderService orderService;

    @PostMapping
    @Operation(summary = "创建订单")
    public Result<OrderVO> createOrder(@RequestBody @Valid CreateOrderRequest request) {
        return Result.success(orderService.createOrder(request));
    }

    @GetMapping("/{id}")
    @Operation(summary = "获取订单详情")
    public Result<OrderDetailResponse> getOrder(@PathVariable Long id) {
        return Result.success(orderService.getOrderDetail(id));
    }

    @GetMapping
    @Operation(summary = "分页查询订单")
    public Result<PageResult<OrderVO>> pageOrders(@Valid OrderQuery query) {
        return Result.success(orderService.pageOrders(query));
    }

    @PatchMapping("/{id}/status")
    @Operation(summary = "更新订单状态")
    public Result<Void> updateStatus(@PathVariable Long id,
                                      @RequestParam Integer status) {
        orderService.updateStatus(id, status);
        return Result.success();
    }
}
```

### 1.2 Controller 原则

| 原则 | 说明 |
|------|------|
| 职责单一 | 只做参数接收、校验、调用Service |
| 无业务逻辑 | 业务逻辑下沉到 Service |
| 统一返回 | 使用统一 Result 包装 |
| 参数校验 | 使用 @Valid 注解 |
| API文档 | 使用 Swagger 注解 |

## 2. 参数校验

### 2.1 常用校验注解

```java
@Data
public class CreateOrderRequest {

    @NotNull(message = "门店ID不能为空")
    private Long storeId;

    @NotBlank(message = "桌号不能为空")
    @Size(max = 20, message = "桌号长度不能超过20")
    private String tableNo;

    @NotNull(message = "订单类型不能为空")
    @Range(min = 1, max = 3, message = "订单类型无效")
    private Integer orderType;

    @NotEmpty(message = "订单项不能为空")
    @Size(max = 50, message = "单次最多下单50个菜品")
    @Valid  // 嵌套校验
    private List<OrderItemRequest> items;

    @Size(max = 500, message = "备注长度不能超过500")
    private String remark;
}

@Data
public class OrderItemRequest {

    @NotNull(message = "菜品ID不能为空")
    private Long dishId;

    @NotNull(message = "数量不能为空")
    @Min(value = 1, message = "数量至少为1")
    @Max(value = 99, message = "数量不能超过99")
    private Integer quantity;
}
```

### 2.2 分组校验

```java
// 定义分组
public interface CreateGroup {}
public interface UpdateGroup {}

@Data
public class DishRequest {

    @Null(groups = CreateGroup.class, message = "创建时不能指定ID")
    @NotNull(groups = UpdateGroup.class, message = "更新时ID不能为空")
    private Long id;

    @NotBlank(groups = {CreateGroup.class, UpdateGroup.class})
    private String name;
}

// Controller中使用
@PostMapping
public Result<Void> create(@RequestBody @Validated(CreateGroup.class) DishRequest request) {
    // ...
}
```

### 2.3 自定义校验

```java
// 自定义注解
@Target({FIELD})
@Retention(RUNTIME)
@Constraint(validatedBy = PhoneValidator.class)
public @interface Phone {
    String message() default "手机号格式不正确";
    Class<?>[] groups() default {};
    Class<? extends Payload>[] payload() default {};
}

// 校验器
public class PhoneValidator implements ConstraintValidator<Phone, String> {
    private static final Pattern PATTERN = Pattern.compile("^1[3-9]\\d{9}$");

    @Override
    public boolean isValid(String value, ConstraintValidatorContext context) {
        if (value == null) return true;
        return PATTERN.matcher(value).matches();
    }
}
```

## 3. 统一响应

### 3.1 响应结构

```java
@Data
public class Result<T> {
    private Integer code;
    private String message;
    private T data;
    private Long timestamp;

    public static <T> Result<T> success(T data) {
        Result<T> result = new Result<>();
        result.setCode(200);
        result.setMessage("success");
        result.setData(data);
        result.setTimestamp(System.currentTimeMillis());
        return result;
    }

    public static <T> Result<T> fail(Integer code, String message) {
        Result<T> result = new Result<>();
        result.setCode(code);
        result.setMessage(message);
        result.setTimestamp(System.currentTimeMillis());
        return result;
    }
}
```

### 3.2 分页响应

```java
@Data
public class PageResult<T> {
    private List<T> list;
    private Long total;
    private Integer page;
    private Integer size;
    private Integer pages;

    public static <T> PageResult<T> of(IPage<T> page) {
        PageResult<T> result = new PageResult<>();
        result.setList(page.getRecords());
        result.setTotal(page.getTotal());
        result.setPage((int) page.getCurrent());
        result.setSize((int) page.getSize());
        result.setPages((int) page.getPages());
        return result;
    }
}
```

## 4. 接口权限

### 4.1 权限注解

```java
@RestController
@RequestMapping("/api/v1/orders")
public class OrderController {

    @GetMapping
    @PreAuthorize("hasAuthority('order:list')")  // 需要订单查看权限
    public Result<PageResult<OrderVO>> pageOrders(OrderQuery query) {
        // ...
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasRole('ADMIN')")  // 需要管理员角色
    public Result<Void> deleteOrder(@PathVariable Long id) {
        // ...
    }
}
```

### 4.2 数据权限

```java
@GetMapping
@DataPermission(type = DataPermissionType.STORE)  // 门店数据隔离
public Result<PageResult<OrderVO>> pageOrders(OrderQuery query) {
    // 自动添加当前门店条件
}
```

## 5. 接口文档

### 5.1 Swagger 注解

```java
@RestController
@RequestMapping("/api/v1/orders")
@Tag(name = "订单管理", description = "订单相关接口")
public class OrderController {

    @Operation(
        summary = "创建订单",
        description = "创建堂食/外卖/自取订单"
    )
    @ApiResponses({
        @ApiResponse(responseCode = "201", description = "创建成功"),
        @ApiResponse(responseCode = "400", description = "参数错误"),
        @ApiResponse(responseCode = "500", description = "服务器错误")
    })
    @PostMapping
    public Result<OrderVO> createOrder(
        @Parameter(description = "订单信息", required = true)
        @RequestBody @Valid CreateOrderRequest request) {
        // ...
    }
}
```
