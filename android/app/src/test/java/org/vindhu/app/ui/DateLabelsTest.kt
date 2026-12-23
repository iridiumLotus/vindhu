package org.vindhu.app.ui

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Test
import org.vindhu.app.ui.screens.birthDateLabel
import org.vindhu.app.ui.screens.dayLabel

class DateLabelsTest {
    private val today = LocalDate.of(2026, 12, 23)

    @Test
    fun `days in a chat`() {
        assertEquals("Today", dayLabel(today, today))
        assertEquals("Yesterday", dayLabel(today.minusDays(1), today))
        assertEquals("Monday 21 December", dayLabel(LocalDate.of(2026, 12, 21), today))
        assertEquals("Wednesday 31 December 2025", dayLabel(LocalDate.of(2025, 12, 31), today))
    }

    @Test
    fun `birth date shows the age it gives`() {
        assertEquals("23 December 2001 (age 25)", birthDateLabel("2001-12-23", today))
        assertEquals("24 December 2001 (age 24)", birthDateLabel("2001-12-24", today))
    }
}
