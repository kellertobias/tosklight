plugins {
    id("com.android.application") version "8.13.2"
    id("org.jetbrains.kotlin.android") version "2.2.21"
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.21"
}

val artifacts = providers.environmentVariable("LIGHT_ARTIFACTS_DIR").orNull
    ?.let { file(it) } ?: file("../../.artifacts")
layout.buildDirectory.set(artifacts.resolve("build/android"))
val version = providers.environmentVariable("LIGHT_RELEASE_VERSION").orElse("0.0.1").get()
val versionParts = version.split('.').map { it.toInt() }
require(versionParts.size == 3 && versionParts[0] in 0..2099 && versionParts.drop(1).all { it in 0..999 })

android {
    namespace = "de.tosklight.remote"
    compileSdk = 36
    defaultConfig {
        applicationId = "de.tosklight.remote"
        minSdk = 29
        targetSdk = 36
        versionName = version
        versionCode = versionParts[0] * 1_000_000 + versionParts[1] * 1_000 + versionParts[2]
    }
    buildFeatures { compose = true }
    sourceSets["main"].assets.srcDir("../../assets/icons")
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
kotlin { jvmToolchain(17) }

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.06.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-core:1.7.8")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("com.caverock:androidsvg-aar:1.4")
    implementation("com.squareup.okhttp3:okhttp:5.1.0")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    implementation("com.google.zxing:core:3.5.3")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
    testImplementation("com.squareup.okhttp3:okhttp-tls:5.1.0")
}
