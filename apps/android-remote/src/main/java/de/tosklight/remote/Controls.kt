package de.tosklight.remote

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject

internal fun JSONObject.selection(key: String = "selected"): List<Long> {
    val ids = optJSONArray(key) ?: return emptyList()
    return List(ids.length()) { ids.optLong(it) }
}

internal fun selectionSummary(snapshot: JSONObject): String {
    val groups = snapshot.optJSONArray("selected_groups")?.length() ?: 0
    val fixtures = snapshot.optInt("selected_fixture_count", snapshot.optJSONArray("selected")?.length() ?: 0)
    val groupText = if (groups == 1) "1 group" else "$groups groups"
    val fixtureText = if (fixtures == 1) "1 fixture" else "$fixtures fixtures"
    return "$groupText · $fixtureText selected"
}

internal fun deskKey(label: String): JSONObject {
    val key = when (label) {
        "+" -> "plus"
        "−" -> "minus"
        "⌫" -> "backspace"
        "." -> "dot"
        else -> label.lowercase()
    }
    return JSONObject().put("type", "key").put("key", key)
}

@Composable
internal fun SelectionLine(snapshot: JSONObject, send: (JSONObject) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(selectionSummary(snapshot), Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
            color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        TextButton(onClick = { send(deskKey("Clear")) }) { Text("Clear") }
    }
}

@Composable
internal fun DeskButton(
    label: String,
    modifier: Modifier = Modifier,
    fill: Color = MaterialTheme.colorScheme.surfaceVariant,
    ink: Color = MaterialTheme.colorScheme.onSurface,
    description: String = label,
    enabled: Boolean = true,
    singleLine: Boolean = false,
    onClick: () -> Unit
) {
    Surface(
        modifier = modifier.heightIn(min = 48.dp).semantics { contentDescription = description },
        shape = RoundedCornerShape(7.dp), color = if (enabled) fill else MaterialTheme.colorScheme.surface,
        contentColor = if (enabled) ink else MaterialTheme.colorScheme.onSurface.copy(alpha = .35f),
        onClick = onClick, enabled = enabled,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
    ) {
        Box(Modifier.padding(horizontal = 4.dp), contentAlignment = Alignment.Center) {
            if (singleLine) BasicText(label, maxLines = 1, overflow = TextOverflow.Ellipsis,
                autoSize = TextAutoSize.StepBased(minFontSize = 10.sp, maxFontSize = 15.sp),
                style = LocalTextStyle.current.copy(color = LocalContentColor.current,
                    fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center))
            else Text(label, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center,
                fontSize = when { label.length == 1 -> 25.sp; label.length > 9 -> 13.sp; else -> 16.sp },
                maxLines = 2, lineHeight = 17.sp, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
internal fun StepFixtures(snapshot: JSONObject, send: (JSONObject) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        val colors = MaterialTheme.colorScheme
        val canRestore = snapshot.optBoolean("can_restore_selection")
        val keys = CommandState(snapshot.optString("command"), (snapshot.optJSONArray("selected")?.length() ?: 0) > 0)
        val highlight = snapshot.optJSONObject("address_highlight")
        val active = highlight?.optBoolean("active", !highlight.isNull("fixture")) == true
        for (label in listOf("Prev", "Highlight", "Next", "All")) {
            val highlighted = label == "Highlight" && active
            val restore = label == "All"
            DeskButton(
                label, Modifier.weight(1f).height(48.dp), singleLine = true,
                enabled = if (restore) canRestore else highlighted || keys.enabled(label),
                fill = if (highlighted) colors.primary else colors.surfaceVariant,
                ink = if (highlighted) colors.onPrimary else colors.onSurface
            ) {
                send(deskKey(label))
            }
        }
    }
}

private val keypad = listOf(
    listOf("Group", "Thru", "+", "−"),
    listOf("7", "8", "9", "At"),
    listOf("4", "5", "6", "Full"),
    listOf("1", "2", "3", "⌫"),
    listOf(".", "0", "Clear", "Enter")
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CommandScreen(snapshot: JSONObject, send: (JSONObject) -> Unit) {
    val command = snapshot.optString("command")
    var draft by remember { mutableStateOf<TextFieldValue?>(null) }
    val keys = CommandState(draft?.text ?: command, (snapshot.optJSONArray("selected")?.length() ?: 0) > 0)
    val focus = LocalFocusManager.current
    val colors = MaterialTheme.colorScheme
    val keyboard = WindowInsets.isImeVisible
    var wasVisible by remember { mutableStateOf(false) }
    LaunchedEffect(keyboard) {
        if (wasVisible && !keyboard) focus.clearFocus()
        wasVisible = keyboard
    }
    BackHandler(enabled = draft != null) { focus.clearFocus() }
    fun execute() {
        if (!keys.enabled("Enter")) return
        val text = draft?.text?.trim().orEmpty()
        if (text.isNotEmpty()) send(JSONObject().put("type", "command").put("text", text))
        else if (draft == null) send(deskKey("Enter"))
        focus.clearFocus()
    }

    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SelectionLine(snapshot, send)
        OutlinedTextField(
            value = draft ?: TextFieldValue(displayedCommand(snapshot)),
            onValueChange = { draft = it },
            modifier = Modifier.fillMaxWidth().onFocusChanged { state ->
                if (!state.isFocused) draft = null
                else if (draft == null) {
                    val seed = if (command == "FIXTURE") "" else command
                    draft = TextFieldValue(seed, TextRange(seed.length))
                }
            },
            shape = RoundedCornerShape(7.dp),
            label = { Text("Desk command") }, prefix = { Text("› ", color = colors.primary) },
            singleLine = true,
            textStyle = MaterialTheme.typography.bodyLarge.copy(fontFamily = FontFamily.Monospace, fontSize = 17.sp),
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Send),
            keyboardActions = KeyboardActions(onSend = { execute() }),
            trailingIcon = if (draft != null) {
                { TextButton(onClick = { focus.clearFocus() }) { Text("Close") } }
            } else null
        )
        if (keyboard) {
            Button(onClick = ::execute, enabled = keys.enabled("Enter"),
                modifier = Modifier.fillMaxWidth()) { Text("Send") }
        } else {
            for (row in keypad) {
                Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (label in row) {
                        val digit = label == "." || label.toIntOrNull() != null
                        DeskButton(
                            label, Modifier.weight(1f).fillMaxHeight(),
                            enabled = keys.enabled(label),
                            fill = when {
                                label == "Enter" -> colors.primary
                                digit -> colors.surfaceVariant
                                else -> colors.surface
                            },
                            ink = when {
                                label == "Enter" -> colors.onPrimary
                                label == "Clear" -> Color(0xFFFFB30F)
                                digit -> colors.onSurface
                                else -> colors.primary
                            },
                            description = if (label == "⌫") "Backspace" else label
                        ) {
                            if (label == "Enter") execute()
                            else {
                                focus.clearFocus()
                                send(deskKey(label))
                            }
                        }
                    }
                }
            }
            StepFixtures(snapshot, send)
        }
    }
}
