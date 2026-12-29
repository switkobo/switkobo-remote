plugins {
    id("com.android.application") version "8.13.2"
    id("org.jetbrains.kotlin.android") version "2.2.21"
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.21"
}

val voicePreview = providers.gradleProperty("voicePreview").orNull == "true"

android {
    namespace = "app.tvremote.android"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    defaultConfig {
        applicationId = if (voicePreview) "app.tvremote.android.voicepreview" else "app.tvremote.android"
        manifestPlaceholders["appLabel"] = "TV Remote"
        minSdk = 26
        targetSdk = 36
        versionCode = 23
        versionName = "0.3.10"
        // Every advertised ABI must include the native playback engine.
        ndk { abiFilters += setOf("arm64-v8a", "x86_64") }
    }
    buildFeatures { compose = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
kotlin { jvmToolchain(17) }

dependencies {
    implementation(platform("androidx.compose:compose-bom:2025.10.01"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.4")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.caverock:androidsvg-aar:1.4")
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("dev.ffmpegkit-maintained:ffmpeg-kit-video:8.1.9")
    implementation("org.nanohttpd:nanohttpd:2.3.1")
    implementation("org.jsoup:jsoup:1.19.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}

val remoteArt by tasks.registering(Sync::class) {
    from(rootProject.file("../web/public/app-icons/tv-remote-192.png")) {
        into("drawable-nodpi")
        rename { "tv_remote_icon.png" }
    }
    into(layout.buildDirectory.dir("generated/remoteArt"))
}
android.sourceSets["main"].res.srcDir(layout.buildDirectory.dir("generated/remoteArt"))
val remoteIcons by tasks.registering(Sync::class) {
    from(rootProject.file("../web/public")) {
        include("icons/*.svg", "icons/LICENSE", "brands/*.svg", "brands/LICENSE.md")
    }
    into(layout.buildDirectory.dir("generated/remoteIcons"))
}
android.sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/remoteIcons"))
tasks.named("preBuild") { dependsOn(remoteArt, remoteIcons) }
val playbackUi by tasks.registering(Sync::class) {
    from(rootProject.file("../web/public")) {
        include("index.html", "style.css", "app.js", "cast.js", "movies.js", "library.js", "subtitles.js",
            "fonts/*.woff2", "fonts/*-LICENSE.txt", "stick*.js", "volume.js", "icon.svg", "app-icons/*.png", "icons/*.svg", "brands/*.svg")
        into("playback")
    }
    into(layout.buildDirectory.dir("generated/playbackUi"))
}
android.sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/playbackUi"))
tasks.named("preBuild") { dependsOn(playbackUi) }
