package de.tosklight.remote

import android.app.Application
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.AndroidViewModel
import org.json.JSONObject

class DeskModel(app: Application) : AndroidViewModel(app) {
    val connection = Connection(app)
    override fun onCleared() = connection.close()
}

class MainActivity : ComponentActivity() {
    private val model by viewModels<DeskModel>()
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.BLACK)
        )
        setContent { MaterialTheme(colorScheme = deskColors) { Remote(model.connection) } }
    }
    override fun onStart() { super.onStart(); model.connection.resume() }
    override fun onStop() { model.connection.pause(); super.onStop() }
}

private val amber = Color(0xFFFFB30F)
private val deskColors = darkColorScheme(
    primary = Color(0xFF1BD6EC), onPrimary = Color.Black,
    background = Color(0xFF07090C), onBackground = Color.White,
    surface = Color(0xFF0E1217), onSurface = Color.White,
    surfaceVariant = Color(0xFF141920), onSurfaceVariant = Color(0xFF84919B),
    outline = Color(0xFF29313A), secondary = Color(0xFF44D36B)
)

private enum class Tab(val icon: androidx.compose.ui.graphics.vector.ImageVector) {
    Command(Icons.Default.Edit), Select(Icons.AutoMirrored.Filled.List), Focus(Icons.Default.LocationOn),
    Playback(Icons.Default.PlayArrow), Settings(Icons.Default.Settings)
}
private enum class Tool { Patch, Calculator }

@Composable
private fun DeskHeader(connection: Connection) {
    val message = connection.error
    val preload = connection.snapshot?.optBoolean("preload") == true
    var details by remember(message) { mutableStateOf(false) }
    // Keep the entire desk surface stationary when an action is declined.
    Row(Modifier.fillMaxWidth().height(52.dp)
        .clickable(enabled = message != null, onClickLabel = "Show error") { details = true },
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Image(painterResource(R.drawable.remote_mark), contentDescription = null, modifier = Modifier.size(36.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("ToskLight", fontWeight = FontWeight.Bold, fontSize = 17.sp, maxLines = 1)
                Text(connection.deskName, Modifier.weight(1f), fontSize = 14.sp,
                    color = deskColors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (preload) Text("PRELOAD", color = amber, fontWeight = FontWeight.Bold, fontSize = 12.sp)
            }
            Text(message ?: connection.status, maxLines = 1, overflow = TextOverflow.Ellipsis,
                fontSize = 12.sp, lineHeight = 16.sp, color = when {
                    message != null || preload -> amber
                    connection.snapshot != null -> deskColors.secondary
                    else -> deskColors.onSurfaceVariant
                })
        }
        if (message != null) Icon(Icons.Default.Info, "Show error", tint = amber)
    }
    HorizontalDivider(color = deskColors.outline)
    if (details && message != null) AlertDialog(
        onDismissRequest = { details = false },
        title = { Text("ToskLight Remote") },
        text = { Text(message) },
        confirmButton = { TextButton(onClick = connection::clearError) { Text("Dismiss") } }
    )
}

@Composable
private fun Remote(connection: Connection) {
    val snapshot = connection.snapshot
    val show = snapshot?.getString("show_id")
    val send: (JSONObject) -> Unit = remember(show, connection) {
        { action ->
            if (!action.has("show_id")) action.put("show_id", show)
            connection.send(action)
        }
    }
    var tab by rememberSaveable { mutableStateOf(Tab.Command) }
    var tool by rememberSaveable { mutableStateOf<Tool?>(null) }
    LaunchedEffect(connection.paired) { if (!connection.paired) tab = Tab.Command }
    val live = snapshot != null && !snapshot.optBoolean("locked")
    BackHandler(enabled = tool != null) { tool = null }
    Surface(color = deskColors.background, modifier = Modifier.fillMaxSize()) {
        Column(Modifier.safeDrawingPadding().imePadding().padding(horizontal = 8.dp)) {
            DeskHeader(connection)
            if (tool != null) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("DMX addressing", fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                    TextButton(onClick = { tool = null }) { Text("Done") }
                }
            }
            Box(Modifier.weight(1f).fillMaxWidth().padding(vertical = 8.dp)) {
                when {
                    tool != null -> PatchScreen(snapshot, send, connection.edits, connection::moveAddress,
                        tool == Tool.Calculator)
                    !connection.paired -> PairScreen(connection, { tool = Tool.Patch }, { tool = Tool.Calculator })
                    !live || tab == Tab.Settings -> SettingsScreen(connection, { tool = Tool.Patch }, { tool = Tool.Calculator })
                    else -> key(show) {
                        when (tab) {
                            Tab.Command -> CommandScreen(snapshot, send)
                            Tab.Select -> SelectScreen(snapshot, send)
                            Tab.Settings -> Unit
                            Tab.Focus -> FocusScreen(snapshot, send)
                            Tab.Playback -> PlaybackScreen(snapshot, send)
                        }
                    }
                }
            }
            if (live && tool == null) {
                HorizontalDivider(color = deskColors.outline)
                Row(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                    for (item in Tab.entries) {
                        val active = tab == item
                        Surface(onClick = { tab = item }, shape = RoundedCornerShape(8.dp),
                            color = if (active) deskColors.surfaceVariant else Color.Transparent,
                            modifier = Modifier.weight(if (item == Tab.Command) 1.24f else 1f)) {
                            Column(Modifier.heightIn(min = 54.dp), horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.Center) {
                                val tint = if (active) deskColors.primary else deskColors.onSurfaceVariant
                                Icon(item.icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
                                Text(item.name, color = tint, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingsScreen(connection: Connection, patch: () -> Unit, calculator: () -> Unit) {
    var confirm by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(6.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("Paired desk", color = deskColors.onSurfaceVariant)
        Text(connection.deskName, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text(connection.status, color = if (connection.snapshot == null) amber else deskColors.secondary)
        connection.snapshot?.let { Text(it.optString("show_name")) }
        if (connection.snapshot == null) TextButton(onClick = connection::retry, enabled = connection.canRetry) { Text("Retry now") }
        if (connection.snapshot?.optBoolean("locked") == true) Text("Unlock Control to resume.")
        HorizontalDivider()
        Text("DMX addressing", style = MaterialTheme.typography.titleMedium)
        DeskButton("Patch", Modifier.fillMaxWidth(), onClick = patch)
        DeskButton("DIP calculator", Modifier.fillMaxWidth(), onClick = calculator)
        HorizontalDivider()
        DownloadControl()
        Text("To revoke access on the desk, use Show → Connect Remote.", color = deskColors.onSurfaceVariant)
        TextButton(onClick = { confirm = true }) { Text("Forget this desk", color = amber) }
    }
    if (confirm) AlertDialog(
        onDismissRequest = { confirm = false },
        title = { Text("Forget this desk?") },
        text = { Text("To reconnect, scan a new pairing code.") },
        confirmButton = { TextButton(onClick = { connection.forget(); confirm = false }) { Text("Forget") } },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } }
    )
}
