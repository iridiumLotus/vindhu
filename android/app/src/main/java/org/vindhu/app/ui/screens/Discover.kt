package org.vindhu.app.ui.screens

import org.vindhu.app.ui.leavesOut
import org.vindhu.app.ui.leaveOut
import org.vindhu.app.ui.MarriedAnswers
import org.vindhu.app.ui.AnotherWifeAnswers
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Switch
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.outlined.WavingHand
import org.vindhu.app.ui.contactWords
import org.vindhu.app.ui.ContactWords
import android.content.Context
import android.content.SharedPreferences
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import org.vindhu.app.ui.underTabBar
import org.vindhu.app.ui.MaritalOptions
import org.vindhu.app.ui.lookingForOptions
import androidx.compose.foundation.systemGestureExclusion
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import kotlin.math.roundToInt
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.outlined.Verified
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.School
import androidx.compose.material.icons.outlined.Straighten
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material.icons.outlined.WorkOutline
import androidx.compose.ui.text.font.FontWeight
import org.vindhu.app.ui.theme.DarkPalette
import org.vindhu.app.data.place
import org.vindhu.app.data.userMessage
import androidx.compose.material3.Icon
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material.icons.rounded.StarBorder
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.RangeSlider
import androidx.compose.material3.RangeSliderState
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.launch
import org.vindhu.app.data.DiscoverFilter
import org.vindhu.app.data.Profile
import org.vindhu.app.data.maritalLabel
import org.vindhu.app.ui.Atolls
import org.vindhu.app.ui.islandAddress
import org.vindhu.app.ui.LocalContainer
import org.vindhu.app.ui.components.CenteredMessage
import org.vindhu.app.ui.components.ErrorRetry
import org.vindhu.app.ui.components.Loadable
import org.vindhu.app.ui.components.Loading
import org.vindhu.app.ui.components.rememberLoader
import org.vindhu.app.ui.components.ProfileArt
import org.vindhu.app.ui.components.ScreenHeader
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.glass.GlassIconButton
import org.vindhu.app.ui.glass.LocalHazeState
import org.vindhu.app.ui.theme.LocalPalette
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.Stable
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import org.vindhu.app.data.NO_MAX_AGE
import org.vindhu.app.data.interestMessage
import org.vindhu.app.ui.components.NoticeHost
import org.vindhu.app.ui.components.notice
import org.vindhu.app.data.isGone
import org.vindhu.app.ui.ProfileSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.material3.TextButton
import kotlinx.coroutines.CoroutineScope

/** The people loaded in Discover and the card you were on, kept while you look at the other tabs or a chat. */
@Stable
class DiscoverMemory {
    /** Changes locally as people are sent interests, hidden, blocked or starred. */
    val profiles = mutableStateListOf<Profile>()
    /** Where the next page starts; null once everything is loaded. */
    var nextCursor by mutableStateOf<String?>(null)
    var page by mutableIntStateOf(0)
    private var loadedFor: DiscoverFilter? = null
    private var loadedAt = 0L

    fun loaded(filter: DiscoverFilter, people: List<Profile>, cursor: String?) {
        profiles.clear()
        profiles.addAll(people)
        nextCursor = cursor
        page = 0
        // The cards on screen would otherwise stay where they were.
        showCard = 0
        loadedFor = filter
        loadedAt = System.currentTimeMillis()
    }

    /** Still good to show; after a while (or with nobody left) it's loaded again when Discover opens. */
    fun has(filter: DiscoverFilter) =
        loadedFor == filter && profiles.isNotEmpty() && System.currentTimeMillis() - loadedAt < 15 * 60_000L

    /** Someone who no longer belongs in Discover (accepted, declined or blocked elsewhere). */
    fun remove(id: String) { profiles.removeAll { it.id == id } }

    /** The star was taken away on the Interests screen. */
    fun unstar(id: String) {
        val i = profiles.indexOfFirst { it.id == id }
        if (i >= 0) profiles[i] = profiles[i].copy(favorite = false)
    }

    /** A card to go to, once: someone brought back with Undo. */
    var showCard by mutableStateOf<Int?>(null)

    /** Loads again the next time Discover opens. */
    fun reset() { loadedFor = null }

    /** I'm among other people now (looking for friends, or no longer): nobody from before stays on screen. */
    fun startOver() {
        reset()
        profiles.clear()
        nextCursor = null
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DiscoverScreen(
    memory: DiscoverMemory,
    /** Shared with the other tabs, and [scope] too, so Undo still works after changing tab. */
    snackbar: SnackbarHostState,
    scope: CoroutineScope,
    myGender: String,
    openFirst: Boolean = false,
    /** I'm hidden myself: said here too, so a break isn't forgotten. */
    onBreak: Boolean = false,
    checkedOnly: Boolean = false,
    /** I'm looking for friends: everyone here is too, and of my own gender. */
    friends: Boolean = false,
    onMatch: () -> Unit = {},
) {
    val repo = LocalContainer.current.repository
    val screenScope = rememberCoroutineScope()
    val online by LocalContainer.current.connectivity.online.collectAsState()
    val prefs = LocalContext.current.let { remember { it.getSharedPreferences("discover", Context.MODE_PRIVATE) } }
    // Kept across tab switches and restarts.
    var filter by remember(friends) { mutableStateOf(loadFilter(prefs, friends)) }
    val profiles = memory.profiles
    var openId by remember { mutableStateOf<String?>(null) }
    // Remembered before the cards are drawn, so a new list starts at its first card.
    val loader = rememberLoader(filter, friends) {
        if (!memory.has(filter)) repo.discover(filter).let {
            // Not under a profile that was opened meanwhile: it would close. Next time, then.
            if (openId == null || profiles.isEmpty()) memory.loaded(filter, it.profiles, it.nextCursor)
        }
        System.currentTimeMillis()
    }
    var loadingMore by remember { mutableStateOf(false) }
    /** The next page didn't load: said on its own page, with Try again. */
    var moreError by remember(filter, memory.nextCursor) { mutableStateOf<String?>(null) }
    var showFilter by remember { mutableStateOf(false) }
    /** Whether they've found out that the next person is further down. */
    var swiped by remember { mutableStateOf(prefs.getBoolean("swiped", false)) }
    val filtering = filter != DiscoverFilter()
    fun applyFilter(f: DiscoverFilter) {
        filter = f
        saveFilter(prefs, f, friends)
        showFilter = false
    }
    // Back in the app after a while (or with nobody left to show): look again, but not under an open profile.
    LifecycleEventEffect(Lifecycle.Event.ON_START) {
        if (loader.value != null && openId == null && !memory.has(filter)) loader.retry()
    }
    var reporting by rememberSaveable(stateSaver = ProfileSaver) { mutableStateOf<Profile?>(null) }

    LaunchedEffect(loader.value) {
        if (openFirst && openId == null) openId = profiles.firstOrNull()?.id
    }

    fun loadMore() {
        val cursor = memory.nextCursor ?: return
        if (loadingMore) return
        loadingMore = true
        val f = filter
        screenScope.launch {
            runCatching { repo.discover(f, cursor) }.onSuccess { page ->
                // A filter change or refresh started over meanwhile.
                if (memory.nextCursor != cursor || filter != f) return@onSuccess
                profiles.addAll(page.profiles.filter { p -> profiles.none { it.id == p.id } })
                memory.nextCursor = page.nextCursor
            }.onFailure {
                if (memory.nextCursor == cursor && filter == f) moreError = it.userMessage("Couldn't load more people. Check your connection and try again.")
            }
            loadingMore = false
        }
    }

    fun remove(p: Profile) {
        memory.remove(p.id)
        if (openId == p.id) openId = null
    }
    val words = ContactWords(friends)
    var asking by rememberSaveable(stateSaver = ProfileSaver) { mutableStateOf<Profile?>(null) }
    // On their way: a second tap would open the question again for someone already asked.
    val sending = repo.interestsOnTheirWay
    fun ask(p: Profile) { if (p.id !in sending) asking = p }
    fun interest(p: Profile, question: String?) {
        if (!sending.add(p.id)) return
        scope.launch {
            runCatching { repo.sendInterest(p.id, question) }
                .onSuccess {
                    remove(p)
                    sending.remove(p.id)
                    if (it.status == "matched") onMatch()
                    snackbar.notice(if (it.status == "matched") words.matched else words.sent)
                }
                .onFailure { sending.remove(p.id); if (it.isGone) remove(p); snackbar.notice(it.interestMessage(words.tooMany)) }
        }
    }
    fun favorite(p: Profile, fav: Boolean) {
        scope.launch {
            runCatching { repo.setFavorite(p.id, fav) }
                .onSuccess {
                    val i = profiles.indexOfFirst { it.id == p.id }
                    if (i >= 0) profiles[i] = profiles[i].copy(favorite = fav)
                }
                .onFailure { snackbar.notice(it.userMessage("Couldn't save that. Check your connection and try again.")) }
        }
    }
    fun hide(p: Profile) {
        scope.launch {
            runCatching { repo.setHidden(p.id, true) }
                .onSuccess {
                    val at = profiles.indexOfFirst { it.id == p.id }
                    remove(p)
                    if (!snackbar.notice("You won't see ${p.displayName} for a while.", "Undo")) return@onSuccess
                    runCatching { repo.setHidden(p.id, false) }
                        .onSuccess {
                            if (at < 0 || profiles.any { it.id == p.id }) return@onSuccess
                            val back = at.coerceAtMost(profiles.size)
                            profiles.add(back, p)
                            memory.showCard = back
                        }
                        .onFailure { snackbar.notice(it.userMessage("Couldn't save that. Check your connection and try again.")) }
                }
                .onFailure { snackbar.notice(it.userMessage("Couldn't save that. Check your connection and try again.")) }
        }
    }
    fun block(p: Profile) {
        scope.launch {
            runCatching { repo.block(p.id) }
                .onSuccess { remove(p) }
                .onFailure { snackbar.notice(it.userMessage("Couldn't block. Try again.")) }
        }
    }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            val state = loader.state
            // Only a real total: with more to load, the number here would just be the first page.
            val count = profiles.size.takeIf { it > 0 && memory.nextCursor == null && state is Loadable.Loaded }
            val howTo = "Swipe up to see the next person".takeIf { !swiped && profiles.size > 1 && state is Loadable.Loaded }
            ScreenHeader("Discover", if (onBreak) "You're taking a break: nobody new sees you" else howTo ?: count?.let {
                if (it > 1 && memory.page >= it - 1) "That's everyone for now"
                else if (it == 1) (if (filtering) "1 person matches your filters" else "1 person to meet") else if (filtering) "$it people match your filters" else "$it people to meet"
            } ?: "Showing verified people only".takeIf { checkedOnly }) {
                Box {
                    GlassIconButton(Icons.Rounded.Tune, if (filtering) "Filters, on" else "Filters", { showFilter = true })
                    if (filtering) Box(Modifier.align(Alignment.TopEnd).size(12.dp).background(LocalPalette.current.accent, CircleShape))
                }
            }
            when {
                state is Loadable.Loading && !memory.has(filter) -> Loading()
                state is Loadable.Failed -> ErrorRetry(state.message, onRetry = loader::retry)
                profiles.isEmpty() && memory.nextCursor == null ->
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        CenteredMessage(
                            "That's everyone for now",
                            when {
                                filtering -> "Your filters may be leaving people out."
                                friends -> "Here you only see ${if (myGender == "female") "women" else "men"} who are looking for friends, like you. Check back later."
                                else -> "Vindhu is new and still small. Check back later."
                            },
                        )
                        if (filtering) ActionButton("Clear filters", { applyFilter(DiscoverFilter()) })
                    }
                profiles.isEmpty() && moreError != null -> ErrorRetry(moreError.orEmpty(), onRetry = ::loadMore)
                else -> {
                    val pager = rememberPagerState(memory.page) { profiles.size + if (moreError != null) 1 else 0 }
                    LaunchedEffect(pager.currentPage) {
                        memory.page = pager.currentPage
                        if (pager.currentPage > 0 && !swiped) {
                            swiped = true
                            prefs.edit().putBoolean("swiped", true).apply()
                        }
                    }
                    LaunchedEffect(memory.showCard) {
                        val card = memory.showCard ?: return@LaunchedEffect
                        // Once, also when a finger on the cards stops it.
                        try { pager.scrollToPage(card) } finally { if (memory.showCard == card) memory.showCard = null }
                    }
                    // On the last card (or none left here), fetch the next page.
                    LaunchedEffect(pager.currentPage, profiles.size, memory.nextCursor, online) {
                        if (pager.currentPage >= profiles.lastIndex) loadMore()
                    }
                    VerticalPager(
                        state = pager,
                        modifier = Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = underTabBar(92.dp)),
                        // Wide enough that the next card starts below the screen instead of under the tab bar.
                        pageSpacing = 120.dp,
                        key = { profiles.getOrNull(it)?.id ?: "more" },
                    ) { page ->
                        val p = profiles.getOrNull(page)
                        if (p == null) {
                            ErrorRetry(moreError.orEmpty(), onRetry = ::loadMore)
                            return@VerticalPager
                        }
                        ProfileCard(
                            profile = p,
                            onInterest = { ask(p) },
                            onFavorite = { favorite(p, it) },
                            onHide = { hide(p) },
                            onBlock = { block(p) },
                            onReport = { reporting = p },
                            onOpen = { openId = p.id },
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                }
            }
        }
        if (openId == null) NoticeHost(snackbar, Modifier.align(Alignment.TopCenter))
    }

    profiles.firstOrNull { it.id == openId }?.let { p ->
        ProfileDetail(
            profile = p,
            onDismiss = { openId = null },
            onInterest = { ask(p) },
            onFavorite = { favorite(p, it) },
            onHide = { hide(p) },
            onReport = { reporting = p },
            onBlock = { block(p) },
            notices = snackbar,
        )
    }

    asking?.let { p -> QuestionSheet(p, onDismiss = { asking = null }) { interest(p, it) } }

    reporting?.let { p ->
        ReportDialog(p, onDismiss = { reporting = null }) { blocked, message ->
            reporting = null
            if (blocked) remove(p)
            scope.launch { snackbar.notice(message) }
        }
    }

    if (showFilter) {
        ModalBottomSheet(
            onDismissRequest = { showFilter = false },
            // Always fully open, so one Back closes it.
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = LocalPalette.current.base,
        ) {
            FilterSheet(
                filter,
                if (friends) emptyList() else seekingOptions(if (myGender == "female") "male" else "female"),
                showsMen = myGender == "female" && !friends,
                ::applyFilter,
            )
        }
    }
}

/** What people in Discover can be looking for. Not friendship: those are only shown to each other. */
private fun seekingOptions(gender: String) = lookingForOptions(gender).filter { it.first != "friendship" }

/**
 * Friends keep a Status filter of their own: leaving out married men mustn't leave out married women, who
 * can only be friends. What someone to marry should be looking for waits until they're looking for that again.
 */
private fun statusKey(friends: Boolean) = if (friends) "friendsMaritalStatus" else "maritalStatus"

private fun loadFilter(prefs: SharedPreferences, friends: Boolean) = DiscoverFilter(
    prefs.getInt("minAge", DiscoverFilter().minAge),
    // The top of the slider means no upper limit. 60 was the limit nobody had chosen before that.
    prefs.getInt("maxAge", NO_MAX_AGE).let { if (it >= MAX_AGE.toInt() || it == 60 && !prefs.contains("noMaxAge")) NO_MAX_AGE else it },
    prefs.getString("atoll", null),
    // Only answers still offered, so a hidden one can't keep filtering.
    prefs.getStringSet(statusKey(friends), null).orEmpty().filter { v -> MaritalOptions.any { it.first == v } }.toSet(),
    if (friends) emptySet() else prefs.getStringSet("lookingFor", null).orEmpty().filter { v -> seekingOptions("male").any { it.first == v } }.toSet(),
)

private fun saveFilter(prefs: SharedPreferences, f: DiscoverFilter, friends: Boolean) {
    prefs.edit().putBoolean("noMaxAge", true).putInt("minAge", f.minAge).putInt("maxAge", f.maxAge).putString("atoll", f.atoll)
        .putStringSet(statusKey(friends), f.maritalStatus)
        .apply { if (!friends) putStringSet("lookingFor", f.lookingFor) }.apply()
}


private const val MIN_AGE = 18f
private const val MAX_AGE = 70f

/** Pick any number of answers; none picked shows everyone. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FilterChoices(title: String, options: List<Pair<String, String>>, selected: Set<String>, modifier: Modifier, onChange: (Set<String>) -> Unit) {
    val palette = LocalPalette.current
    Column(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = palette.text, modifier = Modifier.weight(1f))
            if (selected.isEmpty()) Text("Any", style = MaterialTheme.typography.titleMedium, color = palette.accent)
        }
        Spacer(Modifier.height(8.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(chipRowGap())) {
            options.forEach { (value, label) ->
                InterestChip(label, value in selected) { onChange(if (value in selected) selected - value else selected + value) }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun FilterSheet(current: DiscoverFilter, seekingOptions: List<Pair<String, String>>, showsMen: Boolean, onApply: (DiscoverFilter) -> Unit) {
    val palette = LocalPalette.current
    val ages = remember {
        RangeSliderState(current.minAge.toFloat(), current.maxAge.toFloat().coerceAtMost(MAX_AGE), (MAX_AGE - MIN_AGE).toInt() - 1, MIN_AGE..MAX_AGE)
    }
    var atoll by remember { mutableStateOf(current.atoll) }
    var marital by remember { mutableStateOf(current.maritalStatus) }
    var seeking by remember { mutableStateOf(current.lookingFor) }
    var open by remember { mutableStateOf(false) }
    fun chosen(): DiscoverFilter {
        val top = ages.endValue.roundToInt()
        return DiscoverFilter(ages.startValue.roundToInt(), if (top >= MAX_AGE.toInt()) NO_MAX_AGE else top, atoll, marital, seeking)
    }
    // Only the slider row spans the sheet's full width; everything else is inset.
    val side = Modifier.padding(horizontal = 24.dp)
    // The button stays in sight: nothing changes until it's tapped.
    Column(Modifier.padding(bottom = 32.dp)) {
        Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
            Row(side, verticalAlignment = Alignment.CenterVertically) {
                Text("Filters", style = MaterialTheme.typography.titleLarge, color = palette.text, modifier = Modifier.weight(1f))
                if (chosen() != DiscoverFilter()) TextButton({ onApply(DiscoverFilter()) }) { Text("Clear filters", color = palette.accent) }
            }
            // They set the answers under Status and Looking for, so those always show what is left out.
            if (showsMen) {
                val statuses = MaritalOptions.map { it.first }.toSet()
                val seekings = seekingOptions.map { it.first }.toSet()
                Spacer(Modifier.height(12.dp))
                if (statuses.any { it in MarriedAnswers }) {
                    FilterSwitch("Hide married men", leavesOut(MarriedAnswers, marital)) { marital = leaveOut(MarriedAnswers, marital, statuses, it) }
                }
                if (seekings.any { it in AnotherWifeAnswers }) {
                    FilterSwitch("Hide men looking for another wife", leavesOut(AnotherWifeAnswers, seeking)) {
                        seeking = leaveOut(AnotherWifeAnswers, seeking, seekings, it)
                    }
                }
            }
            Spacer(Modifier.height(20.dp))
            Row(side, verticalAlignment = Alignment.CenterVertically) {
                Text("Age", style = MaterialTheme.typography.titleMedium, color = palette.text, modifier = Modifier.weight(1f))
                val hi = ages.endValue.roundToInt()
                Text(
                    "${ages.startValue.roundToInt()}–${if (hi >= MAX_AGE.toInt()) "$hi+" else "$hi"}",
                    style = MaterialTheme.typography.titleMedium,
                    color = palette.accent,
                )
            }
            Spacer(Modifier.height(4.dp))
            val colors = SliderDefaults.colors(
                thumbColor = palette.accent,
                activeTrackColor = palette.accent,
                inactiveTrackColor = palette.accentSoft,
            )
            // Two round thumbs on a thin track. The whole row, edge to edge, is excluded from the system
            // back gesture, so dragging the lower thumb never closes the sheet. Each thumb is laid out at
            // its full 48dp touch size (the circle is drawn smaller inside it), so the slider insets its
            // track by half of that and every part of a thumb's touch area is inside the slider and grabs it.
            Box(Modifier.fillMaxWidth().systemGestureExclusion().padding(horizontal = 12.dp)) {
                RangeSlider(
                    state = ages,
                    onValueChange = { ages.startValue = it.start; ages.endValue = it.endInclusive },
                    colors = colors,
                    modifier = Modifier.fillMaxWidth(),
                    startThumb = { AgeThumb() },
                    endThumb = { AgeThumb() },
                    track = { state ->
                        SliderDefaults.Track(
                            rangeSliderState = state,
                            colors = colors,
                            modifier = Modifier.height(4.dp),
                            drawStopIndicator = null,
                            drawTick = { _, _ -> },
                            thumbTrackGapSize = 0.dp,
                        )
                    },
                )
            }
            Spacer(Modifier.height(16.dp))
            Text("Atoll", style = MaterialTheme.typography.titleMedium, color = palette.text, modifier = side)
            Spacer(Modifier.height(8.dp))
            Box(side) {
                ActionButton(atoll ?: "Any atoll", { open = true }, Modifier.fillMaxWidth())
                DropdownMenu(open, { open = false }) {
                    DropdownMenuItem(text = { Text("Any atoll") }, onClick = { atoll = null; open = false })
                    Atolls.forEach { a -> DropdownMenuItem(text = { Text(a) }, onClick = { atoll = a; open = false }) }
                }
            }
            Spacer(Modifier.height(20.dp))
            FilterChoices("Status", MaritalOptions, marital, side) { marital = it }
            if (seekingOptions.isNotEmpty()) {
                Spacer(Modifier.height(16.dp))
                FilterChoices("Looking for", seekingOptions, seeking, side) { seeking = it }
            }
        }
        Spacer(Modifier.height(20.dp))
        ActionButton("Show people", { onApply(chosen()) }, side.fillMaxWidth(), prominent = true)
    }
}

/** The whole row is the switch. */
@Composable
private fun FilterSwitch(title: String, on: Boolean, onChange: (Boolean) -> Unit) {
    val palette = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().toggleable(on, role = Role.Switch, onValueChange = onChange).padding(horizontal = 24.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, style = MaterialTheme.typography.titleMedium, color = palette.text, modifier = Modifier.weight(1f))
        Spacer(Modifier.width(12.dp))
        Switch(checked = on, onCheckedChange = null, colors = SwitchDefaults.colors(checkedTrackColor = palette.accent))
    }
}

/** A 28dp white circle centred in its 48dp touch area. */
@Composable
private fun AgeThumb() {
    val palette = LocalPalette.current
    Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
        Box(
            Modifier
                .size(28.dp)
                .shadow(3.dp, CircleShape)
                .background(Color.White, CircleShape)
                .border(2.dp, palette.accent, CircleShape),
        )
    }
}
/**
 * The profile card: the person's flower or sea art fills the card, and their name, quick facts and
 * own words sit on a dark fade at the bottom. The art is the one bright thing on the screen, so the
 * card always uses the dark palette for its light text, in both themes.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProfileCard(
    profile: Profile,
    onInterest: (() -> Unit)?,
    onFavorite: ((Boolean) -> Unit)?,
    modifier: Modifier = Modifier,
    onHide: (() -> Unit)? = null,
    onBlock: (() -> Unit)? = null,
    onReport: (() -> Unit)? = null,
    /** Opens the full profile; tapping anywhere on the card that isn't a button. */
    onOpen: (() -> Unit)? = null,
) {
    val palette = DarkPalette
    // The menu opens on the app's own background, not on the dark card.
    val menuDanger = LocalPalette.current.danger
    val cardHaze = rememberHazeState()
    var confirmBlock by remember { mutableStateOf(false) }
    if (confirmBlock && onBlock != null) {
        BlockConfirm(profile.displayName, onConfirm = onBlock, onDismiss = { confirmBlock = false })
    }
    val open = if (onOpen != null) {
        Modifier.clickable(remember { MutableInteractionSource() }, indication = null, role = Role.Button, onClickLabel = "Open profile", onClick = onOpen)
            // A sideways swipe isn't a tap.
            .draggable(rememberDraggableState {}, Orientation.Horizontal)
    } else Modifier
    Box(modifier.clip(RoundedCornerShape(24.dp)).then(open)) {
        // The art is the haze source for the small glass buttons on the card.
        Box(Modifier.fillMaxSize().hazeSource(cardHaze)) {
            ProfileArt(profile.id, profile.art, profile.artHue, Modifier.fillMaxSize())
        }
        CompositionLocalProvider(LocalHazeState provides cardHaze, LocalPalette provides DarkPalette) {
            // On a small screen the words can reach up under the menu button: their fade starts there.
            Box(Modifier.fillMaxSize()) {
                if (onBlock != null && onReport != null) {
                    var menu by remember { mutableStateOf(false) }
                    Box(Modifier.align(Alignment.TopEnd).padding(12.dp)) {
                        GlassIconButton(Icons.Rounded.MoreHoriz, "More", { menu = true }, onArt = true)
                        DropdownMenu(menu, { menu = false }) {
                            if (onHide != null) DropdownMenuItem(text = { Text("Not for me") }, onClick = { menu = false; onHide() })
                            DropdownMenuItem(text = { Text("Report") }, onClick = { menu = false; onReport() })
                            DropdownMenuItem(text = { Text("Block", color = menuDanger) }, onClick = { menu = false; confirmBlock = true })
                        }
                    }
                }
                // The dark area starts above the words and grows with them, so large text never sits on bright art.
                CardWords(
                    Modifier.align(Alignment.BottomCenter).fillMaxWidth().drawBehind {
                        val fade = CardFade.toPx().coerceAtMost(size.height)
                        val dark = Color.Black.copy(alpha = 0.6f)
                        drawRect(Brush.verticalGradient(listOf(Color.Transparent, dark), 0f, fade), size = Size(size.width, fade))
                        drawRect(
                            Brush.verticalGradient(listOf(dark, Color.Black.copy(alpha = 0.85f)), fade, size.height),
                            topLeft = Offset(0f, fade), size = Size(size.width, size.height - fade),
                        )
                    }.padding(start = 20.dp, end = 20.dp, top = CardFade, bottom = 20.dp),
                    name = {
                    Row(verticalAlignment = Alignment.Bottom) {
                        Text(
                            profile.displayName,
                            style = MaterialTheme.typography.headlineMedium.merge(ContentDirection),
                            color = palette.text,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            "${profile.age}",
                            style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Normal),
                            color = palette.textMuted,
                            modifier = Modifier.padding(bottom = 2.dp),
                        )
                    }
                    },
                    facts = { FactFlow(profile) },
                    about = {
                    if (profile.about.isNotBlank()) {
                        BioRow(profile.about) {
                            var cut by remember(profile.about) { mutableStateOf(false) }
                            Column(Modifier.weight(1f)) {
                                Text(
                                    profile.about,
                                    style = MaterialTheme.typography.bodyLarge.merge(ContentDirection),
                                    color = palette.text,
                                    textAlign = TextAlign.Start,
                                    maxLines = 3,
                                    overflow = TextOverflow.Ellipsis,
                                    onTextLayout = { cut = it.hasVisualOverflow },
                                    modifier = Modifier.fillMaxWidth(),
                                )
                                if (cut && onOpen != null) {
                                    Text(
                                        "Read more",
                                        style = MaterialTheme.typography.labelLarge,
                                        color = palette.accent,
                                        modifier = Modifier.padding(top = 4.dp),
                                    )
                                }
                            }
                        }
                    }
                    },
                    buttons = {
                    if (onInterest != null || onFavorite != null) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (onInterest != null) {
                                val words = contactWords(profile)
                                ActionButton(words.ask, onInterest, Modifier.weight(1f), prominent = true, icon = if (words.friends) Icons.Outlined.WavingHand else Icons.Outlined.FavoriteBorder)
                            }
                            if (onFavorite != null) {
                                Spacer(Modifier.width(12.dp))
                                val fav = profile.favorite == true
                                GlassIconButton(
                                    if (fav) Icons.Rounded.Star else Icons.Rounded.StarBorder,
                                    if (fav) "Remove favourite" else "Add favourite",
                                    { onFavorite(!fav) },
                                    size = 48.dp,
                                    iconTint = if (fav) palette.accent else null,
                                    selected = fav,
                                    onArt = true,
                                )
                            }
                        }
                    }
                    },
                )
            }
        }
    }
}

/**
 * The words and buttons on a card, one under the other. When they don't all fit (a small phone, large
 * text), the buttons and the name keep their place, the last facts go first and [about] is left out:
 * the full profile, one tap away, has them all.
 */
@Composable
private fun CardWords(
    modifier: Modifier,
    name: @Composable () -> Unit,
    facts: @Composable () -> Unit,
    about: @Composable () -> Unit,
    buttons: @Composable () -> Unit,
) {
    Layout(contents = listOf(buttons, name, facts, about), modifier = modifier) { (buttonRow, nameRow, factRows, aboutRow), constraints ->
        val gap = 16.dp.roundToPx()
        val width = constraints.maxWidth
        val high = if (constraints.hasBoundedHeight) constraints.maxHeight else Int.MAX_VALUE / 2
        var used = 0
        fun List<Measurable>.fit(least: Int): List<Placeable> = mapNotNull {
            val room = high - used - if (used > 0) gap else 0
            // Never a piece of a line.
            if (room < least) return@mapNotNull null
            it.measure(Constraints(maxWidth = width, maxHeight = room)).also { p -> if (p.height > 0) used = high - room + p.height }
        }
        val bottom = buttonRow.fit(0)
        val top = nameRow.fit(0)
        val middle = factRows.fit(FactLine.roundToPx())
        val last = aboutRow.fit(aboutRow.maxOfOrNull { it.maxIntrinsicHeight(width) } ?: 0)
        layout(width, used.coerceIn(constraints.minHeight, high)) {
            var y = 0
            (top + middle + last + bottom).forEach {
                it.place(0, y)
                if (it.height > 0) y += it.height + gap
            }
        }
    }
}

/** One row of facts. */
private val FactLine = 20.sp

/** How far above the words the card's dark area starts to show. */
private val CardFade = 88.dp

/** A person's quick facts as quiet icon-and-text items that wrap. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun FactFlow(profile: Profile, wrap: Boolean = false, matched: Boolean = false, onVerified: (() -> Unit)? = null) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (profile.idChecked) VerifiedChip(onVerified)
        if (profile.nameHidden) FactChip(Icons.Outlined.VisibilityOff, "Name hidden")
        profile.place().takeIf { it.isNotEmpty() }?.let { FactChip(Icons.Outlined.LocationOn, it) }
        profile.heightCm?.let { FactChip(Icons.Outlined.Straighten, "$it cm") }
        if (profile.job.isNotBlank()) FactChip(Icons.Outlined.WorkOutline, profile.job, wrap)
        if (profile.education.isNotBlank()) FactChip(Icons.Outlined.School, profile.education, wrap)
        FactChip(Icons.Outlined.Person, profile.maritalLabel())
        // Not to a match: they'd see when someone changes between marriage and friendship.
        if (!matched) FactChip(if (profile.lookingFor == "friendship") Icons.Outlined.Group else Icons.Outlined.FavoriteBorder, seeking(profile.lookingFor))
    }
}

/** What someone is looking for, as a short phrase for the card. */
internal fun seeking(lookingFor: String): String = when (lookingFor) {
    "marriage" -> "Looking for marriage"
    "second_wife" -> "Looking for a second wife"
    "third_wife" -> "Looking for a third wife"
    "fourth_wife" -> "Looking for a fourth wife"
    "not_sure" -> "Not sure yet"
    "friendship" -> "Looking for friendship"
    else -> lookingFor
}

/** One quick fact (island, job, ...): a small line icon and the words, no pill. */
@Composable
internal fun FactChip(icon: ImageVector, text: String, wrap: Boolean = false, strong: Boolean = false) {
    val palette = LocalPalette.current
    val color = if (strong) palette.text else palette.textMuted
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(6.dp))
        Text(
            text,
            style = MaterialTheme.typography.bodyMedium.merge(ContentDirection),
            color = color,
            maxLines = if (wrap) Int.MAX_VALUE else 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
