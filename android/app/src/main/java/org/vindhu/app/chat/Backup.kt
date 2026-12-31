package org.vindhu.app.chat

/**
 * Encrypted chat backup: message keys and this account's security keys are kept on the server,
 * encrypted with a recovery key that only the user has (on the phone and, if they choose,
 * in Google Password Manager). A new phone uses the key to read old chats and to prove it's
 * the same person, so matches don't see a "security key changed" warning.
 */
sealed interface BackupStatus {
    /** Chat isn't set up on this phone yet. */
    data object Off : BackupStatus

    data object SettingUp : BackupStatus

    data object On : BackupStatus

    /** This phone joined an account that has a backup; it needs the recovery key to read old chats. */
    data object NeedsKey : BackupStatus

    /**
     * Nobody has this account's security keys any more: the phone that made them was gone before its first
     * backup. Matches' phones give message keys only to phones signed with them, so this one can't read
     * anything new, and no recovery key can change that. Only starting over does.
     */
    data object NeedsNewStart : BackupStatus

    data class Failed(val message: String) : BackupStatus
}

/** The recovery key didn't unlock the backup. */
class WrongRecoveryKeyException : org.vindhu.app.data.FriendlyException("That recovery key didn't work. Check it and try again.")
