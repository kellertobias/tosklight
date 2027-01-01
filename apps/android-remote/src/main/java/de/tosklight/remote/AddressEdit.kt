package de.tosklight.remote

import org.json.JSONObject

internal data class AddressEdit(val show: String, val revision: Long, val row: PatchRow) {
    val lastStart get() = 513 - row.footprint

    fun move(universe: Int?, address: Int?): AddressChange? {
        if (universe == null || address == null || universe !in 1..65535 || address !in 1..lastStart) return null
        if (row.universe == universe && row.address == address) return null
        return AddressChange(this, row.copy(universe = universe, address = address))
    }

    fun matches(state: JSONObject): Boolean {
        if (state.optBoolean("locked", true) || state.optString("show_id") != show ||
            patchRevision(state) != revision) return false
        val entries = state.optJSONArray("patch") ?: return false
        for (index in 0 until entries.length()) {
            val entry = entries.optJSONObject(index) ?: continue
            if (entry.optLong("id") == row.id && entry.optInt("instance") == row.instance &&
                entry.optInt("split") == row.split) {
                return runCatching { PatchRow.read(entry) }.getOrNull() == row
            }
        }
        return false
    }

    companion object {
        fun patchRevision(snapshot: JSONObject?) = when (val value = snapshot?.opt("patch_revision")) {
            is Int -> value.toLong()
            is Long -> value
            else -> null
        }?.takeIf { it >= 0 }

        fun live(row: PatchRow, patch: Patch, live: Patch?, snapshot: JSONObject?): AddressEdit? {
            if (patch !== live || snapshot == null || snapshot.optBoolean("locked", true) ||
                patch.showId != snapshot.optString("show_id")) return null
            return AddressEdit(patch.showId, patchRevision(snapshot) ?: return null, row)
        }
    }
}

internal data class AddressChange(val edit: AddressEdit, val destination: PatchRow, val reverting: Boolean = false) {
    fun action() = JSONObject().put("type", "patch_address").put("show_id", edit.show)
        .put("expected_patch_revision", edit.revision).put("row", edit.row.json())
        .put("universe", destination.universe ?: JSONObject.NULL)
        .put("address", destination.address ?: JSONObject.NULL)
}

/** Revert is session-local, and only becomes available after both the result and live patch agree. */
internal data class PatchEdits(
    val pending: AddressChange? = null,
    private val requestId: String? = null,
    private val accepted: Map<String, AddressChange> = emptyMap()
) {
    fun begin(id: String, change: AddressChange) = copy(pending = change, requestId = id)

    fun resolve(id: String, ok: Boolean): PatchEdits {
        if (pending == null || id != requestId) return this
        val key = pending.edit.row.key
        val next = when {
            !ok -> accepted
            pending.reverting -> accepted - key
            else -> accepted + (key to pending)
        }
        return PatchEdits(accepted = next)
    }

    fun revert(edit: AddressEdit): AddressChange? {
        val change = accepted[edit.row.key] ?: return null
        if (change.edit.show != edit.show || change.destination != edit.row ||
            edit.revision <= change.edit.revision) return null
        return AddressChange(edit, change.edit.row, reverting = true)
    }
}
