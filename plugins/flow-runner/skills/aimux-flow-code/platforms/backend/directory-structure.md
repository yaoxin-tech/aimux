# 后端目录结构规范

## 1. 项目整体结构

```
catering-cloud/
├── catering-gateway/              # 网关服务
├── catering-auth/                 # 认证服务
├── catering-common/               # 公共模块
│   ├── catering-common-core/      # 核心工具类
│   ├── catering-common-redis/     # Redis封装
│   ├── catering-common-mybatis/   # MyBatis封装
│   ├── catering-common-web/       # Web通用配置
│   └── catering-common-security/  # 安全模块
├── catering-api/                  # Feign接口定义
│   ├── catering-api-user/
│   ├── catering-api-order/
│   └── ...
├── catering-service/              # 业务服务
│   ├── catering-service-user/     # 用户服务
│   ├── catering-service-store/    # 门店服务
│   ├── catering-service-order/    # 订单服务
│   ├── catering-service-dish/     # 菜品服务
│   ├── catering-service-inventory/# 库存服务
│   ├── catering-service-pay/      # 支付服务
│   ├── catering-service-marketing/# 营销服务
│   └── catering-service-report/   # 报表服务
└── pom.xml
```

## 2. 单服务目录结构

```
catering-service-order/
├── src/
│   ├── main/
│   │   ├── java/com/catering/order/
│   │   │   ├── OrderApplication.java      # 启动类
│   │   │   ├── controller/                # 控制层
│   │   │   │   ├── OrderController.java
│   │   │   │   └── OrderItemController.java
│   │   │   ├── service/                   # 服务层
│   │   │   │   ├── OrderService.java
│   │   │   │   └── impl/
│   │   │   │       └── OrderServiceImpl.java
│   │   │   ├── manager/                   # 通用业务层（可选）
│   │   │   │   └── OrderManager.java
│   │   │   ├── mapper/                    # 数据访问层
│   │   │   │   ├── OrderMapper.java
│   │   │   │   └── OrderItemMapper.java
│   │   │   ├── entity/                    # 实体类
│   │   │   │   ├── Order.java
│   │   │   │   └── OrderItem.java
│   │   │   ├── dto/                       # 数据传输对象
│   │   │   │   ├── request/               # 请求对象
│   │   │   │   │   └── CreateOrderRequest.java
│   │   │   │   └── response/              # 响应对象
│   │   │   │       └── OrderDetailResponse.java
│   │   │   ├── vo/                        # 视图对象
│   │   │   │   └── OrderVO.java
│   │   │   ├── convert/                   # 对象转换器
│   │   │   │   └── OrderConvert.java
│   │   │   ├── enums/                     # 枚举类
│   │   │   │   └── OrderStatusEnum.java
│   │   │   ├── constant/                  # 常量类
│   │   │   │   └── OrderConstant.java
│   │   │   ├── config/                    # 配置类
│   │   │   │   └── OrderConfig.java
│   │   │   ├── mq/                        # 消息队列
│   │   │   │   ├── producer/
│   │   │   │   └── consumer/
│   │   │   ├── job/                       # 定时任务
│   │   │   │   └── OrderTimeoutJob.java
│   │   │   └── feign/                     # Feign客户端
│   │   │       └── InventoryFeignClient.java
│   │   └── resources/
│   │       ├── application.yml
│   │       ├── application-dev.yml
│   │       ├── application-prod.yml
│   │       ├── mapper/                    # MyBatis XML
│   │       │   └── OrderMapper.xml
│   │       └── logback-spring.xml
│   └── test/
│       └── java/com/catering/order/
│           ├── controller/
│           ├── service/
│           └── mapper/
└── pom.xml
```

## 3. 包命名规范

| 包名 | 职责 | 命名规则 |
|------|------|---------|
| controller | 接口层 | XxxController |
| service | 业务接口 | XxxService |
| service.impl | 业务实现 | XxxServiceImpl |
| manager | 通用业务 | XxxManager |
| mapper | 数据访问 | XxxMapper |
| entity | 数据库实体 | 与表名对应，驼峰 |
| dto.request | 请求对象 | XxxRequest |
| dto.response | 响应对象 | XxxResponse |
| vo | 视图对象 | XxxVO |
| convert | 转换器 | XxxConvert |
| enums | 枚举 | XxxEnum |
| constant | 常量 | XxxConstant |
| config | 配置 | XxxConfig |
| mq.producer | 消息生产者 | XxxProducer |
| mq.consumer | 消息消费者 | XxxConsumer |
| job | 定时任务 | XxxJob |

## 4. 类命名规范

### 4.1 基础命名

| 类型 | 后缀 | 示例 |
|------|------|------|
| 控制器 | Controller | OrderController |
| 服务接口 | Service | OrderService |
| 服务实现 | ServiceImpl | OrderServiceImpl |
| 数据访问 | Mapper | OrderMapper |
| 实体类 | 无 | Order |
| 请求DTO | Request | CreateOrderRequest |
| 响应DTO | Response | OrderDetailResponse |
| 视图对象 | VO | OrderVO |
| 转换器 | Convert | OrderConvert |
| 枚举 | Enum | OrderStatusEnum |
| 常量 | Constant | OrderConstant |
| 配置 | Config | OrderConfig |
| 工具类 | Utils/Util | DateUtils |
| 异常类 | Exception | OrderException |

### 4.2 方法命名

| 操作 | 前缀 | 示例 |
|------|------|------|
| 查询单个 | get/find | getOrderById |
| 查询列表 | list/find | listOrdersByStoreId |
| 分页查询 | page | pageOrders |
| 新增 | create/add/insert | createOrder |
| 修改 | update/modify | updateOrderStatus |
| 删除 | delete/remove | deleteOrder |
| 统计 | count/sum | countOrdersByStatus |
| 判断 | is/has/can | isOrderPaid |
