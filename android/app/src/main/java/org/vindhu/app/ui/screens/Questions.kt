package org.vindhu.app.ui.screens

import androidx.compose.foundation.border
import androidx.compose.runtime.remember
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.vindhu.app.data.Profile
import org.vindhu.app.ui.contactWords
import org.vindhu.app.ui.glass.ActionButton
import org.vindhu.app.ui.questionText
import org.vindhu.app.ui.theme.LocalPalette

/** Before an interest goes: one question to send with it, or none. Closing it sends nothing. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun QuestionSheet(other: Profile, onDismiss: () -> Unit, onSend: (String?) -> Unit) {
    val palette = LocalPalette.current
    val words = contactWords(other)
    val scope = rememberCoroutineScope()
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    // Only one tap counts while the sheet slides away.
    var sending by remember { mutableStateOf(false) }
    fun send(question: String?) {
        if (sending) return
        sending = true
        onSend(question)
        scope.launch { sheet.hide() }.invokeOnCompletion { onDismiss() }
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet, containerColor = palette.base) {
        Column(Modifier.padding(horizontal = 20.dp)) {
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                Text(
                    if (other.displayName == "Anonymous") "Ask them a question?" else "Ask ${other.displayName} a question?",
                    Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge, color = palette.text,
                )
                Text(words.askHint, Modifier.padding(top = 4.dp, bottom = 8.dp), style = MaterialTheme.typography.bodyMedium, color = palette.textMuted)
                Column(Modifier.selectableGroup()) {
                    words.questions.forEachIndexed { i, (id, text) ->
                        if (i > 0) HorizontalDivider(color = palette.line)
                        Row(
                            Modifier.fillMaxWidth().defaultMinSize(minHeight = 52.dp)
                                .selectable(picked == id, role = Role.RadioButton) { picked = id }.padding(vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(text, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, color = palette.text)
                            Spacer(Modifier.width(12.dp))
                            RadioButton(picked == id, onClick = null, colors = RadioButtonDefaults.colors(selectedColor = palette.accent, unselectedColor = palette.textMuted))
                        }
                    }
                }
                Spacer(Modifier.height(4.dp))
            }
            // As high as each other, also when large text wraps in one of them.
            Row(Modifier.height(IntrinsicSize.Min).padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                ActionButton("Skip", { send(null) }, Modifier.weight(1f).fillMaxHeight())
                ActionButton(words.send, { send(picked) }, Modifier.weight(1f).fillMaxHeight(), prominent = true, enabled = picked != null)
            }
            Spacer(Modifier.height(20.dp))
        }
    }
}

/** A question that came with an interest, and who asked it. Nothing for one this version doesn't know. [plain] where it isn't inside a card. */
@Composable
fun QuestionNote(who: String, question: String?, modifier: Modifier = Modifier, plain: Boolean = false) {
    val text = questionText(question) ?: return
    val palette = LocalPalette.current
    Column(
        modifier.fillMaxWidth()
            .then(
                if (plain) Modifier.background(palette.surface, RoundedCornerShape(20.dp)).border(1.dp, palette.line, RoundedCornerShape(20.dp))
                else Modifier.background(palette.accentSoft, RoundedCornerShape(14.dp)),
            )
            .semantics(mergeDescendants = true) {}.padding(horizontal = 14.dp, vertical = 10.dp),
    ) {
        Text(who, style = MaterialTheme.typography.labelLarge, color = palette.accent)
        Text(text, style = MaterialTheme.typography.bodyLarge, color = palette.text)
    }
}
