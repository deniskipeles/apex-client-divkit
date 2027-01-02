import java.io.File
import com.google.gms.googleservices.GoogleServicesPlugin.MissingGoogleServicesStrategy

plugins {
  alias(libs.plugins.android.application)
  alias(libs.plugins.kotlin.compose)
  alias(libs.plugins.kotlin.serialization)
  alias(libs.plugins.google.devtools.ksp)
  alias(libs.plugins.secrets)
  alias(libs.plugins.google.services)
}

// The release tag is the version: `v0.1.0-dev.6` ships an APK whose About sheet reads
// `0.1.0-dev.6`. Read it from a local, because `versionName` is not populated yet when the
// product flavors below are configured (`versionName!!` there is a NullPointerException).
val apexVersionName = "0.1.0-dev.6"

android {
  namespace = "com.example"
  compileSdk { version = release(36) { minorApiLevel = 1 } }

  defaultConfig {
    applicationId = "io.apexkit.client.terminal"
    minSdk = 24
    targetSdk = 36
    versionCode = 6
    versionName = apexVersionName

    testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

    // `splits.abi.include` only constrains the per-ABI split APKs; the universal APK still
    // packages every ABI found in dependencies. Keep it to the shipped ABIs: x86 is
    // emulator-only and adds ~25 MB to the universal APK.
    ndk {
      abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64")
    }

  }

  // Do not remove or modify these signingConfigs. They are necessary for building, installing,
  // and updating Android apps in AI Studio.
  signingConfigs {
    create("release") {
      // `ANDROID_KEYSTORE_PATH` is what the release workflow exports after decoding
      // `ANDROID_KEYSTORE_BASE64`; `KEYSTORE_PATH` stays the local override. The committed
      // `my-upload-key.jks` is only the last resort so a plain local release still signs.
      val keystorePath = System.getenv("KEYSTORE_PATH")
        ?: System.getenv("ANDROID_KEYSTORE_PATH")
        ?: "${rootDir}/my-upload-key.jks"
      storeFile = file(keystorePath)
      storePassword = System.getenv("STORE_PASSWORD")
      // An operator key does not have to use the demo alias, and most keys reuse the store
      // password for the key.
      keyAlias = System.getenv("KEY_ALIAS") ?: "upload"
      keyPassword = System.getenv("KEY_PASSWORD") ?: System.getenv("STORE_PASSWORD")
    }
    create("debugConfig") {
      storeFile = file("${rootDir}/debug.keystore")
      storePassword = "android"
      keyAlias = "androiddebugkey"
      keyPassword = "android"
    }
  }

  splits {
    abi {
      isEnable = true
      reset()
      include("arm64-v8a", "armeabi-v7a", "x86_64")
      isUniversalApk = true
    }
  }


  // Two channels, one codebase.
  //
  // * dev  — ships the plaintext `demo/<id>/workspace.json` folders and allows runtime
  //          import of DivKit cards, collection schemas and icon packs.
  // * prod — ships only `demo/<id>/workspace.bin` (AES-256-GCM, key injected at build time)
  //          and refuses plaintext, so a release APK cannot be edited on device.
  flavorDimensions += "channel"
  // Dev-only authoring gateway (`DevWorkspaceTools`, `WorkspaceUpdate.endpoint`). Empty means
  // "no override": the dev dialog falls back to the emulator host alias and the update path
  // falls through to the manifest. Prod ships "" so a release APK cannot be repointed at an
  // authoring server.
  val devGatewayUrl = (project.findProperty("apexGatewayUrl") as String?).orEmpty()
  // Push gateway (registration + FCM drain). Blank falls back to GatewayConfig.DEFAULT_BASE,
  // so a build without the property still talks to the deployed gateway.
  val pushGatewayUrl = (project.findProperty("pushGatewayUrl") as String?
      ?: System.getenv("PUSH_GATEWAY_URL")
      ?: "").trim()
  // Identity secret: `appId` / `clientId` / `workspaceKey` are HMACs of it
  // (`engine/crypto/WorkspaceIdentity.kt`). Without it the app derives no identifier and the
  // settings sheet says so, rather than showing one every install would share.
  val appKey = (project.findProperty("apexAppKey") as String?
      ?: System.getenv("APEX_APP_KEY")
      ?: "").trim()
  productFlavors {
    create("dev") {
      dimension = "channel"
      // The name already carries the channel for a `-dev` line; suffixing again would read
      // `0.1.0-dev.5-dev`.
      versionNameSuffix = if (apexVersionName.contains("-dev")) "" else "-dev"
      buildConfigField("String", "WORKSPACE_MODE", "\"dev\"")
      buildConfigField("String", "WORKSPACE_KEY", "\"\"")
      buildConfigField("String", "GATEWAY_URL", "\"$devGatewayUrl\"")
      buildConfigField("String", "PUSH_GATEWAY_URL", "\"$pushGatewayUrl\"")
      buildConfigField("String", "APP_KEY", "\"$appKey\"")
    }
    create("prod") {
      dimension = "channel"
      buildConfigField("String", "WORKSPACE_MODE", "\"prod\"")
      buildConfigField("String", "WORKSPACE_KEY", "\"${workspaceKey()}\"")
      buildConfigField("String", "GATEWAY_URL", "\"\"")
      buildConfigField("String", "PUSH_GATEWAY_URL", "\"$pushGatewayUrl\"")
      buildConfigField("String", "APP_KEY", "\"$appKey\"")
    }
  }

  buildTypes {
    release {
      isCrunchPngs = false
      isMinifyEnabled = true
      isShrinkResources = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
      // Do not remove or modify this signingConfig assignment. It is necessary for Android apps in
      // AI Studio.
      signingConfig = signingConfigs.getByName("release")
    }
    debug {
      // Do not remove or modify this signingConfig assignment. It is necessary for Android apps in
      // AI Studio.
      signingConfig = signingConfigs.getByName("debugConfig")
    }
  }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_11
    targetCompatibility = JavaVersion.VERSION_11
  }
  buildFeatures {
    compose = true
    buildConfig = true
  }
  testOptions { unitTests { isIncludeAndroidResources = true } }
  dependenciesInfo {
    includeInApk = false
    includeInBundle = true
  }
}

// Contract tests read shared fixtures/docs from the repo's packages/contract; the path is
// exposed as a system property because the test task's working directory is this project dir
// (apps/android). This directory is the Gradle root, so the repo root is two levels up.
tasks.withType<Test>().configureEach {
  val repoRoot = rootProject.layout.projectDirectory.asFile.parentFile.parentFile
  systemProperty("contract.dir", File(repoRoot, "packages/contract").absolutePath)
  // Robolectric + Compose tests build real view hierarchies; the 512 MB worker default makes
  // Compose's idling resource time out (AppNotIdleException) once GC starts thrashing. Reusing
  // one worker for every class also leaks pending frames between them, so fork per class.
  maxHeapSize = "2g"
  forkEvery = 1
}

// Configure the Secrets Gradle Plugin to use .env and .env.example files
// to match the convention used in Web projects.
secrets {
  propertiesFileName = ".env"
  defaultPropertiesFileName = ".env.example"
  ignoreList.add("FIREBASE_APPCHECK_DEBUG_TOKEN")
}

googleServices { missingGoogleServicesStrategy = MissingGoogleServicesStrategy.WARN }

dependencies {
  implementation(platform(libs.androidx.compose.bom))
  implementation(libs.androidx.activity.compose)
  implementation(libs.androidx.camera.camera2)
  implementation(libs.androidx.camera.core)
  implementation(libs.androidx.camera.lifecycle)
  implementation(libs.androidx.camera.view)
  implementation(libs.androidx.compose.material.icons.core)
  implementation(libs.androidx.compose.material.icons.extended)
  implementation(libs.androidx.compose.material3)
  implementation(libs.androidx.compose.ui)
  implementation(libs.androidx.compose.ui.graphics)
  implementation(libs.androidx.compose.ui.tooling.preview)
  implementation(libs.androidx.core.ktx)
  implementation(libs.coil.compose)
  implementation(libs.androidx.lifecycle.runtime.compose)
  implementation(libs.androidx.lifecycle.runtime.ktx)
  implementation(libs.androidx.lifecycle.viewmodel.compose)

  implementation(libs.kotlinx.coroutines.android)
  implementation(libs.kotlinx.coroutines.core)
  implementation(libs.kotlinx.serialization.json)
  implementation(libs.androidx.work.runtime.ktx)
  implementation(libs.okhttp)
  // FCM only delivers the silent SYNC_PENDING poke; google-services.json is optional
  // (missingGoogleServicesStrategy = WARN) and the client fails closed without it.
  implementation(platform(libs.firebase.bom))
  implementation(libs.firebase.messaging)
  testImplementation(libs.androidx.compose.ui.test.junit4)
  testImplementation(libs.androidx.core)
  testImplementation(libs.androidx.junit)
  testImplementation(libs.junit)
  testImplementation(libs.kotlinx.coroutines.test)
  testImplementation(libs.robolectric)
  androidTestImplementation(platform(libs.androidx.compose.bom))
  androidTestImplementation(libs.androidx.compose.ui.test.junit4)
  androidTestImplementation(libs.androidx.espresso.core)
  androidTestImplementation(libs.androidx.junit)
  androidTestImplementation(libs.androidx.runner)
  debugImplementation(libs.androidx.compose.ui.test.manifest)
  debugImplementation(libs.androidx.compose.ui.tooling)

  implementation(libs.mlkit.text.recognition)
  implementation(libs.mlkit.barcode.scanning)
  implementation(libs.mediapipe.tasks.text)
  implementation(libs.tensorflow.lite)
  implementation(libs.tensorflow.lite.support.api)

  // Ktor powers tools://net (HTTP client + embedded LAN transfer hub server).
  implementation(libs.ktor.client.core)
  implementation(libs.ktor.client.cio)
  implementation(libs.ktor.client.websockets)
  implementation(libs.ktor.server.core)
  implementation(libs.ktor.server.cio)
  testImplementation(libs.ktor.client.mock)
  testImplementation(libs.ktor.server.websockets)

  // ZXing renders the tools://code-generate bar/QR code matrices and images.
  implementation(libs.zxing.core)

  // The workspace database runs on the SQLite shipped in the APK. JSON1 (`json_extract`) is a
  // compile-time flag of the platform's library and is absent on Android below API 31, which
  // would make every ApexQuery v2 document unrunnable on those handsets.
  implementation(libs.androidx.sqlite.bundled)

  // DivKit renders the workspace cards. The cards are DivKit documents; this repo owns only
  // the `custom` blocks DivKit has no primitive for (charts, json_list, the icon button).
  implementation(libs.divkit)

}

// `sqlite-bundled` ships native libraries per Android ABI; the unit tests run on the host JVM,
// so their runtime classpath resolves the JVM build of the same library (host natives, same
// Kotlin API). The app itself always uses the Android artifact.
configurations.matching { it.name.endsWith("UnitTestRuntimeClasspath") }.configureEach {
  resolutionStrategy.dependencySubstitution {
    substitute(module("androidx.sqlite:sqlite-bundled"))
      .using(module("androidx.sqlite:sqlite-bundled-jvm:${libs.versions.sqliteBundled.get()}"))
  }
}

// ---- workspace packaging (dev plaintext -> prod encrypted) -----------------------------

/**
 * Workspace encryption key for production builds.
 *
 * Supplied with `-PapexWorkspaceKey=<64 hex chars>` or `APEX_WORKSPACE_KEY`. Never commit a
 * key: the prod channel fails the build when it is missing.
 */
fun workspaceKey(): String =
    (providers.gradleProperty("apexWorkspaceKey").orNull
        ?: System.getenv("APEX_WORKSPACE_KEY")
        ?: "").trim()

fun requireWorkspaceKey(): String = workspaceKey().ifBlank {
    throw GradleException(
        "production workspace build needs a key: -PapexWorkspaceKey=<64 hex chars> or APEX_WORKSPACE_KEY"
    )
}

/**
 * The demo tenants are not committed twice: `apps/dev-server/client/public/workspaces` is the
 * only copy. This task materialises the `src/dev/resources/demo` tree the dev flavour packs as
 * java resources; the folder is gitignored.
 *
 * Each channel ships the workspaces the catalogue marks for it (`targets.channels`), so the
 * `acme_pos` showcase stays in dev builds and never reaches a production APK.
 */
val demoResourcesDir = layout.projectDirectory.dir("src/dev/resources")
val workspaceBundleDir = layout.projectDirectory.dir("../dev-server/client/public/workspaces")

val syncDemoWorkspaces = tasks.register<SyncDemoWorkspacesTask>("syncDemoWorkspaces") {
    group = "build"
    description = "Materialises the dev channel's demo tenants from the workspace bundles."
    sourceDir.set(workspaceBundleDir)
    channel.set("dev")
    outputDir.set(demoResourcesDir)
}

tasks.matching { it.name.matches(Regex("process.*JavaRes")) }.configureEach { dependsOn(syncDemoWorkspaces) }
tasks.named("preBuild") { dependsOn(syncDemoWorkspaces) }

val encryptWorkspaces = tasks.register<EncryptWorkspacesTask>("encryptWorkspaces") {
    group = "build"
    description = "Encrypts the prod channel's workspace bundles."
    // Reads the bundle tree, not the synced dev tree: the prod set is a different set.
    input.set(workspaceBundleDir)
    channel.set("prod")
    outputDir.set(layout.buildDirectory.dir("generated/workspace"))
    workspaceKey.set(requireWorkspaceKey())
}

androidComponents {
    onVariants(selector().withFlavor("channel" to "prod")) { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(encryptWorkspaces, EncryptWorkspacesTask::outputDir)
    }
}
