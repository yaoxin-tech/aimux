# 前端目录结构规范

## 1. 项目结构

```
catering-web/
├── public/                          # 静态资源
│   └── favicon.ico
├── src/
│   ├── api/                         # API 接口
│   │   ├── index.ts                 # API 统一导出
│   │   ├── request.ts               # Axios 封装
│   │   ├── order.ts                 # 订单接口
│   │   ├── dish.ts                  # 菜品接口
│   │   └── store.ts                 # 门店接口
│   ├── assets/                      # 静态资源
│   │   ├── images/
│   │   ├── icons/
│   │   └── styles/
│   │       ├── index.scss           # 全局样式入口
│   │       ├── variables.scss       # 变量定义
│   │       ├── mixins.scss          # 混入
│   │       └── reset.scss           # 样式重置
│   ├── components/                  # 公共组件
│   │   ├── common/                  # 通用组件
│   │   │   ├── BaseTable/
│   │   │   ├── BaseForm/
│   │   │   └── BasePagination/
│   │   ├── business/                # 业务组件
│   │   │   ├── DishCard/
│   │   │   ├── OrderItem/
│   │   │   └── CartDrawer/
│   │   └── layout/                  # 布局组件
│   │       ├── AppHeader/
│   │       ├── AppSidebar/
│   │       └── AppFooter/
│   ├── composables/                 # 组合式函数
│   │   ├── useOrder.ts
│   │   ├── useCart.ts
│   │   └── useAuth.ts
│   ├── constants/                   # 常量定义
│   │   ├── index.ts
│   │   └── order.ts
│   ├── directives/                  # 自定义指令
│   │   ├── index.ts
│   │   └── permission.ts
│   ├── hooks/                       # 通用 Hooks
│   │   ├── useLoading.ts
│   │   ├── usePagination.ts
│   │   └── useModal.ts
│   ├── layouts/                     # 布局
│   │   ├── DefaultLayout.vue
│   │   └── BlankLayout.vue
│   ├── plugins/                     # 插件
│   │   ├── index.ts
│   │   └── element-plus.ts
│   ├── router/                      # 路由配置
│   │   ├── index.ts
│   │   ├── routes.ts
│   │   └── guards.ts
│   ├── stores/                      # 状态管理
│   │   ├── index.ts
│   │   ├── user.ts
│   │   ├── order.ts
│   │   └── cart.ts
│   ├── types/                       # 类型定义
│   │   ├── api.d.ts
│   │   ├── order.d.ts
│   │   └── global.d.ts
│   ├── utils/                       # 工具函数
│   │   ├── index.ts
│   │   ├── format.ts
│   │   ├── validate.ts
│   │   └── storage.ts
│   ├── views/                       # 页面
│   │   ├── dashboard/
│   │   │   └── index.vue
│   │   ├── order/
│   │   │   ├── index.vue
│   │   │   ├── detail.vue
│   │   │   └── components/
│   │   │       └── OrderTable.vue
│   │   ├── dish/
│   │   │   ├── index.vue
│   │   │   └── components/
│   │   └── store/
│   ├── App.vue
│   └── main.ts
├── .env                             # 环境变量
├── .env.development
├── .env.production
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
└── eslint.config.js
```

## 2. 命名规范

### 2.1 文件命名

| 类型 | 规则 | 示例 |
|------|------|------|
| 组件文件 | PascalCase | `OrderTable.vue` |
| 组合式函数 | camelCase + use前缀 | `useOrder.ts` |
| 工具函数 | camelCase | `format.ts` |
| 类型文件 | camelCase + .d.ts | `order.d.ts` |
| 常量文件 | camelCase | `order.ts` |

### 2.2 组件命名

| 规则 | 示例 |
|------|------|
| 多词组合 | `OrderTable` 而非 `Table` |
| 基础组件前缀 | `BaseButton`、`BaseInput` |
| 业务组件 | `DishCard`、`OrderItem` |
| 单例组件前缀 | `TheHeader`、`TheSidebar` |

### 2.3 变量命名

| 类型 | 规则 | 示例 |
|------|------|------|
| 变量 | camelCase | `orderList` |
| 常量 | UPPER_SNAKE | `MAX_COUNT` |
| 组件 | PascalCase | `OrderTable` |
| 接口 | I + PascalCase | `IOrderItem` |
| 类型 | T + PascalCase | `TOrderStatus` |

## 3. 模块划分

### 3.1 API 模块

```typescript
// api/order.ts
import request from './request'
import type { Order, CreateOrderParams, OrderQuery } from '@/types/order'

export const orderApi = {
  // 获取订单列表
  getList(params: OrderQuery) {
    return request.get<PageResult<Order>>('/api/v1/orders', { params })
  },

  // 获取订单详情
  getDetail(id: number) {
    return request.get<Order>(`/api/v1/orders/${id}`)
  },

  // 创建订单
  create(data: CreateOrderParams) {
    return request.post<Order>('/api/v1/orders', data)
  },

  // 更新订单状态
  updateStatus(id: number, status: number) {
    return request.patch(`/api/v1/orders/${id}/status`, { status })
  }
}
```

### 3.2 类型定义

```typescript
// types/order.d.ts
export interface Order {
  id: number
  orderNo: string
  storeId: number
  status: OrderStatus
  totalAmount: number
  createTime: string
  items: OrderItem[]
}

export interface OrderItem {
  id: number
  dishId: number
  dishName: string
  quantity: number
  unitPrice: number
  totalPrice: number
}

export type OrderStatus = 'CREATED' | 'PAID' | 'COOKING' | 'COMPLETED' | 'CANCELED'

export interface OrderQuery {
  page: number
  size: number
  status?: OrderStatus
  startDate?: string
  endDate?: string
}
```

### 3.3 常量定义

```typescript
// constants/order.ts
export const ORDER_STATUS = {
  CREATED: { value: 'CREATED', label: '待支付', color: 'warning' },
  PAID: { value: 'PAID', label: '已支付', color: 'primary' },
  COOKING: { value: 'COOKING', label: '制作中', color: 'info' },
  COMPLETED: { value: 'COMPLETED', label: '已完成', color: 'success' },
  CANCELED: { value: 'CANCELED', label: '已取消', color: 'danger' }
} as const

export const ORDER_TYPE = {
  DINE_IN: { value: 1, label: '堂食' },
  TAKEOUT: { value: 2, label: '外卖' },
  PICKUP: { value: 3, label: '自取' }
} as const
```
