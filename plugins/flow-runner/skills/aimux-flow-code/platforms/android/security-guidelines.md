# Android 安全规范

## 1. 数据安全

### 1.1 敏感数据存储

```kotlin
// 使用 EncryptedSharedPreferences 存储敏感数据
@Singleton
class SecureStorage @Inject constructor(
    @ApplicationContext private val context: Context
) {
    private val masterKey = MasterKey.Builder(context)
        .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
        .build()

    private val sharedPreferences = EncryptedSharedPreferences.create(
        context,
        "secure_prefs",
        masterKey,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    fun saveToken(token: String) {
        sharedPreferences.edit().putString("token", token).apply()
    }

    fun getToken(): String? {
        return sharedPreferences.getString("token", null)
    }
}
```

### 1.2 数据库加密

```kotlin
// 使用 SQLCipher 加密数据库
@Database(entities = [OrderEntity::class], version = 1)
abstract class AppDatabase : RoomDatabase() {
    abstract fun orderDao(): OrderDao
}

// 构建加密数据库
fun buildEncryptedDatabase(context: Context, passphrase: String): AppDatabase {
    val factory = SupportFactory(passphrase.toByteArray())
    return Room.databaseBuilder(context, AppDatabase::class.java, "catering.db")
        .openHelperFactory(factory)
        .build()
}
```

### 1.3 内存中的敏感数据

```kotlin
// 使用完立即清除
fun processPayment(cardNumber: String) {
    try {
        // 处理支付
    } finally {
        // 清除敏感数据
        cardNumber.toCharArray().fill('\u0000')
    }
}

// 避免在日志中打印敏感数据
Logger.d("Processing order: $orderNo") // OK
Logger.d("Password: $password") // 禁止！
```

## 2. 网络安全

### 2.1 HTTPS 配置

```xml
<!-- res/xml/network_security_config.xml -->
<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <domain-config cleartextTrafficPermitted="false">
        <domain includeSubdomains="true">api.catering.com</domain>
        <pin-set expiration="2025-01-01">
            <pin digest="SHA-256">base64EncodedPublicKeyHash</pin>
            <!-- 备用证书 -->
            <pin digest="SHA-256">backupBase64EncodedPublicKeyHash</pin>
        </pin-set>
    </domain-config>
</network-security-config>

<!-- AndroidManifest.xml -->
<application
    android:networkSecurityConfig="@xml/network_security_config">
```

### 2.2 证书锁定

```kotlin
// OkHttp 证书锁定
val certificatePinner = CertificatePinner.Builder()
    .add("api.catering.com", "sha256/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
    .build()

val okHttpClient = OkHttpClient.Builder()
    .certificatePinner(certificatePinner)
    .build()
```

### 2.3 请求签名

```kotlin
class SignInterceptor : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val originalRequest = chain.request()

        val timestamp = System.currentTimeMillis().toString()
        val nonce = UUID.randomUUID().toString()

        // 生成签名
        val signContent = buildString {
            append(originalRequest.method)
            append(originalRequest.url.encodedPath)
            append(timestamp)
            append(nonce)
        }
        val sign = HmacUtils.hmacSha256(SECRET_KEY, signContent)

        val newRequest = originalRequest.newBuilder()
            .addHeader("X-Timestamp", timestamp)
            .addHeader("X-Nonce", nonce)
            .addHeader("X-Sign", sign)
            .build()

        return chain.proceed(newRequest)
    }
}
```

## 3. 代码安全

### 3.1 混淆配置

```proguard
# proguard-rules.pro

# 保留实体类
-keep class com.catering.app.data.api.response.** { *; }
-keep class com.catering.app.domain.model.** { *; }

# 保留枚举
-keepclassmembers enum * {
    public static **[] values();
    public static ** valueOf(java.lang.String);
}

# Retrofit
-keepattributes Signature
-keepattributes Exceptions

# 移除日志
-assumenosideeffects class android.util.Log {
    public static int v(...);
    public static int d(...);
    public static int i(...);
}
```

### 3.2 防止反编译

```kotlin
// 检测调试器
fun isDebuggerConnected(): Boolean {
    return Debug.isDebuggerConnected() || Debug.waitingForDebugger()
}

// 检测 Root
fun isDeviceRooted(): Boolean {
    val paths = arrayOf(
        "/system/app/Superuser.apk",
        "/system/xbin/su",
        "/system/bin/su"
    )
    return paths.any { File(it).exists() }
}

// 检测模拟器
fun isEmulator(): Boolean {
    return Build.FINGERPRINT.contains("generic") ||
           Build.MODEL.contains("Emulator")
}
```

### 3.3 安全启动检查

```kotlin
class SecurityCheckActivity : AppCompatActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (BuildConfig.RELEASE) {
            // Root 检测
            if (isDeviceRooted()) {
                showSecurityWarning("检测到设备已Root，存在安全风险")
                return
            }

            // 调试器检测
            if (isDebuggerConnected()) {
                finish()
                return
            }
        }

        // 正常启动
        startMainActivity()
    }
}
```

## 4. 输入安全

### 4.1 输入验证

```kotlin
object InputValidator {

    fun isValidPhone(phone: String): Boolean {
        return phone.matches(Regex("^1[3-9]\\d{9}$"))
    }

    fun isValidPassword(password: String): Boolean {
        // 至少8位，包含大小写字母和数字
        return password.matches(Regex("^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d).{8,}$"))
    }

    fun sanitizeInput(input: String): String {
        return input.replace(Regex("[<>\"'&]"), "")
    }
}
```

### 4.2 WebView 安全

```kotlin
webView.settings.apply {
    javaScriptEnabled = true // 谨慎启用
    allowFileAccess = false
    allowContentAccess = false
    allowFileAccessFromFileURLs = false
    allowUniversalAccessFromFileURLs = false
}

// 限制 JS 调用
webView.addJavascriptInterface(SafeJsInterface(), "Android")

class SafeJsInterface {
    @JavascriptInterface
    fun showToast(message: String) {
        // 验证输入
        val safeMessage = InputValidator.sanitizeInput(message)
        // 处理
    }
}
```

## 5. 权限管理

### 5.1 运行时权限

```kotlin
class CameraActivity : AppCompatActivity() {

    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { isGranted ->
        if (isGranted) {
            openCamera()
        } else {
            showPermissionDeniedDialog()
        }
    }

    private fun requestCameraPermission() {
        when {
            ContextCompat.checkSelfPermission(
                this, Manifest.permission.CAMERA
            ) == PackageManager.PERMISSION_GRANTED -> {
                openCamera()
            }
            shouldShowRequestPermissionRationale(Manifest.permission.CAMERA) -> {
                showPermissionRationale()
            }
            else -> {
                cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
            }
        }
    }
}
```

### 5.2 最小权限原则

```xml
<!-- 只申请必要权限 -->
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.CAMERA" />

<!-- 可选功能使用 required=false -->
<uses-feature android:name="android.hardware.camera"
    android:required="false" />
```

## 6. 安全检查清单

- [ ] 敏感数据加密存储
- [ ] 使用 HTTPS 通信
- [ ] 证书锁定配置
- [ ] 代码混淆开启
- [ ] 日志不含敏感信息
- [ ] 输入验证完善
- [ ] WebView 安全配置
- [ ] 权限最小化
- [ ] Root/模拟器检测（可选）
- [ ] 防截屏配置（敏感页面）
