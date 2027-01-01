package de.tosklight.remote

import org.json.JSONObject

private val incompleteTokens = setOf("FIXTURE", "GROUP", "F", "G", "AT", "+", "-", "−")
private val zeroTarget = Regex("[FG]?0+")

/** Leave full command parsing to Control. Only gate known incomplete keypad states. */
internal class CommandState(text: String, private val selected: Boolean) {
    private val line = text.trim().uppercase()
    private val last = line.substringAfterLast(' ')
    private val idle = line.isEmpty() || line == "FIXTURE" || line == "GROUP"
    private val at = line == "AT" || line.startsWith("AT ") || line.endsWith(" AT") || " AT " in line
    private val number = last.lastOrNull()?.isDigit() == true
    private val complete = !idle && last !in incompleteTokens && !line.endsWith('.')
        && !line.endsWith('+') && !line.endsWith('-')
        && !(at && last == "THRU")
        && !(line.startsWith("AT ") && !selected)
        && !(zeroTarget.matches(line))
    private val target = if (idle) selected else complete && !at
    private val afterAt = last == "AT" && (selected || line != "AT")

    fun enabled(label: String): Boolean = when (label) {
        "Enter" -> complete
        "⌫" -> !idle
        "Prev", "Highlight", "Next" -> selected
        "At", "Full" -> target || afterAt
        "+", "−" -> target || afterAt
        "." -> target || number || line.endsWith('.') || afterAt
        "Thru" -> idle || number
        "Group" -> !at
        else -> true // Clear also releases programmer values after selection has cleared.
    }
}

/** A committed selection is a readout. Never send it back as a pending command. */
internal fun displayedCommand(snapshot: JSONObject): String {
    val actual = snapshot.optString("command")
    if (actual.isNotBlank() && actual != "FIXTURE") return actual
    val groups = snapshot.selection("selected_groups")
    if (groups.isNotEmpty() && snapshot.optInt("selected_fixture_count") == 0) {
        return groups.joinToString(" + ") { "G$it" }
    }
    val ids = snapshot.selection()
    if (ids.isEmpty()) return actual
    return buildString {
        var start = 0
        while (start < ids.size) {
            if (start > 0) append(" + ")
            append("F").append(ids[start])
            var end = start
            if (start < ids.lastIndex) {
                val step = ids[start + 1] - ids[start]
                if (step == 1L || step == -1L) {
                    while (end < ids.lastIndex && ids[end + 1] - ids[end] == step) end++
                }
            }
            if (end > start) append(" THRU F").append(ids[end])
            start = end + 1
        }
    }
}
