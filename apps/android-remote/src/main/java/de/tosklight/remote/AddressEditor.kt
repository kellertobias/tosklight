package de.tosklight.remote

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun AddressButton(row: PatchRow, edit: AddressEdit?, edits: PatchEdits,
                           open: (AddressEdit) -> Unit, move: (AddressChange) -> Unit, detail: Boolean = false) {
    val colors = MaterialTheme.colorScheme
    val large = detail && row.address != null
    val revert = edit?.let(edits::revert)
    val button = if (edit == null) Modifier else Modifier.heightIn(min = 48.dp)
        .semantics { contentDescription = "Edit ${row.label} address, ${row.location}" }
        .clickable(enabled = edits.pending == null, role = Role.Button) { open(edit) }
    Row(button, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(if (large) row.address.toString() else row.location,
            color = if (row.address == null && !detail) colors.onSurfaceVariant else colors.primary,
            fontSize = if (large) 40.sp else 16.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold)
        if (edit != null) Icon(Icons.Default.Edit, null, modifier = Modifier.size(16.dp), tint = colors.primary)
    }
    if (edit != null && edits.pending?.edit?.row?.key == row.key) {
        CircularProgressIndicator(modifier = Modifier.padding(10.dp).size(24.dp)
            .semantics { contentDescription = "Updating address" })
    } else if (revert != null) {
        TextButton(onClick = { move(revert) }, enabled = edits.pending == null,
            modifier = Modifier.semantics {
                contentDescription = "Revert address for ${row.label} to ${revert.destination.location}"
            }) {
            Text("Revert", color = Color(0xFFFFB30F))
        }
    }
}

@Composable
internal fun AddressEditor(edit: AddressEdit, current: Boolean, available: Boolean,
                           close: () -> Unit, move: (AddressChange) -> Unit) {
    val row = edit.row
    var universe by remember(edit) { mutableStateOf((row.universe ?: 1).toString()) }
    var address by remember(edit) {
        val text = row.address?.toString().orEmpty()
        mutableStateOf(TextFieldValue(text, TextRange(0, text.length)))
    }
    val change = edit.move(universe.toIntOrNull(), address.text.toIntOrNull())
    val requester = remember { FocusRequester() }
    val focus = LocalFocusManager.current
    AlertDialog(
        onDismissRequest = close,
        title = { Text("Edit address") },
        text = {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(row.label, fontWeight = FontWeight.Bold)
                Text("${row.name} · ${row.location} · ${row.footprint} ch")
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(universe, { if (it.all(Char::isDigit)) universe = it },
                        modifier = Modifier.weight(1f), singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Next),
                        label = { Text("Universe") }, supportingText = { Text("1–65535") },
                        isError = universe.isNotEmpty() && universe.toIntOrNull() !in 1..65535)
                    OutlinedTextField(address, { if (it.text.all(Char::isDigit)) address = it },
                        modifier = Modifier.weight(1f).focusRequester(requester), singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
                        label = { Text("Address") }, supportingText = { Text("1–${edit.lastStart}") },
                        isError = address.text.isNotEmpty() && address.text.toIntOrNull() !in 1..edit.lastStart)
                }
                if (!current) Text("The patch changed. Close this dialog and check the new address.",
                    color = MaterialTheme.colorScheme.error)
                else Text("Apply changes the live DMX patch on the desk.")
            }
            LaunchedEffect(edit) { requester.requestFocus() }
        },
        confirmButton = {
            TextButton(enabled = current && available && change != null,
                onClick = { if (change != null) { move(change); close() } }) { Text("Apply") }
        },
        dismissButton = { TextButton(onClick = close) { Text("Cancel") } }
    )
}
