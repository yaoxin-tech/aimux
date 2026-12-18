# 前端代码质量规范

## 1. TypeScript 规范

### 1.1 类型定义

```typescript
// 使用 interface 定义对象类型
interface Order {
  id: number
  orderNo: string
  status: OrderStatus
  items: OrderItem[]
}

// 使用 type 定义联合类型或工具类型
type OrderStatus = 'CREATED' | 'PAID' | 'COMPLETED'
type Nullable<T> = T | null

// 避免使用 any，使用 unknown 代替
function parseJSON(json: string): unknown {
  return JSON.parse(json)
}

// 函数类型定义
type FetchFn<T> = (params: Record<string, unknown>) => Promise<T>
```

### 1.2 类型断言

```typescript
// 使用 as 进行类型断言
const input = event.target as HTMLInputElement

// 使用类型守卫
function isOrder(obj: unknown): obj is Order {
  return typeof obj === 'object' && obj !== null && 'orderNo' in obj
}

// 非空断言（谨慎使用）
const element = document.getElementById('app')!
```

### 1.3 泛型使用

```typescript
// API 响应泛型
interface ApiResponse<T> {
  code: number
  message: string
  data: T
}

// 分页响应泛型
interface PageResult<T> {
  list: T[]
  total: number
  page: number
  size: number
}

// 函数泛型
async function fetchData<T>(url: string): Promise<T> {
  const response = await fetch(url)
  return response.json()
}
```

## 2. ESLint 配置

### 2.1 规则配置

```javascript
// eslint.config.js
export default {
  extends: [
    'eslint:recommended',
    'plugin:vue/vue3-recommended',
    'plugin:@typescript-eslint/recommended'
  ],
  rules: {
    // Vue 规则
    'vue/multi-word-component-names': 'error',
    'vue/no-unused-vars': 'error',
    'vue/require-default-prop': 'off',

    // TypeScript 规则
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/explicit-function-return-type': 'off',
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],

    // 通用规则
    'no-console': process.env.NODE_ENV === 'production' ? 'warn' : 'off',
    'no-debugger': process.env.NODE_ENV === 'production' ? 'error' : 'off'
  }
}
```

### 2.2 必须遵守的规则

| 规则 | 说明 |
|------|------|
| no-unused-vars | 不允许未使用的变量 |
| no-undef | 不允许未定义的变量 |
| eqeqeq | 必须使用 === |
| no-var | 使用 let/const |
| prefer-const | 不修改的变量使用 const |

## 3. 代码风格

### 3.1 格式化配置

```json
// .prettierrc
{
  "semi": false,
  "singleQuote": true,
  "tabWidth": 2,
  "trailingComma": "none",
  "printWidth": 100,
  "endOfLine": "lf"
}
```

### 3.2 命名规范

| 类型 | 规则 | 示例 |
|------|------|------|
| 变量 | camelCase | orderList |
| 常量 | UPPER_SNAKE | MAX_COUNT |
| 函数 | camelCase | fetchOrder |
| 组件 | PascalCase | OrderTable |
| 类型 | PascalCase | OrderStatus |
| 文件 | kebab-case 或 PascalCase | order-table.vue |

### 3.3 注释规范

```typescript
/**
 * 计算订单总金额
 * @param items - 订单项列表
 * @returns 总金额
 */
function calculateTotal(items: OrderItem[]): number {
  return items.reduce((sum, item) => sum + item.totalPrice, 0)
}

// TODO: 待优化性能
// FIXME: 修复边界条件
// NOTE: 注意这里的逻辑
```

## 4. 单元测试

### 4.1 测试框架

| 工具 | 用途 |
|------|------|
| Vitest | 测试框架 |
| Vue Test Utils | Vue 组件测试 |
| MSW | API Mock |

### 4.2 测试示例

```typescript
// components/__tests__/OrderCard.spec.ts
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import OrderCard from '../OrderCard.vue'

describe('OrderCard', () => {
  it('renders order number', () => {
    const wrapper = mount(OrderCard, {
      props: {
        order: {
          id: 1,
          orderNo: 'O20240101001',
          status: 'PAID',
          totalAmount: 99.00
        }
      }
    })

    expect(wrapper.text()).toContain('O20240101001')
  })

  it('emits click event', async () => {
    const wrapper = mount(OrderCard, {
      props: { order: mockOrder }
    })

    await wrapper.trigger('click')

    expect(wrapper.emitted('click')).toBeTruthy()
  })
})
```

### 4.3 测试原则

| 原则 | 说明 |
|------|------|
| 覆盖率 | 核心组件 > 80% |
| 独立性 | 测试用例相互独立 |
| 可维护 | 测试代码清晰 |
| 关注行为 | 测试行为而非实现 |

## 5. 性能优化

### 5.1 组件优化

```vue
<script setup lang="ts">
// 使用 shallowRef 减少响应式开销
const largeList = shallowRef<Order[]>([])

// 使用 computed 缓存计算结果
const filteredList = computed(() =>
  largeList.value.filter(item => item.status === 'PAID')
)

// 使用 v-once 标记静态内容
// 使用 v-memo 缓存渲染结果
</script>

<template>
  <div v-once>静态内容</div>
  <div v-memo="[item.id]">{{ item.name }}</div>
</template>
```

### 5.2 加载优化

```typescript
// 路由懒加载
const routes = [
  {
    path: '/order',
    component: () => import('@/views/order/index.vue')
  }
]

// 组件异步加载
const AsyncComponent = defineAsyncComponent(() =>
  import('./HeavyComponent.vue')
)
```

### 5.3 列表优化

```vue
<template>
  <!-- 虚拟滚动 -->
  <VirtualList
    :items="largeList"
    :item-height="50"
  >
    <template #default="{ item }">
      <OrderItem :data="item" />
    </template>
  </VirtualList>
</template>
```

## 6. 代码审查清单

- [ ] TypeScript 类型是否完整
- [ ] 是否有未使用的变量/导入
- [ ] 组件命名是否规范
- [ ] Props 是否定义类型
- [ ] 是否有内存泄漏风险
- [ ] 是否有 XSS 风险
- [ ] 错误处理是否完善
- [ ] 是否有硬编码
