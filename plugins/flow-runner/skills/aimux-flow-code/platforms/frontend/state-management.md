# 前端状态管理规范

## 1. Pinia 基础

### 1.1 Store 定义

```typescript
// stores/user.ts
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { authApi } from '@/api/auth'
import type { User, LoginParams } from '@/types/user'

export const useUserStore = defineStore('user', () => {
  // State
  const token = ref<string | null>(localStorage.getItem('token'))
  const user = ref<User | null>(null)
  const permissions = ref<string[]>([])

  // Getters
  const isLoggedIn = computed(() => !!token.value)
  const username = computed(() => user.value?.username ?? '')

  // Actions
  const login = async (params: LoginParams) => {
    const res = await authApi.login(params)
    token.value = res.data.token
    localStorage.setItem('token', res.data.token)
    await fetchUserInfo()
  }

  const logout = async () => {
    await authApi.logout()
    token.value = null
    user.value = null
    permissions.value = []
    localStorage.removeItem('token')
  }

  const fetchUserInfo = async () => {
    const res = await authApi.getUserInfo()
    user.value = res.data.user
    permissions.value = res.data.permissions
  }

  return {
    // State
    token,
    user,
    permissions,
    // Getters
    isLoggedIn,
    username,
    // Actions
    login,
    logout,
    fetchUserInfo
  }
})
```

### 1.2 Store 使用

```vue
<script setup lang="ts">
import { useUserStore } from '@/stores/user'

const userStore = useUserStore()

// 直接访问 state
console.log(userStore.token)

// 使用 getter
console.log(userStore.isLoggedIn)

// 调用 action
await userStore.login({ username: 'admin', password: '123456' })

// 使用 storeToRefs 保持响应性
const { user, isLoggedIn } = storeToRefs(userStore)
</script>
```

## 2. Store 结构

### 2.1 模块划分

| Store | 职责 |
|-------|------|
| user | 用户信息、认证状态 |
| order | 订单相关状态 |
| cart | 购物车状态 |
| store | 门店信息 |
| app | 全局应用状态 |

### 2.2 文件组织

```
stores/
├── index.ts          # Store 统一导出
├── user.ts           # 用户 Store
├── order.ts          # 订单 Store
├── cart.ts           # 购物车 Store
├── store.ts          # 门店 Store
└── app.ts            # 应用全局 Store
```

## 3. 业务 Store 示例

### 3.1 购物车 Store

```typescript
// stores/cart.ts
export const useCartStore = defineStore('cart', () => {
  // State
  const items = ref<CartItem[]>([])

  // Getters
  const totalCount = computed(() =>
    items.value.reduce((sum, item) => sum + item.quantity, 0)
  )

  const totalAmount = computed(() =>
    items.value.reduce((sum, item) => sum + item.totalPrice, 0)
  )

  const isEmpty = computed(() => items.value.length === 0)

  // Actions
  const addItem = (dish: Dish, quantity = 1) => {
    const existingItem = items.value.find(item => item.dishId === dish.id)
    if (existingItem) {
      existingItem.quantity += quantity
      existingItem.totalPrice = existingItem.quantity * existingItem.unitPrice
    } else {
      items.value.push({
        dishId: dish.id,
        dishName: dish.name,
        dishImage: dish.image,
        unitPrice: dish.price,
        quantity,
        totalPrice: dish.price * quantity
      })
    }
  }

  const removeItem = (dishId: number) => {
    const index = items.value.findIndex(item => item.dishId === dishId)
    if (index > -1) {
      items.value.splice(index, 1)
    }
  }

  const updateQuantity = (dishId: number, quantity: number) => {
    const item = items.value.find(item => item.dishId === dishId)
    if (item) {
      if (quantity <= 0) {
        removeItem(dishId)
      } else {
        item.quantity = quantity
        item.totalPrice = item.quantity * item.unitPrice
      }
    }
  }

  const clear = () => {
    items.value = []
  }

  return {
    items,
    totalCount,
    totalAmount,
    isEmpty,
    addItem,
    removeItem,
    updateQuantity,
    clear
  }
})
```

### 3.2 应用 Store

```typescript
// stores/app.ts
export const useAppStore = defineStore('app', () => {
  // State
  const sidebarCollapsed = ref(false)
  const currentStoreId = ref<number | null>(null)
  const theme = ref<'light' | 'dark'>('light')

  // Actions
  const toggleSidebar = () => {
    sidebarCollapsed.value = !sidebarCollapsed.value
  }

  const setCurrentStore = (storeId: number) => {
    currentStoreId.value = storeId
    localStorage.setItem('currentStoreId', String(storeId))
  }

  const setTheme = (newTheme: 'light' | 'dark') => {
    theme.value = newTheme
    document.documentElement.setAttribute('data-theme', newTheme)
  }

  // 初始化
  const init = () => {
    const savedStoreId = localStorage.getItem('currentStoreId')
    if (savedStoreId) {
      currentStoreId.value = Number(savedStoreId)
    }
  }

  return {
    sidebarCollapsed,
    currentStoreId,
    theme,
    toggleSidebar,
    setCurrentStore,
    setTheme,
    init
  }
})
```

## 4. 状态持久化

### 4.1 手动持久化

```typescript
export const useUserStore = defineStore('user', () => {
  const token = ref<string | null>(null)

  // 从 localStorage 初始化
  const init = () => {
    token.value = localStorage.getItem('token')
  }

  // 保存时同步
  watch(token, (newValue) => {
    if (newValue) {
      localStorage.setItem('token', newValue)
    } else {
      localStorage.removeItem('token')
    }
  })

  return { token, init }
})
```

### 4.2 使用插件

```typescript
// plugins/pinia-persist.ts
import { createPinia } from 'pinia'
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate'

const pinia = createPinia()
pinia.use(piniaPluginPersistedstate)

// store 中使用
export const useCartStore = defineStore('cart', () => {
  // ...
}, {
  persist: true  // 自动持久化到 localStorage
})
```

## 5. 最佳实践

### 5.1 状态分类

| 类型 | 存放位置 | 示例 |
|------|---------|------|
| 全局状态 | Pinia Store | 用户信息、主题 |
| 页面状态 | 组件内 ref | 表单数据、列表数据 |
| 共享状态 | Pinia Store | 购物车、通知 |
| 临时状态 | 组件内 ref | 弹窗可见性 |

### 5.2 Store 设计原则

| 原则 | 说明 |
|------|------|
| 单一职责 | 每个 Store 管理一类状态 |
| 最小化 | 只存放需要共享的状态 |
| 只读优先 | 优先使用 getter 派生状态 |
| Action 集中 | 状态修改通过 Action |

### 5.3 避免的做法

```typescript
// 避免：在组件中直接修改 state
userStore.user.name = 'newName'

// 正确：通过 Action 修改
userStore.updateUsername('newName')

// 避免：Store 之间循环依赖
// store A 依赖 store B，store B 又依赖 store A

// 避免：在 Store 中存储非响应式数据
// 如 DOM 元素、定时器等
```
