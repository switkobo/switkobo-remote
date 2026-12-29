
package app.tvremote.android

import android.net.Uri
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream

private const val ORIGIN = "https://appassets.androidplatform.net"

@Composable
internal fun PlaybackPage(model: TvRemoteModel, dark: Boolean, close: () -> Unit,
    chooseSubtitle: (ValueCallback<Array<Uri>>) -> Unit) {
    val context = LocalContext.current
    val engine = remember(context) { PhonePlayback.get(context) }
    val requests = rememberCoroutineScope()
    var browser by remember { mutableStateOf<WebView?>(null) }
    var ready by remember { mutableStateOf(false) }
    var visible by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var title by remember { mutableStateOf("Play on TV") }
    var nested by remember { mutableStateOf(false) }
    var showSearch by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    val closeCurrent by rememberUpdatedState(close)
    val chooseCurrent by rememberUpdatedState(chooseSubtitle)
    val focus = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val canvas = if (dark) 0xff121212.toInt() else 0xfff4f4f4.toInt()
    val supported = remember { WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) }

    fun back() {
        if (!visible) close()
        else browser?.evaluateJavascript("window.tvRemoteAndroid.back();", null)
    }
    BackHandler { back() }
    Column(Modifier.fillMaxSize().imePadding()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = ::back, modifier = Modifier.semantics {
                contentDescription = if (nested) "Back" else "Back to remote"
            }) { Art("arrow-left") }
            Text(title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (nested) IconButton(onClick = { browser?.evaluateJavascript("window.tvRemoteAndroid.leave();", null) },
                modifier = Modifier.semantics { contentDescription = "Close playback" }) { Art("x", Modifier.size(20.dp)) }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = .36f))
        if (showSearch) PlaybackSearchField(query, onChange = { text ->
            query = text
            browser?.evaluateJavascript("window.tvRemoteAndroid.setSearchDraft(" + JSONObject.quote(text) + ");", null)
        }, onClear = {
            query = ""
            browser?.evaluateJavascript("window.tvRemoteAndroid.clearSearch();", null)
        }, onSearch = {
            if (query.trim().length >= 2) {
                keyboard?.hide()
                focus.clearFocus()
            }
            browser?.evaluateJavascript("window.tvRemoteAndroid.search(" + JSONObject.quote(query) + ");", null)
        })
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (supported) AndroidView(factory = { activity ->
                WebView(activity).apply {
                    alpha = 0f
                    setBackgroundColor(canvas)
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.allowFileAccess = false
                    settings.allowContentAccess = true // The subtitle picker returns a scoped content URI.
                    settings.setSupportMultipleWindows(false)
                    settings.javaScriptCanOpenWindowsAutomatically = false
                    settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    WebViewCompat.addWebMessageListener(this, "phonePlayback", setOf(ORIGIN)) { _, message, origin, isMain, reply ->
                        if (origin.toString().trimEnd('/') != ORIGIN || !isMain) return@addWebMessageListener
                        val raw = message.data?.takeIf { it.length <= 4_100_000 } ?: return@addWebMessageListener
                        val envelope = runCatching { JSONObject(raw) }.getOrNull() ?: return@addWebMessageListener
                        val id = envelope.optInt("id", -1)
                        val route = envelope.optString("route")
                        if (id < 0 || !route.matches(Regex("[a-z/-]{1,60}"))) return@addWebMessageListener
                        requests.launch {
                            val result = try {
                                val input = JSONObject(envelope.optString("body", "{}"))
                                json("id" to id, "status" to 200, "body" to engine.request(route, input, model))
                            } catch (e: CancellationException) { throw e }
                            catch (e: Exception) { json("id" to id, "status" to ((e as? PlaybackError)?.status ?: 500), "body" to json("error" to errorText(e))) }
                            runCatching { reply.postMessage(result.toString()) }
                        }
                    }
                    webChromeClient = object : WebChromeClient() {
                        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>,
                            params: FileChooserParams): Boolean {
                            chooseCurrent(callback)
                            return true
                        }
                    }
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
                        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                            val url = request.url
                            if (url.scheme != "https" || url.host != "appassets.androidplatform.net" ||
                                url.port != -1 || request.method != "GET") return missing()
                            val name = url.path.orEmpty().removePrefix("/").ifBlank { "index.html" }
                            if (!name.matches(Regex("[a-zA-Z0-9_./-]{1,100}")) || name.split('/').any { it == ".." || it == "." }) return missing()
                            return runCatching { bundledPage(activity.assets, name) }.getOrElse { missing() }
                        }
                        override fun onPageFinished(view: WebView, url: String) {
                            if (!url.startsWith("$ORIGIN/")) return
                            view.evaluateJavascript(PLAYBACK_VIEW) {
                                if (it == "true") ready = true
                                else error = "Couldn’t open Play on TV."
                            }
                        }
                    }
                    browser = this
                    loadUrl("$ORIGIN/")
                }
            }, modifier = Modifier.fillMaxSize(),
                onRelease = { it.stopLoading(); it.destroy() },
                update = {
                    it.setBackgroundColor(canvas)
                    it.alpha = if (visible) 1f else 0f
                    it.isEnabled = visible
                    it.importantForAccessibility = if (visible) android.view.View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
                        else android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                }
            )
            if (!visible) {
                Column(Modifier.padding(22.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    when {
                        !supported -> Text("Update Android System WebView to use Play on TV.")
                        error.isNotEmpty() -> Text(error)
                        else -> { CircularProgressIndicator(Modifier.size(24.dp)); Text("Opening Play on TV…") }
                    }
                }
            }
        }
    }
    LaunchedEffect(browser, ready) {
        val web = browser ?: return@LaunchedEffect
        if (!ready) return@LaunchedEffect
        while (true) {
            web.evaluateJavascript("window.tvRemoteAndroid.state();") { result ->
                val data = runCatching { JSONArray(result) }.getOrNull() ?: return@evaluateJavascript
                when (data.optString(0)) {
                    "closed" -> closeCurrent()
                    "open" -> {
                        visible = true
                        title = data.optString(1).ifBlank { "Play on TV" }
                        nested = data.optBoolean(2)
                        showSearch = data.optBoolean(3)
                    }
                }
            }
            delay(280)
        }
    }
    LaunchedEffect(ready, visible) {
        if (!visible) {
            delay(8000)
            if (!visible) error = "Couldn’t open Play on TV. Go back and try again."
        }
    }
    LaunchedEffect(browser, ready, dark) {
        if (ready) browser?.evaluateJavascript("setTheme('" + (if (dark) "dark" else "light") + "');", null)
    }
    LaunchedEffect(browser, visible, model.shareLink) {
        val url = model.shareLink ?: return@LaunchedEffect
        if (visible) browser?.evaluateJavascript("window.tvRemoteAndroid.share(" + JSONObject.quote(url) + ");") {
            if (it == "true" && model.shareLink == url) model.shareLink = null
        }
    }
}

@Composable
private fun PlaybackSearchField(query: String, onChange: (String) -> Unit, onClear: () -> Unit, onSearch: () -> Unit) {
    var focused by remember { mutableStateOf(false) }
    val colors = MaterialTheme.colorScheme
    val textStyle = MaterialTheme.typography.bodyLarge
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 10.dp)
            .background(if (focused) colors.surfaceContainerHigh else colors.surfaceContainer, RoundedCornerShape(16.dp))
            .padding(start = 12.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        BasicTextField(
            value = query,
            onValueChange = { onChange(it.take(100)) },
            modifier = Modifier.weight(1f).onFocusChanged { focused = it.isFocused }
                .semantics { contentDescription = "Search movies and series" },
            textStyle = textStyle.copy(color = colors.onSurface),
            cursorBrush = SolidColor(colors.onSurface),
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onSearch() }),
            decorationBox = { input ->
                Box(Modifier.fillMaxWidth().heightIn(min = 48.dp), contentAlignment = Alignment.CenterStart) {
                    if (query.isEmpty()) Text("Search movies and series", style = textStyle,
                        color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    input()
                }
            }
        )
        if (query.isNotEmpty()) IconButton(onClick = onClear,
            modifier = Modifier.semantics { contentDescription = "Clear title" }) { Art("x", Modifier.size(19.dp)) }
        FilledTonalIconButton(onClick = onSearch,
            modifier = Modifier.semantics { contentDescription = "Search titles" }) { Art("search", Modifier.size(21.dp)) }
    }
}

private fun missing() = WebResourceResponse("text/plain", "utf-8", 404, "Not found",
    emptyMap(), ByteArrayInputStream(ByteArray(0)))

private fun bundledPage(assets: android.content.res.AssetManager, name: String): WebResourceResponse {
    val type = when (name.substringAfterLast('.')) {
        "html" -> "text/html"
        "css" -> "text/css"
        "js" -> "application/javascript"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "woff2" -> "font/woff2"
        else -> return missing()
    }
    val input = if (name == "index.html") {
        val markup = assets.open("playback/index.html").bufferedReader().use { it.readText() }
            .replace(Regex("""<script src="/(?:pwa|updates|notifications|pickers|youtube)\.js" defer></script>"""), "")
            .replace("""<link rel="manifest" href="/manifest.webmanifest">""", "")
            .replace("""<link rel="stylesheet" href="/style.css">""",
                """<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/android-playback.css">""")
            .replace("""<script src="/app.js" defer></script>""",
                """<script src="/android-bridge.js" defer></script><script src="/app.js" defer></script>""")
        ByteArrayInputStream(markup.toByteArray())
    } else if (name in listOf("app.js", "cast.js", "subtitles.js", "library.js", "movies.js")) {
        val script = assets.open("playback/$name").bufferedReader().use { it.readText() }
            .replace("Keep your PC awake and reconnect to continue.", "Reconnect to your TV to continue.")
            .replace("Keep your PC awake while watching.", "Keep your phone on the same Wi-Fi as the TV.")
            .replace("Keep your PC awake. Playback continues when you close this sheet.", "Playback continues when you return to the remote.")
            .replace("PC not reachable", "TV connection unavailable")
            .replace("Set the key once on the PC. Every connected phone and tablet uses the same key.", "Save your Wyzie key on this phone to find subtitles online.")
            .replace("A key is saved on this PC", "A key is saved on this phone")
            .replace("path==='launch'?20000:10000", "path==='cast/control'?35000:path==='launch'?20000:10000")
            .replace("return target.page+'/'+selectedSeason.id+'/'+selectedEpisode.id;", "return target.page;")
        ByteArrayInputStream(script.toByteArray())
    } else assets.open("playback/$name")
    return WebResourceResponse(type, if (type.startsWith("image/")) null else "utf-8", 200, "OK",
        mapOf("Content-Security-Policy" to "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'self'",
            "X-Content-Type-Options" to "nosniff"), input)
}

private const val PLAYBACK_VIEW = """
(() => {
    if (typeof openCast !== 'function' || typeof poll !== 'function') return false;
    if (window.tvRemoteAndroid) return true;
    document.documentElement.dataset.androidPlayback = '';
    document.querySelector('main.shell').style.display = 'none';
    sheet.style.padding = '0';
    const panel = sheet.querySelector('.sheet-panel');
    const heading = document.querySelector('#sheet-title');
    Object.assign(panel.style, {
        height:'var(--sheet-height, 100dvh)', maxHeight:'none', maxWidth:'none',
        borderRadius:'0', border:'0', boxShadow:'none'
    });
    Object.assign(heading.parentElement.style, {
        position:'absolute', width:'1px', height:'1px', overflow:'hidden',
        padding:'0', clipPath:'inset(50%)', whiteSpace:'nowrap'
    });
    document.querySelector('#close-sheet').hidden = true;
    let opened = false;
    let shared = '';
    let exit = false;
    const backButton = () => {
        const selectors = castScreen === 'subtitles' ? ['#subtitle-back']
            : castScreen === 'link' ? ['#catalog-return']
            : castScreen === 'catalog' ? ['#library-cancel', '#library-entry-back', '#catalog-back', '#movie-keep']
            : [];
        return selectors.map(id => document.querySelector(id)).find(button => button && !button.hidden);
    };
    const prepareLink = () => {
        if (!shared || !sheet.open || sheetKind !== 'cast' || activeCast()) return;
        castScreen = 'link';
        castSheetSignature = '';
        movieDraft = shared;
        shared = '';
        window.renderCast();
    };
    const leave = () => requestClose(() => { exit = true; dismissSheet(); });
    const searchInput = () => sheet.open && sheetKind === 'cast' && castScreen === 'catalog' &&
        catalogUI.mode === 'search' && libraryUI.page === 'search' && document.querySelector('#movie-search');
    const setSearchDraft = text => {
        const input = searchInput();
        if (!input) return null;
        input.value = text;
        input.dispatchEvent(new Event('input', {bubbles:true}));
        return input.form;
    };
    window.tvRemoteAndroid = {
        state() {
            if (exit || (opened && !sheet.open)) return ['closed'];
            if (!opened && helperOnline) {
                openCast();
                opened = sheet.open;
                if (opened) window.remoteMotion?.settleSurface();
            }
            if (!opened) return ['connecting'];
            prepareLink();
            return ['open', heading.textContent.trim(), Boolean(backButton()), Boolean(searchInput())];
        },
        setSearchDraft,
        clearSearch() {
            if (searchInput()) document.querySelector('#movie-search-clear').click();
        },
        search(text) {
            const form = setSearchDraft(text);
            if (!form) return;
            document.querySelector('#sheet-body').scrollTop = 0;
            form.requestSubmit();
        },
        back() {
            const button = backButton();
            if (button) button.click();
            else leave();
        },
        leave,
        share(link) {
            if (!sheet.open || sheetKind !== 'cast') return false;
            shared = link;
            if (activeCast()) notify('Stop playback to open the shared video.');
            else prepareLink();
            return true;
        }
    };
    return true;
})()
"""
