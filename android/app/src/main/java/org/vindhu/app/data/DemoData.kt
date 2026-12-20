package org.vindhu.app.data

import java.time.LocalDate
import java.time.Period

/**
 * Sample people for demo mode, screenshots and store review. All fictional.
 * By default the demo user is a man seeing women; [asWoman] flips it (launch extra `-e as woman`).
 */
object DemoData {
    fun ageFrom(birthDate: String): Int =
        runCatching { Period.between(LocalDate.parse(birthDate), LocalDate.now()).years }.getOrDefault(0)

    /** Set before entering demo mode. */
    var asWoman = false

    val me get() = if (asWoman) Women.me else Men.me
    val profiles get() = if (asWoman) Women.profiles else Men.profiles
    val received get() = if (asWoman) Women.received else Men.received
    val matches get() = if (asWoman) Women.matches else Men.matches
    val conversations: Map<String, List<ChatMessage>>
        get() = if (asWoman) Men.conversations.mapValues { (_, list) -> list.map { it.copy(isOwn = !it.isOwn) } }
        else Men.conversations
}

/** The demo as a man: profiles of women. */
private object Men {
    val me = Profile(
        id = "demo-me", displayName = "Ahmed", gender = "male", age = 30, atoll = "Kaafu", island = "Malé",
        job = "Software engineer", education = "Degree", heightCm = 175, maritalStatus = "never_married",
        about = "Quiet weekends, early fishing trips and good books. Looking for someone kind to build a home with.",
        birthDate = "1996-02-14", art = 1,
    )

    val profiles = listOf(
        Profile(
            "p1", "Aishath", "female", 28, "Gnaviyani", "Fuvahmulah", "Teacher", "Degree", 160, "never_married",
            "Happiest by the sea with a good book. Teaching is my calling, and family comes first.",
            art = 0,
            details = mapOf("smoking" to "no", "children" to "none", "wantsChildren" to "yes", "moveIsland" to "maybe", "livesWith" to "family", "schedule" to "early"),
            interests = listOf("reading", "snorkelling", "baking", "travel"),
        ),
        Profile(
            "p2", "Mariyam", "female", 27, "Seenu", "Hithadhoo", "Nurse", "Diploma", 158, "never_married",
            "Night shifts taught me patience. Family means everything to me. I make the best mas huni on Addu.",
            art = 9,
        ),
        Profile(
            "p3", "Fathimath", "female", 31, "Kaafu", "Malé", "Civil servant", "Master's", 163, "divorced",
            "Calm, organised and a big believer in second chances. Weekend snorkeler.",
            art = 2,
        ),
        Profile(
            "p4", "Hawwa", "female", 26, "Haa Dhaalu", "Kulhudhuffushi", "Accountant", "Degree", 155, "never_married",
            "Numbers by day, baking by night. Looking for someone ready to settle down.",
            art = 3,
        ),
        Profile(
            "p5", "Aminath", "female", 29, "Gaafu Dhaalu", "Thinadhoo", "Doctor", "MBBS", 165, "never_married",
            "Working at the regional hospital. I want a partner who supports each other's goals.",
            art = 4,
        ),
        Profile(
            "p6", "Shifa", "female", 25, "Kaafu", "Hulhumalé", "Designer", "Degree", 157, "never_married",
            "Sketchbook always in my bag. Sunsets at the beach, long talks and kindness.",
            art = 14,
        ),
    )

    val received = listOf(
        Interest(
            Profile("r1", "Nashwa", "female", 27, "Laamu", "Gan", "Pharmacist", "Degree", 159, "never_married",
                "Simple, honest and close to my family.", art = 6),
            "pending", "2026-11-29T07:40:00Z",
        ),
        Interest(
            Profile("r2", "Raheema", "female", 30, "Raa", "Ungoofaaru", "Island council officer", "Diploma", 161, "widowed",
                "Strong faith, warm heart. Looking for a respectful, patient partner.", art = 10),
            "pending", "2026-11-28T18:05:00Z",
        ),
    )

    val matches = listOf(
        Match(
            "m1",
            Profile("q1", "Shaha", "female", 28, "Alifu Alifu", "Rasdhoo", "Resort HR manager", "Degree", 162, "never_married",
                "Island girl working on resorts. Love diving and family dinners.", art = 12),
            "@demo-q1:vindhu.local", "!demo1:vindhu.local", "2026-11-27T12:00:00Z",
        ),
        Match(
            "m2",
            Profile("q2", "Liusha", "female", 26, "Kaafu", "Malé", "Lawyer", "LLB", 156, "never_married",
                "Coffee, books and debates I usually win.", art = 13),
            "@demo-q2:vindhu.local", null, "2026-11-28T15:30:00Z",
        ),
    )

    val conversations: Map<String, List<ChatMessage>> = mapOf(
        "m1" to listOf(
            ChatMessage("1", "Assalaamu alaikum! Thank you for accepting 🙂", true, 1_764_230_400_000),
            ChatMessage("2", "Wa alaikumussalaam! Nice to meet you, Ahmed.", false, 1_764_230_700_000),
            ChatMessage("3", "Your profile says you dive. Where's your favourite spot?", true, 1_764_231_000_000),
            ChatMessage("4", "Rasdhoo Madivaru, hammerheads in the early morning. You should try it!", false, 1_764_231_300_000),
            ChatMessage("5", "That sounds amazing. Maybe our families could meet first 😄", true, 1_764_231_600_000),
        ),
    )
}

/** The demo as a woman: profiles of men. Match m1 is the same couple seen from her side. */
private object Women {
    val me = Men.matches[0].profile.copy(id = "demo-me", birthDate = "1998-05-03")

    val profiles = listOf(
        Profile(
            "w1", "Ibrahim", "male", 31, "Seenu", "Hithadhoo", "Marine engineer", "Degree", 178, "never_married",
            "Home port is Addu, heart is with family. I cook a mean garudhiya and fix anything with an engine.",
            art = 5,
            details = mapOf("smoking" to "no", "children" to "none", "wantsChildren" to "yes", "moveIsland" to "yes", "exercise" to "often"),
            interests = listOf("fishing", "diving", "football", "cooking"),
        ),
        Profile(
            "w2", "Hassan", "male", 29, "Kaafu", "Malé", "Architect", "Master's", 175, "never_married",
            "Drawing houses all week, hoping to build our own one day. Football on Fridays.",
            art = 8,
        ),
        Profile(
            "w3", "Mohamed", "male", 33, "Lhaviyani", "Naifaru", "Fisheries officer", "Degree", 172, "divorced",
            "Early riser, calm, honest. Out on the reef whenever I can. Ready to start again with the right person.",
            art = 7,
        ),
        Profile(
            "w4", "Ali", "male", 28, "Gnaviyani", "Fuvahmulah", "Pilot", "Diploma", 180, "never_married",
            "Seaplane pilot. Island hopping for work, but I always come home to family dinners.",
            art = 11,
        ),
        Profile(
            "w5", "Yoosuf", "male", 30, "Seenu", "Feydhoo", "Pharmacist", "Degree", 170, "never_married",
            "Quiet, kind and a good listener. Looking for a partner to grow with in faith and life.",
            art = 0,
        ),
        Profile(
            "w6", "Hussain", "male", 32, "Kaafu", "Hulhumalé", "Police officer", "Degree", 176, "never_married",
            "Serious at work, silly at home. Beach runs at sunrise and long talks with good tea.",
            art = 4,
        ),
    )

    val received = listOf(
        Interest(
            Profile("wr1", "Ismail", "male", 29, "Baa", "Eydhafushi", "Teacher", "Degree", 174, "never_married",
                "Teaching maths and learning patience every day. Close to my family.", art = 6),
            "pending", "2026-11-29T07:40:00Z",
        ),
        Interest(
            Profile("wr2", "Zayan", "male", 31, "Kaafu", "Malé", "Bank officer", "Master's", 177, "never_married",
                "Respectful, steady and ready to settle down. Weekend fishing trips.", art = 10),
            "pending", "2026-11-28T18:05:00Z",
        ),
    )

    val matches = listOf(
        Match("m1", Men.me.copy(id = "wq1"), "@demo-wq1:vindhu.local", "!demo1:vindhu.local", "2026-11-27T12:00:00Z"),
        Match(
            "m2",
            Profile("wq2", "Ayaan", "male", 30, "Raa", "Ungoofaaru", "Doctor", "MBBS", 179, "never_married",
                "Island doctor. Coffee, cricket and long walks by the harbour.", art = 13),
            "@demo-wq2:vindhu.local", null, "2026-11-28T15:30:00Z",
        ),
    )
}
