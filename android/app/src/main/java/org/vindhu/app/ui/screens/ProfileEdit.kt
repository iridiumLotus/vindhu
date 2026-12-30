package org.vindhu.app.ui.screens

import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import kotlinx.coroutines.delay
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.draw.drawBehind
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.width
import org.vindhu.app.data.Answer
import org.vindhu.app.ui.MAX_ANSWERS
import org.vindhu.app.ui.ANSWER_LENGTH
import org.vindhu.app.ui.answerPrompts
import androidx.compose.runtime.key
import androidx.compose.material3.IconButton
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.vindhu.app.data.ApiException
import org.vindhu.app.data.Profile
import org.vindhu.app.data.ProfileInput
import org.vindhu.app.data.friendshipUnanswered
import org.vindhu.app.ui.Atolls
import org.vindhu.app.ui.DetailFields
import org.vindhu.app.ui.InterestOptions
import org.vindhu.app.ui.MAX_INTERESTS
import org.vindhu.app.ui.Dv
import org.vindhu.app.ui.LocalContainer
import org.vindhu.app.ui.MaritalOptions
import org.vindhu.app.ui.OLD_FRIENDSHIP_NOTE
import org.vindhu.app.ui.ContactWords
import org.vindhu.app.ui.friendshipNote
import org.vindhu.app.ui.lookingForOptions
import org.vindhu.app.ui.statusMismatch
import org.vindhu.app.ui.components.ART_STYLES
import org.vindhu.app.ui.components.FLOWER_STYLES
import org.vindhu.app.ui.components.ProfileArt
import org.vindhu.app.ui.components.artHues
import org.vindhu.app.ui.glass.BilingualLabel
import org.vindhu.app.ui.glass.Panel
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.glass.GlassIconButton
import org.vindhu.app.ui.glass.TextInput
import org.vindhu.app.ui.theme.LocalPalette
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import java.time.Period
import java.time.format.DateTimeFormatter
import java.util.Locale
import org.vindhu.app.ui.glass.LocalFieldLabel
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ProfileEditScreen(
    existing: Profile?,
    onSaved: (Profile) -> Unit,
    onBack: (() -> Unit)?,
    /** Opens at the optional answers. */
    startAtMore: Boolean = false,
    /** While signing up there's no Me tab yet, so leaving is offered here. */
    onSignOut: (() -> Unit)? = null,
    onDeleteAccount: (() -> Unit)? = null,
) {
    val palette = LocalPalette.current
    val repo = LocalContainer.current.repository
    val scope = rememberCoroutineScope()

    var name by rememberSaveable { mutableStateOf(existing?.displayName ?: "") }
    var gender by rememberSaveable { mutableStateOf(existing?.gender ?: "") }
    var birthDate by rememberSaveable { mutableStateOf(existing?.birthDate ?: "") }
    var atoll by rememberSaveable { mutableStateOf(existing?.atoll ?: "") }
    var island by rememberSaveable { mutableStateOf(existing?.island ?: "") }
    var job by rememberSaveable { mutableStateOf(existing?.job ?: "") }
    var education by rememberSaveable { mutableStateOf(existing?.education ?: "") }
    var height by rememberSaveable { mutableFloatStateOf((existing?.heightCm ?: 165).toFloat()) }
    var heightSet by rememberSaveable { mutableStateOf(existing?.heightCm != null) }
    var marital by rememberSaveable { mutableStateOf(existing?.maritalStatus ?: "") }
    var chosenLookingFor by rememberSaveable { mutableStateOf(existing?.lookingFor ?: "marriage") }
    // They chose friendship when it still meant the opposite gender: only choosing it again says they want what it is now.
    var friendshipUnanswered by rememberSaveable { mutableStateOf(existing?.friendshipUnanswered == true) }
    var nameHidden by rememberSaveable { mutableStateOf(existing?.nameHidden ?: false) }
    var art by rememberSaveable { mutableStateOf(existing?.art) }
    var artHue by rememberSaveable { mutableStateOf(existing?.artHue) }
    var about by rememberSaveable { mutableStateOf(existing?.about ?: "") }
    var details by rememberSaveable { mutableStateOf(existing?.details ?: emptyMap()) }
    var interests by rememberSaveable { mutableStateOf(existing?.interests ?: emptyList()) }
    // Pairs, in their order: a map can lose it when the app is closed in between.
    var shortAnswers by rememberSaveable { mutableStateOf(existing?.answers.orEmpty().map { it.question to it.answer }) }
    /** A hidden answer that made room for another one: back once there's room again. */
    var setAside by rememberSaveable { mutableStateOf<Pair<String, String>?>(null) }
    /** The question just chosen: the keyboard goes to it. */
    var chosenQuestion by remember { mutableStateOf<String?>(null) }
    var showDate by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var mismatch by remember { mutableStateOf<String?>(null) }

    // Only these are required; everything else can stay empty.
    val valid = name.isNotBlank() && gender.isNotEmpty() && birthDate.isNotEmpty() && marital.isNotEmpty()
    val lookingForChoices = lookingForOptions(gender, marital)
    // What was chosen, or the first answer while that one isn't offered: tapping Married by mistake doesn't change it for good.
    val lookingFor = (lookingForChoices.firstOrNull { it.first == chosenLookingFor } ?: lookingForChoices.first()).first

    val prompts = answerPrompts(friends = lookingFor == "friendship" && !friendshipUnanswered)
    /** The short answers that go with what they're looking for now. */
    val offeredAnswers = shortAnswers.filter { (q) -> prompts.any { it.first == q } }

    // Everything on the form, to tell whether leaving would lose something.
    val answers = listOf(
        name, gender, birthDate, atoll, island, job, education, if (heightSet) height.toInt() else null, marital, lookingFor, friendshipUnanswered,
        nameHidden, art, artHue, about, details.toSortedMap(), interests.sorted(), shortAnswers,
    ).toString()
    val loadedAnswers = rememberSaveable { answers }
    var confirmDiscard by remember { mutableStateOf(false) }
    var deleting by rememberSaveable { mutableStateOf(false) }
    val activity = LocalActivity.current
    fun leave() {
        when {
            // Signing up: out of the app without closing it, so what's typed is still here afterwards.
            onBack == null -> activity?.moveTaskToBack(true)
            answers != loadedAnswers -> confirmDiscard = true
            else -> onBack()
        }
    }
    BackHandler(onBack = ::leave)

    fun save() {
        busy = true
        error = null
        scope.launch {
            runCatching {
                repo.saveProfile(
                    ProfileInput(name.trim(), gender, birthDate, atoll, island.trim(), job.trim(), education.trim(),
                        if (heightSet) height.toInt() else null, marital, about.trim(), lookingFor, nameHidden, art, artHue,
                        details = if (existing != null) details else null,
                        interests = if (existing != null) interests else null,
                        // Also one that isn't offered while looking for friends: only hidden from others, not lost.
                        answers = if (existing != null) (shortAnswers + listOfNotNull(setAside)).filter { it.second.isNotBlank() }.take(MAX_ANSWERS).map { (q, a) -> Answer(q, a.trim()) } else null,
                        friendsOwnGender = !friendshipUnanswered),
                )
            }.onSuccess(onSaved).onFailure {
                val refused = it as? ApiException
                error = when {
                    refused?.code == "name_not_in_full_name" -> "Your name has to be part of your full name. Nothing was saved."
                    refused?.status == 400 -> "Something here wasn't accepted. Check your birth date (you must be 18 or older) and what you wrote."
                    else -> "Couldn't save. Try again."
                }
            }
            busy = false
        }
    }

    /** Saves, after a question if status and looking for don't fit together. */
    fun check() {
        val changed = existing == null || marital != existing.maritalStatus || lookingFor != existing.lookingFor
        mismatch = if (changed) statusMismatch(gender, marital, lookingFor) else null
        if (mismatch == null) save()
    }

    val scroll = rememberScrollState()
    var moreAt by remember { mutableIntStateOf(0) }
    var jumped by rememberSaveable { mutableStateOf(!startAtMore) }
    LaunchedEffect(moreAt) {
        if (jumped || moreAt == 0) return@LaunchedEffect
        jumped = true
        scroll.scrollTo(moreAt)
    }

    Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding()) {
        // Stays in view, with Save once something changed: the form is long.
        if (onBack != null) {
            Row(Modifier.padding(start = 20.dp, end = 12.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                GlassIconButton(Icons.AutoMirrored.Rounded.ArrowBack, "Back", ::leave)
                Spacer(Modifier.padding(6.dp))
                Text("Edit profile", style = MaterialTheme.typography.headlineMedium, color = palette.text, modifier = Modifier.weight(1f))
                if (answers != loadedAnswers) {
                    TextButton(::check, enabled = valid && !busy) { Text(if (busy) "Saving…" else "Save", style = MaterialTheme.typography.titleMedium) }
                }
            }
            error?.let { Text(it, color = palette.danger, modifier = Modifier.padding(horizontal = 20.dp).padding(bottom = 8.dp)) }
        }
        Column(Modifier.weight(1f).verticalScroll(scroll).padding(horizontal = 20.dp)) {
            Spacer(Modifier.height(8.dp))
            if (onBack == null) {
                Text("Create your profile", style = MaterialTheme.typography.headlineMedium, color = palette.text)
            }
            Text("${ContactWords(friends = existing?.friends == true).shownTo} Please write in English letters.", style = MaterialTheme.typography.bodyMedium, color = palette.textMuted)
            if (existing == null) {
                Text("Profiles have no photos. People see a flower instead. Later you can choose another flower or a sea picture. You can only send photos in a chat.", style = MaterialTheme.typography.bodyMedium, color = palette.textMuted,
                    modifier = Modifier.padding(top = 8.dp))
            }
            Spacer(Modifier.height(20.dp))

            Field("Name", Dv.NAME) {
                // With the badge, the name others see can be any part of the one that was on their ID card.
                // A server that doesn't send that one yet doesn't let them change it either.
                if (existing?.idChecked == true && existing.fullName == null) {
                    Text(name, color = palette.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(horizontal = 6.dp, vertical = 8.dp))
                    Text("It matches your ID card, so it can't be changed.", style = MaterialTheme.typography.labelSmall, color = palette.textMuted, modifier = Modifier.padding(start = 6.dp))
                } else {
                    TextInput(name, { name = englishLetters(it).upTo(40) }, "Your first name",
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words))
                }
                existing?.fullName?.let {
                    Text("The name others see. It can be any part of your full name, $it. Only you see your full name, and it can't be changed because it matches your ID card.",
                        style = MaterialTheme.typography.labelSmall, color = palette.textMuted, modifier = Modifier.padding(start = 6.dp, top = 6.dp))
                }
                Row(
                    Modifier.fillMaxWidth().toggleable(nameHidden, role = Role.Switch) { nameHidden = it }.padding(start = 6.dp, top = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text("Keep my name hidden", color = palette.text, style = MaterialTheme.typography.bodyLarge)
                        Text(
                            "Others see \"Anonymous\". You can share names in a chat once you both agree.",
                            color = palette.textMuted,
                            style = MaterialTheme.typography.labelMedium,
                        )
                    }
                    Spacer(Modifier.padding(6.dp))
                    Switch(
                        checked = nameHidden,
                        onCheckedChange = null,
                        colors = SwitchDefaults.colors(checkedTrackColor = palette.accent),
                    )
                }
            }
            // Card art is a later customisation, not part of sign-up: new profiles start on Auto.
            if (existing != null) {
                Field("Card", Dv.ART) {
                    // A colour that doesn't suit the new picture goes back to the original one.
                    ArtPicker(existing, art, artHue) { art = it; artHue = hueFor(existing, it, artHue) }
                }
                Field("Colour", Dv.COLOUR) {
                    HuePicker(existing, art, artHue) { artHue = it }
                    Text("How your card looks to others, instead of a photo. Auto picks one for you.",
                        style = MaterialTheme.typography.labelSmall, color = palette.textMuted,
                        modifier = Modifier.padding(start = 6.dp, top = 6.dp))
                }
            }
            if (existing == null) {
                Field("Gender", Dv.GENDER) {
                    Choices(listOf("female" to "Woman", "male" to "Man"), gender) { gender = it }
                    Text("You can't change this later.", style = MaterialTheme.typography.labelSmall, color = palette.textMuted,
                        modifier = Modifier.padding(start = 6.dp, top = 6.dp))
                }
            }
            Field("Birth date", Dv.BIRTH_DATE) {
                // The badge says it's the one on their ID card, so the server doesn't change it any more.
                if (existing?.idChecked == true) {
                    Text(birthDateLabel(birthDate), color = palette.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(horizontal = 6.dp, vertical = 8.dp))
                } else {
                    PickerRow(if (birthDate.isEmpty()) "Choose date" else birthDateLabel(birthDate)) { showDate = true }
                }
                Text(if (existing?.idChecked == true) "Private. It matches your ID card, so it can't be changed." else "Private. Only your age is shown to others.", style = MaterialTheme.typography.labelSmall,
                    color = palette.textMuted, modifier = Modifier.padding(start = 6.dp, top = 6.dp))
            }
            Field("Atoll (optional)", Dv.ATOLL) {
                var open by remember { mutableStateOf(false) }
                Box {
                    PickerRow(atoll.ifEmpty { "Not set" }) { open = true }
                    DropdownMenu(open, onDismissRequest = { open = false }) {
                        DropdownMenuItem(text = { Text("Not set") }, onClick = { atoll = ""; open = false })
                        Atolls.forEach { a ->
                            DropdownMenuItem(text = { Text(a) }, onClick = { atoll = a; open = false })
                        }
                    }
                }
            }
            Field("Island (optional)", Dv.ISLAND) {
                TextInput(island, { island = englishLetters(it).take(60) }, "e.g. Malé, Hithadhoo",
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words))
            }
            Field("Job (optional)", Dv.JOB) { TextInput(job, { job = englishLetters(it).take(60) }, "e.g. Teacher") }
            Field("Education (optional)", Dv.EDUCATION) { TextInput(education, { education = englishLetters(it).take(60) }, "e.g. Degree") }
            Field("Height (optional)", Dv.HEIGHT) {
                Panel(Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp)) {
                    Column(Modifier.padding(horizontal = 18.dp, vertical = 10.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                if (heightSet) "${height.toInt()} cm" else "Not set (slide to add)",
                                color = if (heightSet) palette.text else palette.textMuted,
                                style = MaterialTheme.typography.bodyLarge,
                                modifier = Modifier.weight(1f),
                            )
                            if (heightSet) TextButton(onClick = { heightSet = false }) { Text("Clear") }
                        }
                        Slider(
                            value = height, onValueChange = { height = it; heightSet = true }, valueRange = 140f..200f,
                            modifier = Modifier.semantics {
                                contentDescription = "Height"
                                stateDescription = if (heightSet) "${height.toInt()} centimetres" else "Not set"
                            },
                            // Greyed out until the person actually picks a height.
                            colors = if (heightSet) {
                                SliderDefaults.colors(thumbColor = palette.accent, activeTrackColor = palette.accent)
                            } else {
                                SliderDefaults.colors(thumbColor = palette.textMuted, activeTrackColor = palette.textMuted.copy(alpha = 0.4f))
                            },
                        )
                    }
                }
            }
            Field("Status", Dv.STATUS) {
                Choices(MaritalOptions, marital) { marital = it }
                // Never filled in for them, so nobody is shown as "Never married" without saying so.
                if (marital.isEmpty()) {
                    Text("Choose one. It's shown on your profile.", style = MaterialTheme.typography.labelSmall, color = palette.accent,
                        modifier = Modifier.padding(start = 6.dp, top = 6.dp))
                }
            }
            Field("Looking for", Dv.LOOKING_FOR) {
                Choices(lookingForChoices, lookingFor) { chosenLookingFor = it; friendshipUnanswered = false }
                val asked = friendshipUnanswered && lookingForChoices.size > 1
                (if (asked) OLD_FRIENDSHIP_NOTE else friendshipNote(gender, marital, lookingFor))?.let {
                    Text(it, style = MaterialTheme.typography.labelSmall, color = palette.textMuted, modifier = Modifier.padding(start = 6.dp, top = 6.dp))
                }
            }
            Field("About you (optional)", Dv.ABOUT) {
                TextInput(about, { about = englishLetters(it).upTo(500) }, "What matters to you? What are you looking for?",
                    singleLine = false, minLines = 4)
            }
            // Sign-up stays short: these are offered once the profile exists, with no nagging to finish them.
            if (existing != null) {
                Spacer(Modifier.height(10.dp))
                Text(
                    "In your words", style = MaterialTheme.typography.titleMedium, color = palette.text,
                    modifier = Modifier.padding(start = 6.dp).onPlaced { moreAt = it.positionInParent().y.toInt() },
                )
                Text(
                    "Answer up to three. It helps people see who you are.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = palette.textMuted,
                    modifier = Modifier.padding(start = 6.dp, top = 2.dp, bottom = 10.dp),
                )
                offeredAnswers.forEach { (question, answer) ->
                    val prompt = prompts.first { it.first == question }.second
                    key(question) {
                        ShortAnswer(prompt, answer, justChosen = question == chosenQuestion, onShown = { chosenQuestion = null }, onChange = { new -> shortAnswers = shortAnswers.map { if (it.first == question) question to new else it } }, onRemove = {
                            shortAnswers = shortAnswers.filter { it.first != question } + listOfNotNull(setAside)
                            setAside = null
                        })
                    }
                }
                val left = prompts.filter { p -> shortAnswers.none { it.first == p.first } && setAside?.first != p.first }
                if (offeredAnswers.size < MAX_ANSWERS && left.isNotEmpty()) {
                    var choosing by remember { mutableStateOf(false) }
                    Box {
                        AddButton("Choose a question") { choosing = true }
                        DropdownMenu(choosing, { choosing = false }) {
                            left.forEach { (question, prompt) ->
                                DropdownMenuItem(text = { Text(prompt) }, onClick = {
                                    choosing = false
                                    chosenQuestion = question
                                    // One that isn't offered now makes room for it, but only if there's none.
                                    if (shortAnswers.size >= MAX_ANSWERS) {
                                        setAside = shortAnswers.firstOrNull { it !in offeredAnswers }
                                        shortAnswers = offeredAnswers
                                    }
                                    shortAnswers = shortAnswers + (question to "")
                                })
                            }
                        }
                    }
                }
                Spacer(Modifier.height(24.dp))
                Text(
                    "More about you", style = MaterialTheme.typography.titleMedium, color = palette.text,
                    modifier = Modifier.padding(start = 6.dp),
                )
                Text(
                    "All optional. Tap an answer again to clear it.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = palette.textMuted,
                    modifier = Modifier.padding(start = 6.dp, top = 2.dp, bottom = 10.dp),
                )
                DetailFields.forEach { f ->
                    Field(f.label, "") {
                        Choices(f.options.map { it.value to it.choice }, details[f.key] ?: "") { v ->
                            details = if (details[f.key] == v) details - f.key else details + (f.key to v)
                        }
                    }
                }
                Field("Interests (up to $MAX_INTERESTS)", "") {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(chipRowGap())) {
                        InterestOptions.forEach { (key, label) ->
                            val on = key in interests
                            InterestChip(label, on, enabled = on || interests.size < MAX_INTERESTS) {
                                interests = if (on) interests - key else interests + key
                            }
                        }
                    }
                }
            }

            if (onBack == null) error?.let { Text(it, color = palette.danger, modifier = Modifier.padding(vertical = 8.dp)) }
            Spacer(Modifier.height(8.dp))
            ActionButton(
                text = if (busy) "Saving…" else "Save profile",
                prominent = true,
                enabled = valid && !busy,
                modifier = Modifier.fillMaxWidth(),
                onClick = ::check,
            )
            val missing = listOfNotNull(
                "name".takeIf { name.isBlank() }, "gender".takeIf { gender.isEmpty() },
                "birth date".takeIf { birthDate.isEmpty() }, "status".takeIf { marital.isEmpty() },
            )
            if (missing.isNotEmpty()) {
                Text(
                    "Still needed: ${missing.joinToString(", ")}",
                    style = MaterialTheme.typography.bodyMedium, color = palette.textMuted, textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                )
            }
            if (onSignOut != null || onDeleteAccount != null) {
                Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.Center) {
                    if (onSignOut != null) TextButton(onSignOut) { Text("Sign out", color = palette.textMuted) }
                    if (onDeleteAccount != null) TextButton({ deleting = true }) { Text("Delete account", color = palette.textMuted) }
                }
            }
            Spacer(Modifier.height(32.dp))
        }
    }

    if (deleting && onDeleteAccount != null) {
        DeleteAccountPage(onCancel = { deleting = false }, onDelete = { deleting = false; onDeleteAccount() })
    }

    if (confirmDiscard) {
        AlertDialog(
            onDismissRequest = { confirmDiscard = false },
            title = { Text("Discard changes?") },
            text = { Text("Your changes haven't been saved.") },
            confirmButton = { TextButton({ confirmDiscard = false; onBack?.invoke() }) { Text("Discard") } },
            dismissButton = { TextButton({ confirmDiscard = false }) { Text("Keep editing") } },
        )
    }

    mismatch?.let { question ->
        AlertDialog(
            onDismissRequest = { mismatch = null },
            title = { Text("Check your answers") },
            text = { Text(question) },
            confirmButton = { TextButton(onClick = { mismatch = null }) { Text("Change it") } },
            dismissButton = { TextButton(onClick = { mismatch = null; save() }) { Text("Save as it is") } },
        )
    }

    if (showDate) BirthDatePicker(birthDate, onPick = { birthDate = it; showDate = false }, onDismiss = { showDate = false })
}

/** "23 December 2001 (age 25)", so a slip in the year is easy to spot. */
internal fun birthDateLabel(iso: String, today: LocalDate = LocalDate.now()): String {
    val day = runCatching { LocalDate.parse(iso) }.getOrNull() ?: return iso
    return "${day.format(DateTimeFormatter.ofPattern("d MMMM yyyy", Locale.ENGLISH))} (age ${Period.between(day, today).years})"
}

/** The year first, from a list, then the day: nothing is filled in, so a wrong date can't slip through. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BirthDatePicker(current: String, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    val palette = LocalPalette.current
    // The server counts in UTC too.
    val maxDate = remember { LocalDate.now(ZoneOffset.UTC).minusYears(18) }
    val existing = current.takeIf { it.isNotEmpty() }?.let(LocalDate::parse)
    var year by rememberSaveable { mutableStateOf(existing?.year) }
    val chosen = year
    if (chosen == null) {
        AlertDialog(
            onDismissRequest = onDismiss,
            title = { Text("Which year were you born?") },
            text = {
                LazyVerticalGrid(GridCells.Adaptive(80.dp), Modifier.heightIn(max = 360.dp)) {
                    items((maxDate.year downTo 1930).toList()) { y ->
                        TextButton({ year = y }) { Text("$y", color = palette.text, style = MaterialTheme.typography.bodyLarge) }
                    }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
        )
        return
    }
    val state = rememberDatePickerState(
        initialSelectedDateMillis = existing?.atStartOfDay()?.toInstant(ZoneOffset.UTC)?.toEpochMilli(),
        initialDisplayedMonthMillis = (existing ?: LocalDate.of(chosen, 1, 1)).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli(),
        yearRange = 1930..maxDate.year,
        // Nobody under 18: later days can't be picked, by tapping or by typing.
        selectableDates = remember(maxDate) {
            object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long) = !utcDay(utcTimeMillis).isAfter(maxDate)
            }
        },
    )
    val picked = state.selectedDateMillis?.let(::utcDay)?.takeIf { !it.isAfter(maxDate) }
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton(enabled = picked != null, onClick = { picked?.let { onPick(it.toString()) } }) { Text("OK") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    ) { DatePicker(state) }
}

private fun utcDay(millis: Long): LocalDate = Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate()

/** One of the short answers on the form, on a card of its own. */
@Composable
private fun ShortAnswer(prompt: String, answer: String, justChosen: Boolean, onShown: () -> Unit, onChange: (String) -> Unit, onRemove: () -> Unit) {
    val palette = LocalPalette.current
    val style = MaterialTheme.typography.bodyLarge
    val focus = remember { FocusRequester() }
    if (justChosen) LaunchedEffect(Unit) {
        // The closing menu gives the focus back to where it was.
        delay(150)
        runCatching { focus.requestFocus() }
        // Only now: not when this answer is hidden for a while and comes back.
        onShown()
    }
    Panel(Modifier.fillMaxWidth().padding(bottom = 10.dp), shape = RoundedCornerShape(16.dp)) {
        Column(Modifier.padding(start = 16.dp, bottom = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(prompt, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, color = palette.accent)
                IconButton(onRemove) { Icon(Icons.Rounded.Close, "Remove: $prompt", tint = palette.textMuted) }
            }
            Box(Modifier.fillMaxWidth().padding(end = 16.dp)) {
                if (answer.isEmpty()) Text("Your answer", color = palette.textMuted, style = style)
                BasicTextField(
                    // Shown as one paragraph.
                    answer, { onChange(englishLetters(it.replace('\n', ' ')).upTo(ANSWER_LENGTH)) },
                    Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = if (answer.isEmpty()) prompt else "$prompt, $answer" },
                    minLines = 2, textStyle = style.copy(color = palette.text), cursorBrush = SolidColor(palette.accent),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
            }
            Text(
                "${answer.length} / $ANSWER_LENGTH", style = MaterialTheme.typography.labelMedium, color = palette.textMuted, textAlign = TextAlign.End,
                modifier = Modifier.fillMaxWidth().padding(top = 6.dp, end = 16.dp),
            )
        }
    }
}

/** A dashed outline: room for one more. */
@Composable
private fun AddButton(text: String, onClick: () -> Unit) {
    val palette = LocalPalette.current
    val line = palette.accent.copy(alpha = 0.6f)
    Row(
        Modifier.fillMaxWidth().defaultMinSize(minHeight = 52.dp).clip(RoundedCornerShape(16.dp)).clickable(role = Role.Button, onClick = onClick)
            .drawBehind {
                val w = 1.5.dp.toPx()
                drawRoundRect(
                    line, Offset(w / 2, w / 2), Size(size.width - w, size.height - w), CornerRadius(16.dp.toPx() - w / 2),
                    Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 5.dp.toPx()))),
                )
            }.padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Rounded.Add, contentDescription = null, tint = palette.accent)
        Spacer(Modifier.width(8.dp))
        Text(text, style = MaterialTheme.typography.labelLarge, color = palette.accent)
    }
}

@Composable
private fun Field(english: String, dhivehi: String, content: @Composable () -> Unit) {
    BilingualLabel(english, dhivehi, Modifier.padding(horizontal = 6.dp, vertical = 6.dp))
    CompositionLocalProvider(LocalFieldLabel provides english) { content() }
    Spacer(Modifier.height(14.dp))
}

/** The colours to offer for a picture, with the one this person already has even if it's no longer on offer. */
private fun huesFor(saved: Profile, art: Int?): List<Int?> {
    val hues = artHues(saved.id, art)
    return if (art == saved.art && saved.artHue !in hues) hues + saved.artHue else hues
}

/** [hue] if it's offered for this picture, else the original colours. */
private fun hueFor(saved: Profile, art: Int?, hue: Int?): Int? = hue.takeIf { it in huesFor(saved, art) }

/** Two rows: flowers (after Auto, which picks a flower from the person's id), then sea scenes. */
@Composable
private fun ArtPicker(saved: Profile, selected: Int?, hue: Int?, onSelect: (Int?) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        ArtGroupLabel("Flowers")
        ArtRow(saved, listOf<Int?>(null) + (0 until FLOWER_STYLES).toList(), selected, hue, onSelect)
        Spacer(Modifier.height(4.dp))
        ArtGroupLabel("Sea")
        ArtRow(saved, (FLOWER_STYLES until ART_STYLES).toList(), selected, hue, onSelect)
    }
}

@Composable
private fun ArtGroupLabel(text: String) {
    Text(text, style = MaterialTheme.typography.labelMedium, color = LocalPalette.current.textMuted, modifier = Modifier.padding(start = 6.dp))
}

@Composable
private fun ArtRow(saved: Profile, options: List<Int?>, selected: Int?, hue: Int?, onSelect: (Int?) -> Unit) {
    val palette = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        options.forEach { option ->
            val active = option == selected
            val shape = RoundedCornerShape(18.dp)
            Box(
                Modifier.size(width = 64.dp, height = 84.dp).clip(shape)
                    .border(if (active) 3.dp else 1.dp, if (active) palette.accent else palette.textMuted.copy(alpha = 0.3f), shape)
                    .clickable(role = Role.RadioButton) { onSelect(option) }
                    .semantics {
                        this.selected = active
                        contentDescription = if (option == null) "Auto card" else "Card ${option + 1}"
                    },
                contentAlignment = Alignment.BottomCenter,
            ) {
                ProfileArt(saved.id, option, hueFor(saved, option, hue), Modifier.fillMaxSize())
                if (option == null) {
                    // On a dark strip: some flowers are white too.
                    Text("Auto", color = Color.White, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center, maxLines = 1,
                        style = MaterialTheme.typography.labelMedium,
                        modifier = Modifier.fillMaxWidth().background(Color.Black.copy(alpha = 0.6f)).padding(top = 3.dp, bottom = 5.dp))
                }
            }
        }
    }
}

/** The chosen picture in each colour on offer: original first, then hue shifts. */
@Composable
private fun HuePicker(saved: Profile, art: Int?, selected: Int?, onSelect: (Int?) -> Unit) {
    val palette = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        huesFor(saved, art).forEachIndexed { i, hue ->
            val active = hue == selected
            ProfileArt(
                saved.id, art, hue,
                Modifier.size(48.dp).clip(CircleShape)
                    .border(if (active) 3.dp else 1.dp, if (active) palette.accent else palette.textMuted.copy(alpha = 0.3f), CircleShape)
                    .clickable(role = Role.RadioButton) { onSelect(hue) }
                    .semantics {
                        this.selected = active
                        contentDescription = if (hue == null) "Original colours" else "Colour ${i + 1}"
                    },
            )
        }
    }
}

@Composable
private fun PickerRow(text: String, onClick: () -> Unit) {
    val palette = LocalPalette.current
    val label = LocalFieldLabel.current
    val source = remember { MutableInteractionSource() }
    Panel(
        Modifier.fillMaxWidth().clickable(source, indication = null, role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) { if (label != null) contentDescription = "$label, $text" },
        shape = RoundedCornerShape(12.dp),
        interactionSource = source,
    ) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(text, color = palette.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            Icon(Icons.Rounded.ExpandMore, contentDescription = null, tint = palette.textMuted)
        }
    }
}

/** Space between rows of tappable chips. None at usual sizes: a chip's touch area is already taller than the chip. */
@Composable
internal fun chipRowGap() = if (LocalDensity.current.fontScale > 1.3f) 8.dp else 0.dp

/** One interest as a small capsule; tappable on the edit form, plain on a profile. */
@Composable
internal fun InterestChip(label: String, selected: Boolean = false, enabled: Boolean = true, onToggle: (() -> Unit)? = null) {
    val palette = LocalPalette.current
    Text(
        label,
        style = MaterialTheme.typography.labelLarge,
        color = if (selected) palette.accent else palette.text,
        modifier = Modifier
            .then(if (onToggle != null) Modifier.minimumInteractiveComponentSize() else Modifier)
            .alpha(if (enabled) 1f else 0.4f)
            .clip(CircleShape)
            .background(if (selected) palette.accentSoft else palette.surface)
            .border(1.dp, if (selected) palette.accent.copy(alpha = 0.5f) else palette.line, CircleShape)
            .then(if (onToggle != null) Modifier.toggleable(selected, enabled = enabled, role = Role.Checkbox) { onToggle() } else Modifier)
            .padding(horizontal = 14.dp, vertical = 8.dp),
    )
}

@Composable
fun Choices(options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit) {
    // Up to three fit on one line; longer lists wrap into rows of two. Fewer with large text, so words aren't broken up.
    val scale = LocalDensity.current.fontScale
    val usual = if (options.size <= 3) options.size else 2
    val slots = (if (scale > 1.6f) 1 else if (scale > 1.2f) 2 else 3).coerceAtMost(usual).coerceAtLeast(1)
    Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        options.chunked(slots).forEach { row -> ChoiceRow(row, selected, onSelect, slots) }
    }
}

@Composable
private fun ChoiceRow(options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit, slots: Int) {
    val palette = LocalPalette.current
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        options.forEach { (value, label) ->
            val active = value == selected
            val source = remember { MutableInteractionSource() }
            val shape = RoundedCornerShape(10.dp)
            Box(
                Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
                    .clip(shape)
                    .background(if (active) palette.accentSoft else palette.surface)
                    .border(1.dp, if (active) palette.accent.copy(alpha = 0.5f) else palette.line, shape)
                    .selectable(active, source, indication = null, role = Role.RadioButton) { onSelect(value) },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    color = if (active) palette.accent else palette.text,
                    style = MaterialTheme.typography.labelLarge,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 10.dp),
                )
            }
        }
        repeat(slots - options.size) { Spacer(Modifier.weight(1f)) }
    }
}

/** Drops letters of other scripts (Thaana, Arabic…), as the server does; digits, punctuation and emoji stay. */
internal fun englishLetters(text: String): String = buildString {
    for (cp in text.codePoints()) {
        val script = Character.UnicodeScript.of(cp)
        val mark = Character.getType(cp).toByte() in setOf(Character.NON_SPACING_MARK, Character.COMBINING_SPACING_MARK, Character.ENCLOSING_MARK)
        val english = script == Character.UnicodeScript.LATIN || script == Character.UnicodeScript.COMMON || script == Character.UnicodeScript.INHERITED
        if (english || !(Character.isLetter(cp) || mark)) appendCodePoint(cp)
    }
}
