package de.tokenet.tosklight.remote

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun SwitchBank(address: Int?, offset: Boolean, setOffset: (Boolean) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val enabled = address?.let { dipSwitches(it, offset) }
    Surface(color = colors.surfaceVariant, shape = RoundedCornerShape(12.dp)) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("DIP switches", fontWeight = FontWeight.Bold)
            if (enabled == null) {
                Box(Modifier.fillMaxWidth().height(126.dp), contentAlignment = Alignment.Center) {
                    Text(if (address == 512) "Nine switches can encode up to 511. Check the fixture manual for address 512."
                        else "Enter a DMX address from 1 to 512.", color = colors.primary)
                }
            } else {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Column(Modifier.height(62.dp), verticalArrangement = Arrangement.SpaceBetween) {
                        Text("ON", color = colors.primary, fontSize = 11.sp)
                        Text("OFF", color = colors.onSurfaceVariant, fontSize = 11.sp)
                    }
                    for (n in 1..9) {
                        val on = n in enabled
                        Column(Modifier.weight(1f).clearAndSetSemantics {
                            contentDescription = "Switch $n, " + if (on) "on" else "off"
                        }, horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(n.toString(), fontWeight = FontWeight.Bold, fontSize = 13.sp)
                            Box(
                                Modifier.fillMaxWidth().height(62.dp).background(colors.surface, RoundedCornerShape(5.dp)).padding(3.dp),
                                contentAlignment = if (on) Alignment.TopCenter else Alignment.BottomCenter
                            ) {
                                Box(Modifier.fillMaxWidth().height(24.dp).background(
                                    if (on) colors.primary else colors.onSurfaceVariant, RoundedCornerShape(3.dp)))
                            }
                            Text((1 shl (n - 1)).toString(), fontSize = 10.sp, color = colors.onSurfaceVariant, maxLines = 1)
                        }
                    }
                }
                Text(if (enabled.isEmpty()) "All switches OFF" else "ON    " + enabled.joinToString(" · "),
                    color = colors.primary, fontWeight = FontWeight.Bold)
            }
            PatchChoice("Address", "Address − 1", offset, setOffset)
            Text(if (offset) "Use when all switches OFF means address 1."
                else "Add the weights below. Follow the fixture’s ON mark.",
                style = MaterialTheme.typography.bodySmall, color = colors.onSurfaceVariant)
        }
    }
}

@Composable
internal fun Calculator(offset: Boolean, setOffset: (Boolean) -> Unit) {
    var entry by rememberSaveable { mutableStateOf("1") }
    var replace by rememberSaveable { mutableStateOf(true) }
    val address = entry.toIntOrNull()?.takeIf { it in 1..512 }
    val colors = MaterialTheme.colorScheme
    fun step(delta: Int) {
        if (address != null && address + delta in 1..512) {
            entry = (address + delta).toString()
            replace = true
        }
    }
    fun enter(key: String) {
        entry = when (key) {
            "Clear" -> ""
            "⌫" -> entry.dropLast(1)
            else -> if (replace || entry.length == 3 || entry == "0") key else entry + key
        }
        replace = false
    }
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            OutlinedButton(onClick = { step(-1) }, enabled = (address ?: 1) > 1) { Text("−", fontSize = 20.sp) }
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text("Start address", style = MaterialTheme.typography.labelMedium)
                Text(entry.ifEmpty { "—" }, color = if (address == null) colors.error else colors.primary,
                    fontSize = 36.sp, fontFamily = FontFamily.Monospace, lineHeight = 42.sp)
            }
            OutlinedButton(onClick = { step(1) }, enabled = (address ?: 512) < 512) { Text("+", fontSize = 20.sp) }
        }
        SwitchBank(address, offset, setOffset)
        listOf("1","2","3", "4","5","6", "7","8","9", "Clear","0","⌫").chunked(3).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { key ->
                    DeskButton(key, Modifier.weight(1f), description = if (key == "⌫") "Delete digit" else key,
                        ink = when (key) { "Clear" -> colors.error; "⌫" -> colors.primary; else -> colors.onSurface }) {
                        enter(key)
                    }
                }
            }
        }
    }
}
