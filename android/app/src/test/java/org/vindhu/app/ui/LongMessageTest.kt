package org.vindhu.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.vindhu.app.ui.screens.MESSAGE_MAX
import org.vindhu.app.ui.screens.lengthNote
import org.vindhu.app.ui.screens.start

class LongMessageTest {
    @Test
    fun `ordinary messages are shown whole`() {
        assertNull("".start())
        assertNull("Hello\n\nHow are you?".start())
        assertNull("a".repeat(800).start())
    }

    @Test
    fun `long ones show their start`() {
        assertEquals("a".repeat(800) + "…", "a".repeat(801).start())
        assertEquals("a".repeat(799) + "…", ("a".repeat(799) + "\uD83D\uDE00").start())
        assertEquals("…", "\n".repeat(60_000).start())
        assertEquals((1..15).joinToString("\n") + "…", (1..500).joinToString("\n").start())
        for (line in listOf("\r", "\r\n", "\u2028")) assertEquals((1..15).joinToString(line) + "…", (1..500).joinToString(line).start())
    }

    @Test
    fun `the limit is announced before it is reached`() {
        assertNull(lengthNote(1800))
        assertEquals("199 left", lengthNote(1801))
        assertEquals("0 left", lengthNote(MESSAGE_MAX))
        assertEquals("Too long by 1,001. Shorten it to send.", lengthNote(3001))
    }
}
