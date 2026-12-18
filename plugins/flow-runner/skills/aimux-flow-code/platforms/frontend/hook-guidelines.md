# 前端 Hook 使用规范

## 1. 组合式函数基础

### 1.1 基本结构

```typescript
// composables/useOrder.ts
import { ref, computed, onMounted } from 'vue'
import { orderApi } from '@/api/order'
import type { Order, OrderQuery } from '@/types/order'

export function useOrder(orderId: Ref<number>) {
  // 状态
  const order = ref<Order | null>(null)
  const loading = ref(false)
  const error = ref<Error | null>(null)

  // 计算属性
  const isPaid = computed(() => order.value?.status === 'PAID')

  // 方法
  const fetchOrder = async () => {
    loading.value = true
    error.value = null
    try {
      const res = await orderApi.getDetail(orderId.value)
      order.value = res.data
    } catch (e) {
      error.value = e as Error
    } finally {
      loading.value = false
    }
  }

  // 生命周期
  onMounted(() => {
    fetchOrder()
  })

  // 监听变化
  watch(orderId, () => {
    fetchOrder()
  })

  // 返回
  return {
    order,
    loading,
    error,
    isPaid,
    fetchOrder
  }
}
```

### 1.2 使用方式

```vue
<script setup lang="ts">
import { useOrder } from '@/composables/useOrder'

const props = defineProps<{
  orderId: number
}>()

const { order, loading, error, fetchOrder } = useOrder(
  toRef(props, 'orderId')
)
</script>
```

## 2. 常用 Hook 模式

### 2.1 数据获取 Hook

```typescript
// hooks/useFetch.ts
export function useFetch<T>(
  fetcher: () => Promise<T>,
  options: { immediate?: boolean } = {}
) {
  const { immediate = true } = options

  const data = ref<T | null>(null) as Ref<T | null>
  const loading = ref(false)
  const error = ref<Error | null>(null)

  const execute = async () => {
    loading.value = true
    error.value = null
    try {
      data.value = await fetcher()
    } catch (e) {
      error.value = e as Error
    } finally {
      loading.value = false
    }
  }

  if (immediate) {
    execute()
  }

  return { data, loading, error, execute, refresh: execute }
}
```

### 2.2 分页 Hook

```typescript
// hooks/usePagination.ts
export function usePagination<T>(
  fetcher: (params: PaginationParams) => Promise<PageResult<T>>,
  defaultParams: Partial<PaginationParams> = {}
) {
  const list = ref<T[]>([]) as Ref<T[]>
  const loading = ref(false)
  const pagination = reactive({
    page: 1,
    size: 20,
    total: 0,
    ...defaultParams
  })

  const fetch = async () => {
    loading.value = true
    try {
      const res = await fetcher({
        page: pagination.page,
        size: pagination.size
      })
      list.value = res.list
      pagination.total = res.total
    } finally {
      loading.value = false
    }
  }

  const changePage = (page: number) => {
    pagination.page = page
    fetch()
  }

  const changeSize = (size: number) => {
    pagination.size = size
    pagination.page = 1
    fetch()
  }

  onMounted(fetch)

  return {
    list,
    loading,
    pagination,
    fetch,
    changePage,
    changeSize
  }
}
```

### 2.3 表单 Hook

```typescript
// hooks/useForm.ts
export function useForm<T extends object>(initialValues: T) {
  const formData = reactive<T>({ ...initialValues })
  const errors = reactive<Partial<Record<keyof T, string>>>({})

  const reset = () => {
    Object.assign(formData, initialValues)
    Object.keys(errors).forEach(key => {
      delete errors[key as keyof T]
    })
  }

  const setFieldValue = <K extends keyof T>(field: K, value: T[K]) => {
    formData[field] = value
  }

  const setFieldError = <K extends keyof T>(field: K, message: string) => {
    errors[field] = message
  }

  const validate = (rules: ValidationRules<T>) => {
    let isValid = true
    Object.keys(rules).forEach(key => {
      const rule = rules[key as keyof T]
      const value = formData[key as keyof T]
      if (rule?.required && !value) {
        errors[key as keyof T] = rule.message || '此字段必填'
        isValid = false
      }
    })
    return isValid
  }

  return {
    formData,
    errors,
    reset,
    setFieldValue,
    setFieldError,
    validate
  }
}
```

### 2.4 弹窗 Hook

```typescript
// hooks/useModal.ts
export function useModal() {
  const visible = ref(false)

  const open = () => {
    visible.value = true
  }

  const close = () => {
    visible.value = false
  }

  const toggle = () => {
    visible.value = !visible.value
  }

  return { visible, open, close, toggle }
}

// 使用
const { visible: editVisible, open: openEdit, close: closeEdit } = useModal()
```

## 3. 业务 Hook 示例

### 3.1 购物车 Hook

```typescript
// composables/useCart.ts
export function useCart() {
  const cartStore = useCartStore()

  const items = computed(() => cartStore.items)
  const totalCount = computed(() => cartStore.totalCount)
  const totalAmount = computed(() => cartStore.totalAmount)

  const addItem = (dish: Dish, quantity = 1) => {
    cartStore.addItem(dish, quantity)
  }

  const removeItem = (dishId: number) => {
    cartStore.removeItem(dishId)
  }

  const updateQuantity = (dishId: number, quantity: number) => {
    cartStore.updateQuantity(dishId, quantity)
  }

  const clear = () => {
    cartStore.clear()
  }

  return {
    items,
    totalCount,
    totalAmount,
    addItem,
    removeItem,
    updateQuantity,
    clear
  }
}
```

### 3.2 认证 Hook

```typescript
// composables/useAuth.ts
export function useAuth() {
  const userStore = useUserStore()
  const router = useRouter()

  const isLoggedIn = computed(() => userStore.isLoggedIn)
  const user = computed(() => userStore.user)

  const login = async (credentials: LoginParams) => {
    await userStore.login(credentials)
    router.push('/')
  }

  const logout = async () => {
    await userStore.logout()
    router.push('/login')
  }

  const hasPermission = (permission: string) => {
    return userStore.permissions.includes(permission)
  }

  return {
    isLoggedIn,
    user,
    login,
    logout,
    hasPermission
  }
}
```

## 4. Hook 设计原则

| 原则 | 说明 |
|------|------|
| 单一职责 | 一个 Hook 只解决一个问题 |
| 可组合 | Hook 可以组合使用 |
| 无副作用 | 返回值可预测 |
| 参数灵活 | 支持 Ref 和普通值 |
| 清理资源 | 使用 onUnmounted 清理 |

## 5. 命名规范

| 规则 | 示例 |
|------|------|
| use 前缀 | useOrder, useCart |
| 功能描述 | useFetch, usePagination |
| 业务相关 | useOrderList, useCartItems |
