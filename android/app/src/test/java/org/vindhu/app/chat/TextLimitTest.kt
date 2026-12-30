package org.vindhu.app.chat

import org.junit.Assert.assertEquals
import org.junit.Test
import org.vindhu.app.ui.screens.upTo

class TextLimitTest {
    @Test
    fun `a text at its limit never ends with half an emoji`() {
        assertEquals("a".repeat(149), ("a".repeat(149) + "🙂").upTo(150))
        assertEquals("a".repeat(148) + "🙂", ("a".repeat(148) + "🙂" + "b").upTo(150))
        assertEquals("abc", "abc".upTo(3))
        assertEquals("abc", "abcd".upTo(3))
        assertEquals("", "".upTo(3))
        assertEquals("", "🙂".upTo(1))
    }
}
