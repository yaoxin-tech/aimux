# Android 代码质量规范

## 1. Kotlin 代码风格

### 1.1 基础规范

| 规范 | 说明 |
|------|------|
| 缩进 | 4个空格 |
| 行宽 | 不超过120字符 |
| 编码 | UTF-8 |
| 命名 | 驼峰命名法 |

### 1.2 Kotlin 特性使用

```kotlin
// 使用数据类
data class Order(
    val id: Long,
    val orderNo: String,
    val status: OrderStatus
)

// 使用密封类表示状态
sealed class UiState<out T> {
    object Loading : UiState<Nothing>()
    data class Success<T>(val data: T) : UiState<T>()
    data class Error(val message: String) : UiState<Nothing>()
}

// 使用扩展函数
fun Context.showToast(message: String) {
    Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
}

// 使用作用域函数
order?.let { order ->
    binding.orderNo.text = order.orderNo
    binding.amount.text = order.amount.toString()
}

// 使用解构
val (id, name, price) = dish
```

### 1.3 空安全

```kotlin
// 避免 !! 操作符
// 错误
val name = user!!.name

// 正确
val name = user?.name ?: "Unknown"

// 使用 requireNotNull
val orderId = requireNotNull(intent.getLongExtra(EXTRA_ORDER_ID, -1).takeIf { it != -1L }) {
    "Order ID is required"
}
```

## 2. 代码检查

### 2.1 Lint 配置

```kotlin
// build.gradle.kts
android {
    lint {
        abortOnError = true
        warningsAsErrors = true
        disable += listOf("ObsoleteLintCustomCheck")
    }
}
```

### 2.2 Detekt 配置

```yaml
# detekt.yml
complexity:
  LongMethod:
    threshold: 60
  LongParameterList:
    threshold: 6
  ComplexCondition:
    threshold: 4

naming:
  FunctionNaming:
    functionPattern: '[a-z][a-zA-Z0-9]*'
  VariableNaming:
    variablePattern: '[a-z][a-zA-Z0-9]*'

style:
  MagicNumber:
    ignoreNumbers: ['-1', '0', '1', '2']
  MaxLineLength:
    maxLineLength: 120
```

## 3. 单元测试

### 3.1 ViewModel 测试

```kotlin
@OptIn(ExperimentalCoroutinesApi::class)
class OrderViewModelTest {

    @get:Rule
    val mainDispatcherRule = MainDispatcherRule()

    private lateinit var viewModel: OrderViewModel
    private val getOrderListUseCase: GetOrderListUseCase = mockk()
    private val createOrderUseCase: CreateOrderUseCase = mockk()

    @Before
    fun setup() {
        viewModel = OrderViewModel(getOrderListUseCase, createOrderUseCase)
    }

    @Test
    fun `loadOrders success updates state`() = runTest {
        // Given
        val orders = listOf(Order(1, "O001", OrderStatus.CREATED))
        coEvery { getOrderListUseCase() } returns Result.success(orders)

        // When
        viewModel.loadOrders()

        // Then
        val state = viewModel.uiState.value
        assertTrue(state is OrderUiState.Success)
        assertEquals(orders, (state as OrderUiState.Success).orders)
    }

    @Test
    fun `loadOrders failure updates state`() = runTest {
        // Given
        coEvery { getOrderListUseCase() } returns Result.failure(Exception("Network error"))

        // When
        viewModel.loadOrders()

        // Then
        val state = viewModel.uiState.value
        assertTrue(state is OrderUiState.Error)
    }
}
```

### 3.2 Repository 测试

```kotlin
class OrderRepositoryTest {

    private lateinit var repository: OrderRepositoryImpl
    private val api: OrderApi = mockk()
    private val dao: OrderDao = mockk()

    @Before
    fun setup() {
        repository = OrderRepositoryImpl(api, dao)
    }

    @Test
    fun `getOrders returns data from api`() = runTest {
        // Given
        val response = ApiResponse(200, "success", listOf(OrderDto(...)))
        coEvery { api.getOrders() } returns response
        coEvery { dao.insertAll(any()) } returns Unit

        // When
        val result = repository.getOrders()

        // Then
        assertTrue(result.isSuccess)
        coVerify { dao.insertAll(any()) }
    }
}
```

## 4. 性能优化

### 4.1 内存优化

```kotlin
// 避免内存泄漏
class OrderAdapter : ListAdapter<Order, OrderViewHolder>(...) {
    // 使用弱引用
    private var clickListener: WeakReference<OnItemClickListener>? = null

    fun setOnItemClickListener(listener: OnItemClickListener) {
        clickListener = WeakReference(listener)
    }
}

// 及时释放资源
override fun onDestroy() {
    super.onDestroy()
    binding = null
}

// 使用 ViewBinding 而非 findViewById
private lateinit var binding: ActivityOrderBinding
```

### 4.2 列表优化

```kotlin
// 使用 DiffUtil
class OrderDiffCallback : DiffUtil.ItemCallback<Order>() {
    override fun areItemsTheSame(oldItem: Order, newItem: Order): Boolean {
        return oldItem.id == newItem.id
    }

    override fun areContentsTheSame(oldItem: Order, newItem: Order): Boolean {
        return oldItem == newItem
    }
}

// 使用 ListAdapter
class OrderAdapter : ListAdapter<Order, OrderViewHolder>(OrderDiffCallback()) {
    // ...
}

// 设置固定大小
binding.recyclerView.setHasFixedSize(true)
```

### 4.3 启动优化

```kotlin
// 延迟初始化
private val heavyObject by lazy {
    HeavyObject()
}

// 异步初始化
class CateringApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // 主线程必要初始化

        // 异步初始化
        CoroutineScope(Dispatchers.Default).launch {
            initAnalytics()
            initCrashlytics()
        }
    }
}
```

## 5. 日志规范

### 5.1 日志工具

```kotlin
object Logger {
    private const val TAG = "Catering"

    fun d(message: String, tag: String = TAG) {
        if (BuildConfig.DEBUG) {
            Log.d(tag, message)
        }
    }

    fun e(message: String, throwable: Throwable? = null, tag: String = TAG) {
        Log.e(tag, message, throwable)
        // 上报到 Crashlytics
        throwable?.let { Firebase.crashlytics.recordException(it) }
    }
}
```

### 5.2 日志级别

| 级别 | 用途 |
|------|------|
| VERBOSE | 详细调试信息 |
| DEBUG | 调试信息 |
| INFO | 重要流程信息 |
| WARN | 警告信息 |
| ERROR | 错误信息 |

## 6. 代码审查清单

- [ ] Kotlin 空安全处理是否完善
- [ ] 是否有内存泄漏风险
- [ ] 协程作用域是否正确
- [ ] 生命周期是否正确处理
- [ ] 是否有 ANR 风险
- [ ] 日志是否合理
- [ ] 是否有硬编码
- [ ] 资源是否正确释放
