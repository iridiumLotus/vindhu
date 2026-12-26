package org.vindhu.app.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.vindhu.app.data.ChatMessage
import org.vindhu.app.data.evidenceIsCut
import org.vindhu.app.data.evidencePieces

class EvidenceTest {
    private fun message(body: String, at: Long = 1) = ChatMessage("$at", body, isOwn = false, timestamp = at)

    @Test
    fun `an ordinary message is sent as it is`() {
        assertEquals(listOf("Hello", ""), evidencePieces(listOf(message("Hello"), message(""))).map { it.body })
    }

    @Test
    fun `nothing of a long one is left out`() {
        val body = "\u200B".repeat(3999) + "\uD83D\uDE00" + "send me money".repeat(1000)
        val pieces = evidencePieces(listOf(message(body)))
        assertEquals(body, pieces.joinToString("") { it.body })
        assertEquals(3999, pieces[0].body.length)
        assertTrue(pieces.all { it.body.length <= 4000 && it.timestamp == 1L })
    }

    @Test
    fun `every message is in it when there are many`() {
        val pieces = evidencePieces(List(30) { message("a".repeat(60_000), it.toLong()) } + message("last", 99))
        assertTrue(pieces.size <= 50)
        assertEquals(31, pieces.map { it.timestamp }.distinct().size)
        assertEquals("last", pieces.last().body)
    }

    @Test
    fun `a message that was cut says so`() {
        val cut = List(30) { message("a".repeat(60_000), it.toLong()) }
        assertTrue(evidenceIsCut(cut))
        assertTrue(evidencePieces(cut).all { it.body.endsWith("the app cut it here]") && it.body.length <= 4000 })
        val whole = listOf(message("a".repeat(60_000)), message("b", 2))
        assertFalse(evidenceIsCut(whole))
        assertFalse(evidencePieces(whole).any { "cut it here" in it.body })
    }
}
