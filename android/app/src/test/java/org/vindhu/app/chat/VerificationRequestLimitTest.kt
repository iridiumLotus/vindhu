package org.vindhu.app.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VerificationRequestLimitTest {
    private var now = 0L
    private val limit = VerificationRequestLimit { now }
    private fun minutes(n: Int) = n * 60_000L

    @Test fun `not now pauses that person only`() {
        assertTrue(limit.take("a"))
        limit.declined("a")
        assertFalse(limit.take("a"))
        assertTrue(limit.take("b"))
        now = minutes(5)
        assertTrue(limit.take("a"))
    }

    @Test fun `three requests in ten minutes is the most`() {
        repeat(3) {
            assertTrue(limit.take("a"))
            now += minutes(1)
        }
        assertFalse(limit.take("a"))
        now = minutes(10)
        assertTrue(limit.take("a"))
        assertFalse(limit.take("a"))
    }
}
