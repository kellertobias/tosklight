package de.tosklight.remote

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.graphics.createBitmap
import androidx.core.graphics.toColorInt
import com.caverock.androidsvg.SVG
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal data class GroupSlot(val number: Long, val entry: PoolEntry?)

internal fun groupSlots(entries: List<PoolEntry>, searching: Boolean): List<GroupSlot> {
    val byNumber = entries.associateBy { it.number }
    // Control has a 200-slot grid. Keep higher IDs reachable without allocating every hole.
    val slots = if (searching) byNumber.keys.sorted()
        else (1L..200L) + byNumber.keys.filter { it > 200L }.sorted()
    return slots.map { GroupSlot(it, byNumber[it]) }
}

internal fun groupCount(total: Int, selected: Int): String =
    if (selected in 1 until total) "$selected/$total" else total.toString()

@Composable
internal fun GroupGrid(
    entries: List<PoolEntry>, searching: Boolean, groups: Set<Long>, fixtures: Set<Long>,
    select: (PoolEntry) -> Unit
) {
    val slots = remember(entries, searching) { groupSlots(entries, searching) }
    LazyVerticalGrid(
        columns = GridCells.Fixed(3), contentPadding = PaddingValues(bottom = 78.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        items(slots, key = { it.number }) { slot ->
            GroupTile(slot, slot.number in groups, fixtures, select)
        }
    }
}

@Composable
private fun GroupTile(slot: GroupSlot, picked: Boolean, fixtures: Set<Long>, select: (PoolEntry) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val entry = slot.entry
    val members = entry?.members
    val count = members?.count { it in fixtures } ?: 0
    val configured = remember(entry?.color) {
        entry?.color?.takeIf { it.isNotBlank() }?.let {
            runCatching { Color(it.toColorInt()) }.getOrNull()
        }
    }
    val empty = entry == null || members?.isEmpty() == true
    val tint = if (empty) colors.outline else configured ?: Color(0xFFD8AD55)
    val edge = when {
        picked -> tint
        empty -> lerp(colors.outline, tint, .34f)
        else -> lerp(colors.outline, tint, .68f)
    }
    val shape = RoundedCornerShape(7.dp)
    val muted = colors.onSurfaceVariant.copy(alpha = if (empty) .55f else 1f)
    Surface(
        modifier = Modifier.fillMaxWidth().aspectRatio(1f).semantics { selected = picked },
        shape = shape, enabled = entry != null, onClick = { entry?.let(select) },
        color = if (empty && !picked) lerp(colors.background, tint, .03f)
            else lerp(colors.surfaceVariant, tint, if (picked) .48f else .18f),
        border = if (empty && !picked) null else BorderStroke(if (picked) 2.dp else 1.dp, edge)
    ) {
        Box(Modifier.fillMaxSize().drawBehind {
            if (empty && !picked) drawRoundRect(edge, cornerRadius = CornerRadius(7.dp.toPx()),
                style = Stroke(2.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))))
        }.padding(7.dp)) {
            val artwork = entry != null && !empty && entry.icon.isNotBlank()
            Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(entry?.name?.ifBlank { "Group ${slot.number}" } ?: "Empty",
                    Modifier.weight(1f), maxLines = if (artwork) 2 else 4,
                    color = if (empty && !picked) colors.onSurface.copy(alpha = .45f) else colors.onSurface,
                    fontSize = 14.sp, lineHeight = 16.sp, fontWeight = FontWeight.ExtraBold,
                    overflow = TextOverflow.Ellipsis)
                Text(slot.number.toString(), color = muted, fontSize = 10.sp, lineHeight = 12.sp)
            }
            if (members != null) Text(groupCount(members.size, count), Modifier.align(Alignment.BottomStart),
                color = if (count > 0) colors.onSurface else muted, fontSize = 11.sp, lineHeight = 13.sp)
            if (artwork) GroupArtwork(entry.icon, tint,
                Modifier.align(Alignment.BottomEnd).fillMaxWidth(.56f).aspectRatio(1f))
        }
    }
}

private val catalogIcon = Regex("icon:([a-zA-Z0-9_-]+/[a-zA-Z0-9_-]+)")

@Composable
private fun GroupArtwork(icon: String, tint: Color, modifier: Modifier) {
    val path = catalogIcon.matchEntire(icon)?.groupValues?.get(1)
    Surface(modifier, shape = RoundedCornerShape(6.dp), border = BorderStroke(1.dp, Color(0x339AA7AF)),
        color = if (icon.isBlank()) tint else lerp(Color(0xFF202933), tint, .16f)) {
        Box(contentAlignment = Alignment.Center) {
            if (path != null) {
                val assets = LocalContext.current.assets
                val bitmap by produceState<ImageBitmap?>(null, path) {
                    value = withContext(Dispatchers.IO) {
                        runCatching {
                            val svg = assets.open("$path.svg").use { SVG.getFromInputStream(it) }
                            val target = createBitmap(128, 128)
                            svg.renderToCanvas(android.graphics.Canvas(target), android.graphics.RectF(0f, 0f, 128f, 128f))
                            target.asImageBitmap()
                        }.getOrNull()
                    }
                }
                bitmap?.let { Image(it, contentDescription = null, modifier = Modifier.fillMaxSize(.72f),
                    colorFilter = ColorFilter.tint(Color.White.copy(alpha = .9f))) }
            } else if (icon.isNotBlank()) {
                Text(icon, color = tint, maxLines = 1, fontSize = 30.sp)
            }
        }
    }
}
