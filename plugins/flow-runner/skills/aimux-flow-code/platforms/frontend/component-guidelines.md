# 前端组件设计规范

## 1. 组件结构

### 1.1 单文件组件结构

```vue
<template>
  <!-- 模板 -->
</template>

<script setup lang="ts">
// 1. 导入
import { ref, computed, onMounted } from 'vue'
import type { Order } from '@/types/order'

// 2. Props 定义
const props = defineProps<{
  orderId: number
  readonly?: boolean
}>()

// 3. Emits 定义
const emit = defineEmits<{
  (e: 'update', order: Order): void
  (e: 'delete', id: number): void
}>()

// 4. 响应式数据
const loading = ref(false)
const order = ref<Order | null>(null)

// 5. 计算属性
const statusText = computed(() => {
  return order.value?.status ?? ''
})

// 6. 方法
const fetchOrder = async () => {
  loading.value = true
  // ...
}

// 7. 生命周期
onMounted(() => {
  fetchOrder()
})
</script>

<style lang="scss" scoped>
/* 样式 */
</style>
```

### 1.2 组件分类

| 类型 | 说明 | 示例 |
|------|------|------|
| 基础组件 | 通用UI组件 | BaseButton, BaseTable |
| 业务组件 | 业务相关组件 | DishCard, OrderItem |
| 容器组件 | 管理状态和逻辑 | OrderList, DishManager |
| 展示组件 | 纯展示，无状态 | DishInfo, OrderStatus |

## 2. Props 规范

### 2.1 定义方式

```typescript
// 使用 TypeScript 类型
const props = defineProps<{
  // 必填属性
  orderId: number
  // 可选属性
  title?: string
  // 带默认值
  size?: 'small' | 'medium' | 'large'
}>()

// 带默认值
const props = withDefaults(defineProps<{
  size?: 'small' | 'medium' | 'large'
  disabled?: boolean
}>(), {
  size: 'medium',
  disabled: false
})
```

### 2.2 Props 原则

| 原则 | 说明 |
|------|------|
| 类型明确 | 使用 TypeScript 类型 |
| 单向数据流 | 不直接修改 props |
| 命名语义化 | 使用清晰的属性名 |
| 适当默认值 | 可选属性提供默认值 |

## 3. Emits 规范

### 3.1 定义方式

```typescript
// 类型安全的事件定义
const emit = defineEmits<{
  (e: 'update', value: string): void
  (e: 'delete', id: number): void
  (e: 'change', data: { field: string; value: unknown }): void
}>()

// 触发事件
const handleUpdate = () => {
  emit('update', 'new value')
}
```

### 3.2 事件命名

| 规则 | 示例 |
|------|------|
| 动词开头 | update, delete, change |
| 驼峰命名 | updateStatus, changeValue |
| 语义清晰 | onSubmit, onCancel |

## 4. Slots 规范

### 4.1 具名插槽

```vue
<!-- 子组件 -->
<template>
  <div class="card">
    <header v-if="$slots.header">
      <slot name="header"></slot>
    </header>
    <main>
      <slot></slot>
    </main>
    <footer v-if="$slots.footer">
      <slot name="footer"></slot>
    </footer>
  </div>
</template>

<!-- 父组件使用 -->
<BaseCard>
  <template #header>
    <h3>订单详情</h3>
  </template>
  <p>订单内容</p>
  <template #footer>
    <el-button>确认</el-button>
  </template>
</BaseCard>
```

### 4.2 作用域插槽

```vue
<!-- 子组件 -->
<template>
  <ul>
    <li v-for="item in items" :key="item.id">
      <slot name="item" :item="item" :index="index">
        {{ item.name }}
      </slot>
    </li>
  </ul>
</template>

<!-- 父组件使用 -->
<BaseList :items="orderItems">
  <template #item="{ item }">
    <OrderItem :data="item" />
  </template>
</BaseList>
```

## 5. 组件通信

### 5.1 通信方式

| 方式 | 适用场景 |
|------|---------|
| Props / Emits | 父子组件 |
| v-model | 表单双向绑定 |
| Provide / Inject | 跨层级组件 |
| Pinia | 全局状态 |
| EventBus | 任意组件（谨慎使用） |

### 5.2 v-model 使用

```vue
<!-- 子组件 -->
<script setup lang="ts">
const props = defineProps<{
  modelValue: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
}>()

const inputValue = computed({
  get: () => props.modelValue,
  set: (val) => emit('update:modelValue', val)
})
</script>

<template>
  <input v-model="inputValue" />
</template>

<!-- 父组件 -->
<BaseInput v-model="searchText" />
```

## 6. 样式规范

### 6.1 Scoped 样式

```vue
<style lang="scss" scoped>
.order-card {
  padding: 16px;
  border-radius: 8px;

  &__header {
    font-size: 18px;
    font-weight: bold;
  }

  &__content {
    margin-top: 12px;
  }

  &--active {
    border-color: var(--el-color-primary);
  }
}
</style>
```

### 6.2 BEM 命名

| 类型 | 格式 | 示例 |
|------|------|------|
| Block | .block | .order-card |
| Element | .block__element | .order-card__header |
| Modifier | .block--modifier | .order-card--active |

### 6.3 深度选择器

```scss
// 修改子组件样式（谨慎使用）
:deep(.el-input__inner) {
  border-color: #ccc;
}
```

## 7. 组件设计原则

| 原则 | 说明 |
|------|------|
| 单一职责 | 一个组件只做一件事 |
| 高内聚低耦合 | 组件内聚，减少依赖 |
| 可复用 | 设计通用性 |
| 可测试 | 便于单元测试 |
| 可维护 | 代码清晰，注释完善 |
