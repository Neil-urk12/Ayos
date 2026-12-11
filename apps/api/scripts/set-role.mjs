// Grants or revokes LGU access: sets users.role, which the API checks for staff and admin
// endpoints (replaces the `staff` custom claim from apps/web/scripts/set-staff.mjs).
//
// Usage, from apps/api:
//   TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... pnpm set-role someone@lgu.gov.ph staff
//   ... pnpm set-role someone@lgu.gov.ph admin
//   ... pnpm set-role someone@lgu.gov.ph resident     (revoke)
//
// The person must sign out and back in on the dashboard afterwards.
import { db } from './db.mjs';

const [email, role] = process.argv.slice(2);
if (!email || !['resident', 'staff', 'admin'].includes(role)) {
  console.error('Usage: pnpm set-role <email> <resident|staff|admin>');
  process.exit(1);
}

const result = await db.execute({
  sql: 'UPDATE users SET role = ?, updated_at = ? WHERE email = ?',
  args: [role, Date.now(), email.trim().toLowerCase()],
});
if (result.rowsAffected === 0) {
  console.error(`No account with the email ${email}. They need to sign up first.`);
  process.exit(1);
}
console.log(`Set ${email} to ${role}.`);
