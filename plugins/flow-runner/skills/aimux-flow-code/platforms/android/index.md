# Android 开发规范

## 概述

本规范定义连锁餐饮管理系统 Android 客户端开发标准，技术栈为 Kotlin + MVVM + Jetpack。

## 文档索引

| 文档 | 说明 |
|------|------|
| [目录结构规范](./directory-structure.md) | 项目目录结构约定 |
| [组件设计规范](./component-guidelines.md) | Activity/Fragment/ViewModel 规范 |
| [代码质量规范](./quality-guidelines.md) | 代码质量标准 |
| [安全规范](./security-guidelines.md) | 移动端安全规范 |

## 技术栈

| 组件 | 说明 |
|------|------|
| Kotlin | 开发语言 |
| MVVM | 架构模式 |
| Jetpack | 官方组件库 |
| Coroutines | 协程异步 |
| Flow | 响应式流 |
| Hilt | 依赖注入 |
| Retrofit | 网络请求 |
| Room | 本地数据库 |
| Coil | 图片加载 |
| Navigation | 导航组件 |

## 最低版本

| 项目 | 版本 |
|------|------|
| minSdkVersion | 26 (Android 8.0) |
| targetSdkVersion | 34 (Android 14) |
| compileSdkVersion | 34 |
| Kotlin | 1.9+ |
| Gradle | 8.0+ |
