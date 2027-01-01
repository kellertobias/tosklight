package de.tokenet.tosklight.remote

import android.content.Context
import android.graphics.ImageDecoder
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.google.zxing.BinaryBitmap
import com.google.zxing.RGBLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun DownloadControl() {
    val handler = LocalUriHandler.current
    var manual by remember { mutableStateOf(false) }
    TextButton(onClick = {
        runCatching { handler.openUri("https://tosklight.de/downloads/") }.onFailure { manual = true }
    }) { Text("Download ToskLight Control ↗") }
    if (manual) Text("Visit tosklight.de/downloads/ on your computer.")
}

@Composable
internal fun PairScreen(connection: Connection, patch: () -> Unit, calculator: () -> Unit) {
    var name by rememberSaveable { mutableStateOf(Build.MODEL.take(32)) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var reading by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val camera = rememberLauncherForActivityResult(ScanContract()) { scan ->
        if (scan.contents != null) connection.pair(scan.contents, name)
        else if (scan.originalIntent?.getBooleanExtra("MISSING_CAMERA_PERMISSION", false) == true)
            problem = "Allow camera access to scan or choose a QR image."
    }
    val image = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) scope.launch {
            reading = true
            val result = withContext(Dispatchers.IO) { runCatching { readCode(context, uri) } }
            reading = false
            result.onSuccess { connection.pair(it, name) }
                .onFailure { problem = "No readable pairing code. Choose a clear image of the whole code." }
        }
    }
    val busy = reading || connection.pairing
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(6.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Connect to a desk", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text("Join the desk’s Wi-Fi. In ToskLight Control, choose Show → Connect Remote → Pair Remote.",
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        OutlinedTextField(name, { name = it.take(32) }, Modifier.fillMaxWidth(), singleLine = true,
            enabled = !busy, label = { Text("Phone name on the desk") })
        Button(onClick = {
            problem = null
            camera.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                .setBeepEnabled(false).setBarcodeImageEnabled(false).setOrientationLocked(false)
                .setPrompt("Scan the pairing code on the desk"))
        }, enabled = !busy, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) {
            Text(when { reading -> "Reading image…"; connection.pairing -> "Pairing…"; else -> "Scan pairing code" })
        }
        OutlinedButton(onClick = {
            problem = null
            runCatching { image.launch("image/*") }.onFailure { problem = "No image picker available." }
        }, enabled = !busy, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Choose QR image") }
        problem?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        DownloadControl()
        HorizontalDivider()
        Text("Offline tools", style = MaterialTheme.typography.titleMedium)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DeskButton("Patch", Modifier.weight(1f), onClick = patch)
            DeskButton("DIP calculator", Modifier.weight(1f), onClick = calculator)
        }
        Text("Nearby desks", style = MaterialTheme.typography.titleMedium)
        if (connection.nearby.isEmpty()) Text("Searching on the local network…",
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        connection.nearby.forEach { Text(it) }
    }
}

private fun readCode(context: Context, uri: Uri): String {
    val source = ImageDecoder.createSource(context.contentResolver, uri)
    val bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        val longest = maxOf(info.size.width, info.size.height)
        if (longest > 2048) decoder.setTargetSampleSize((longest + 2047) / 2048)
    }
    return try {
        val w = bitmap.width
        val h = bitmap.height
        val pixels = IntArray(w * h)
        bitmap.getPixels(pixels, 0, w, 0, 0, w, h)
        QRCodeReader().decode(BinaryBitmap(HybridBinarizer(RGBLuminanceSource(w, h, pixels)))).text
    } finally { bitmap.recycle() }
}
