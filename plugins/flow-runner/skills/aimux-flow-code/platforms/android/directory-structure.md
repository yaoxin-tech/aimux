# Android 目录结构规范

## 1. 项目结构

```
app/
├── src/
│   ├── main/
│   │   ├── java/com/catering/app/
│   │   │   ├── CateringApplication.kt       # Application
│   │   │   ├── di/                          # 依赖注入
│   │   │   │   ├── AppModule.kt
│   │   │   │   ├── NetworkModule.kt
│   │   │   │   └── DatabaseModule.kt
│   │   │   ├── data/                        # 数据层
│   │   │   │   ├── api/                     # 网络接口
│   │   │   │   │   ├── ApiService.kt
│   │   │   │   │   ├── OrderApi.kt
│   │   │   │   │   └── response/
│   │   │   │   ├── db/                      # 本地数据库
│   │   │   │   │   ├── AppDatabase.kt
│   │   │   │   │   ├── dao/
│   │   │   │   │   └── entity/
│   │   │   │   ├── repository/              # 数据仓库
│   │   │   │   │   ├── OrderRepository.kt
│   │   │   │   │   └── impl/
│   │   │   │   └── datastore/               # DataStore
│   │   │   ├── domain/                      # 领域层
│   │   │   │   ├── model/                   # 领域模型
│   │   │   │   │   ├── Order.kt
│   │   │   │   │   └── Dish.kt
│   │   │   │   └── usecase/                 # 用例
│   │   │   │       ├── CreateOrderUseCase.kt
│   │   │   │       └── GetOrderListUseCase.kt
│   │   │   ├── ui/                          # UI层
│   │   │   │   ├── base/                    # 基类
│   │   │   │   │   ├── BaseActivity.kt
│   │   │   │   │   ├── BaseFragment.kt
│   │   │   │   │   └── BaseViewModel.kt
│   │   │   │   ├── main/                    # 主页面
│   │   │   │   │   ├── MainActivity.kt
│   │   │   │   │   └── MainViewModel.kt
│   │   │   │   ├── order/                   # 订单模块
│   │   │   │   │   ├── OrderActivity.kt
│   │   │   │   │   ├── OrderFragment.kt
│   │   │   │   │   ├── OrderViewModel.kt
│   │   │   │   │   ├── OrderAdapter.kt
│   │   │   │   │   └── OrderUiState.kt
│   │   │   │   ├── dish/                    # 菜品模块
│   │   │   │   └── common/                  # 通用组件
│   │   │   │       ├── LoadingDialog.kt
│   │   │   │       └── EmptyView.kt
│   │   │   ├── util/                        # 工具类
│   │   │   │   ├── Extensions.kt
│   │   │   │   ├── DateUtils.kt
│   │   │   │   └── NetworkUtils.kt
│   │   │   └── constant/                    # 常量
│   │   │       └── Constants.kt
│   │   ├── res/
│   │   │   ├── layout/
│   │   │   ├── values/
│   │   │   ├── drawable/
│   │   │   └── navigation/
│   │   └── AndroidManifest.xml
│   └── test/                                # 单元测试
│   └── androidTest/                         # UI测试
├── build.gradle.kts
└── proguard-rules.pro
```

## 2. 分层架构

```
┌─────────────────────────────────────────┐
│              UI Layer                    │
│   Activity / Fragment / ViewModel        │
├─────────────────────────────────────────┤
│            Domain Layer                  │
│        UseCase / Model                   │
├─────────────────────────────────────────┤
│             Data Layer                   │
│   Repository / API / Database           │
└─────────────────────────────────────────┘
```

### 2.1 层级职责

| 层级 | 职责 | 组件 |
|------|------|------|
| UI Layer | 界面展示、用户交互 | Activity, Fragment, ViewModel |
| Domain Layer | 业务逻辑、领域模型 | UseCase, Model |
| Data Layer | 数据获取、存储 | Repository, API, DAO |

### 2.2 依赖规则

- UI 层依赖 Domain 层
- Domain 层不依赖其他层
- Data 层实现 Domain 层接口
- 通过依赖注入解耦

## 3. 命名规范

### 3.1 类命名

| 类型 | 后缀 | 示例 |
|------|------|------|
| Activity | Activity | OrderActivity |
| Fragment | Fragment | OrderListFragment |
| ViewModel | ViewModel | OrderViewModel |
| Repository | Repository | OrderRepository |
| UseCase | UseCase | CreateOrderUseCase |
| Adapter | Adapter | OrderAdapter |
| Entity | Entity | OrderEntity |
| DAO | Dao | OrderDao |

### 3.2 资源命名

| 类型 | 前缀 | 示例 |
|------|------|------|
| Activity布局 | activity_ | activity_order.xml |
| Fragment布局 | fragment_ | fragment_order_list.xml |
| 列表项布局 | item_ | item_order.xml |
| 对话框布局 | dialog_ | dialog_confirm.xml |
| 字符串 | 模块_ | order_title |
| 颜色 | color_ | color_primary |
| 尺寸 | size_ | size_margin_normal |

### 3.3 变量命名

```kotlin
// 成员变量
private val orderList: List<Order> = emptyList()

// UI 绑定
private lateinit var binding: ActivityOrderBinding

// 常量
companion object {
    private const val EXTRA_ORDER_ID = "extra_order_id"
    private const val REQUEST_CODE_SCAN = 100
}

// 状态
private val _uiState = MutableStateFlow<OrderUiState>(OrderUiState.Loading)
val uiState: StateFlow<OrderUiState> = _uiState.asStateFlow()
```

## 4. 模块化

### 4.1 模块划分

```
catering-android/
├── app/                    # 主模块
├── core/
│   ├── common/            # 通用代码
│   ├── network/           # 网络模块
│   ├── database/          # 数据库模块
│   └── ui/                # 通用UI组件
├── feature/
│   ├── order/             # 订单功能
│   ├── dish/              # 菜品功能
│   └── user/              # 用户功能
└── build-logic/           # 构建配置
```

### 4.2 模块依赖

```kotlin
// app/build.gradle.kts
dependencies {
    implementation(project(":core:common"))
    implementation(project(":core:network"))
    implementation(project(":feature:order"))
    implementation(project(":feature:dish"))
}

// feature:order/build.gradle.kts
dependencies {
    implementation(project(":core:common"))
    implementation(project(":core:network"))
}
```
