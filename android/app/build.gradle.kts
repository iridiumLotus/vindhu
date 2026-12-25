import groovy.json.JsonSlurper
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

/**
 * Play upload key. Locally: point VINDHU_KEYSTORE_PROPERTIES at a keystore.properties file kept
 * outside the repo. In CI: VINDHU_UPLOAD_KEYSTORE (path) plus the three passwords/alias env vars,
 * filled from GitHub secrets. Release builds fail without one (see releaseProblems below).
 */
val uploadKey: Map<String, String>? = run {
    val propsPath = System.getenv("VINDHU_KEYSTORE_PROPERTIES")
        ?: rootProject.file("../../vindhu-signing/keystore.properties").takeIf { it.exists() }?.path
    if (propsPath != null && file(propsPath).exists()) {
        val p = Properties().apply { file(propsPath).inputStream().use { load(it) } }
        mapOf(
            "storeFile" to p.getProperty("storeFile"),
            "storePassword" to p.getProperty("storePassword"),
            "keyAlias" to p.getProperty("keyAlias"),
            "keyPassword" to p.getProperty("keyPassword"),
        )
    } else {
        System.getenv("VINDHU_UPLOAD_KEYSTORE")?.let {
            mapOf(
                "storeFile" to it,
                "storePassword" to System.getenv("VINDHU_UPLOAD_STORE_PASSWORD"),
                "keyAlias" to System.getenv("VINDHU_UPLOAD_KEY_ALIAS"),
                "keyPassword" to System.getenv("VINDHU_UPLOAD_KEY_PASSWORD"),
            )
        }
    }
}

/**
 * A release must point at the real API and be signed with the upload key. Falling back to the
 * emulator URL or the debug key would ship a build that can't be trusted, so the build stops.
 */
val releaseProblems: List<String> = buildList {
    val apiUrl = System.getenv("VINDHU_API_URL")
    if (apiUrl.isNullOrBlank()) {
        add("VINDHU_API_URL is not set.")
    } else if (!apiUrl.startsWith("https://")) {
        add("VINDHU_API_URL must start with https:// (it is $apiUrl).")
    }
    val key = uploadKey
    if (key == null || key.values.any { it.isNullOrBlank() }) {
        add("The upload keystore is not set up (VINDHU_KEYSTORE_PROPERTIES or VINDHU_UPLOAD_KEYSTORE + passwords).")
    } else if (!file(key.getValue("storeFile")).exists()) {
        add("The upload keystore file ${key.getValue("storeFile")} does not exist.")
    }
}

/**
 * Firebase settings for notifications, from the google-services.json that Firebase gives for the app.
 * Kept outside the repo like the upload key: point VINDHU_FIREBASE_JSON at it. A build without one
 * works, and just doesn't offer notifications.
 */
val firebase: Map<String, String> = run {
    val json = System.getenv("VINDHU_FIREBASE_JSON")?.takeIf { it.isNotBlank() }?.let { file(it) }
        ?: rootProject.file("../../vindhu-signing/google-services.json")
    if (!json.exists()) {
        logger.lifecycle("No Firebase settings (VINDHU_FIREBASE_JSON): this build has no notifications.")
        return@run emptyMap()
    }
    val all = JsonSlurper().parseText(json.readText()) as Map<*, *>
    val project = all["project_info"] as Map<*, *>
    val client = (all["client"] as List<*>).map { it as Map<*, *> }.first {
        val info = (it["client_info"] as Map<*, *>)["android_client_info"] as Map<*, *>
        info["package_name"] == "org.vindhu.app"
    }
    mapOf(
        "PROJECT" to project["project_id"].toString(),
        "SENDER" to project["project_number"].toString(),
        "APP" to (client["client_info"] as Map<*, *>)["mobilesdk_app_id"].toString(),
        "KEY" to ((client["api_key"] as List<*>).first() as Map<*, *>)["current_key"].toString(),
    )
}

android {
    namespace = "org.vindhu.app"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "org.vindhu.app"
        minSdk = 26
        targetSdk = 36
        versionCode = (System.getenv("BUILD_NUMBER") ?: "1").toInt()
        versionName = "0.1.0"

        // Emulator default reaches the host machine's docker compose stack.
        buildConfigField("String", "API_URL", "\"${System.getenv("VINDHU_API_URL") ?: "http://10.0.2.2:8080"}\"")
        for (name in listOf("PROJECT", "SENDER", "APP", "KEY")) {
            buildConfigField("String", "FIREBASE_$name", "\"${firebase[name].orEmpty()}\"")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    signingConfigs {
        if (uploadKey != null) {
            create("upload") {
                storeFile = file(uploadKey.getValue("storeFile"))
                storePassword = uploadKey["storePassword"]
                keyAlias = uploadKey["keyAlias"]
                keyPassword = uploadKey["keyPassword"]
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = if (uploadKey != null) signingConfigs.getByName("upload") else null
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        jniLibs.useLegacyPackaging = false
    }
}

// Checked when a release task actually runs, so debug builds work without release secrets.
tasks.matching { it.name == "preReleaseBuild" }.configureEach {
    val problems = releaseProblems
    doFirst {
        if (problems.isNotEmpty()) throw GradleException("Release build refused: " + problems.joinToString(" "))
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.datastore.preferences)

    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.ui.graphics)
    implementation(libs.compose.ui.tooling.preview)
    implementation(libs.compose.material3)
    implementation(libs.compose.material.icons)
    debugImplementation(libs.compose.ui.tooling)

    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.okhttp)
    // Saves the chat backup's recovery key to Google Password Manager.
    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play)

    // Notifications (see notifications/PhoneAddress.kt).
    implementation(libs.firebase.messaging)

    implementation(libs.haze)
    implementation(libs.haze.glass)

    implementation(libs.matrix.sdk)

    testImplementation(libs.junit)
}
