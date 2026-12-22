package org.vindhu.app.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VerificationRequestLimitTest {
    private var now = 0L
    private val limit = VerificationRequestLimit { now }
    private fun minutes(n: Int) = n * 60_000L

    @Test fun `not now pauses that person only`() {
        limit.shown("a")
        limit.declined("a")
        assertFalse(limit.allows("a"))
        assertTrue(limit.allows("b"))
        now = minutes(5)
        assertTrue(limit.allows("a"))
    }

    @Test fun `three requests in ten minutes is the most`() {
        repeat(3) {
            assertTrue(limit.allows("a"))
            limit.shown("a")
            now += minutes(1)
        }
        assertFalse(limit.allows("a"))
        now = minutes(10)
        assertTrue(limit.allows("a"))
        limit.shown("a")
        assertFalse(limit.allows("a"))
    }
}
