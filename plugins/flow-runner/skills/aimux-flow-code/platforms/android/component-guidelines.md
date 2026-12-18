# Android 组件设计规范

## 1. MVVM 架构

### 1.1 ViewModel 设计

```kotlin
@HiltViewModel
class OrderViewModel @Inject constructor(
    private val getOrderListUseCase: GetOrderListUseCase,
    private val createOrderUseCase: CreateOrderUseCase
) : ViewModel() {

    // UI 状态
    private val _uiState = MutableStateFlow<OrderUiState>(OrderUiState.Loading)
    val uiState: StateFlow<OrderUiState> = _uiState.asStateFlow()

    // 事件
    private val _event = MutableSharedFlow<OrderEvent>()
    val event: SharedFlow<OrderEvent> = _event.asSharedFlow()

    init {
        loadOrders()
    }

    fun loadOrders() {
        viewModelScope.launch {
            _uiState.value = OrderUiState.Loading
            getOrderListUseCase()
                .onSuccess { orders ->
                    _uiState.value = OrderUiState.Success(orders)
                }
                .onFailure { error ->
                    _uiState.value = OrderUiState.Error(error.message ?: "加载失败")
                }
        }
    }

    fun createOrder(request: CreateOrderRequest) {
        viewModelScope.launch {
            createOrderUseCase(request)
                .onSuccess { order ->
                    _event.emit(OrderEvent.CreateSuccess(order))
                }
                .onFailure { error ->
                    _event.emit(OrderEvent.CreateFailed(error.message ?: "创建失败"))
                }
        }
    }
}

// UI 状态
sealed class OrderUiState {
    object Loading : OrderUiState()
    data class Success(val orders: List<Order>) : OrderUiState()
    data class Error(val message: String) : OrderUiState()
}

// 一次性事件
sealed class OrderEvent {
    data class CreateSuccess(val order: Order) : OrderEvent()
    data class CreateFailed(val message: String) : OrderEvent()
}
```

### 1.2 Activity 设计

```kotlin
@AndroidEntryPoint
class OrderActivity : BaseActivity<ActivityOrderBinding>() {

    private val viewModel: OrderViewModel by viewModels()

    override fun getViewBinding() = ActivityOrderBinding.inflate(layoutInflater)

    override fun initView() {
        setupToolbar()
        setupRecyclerView()
        setupRefresh()
    }

    override fun initObserver() {
        // 观察 UI 状态
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                viewModel.uiState.collect { state ->
                    when (state) {
                        is OrderUiState.Loading -> showLoading()
                        is OrderUiState.Success -> showOrders(state.orders)
                        is OrderUiState.Error -> showError(state.message)
                    }
                }
            }
        }

        // 观察事件
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                viewModel.event.collect { event ->
                    when (event) {
                        is OrderEvent.CreateSuccess -> {
                            showToast("创建成功")
                            finish()
                        }
                        is OrderEvent.CreateFailed -> showToast(event.message)
                    }
                }
            }
        }
    }

    private fun showOrders(orders: List<Order>) {
        binding.refreshLayout.isRefreshing = false
        adapter.submitList(orders)
    }
}
```

### 1.3 Fragment 设计

```kotlin
@AndroidEntryPoint
class OrderListFragment : BaseFragment<FragmentOrderListBinding>() {

    private val viewModel: OrderViewModel by viewModels()
    private val adapter = OrderAdapter { order ->
        navigateToDetail(order.id)
    }

    override fun getViewBinding(
        inflater: LayoutInflater,
        container: ViewGroup?
    ) = FragmentOrderListBinding.inflate(inflater, container, false)

    override fun initView() {
        binding.recyclerView.adapter = adapter
    }

    override fun initObserver() {
        viewModel.uiState.collectWithLifecycle(viewLifecycleOwner) { state ->
            when (state) {
                is OrderUiState.Success -> adapter.submitList(state.orders)
                else -> {}
            }
        }
    }
}
```

## 2. Repository 模式

### 2.1 Repository 接口

```kotlin
// domain/repository/OrderRepository.kt
interface OrderRepository {
    suspend fun getOrders(): Result<List<Order>>
    suspend fun getOrderById(id: Long): Result<Order>
    suspend fun createOrder(request: CreateOrderRequest): Result<Order>
    fun getOrdersFlow(): Flow<List<Order>>
}
```

### 2.2 Repository 实现

```kotlin
// data/repository/OrderRepositoryImpl.kt
@Singleton
class OrderRepositoryImpl @Inject constructor(
    private val api: OrderApi,
    private val dao: OrderDao
) : OrderRepository {

    override suspend fun getOrders(): Result<List<Order>> {
        return runCatching {
            // 先从网络获取
            val response = api.getOrders()
            val orders = response.data.map { it.toDomain() }

            // 缓存到本地
            dao.insertAll(orders.map { it.toEntity() })

            orders
        }.recoverCatching {
            // 网络失败，从本地获取
            dao.getAll().map { it.toDomain() }
        }
    }

    override fun getOrdersFlow(): Flow<List<Order>> {
        return dao.getAllFlow().map { entities ->
            entities.map { it.toDomain() }
        }
    }
}
```

## 3. UseCase 模式

### 3.1 UseCase 设计

```kotlin
// domain/usecase/GetOrderListUseCase.kt
class GetOrderListUseCase @Inject constructor(
    private val repository: OrderRepository
) {
    suspend operator fun invoke(): Result<List<Order>> {
        return repository.getOrders()
    }
}

// domain/usecase/CreateOrderUseCase.kt
class CreateOrderUseCase @Inject constructor(
    private val orderRepository: OrderRepository,
    private val inventoryRepository: InventoryRepository
) {
    suspend operator fun invoke(request: CreateOrderRequest): Result<Order> {
        // 验证库存
        val stockResult = inventoryRepository.checkStock(request.items)
        if (stockResult.isFailure) {
            return Result.failure(stockResult.exceptionOrNull()!!)
        }

        // 创建订单
        return orderRepository.createOrder(request)
    }
}
```

## 4. 依赖注入

### 4.1 Module 定义

```kotlin
// di/NetworkModule.kt
@Module
@InstallIn(SingletonComponent::class)
object NetworkModule {

    @Provides
    @Singleton
    fun provideOkHttpClient(): OkHttpClient {
        return OkHttpClient.Builder()
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .addInterceptor(AuthInterceptor())
            .addInterceptor(HttpLoggingInterceptor().apply {
                level = if (BuildConfig.DEBUG)
                    HttpLoggingInterceptor.Level.BODY
                else
                    HttpLoggingInterceptor.Level.NONE
            })
            .build()
    }

    @Provides
    @Singleton
    fun provideRetrofit(okHttpClient: OkHttpClient): Retrofit {
        return Retrofit.Builder()
            .baseUrl(BuildConfig.API_BASE_URL)
            .client(okHttpClient)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
    }

    @Provides
    @Singleton
    fun provideOrderApi(retrofit: Retrofit): OrderApi {
        return retrofit.create(OrderApi::class.java)
    }
}

// di/RepositoryModule.kt
@Module
@InstallIn(SingletonComponent::class)
abstract class RepositoryModule {

    @Binds
    @Singleton
    abstract fun bindOrderRepository(
        impl: OrderRepositoryImpl
    ): OrderRepository
}
```

## 5. 生命周期管理

### 5.1 协程作用域

```kotlin
// ViewModel 作用域
viewModelScope.launch {
    // 自动在 ViewModel 清除时取消
}

// Activity/Fragment 作用域
lifecycleScope.launch {
    repeatOnLifecycle(Lifecycle.State.STARTED) {
        // 仅在 STARTED 状态时执行
    }
}
```

### 5.2 资源清理

```kotlin
class OrderActivity : BaseActivity<ActivityOrderBinding>() {

    private var scanJob: Job? = null

    override fun onDestroy() {
        super.onDestroy()
        scanJob?.cancel()
    }
}
```
