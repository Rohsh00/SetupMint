/**
 * SetupMint — Server Admin Password Reset CLI
 *
 * Safe emergency fallback for accounts without Telegram or Email OTP delivery configured.
 * Strictly targets ONLY the single specified --email account (zero global deletes).
 *
 * Usage:
 *   npm run auth:reset-password -- --email user@example.com --password "NewSecurePassword123"
 */

import bcrypt from 'bcryptjs';
import { connectDatabase, disconnectDatabase } from '../db/connection.js';
import { User, Session, PasswordResetToken, AuditLog } from '../db/models/index.js';

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefixed = process.argv.find((a) => a.startsWith(`${flag}=`));
  return prefixed ? prefixed.slice(flag.length + 1) : undefined;
}

async function main() {
  const rawEmail = getArg('--email');
  const newPassword = getArg('--password');

  if (!rawEmail || !newPassword) {
    console.error('Usage: npm run auth:reset-password -- --email <email> --password <newPassword>');
    process.exit(1);
  }

  if (newPassword.length < 8) {
    console.error('Error: --password must be at least 8 characters long.');
    process.exit(1);
  }

  const email = rawEmail.toLowerCase().trim();
  await connectDatabase();

  try {
    const user = await User.findOne({ email });
    if (!user) {
      console.error(`Error: No user found with email "${email}".`);
      process.exitCode = 1;
      return;
    }

    user.passwordHash = await bcrypt.hash(newPassword, 10);
    await user.save();

    const [revokedSessions] = await Promise.all([
      Session.deleteMany({ userId: user._id }),
      PasswordResetToken.deleteMany({ userId: user._id }),
      AuditLog.create({
        userId: user._id,
        entityType: 'User',
        entityId: user._id.toString(),
        action: 'PASSWORD_RESET_ADMIN_CLI',
        diff: { email },
      }),
    ]);

    console.log(
      `✅ Password updated for ${email} (revoked ${revokedSessions.deletedCount ?? 0} active session(s)).`
    );
  } finally {
    await disconnectDatabase();
  }
}

main().catch((err) => {
  console.error('Failed to reset password:', err.message);
  process.exit(1);
});
