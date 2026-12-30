package org.vindhu.app.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.vindhu.app.data.ChatMessage
import org.vindhu.app.data.ChatPhoto
import org.vindhu.app.data.answers
import org.vindhu.app.data.canBeAnswered
import org.vindhu.app.data.changedSince
import org.vindhu.app.data.coversPhoto
import org.vindhu.app.data.mark
import org.vindhu.app.data.markFromHtml
import org.vindhu.app.data.markToHtml

class ReplyTest {
    private val id = "\$Un89kAN4hC7nI0I12CY4wAbl6H8At7UX8aYlqMa4Gzo"
    // On my phone, and the same two messages on theirs.
    private val asked = ChatMessage("1", "Where are you from? \uD83D\uDE42", isOwn = false, timestamp = 1, eventId = id)
    private val reply = ChatMessage("2", "Fuvahmulah", isOwn = true, timestamp = 2, eventId = "\$b", replyTo = asked.mark())
    private val askedThere = asked.copy(isOwn = true)
    private val replyThere = reply.copy(isOwn = false)

    @Test fun `the iOS app makes the same mark`() {
        assertEquals("$id/b77a73d3de9e4bf06a3cb0042e27f9cd", asked.mark())
    }

    @Test fun `both phones find the message that was answered`() {
        assertEquals(asked, reply.answers(listOf(asked, reply)).message)
        assertEquals(askedThere, replyThere.answers(listOf(askedThere, replyThere)).message)
    }

    @Test fun `only a photo that is surely mine is shown without a tap`() {
        val mine = ChatMessage("3", "Photo", isOwn = true, timestamp = 3)
        assertFalse(mine.coversPhoto)
        assertTrue(mine.copy(isOwn = false).coversPhoto)
        assertTrue(mine.copy(fromBackup = true).coversPhoto)
        assertTrue(mine.copy(unconfirmedSender = true).coversPhoto)
    }

    @Test fun `a reply isn't kept for a message that changed after it was picked`() {
        val mark = asked.mark()
        assertFalse(listOf(asked, reply).changedSince(mark))
        assertFalse(listOf(reply).changedSince(mark))
        assertFalse(listOf(asked.copy(eventId = null)).changedSince(null))
        assertTrue(listOf(asked.copy(body = "Do you agree?", edited = true)).changedSince(mark))
        assertTrue(listOf(asked.copy(isOwn = true)).changedSince(mark))
        assertTrue(listOf(asked.copy(removed = true)).changedSince(mark))
    }

    @Test fun `my own message can be answered too`() {
        val own = asked.copy(isOwn = true)
        val again = reply.copy(replyTo = own.mark())
        assertEquals(own, again.answers(listOf(own)).message)
        assertEquals(asked, again.copy(isOwn = false).answers(listOf(asked)).message)
    }

    @Test fun `another message under the same name isn't shown as the one that was answered`() {
        assertNull(replyThere.answers(listOf(askedThere.copy(body = "Can you send me money?"))).message)
        assertNull(replyThere.answers(listOf(askedThere.copy(isOwn = false))).message)
        assertNull(replyThere.answers(listOf(askedThere.copy(undecryptable = true, body = ""))).message)
        assertNull(replyThere.answers(emptyList()).message)
    }

    @Test fun `a reply belongs to one photo`() {
        fun photo(hash: String) = asked.copy(body = "Photo", photo = ChatPhoto("""{"file":{"url":"mxc://vindhu.date/a","hashes":{"sha256":"$hash"}}}""", null, 4, 3))
        val nice = reply.copy(replyTo = photo("SW1hZ2VIYXNo").mark())
        assertEquals("$id/9314392c1c6a698baca82055a7dcdf7b", nice.replyTo)
        assertEquals("Photo", nice.answers(listOf(photo("SW1hZ2VIYXNo"))).message?.body)
        assertNull(nice.answers(listOf(photo("QW5vdGhlcg"))).message)
        assertNull(nice.answers(listOf(asked.copy(body = "Photo"))).message)
    }

    @Test fun `one that was taken back says so`() {
        val gone = askedThere.copy(body = "Message removed", removed = true)
        assertEquals(gone, replyThere.answers(listOf(gone)).message)
    }

    @Test fun `the mark survives the trip, and nothing else counts as one`() {
        val mark = asked.mark()!!
        assertEquals(mark, markFromHtml(markToHtml(mark)))
        for (html in listOf(null, "", "<strong>Hi</strong>", markToHtml(mark) + "Hi", markToHtml(id), markToHtml("\"/" + "0".repeat(32)))) assertNull(html, markFromHtml(html))
    }

    @Test fun `only what was sent and can be read can be answered`() {
        assertTrue(asked.canBeAnswered)
        for (m in listOf(asked.copy(eventId = null), asked.copy(pending = true), asked.copy(failed = true), asked.copy(identityChanged = true),
            asked.copy(undecryptable = true), asked.copy(removed = true), asked.copy(removing = true))) assertFalse(m.canBeAnswered)
    }
}
