package org.vindhu.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.vindhu.app.ui.screens.start

class LongMessageTest {
    @Test
    fun `ordinary messages are shown whole`() {
        assertNull("".start())
        assertNull("Hello\n\nHow are you?".start())
        assertNull("a".repeat(1500).start())
    }

    @Test
    fun `long ones show their start`() {
        assertEquals("a".repeat(1500) + "…", "a".repeat(1501).start())
        assertEquals("a".repeat(1499) + "…", ("a".repeat(1499) + "\uD83D\uDE00").start())
        assertEquals("…", "\n".repeat(60_000).start())
        assertEquals((1..30).joinToString("\n") + "…", (1..500).joinToString("\n").start())
    }
}
