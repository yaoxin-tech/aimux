# 前端安全规范

## 1. XSS 防护

### 1.1 输出转义

```vue
<template>
  <!-- 安全：Vue 自动转义 -->
  <div>{{ userInput }}</div>

  <!-- 危险：v-html 可能导致 XSS -->
  <div v-html="htmlContent"></div>
</template>

<script setup lang="ts">
// 如果必须使用 v-html，需要先消毒
import DOMPurify from 'dompurify'

const htmlContent = computed(() =>
  DOMPurify.sanitize(rawHtml)
)
</script>
```

### 1.2 URL 处理

```typescript
// 验证 URL 协议
function isSafeUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return ['http:', 'https:'].includes(parsed.protocol)
  } catch {
    return false
  }
}

// 使用
<a v-if="isSafeUrl(link)" :href="link">链接</a>
```

### 1.3 危险操作

| 危险操作 | 安全替代 |
|---------|---------|
| v-html | 使用 DOMPurify 消毒 |
| innerHTML | 使用 textContent |
| eval() | 禁止使用 |
| document.write | 禁止使用 |

## 2. CSRF 防护

### 2.1 Token 机制

```typescript
// api/request.ts
import axios from 'axios'

const request = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL
})

// 请求拦截器添加 Token
request.interceptors.request.use(config => {
  const token = localStorage.getItem('token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }

  // CSRF Token（如果使用 Cookie 认证）
  const csrfToken = getCookie('XSRF-TOKEN')
  if (csrfToken) {
    config.headers['X-XSRF-TOKEN'] = csrfToken
  }

  return config
})
```

### 2.2 SameSite Cookie

```typescript
// 后端设置 Cookie 时
Set-Cookie: token=xxx; SameSite=Strict; Secure; HttpOnly
```

## 3. 敏感数据处理

### 3.1 不存储敏感信息

```typescript
// 禁止：localStorage 存储敏感信息
localStorage.setItem('password', password)  // 危险！
localStorage.setItem('creditCard', cardNumber)  // 危险！

// 允许：存储 Token（短期有效）
localStorage.setItem('token', token)
```

### 3.2 内存中及时清理

```typescript
// 敏感数据用完即清
const handleLogin = async () => {
  const password = formData.password
  await login({ username: formData.username, password })

  // 清理敏感数据
  formData.password = ''
}
```

### 3.3 控制台不输出敏感信息

```typescript
// 禁止
console.log('用户密码:', password)
console.log('Token:', token)

// 生产环境禁用 console
if (import.meta.env.PROD) {
  console.log = () => {}
  console.warn = () => {}
}
```

## 4. 输入验证

### 4.1 前端验证

```typescript
// 手机号验证
const phoneRegex = /^1[3-9]\d{9}$/

// 邮箱验证
const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// 密码强度验证
const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/

// Element Plus 表单验证
const rules = {
  phone: [
    { required: true, message: '请输入手机号' },
    { pattern: phoneRegex, message: '手机号格式不正确' }
  ],
  password: [
    { required: true, message: '请输入密码' },
    { min: 8, message: '密码至少8位' },
    { pattern: passwordRegex, message: '密码需包含大小写字母和数字' }
  ]
}
```

### 4.2 防止注入

```typescript
// SQL 注入由后端防护，但前端也应基本过滤
function sanitizeInput(input: string): string {
  return input.replace(/[<>'"&]/g, char => {
    const entities: Record<string, string> = {
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;',
      '&': '&amp;'
    }
    return entities[char] || char
  })
}
```

## 5. 依赖安全

### 5.1 依赖审计

```bash
# 检查依赖漏洞
npm audit

# 自动修复
npm audit fix

# 查看过时依赖
npm outdated
```

### 5.2 依赖原则

| 原则 | 说明 |
|------|------|
| 最小化依赖 | 只安装必要的包 |
| 锁定版本 | 使用 package-lock.json |
| 定期更新 | 关注安全更新 |
| 审查来源 | 使用知名可靠的包 |

## 6. 通信安全

### 6.1 HTTPS

```typescript
// 强制 HTTPS
if (location.protocol !== 'https:' && import.meta.env.PROD) {
  location.replace(`https:${location.href.substring(location.protocol.length)}`)
}
```

### 6.2 API 安全

```typescript
// 请求超时设置
const request = axios.create({
  timeout: 10000
})

// 响应拦截处理认证失败
request.interceptors.response.use(
  response => response,
  error => {
    if (error.response?.status === 401) {
      // Token 过期，跳转登录
      localStorage.removeItem('token')
      router.push('/login')
    }
    return Promise.reject(error)
  }
)
```

## 7. 安全检查清单

- [ ] 所有用户输入都经过验证
- [ ] 不使用 v-html 或已消毒
- [ ] 敏感数据不存储在 localStorage
- [ ] 生产环境禁用 console
- [ ] 使用 HTTPS
- [ ] Token 安全存储和传输
- [ ] 定期检查依赖漏洞
- [ ] CSP 头配置（后端）
- [ ] 密码输入框使用 type="password"
- [ ] 敏感操作需要二次确认
