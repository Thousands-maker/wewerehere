# Connect WeWereHere to Supabase

The application code can be hosted by GitHub Pages. Accounts, trip membership, posts and original files belong in your Supabase project. The app must not be treated as connected until this setup has been completed and tested with separate accounts.

## 1. Run the schema

Open your Supabase project → **SQL Editor** → **New query**. Paste the complete contents of [setup.sql](setup.sql) and run it as the project owner.

The script creates the `wwh_*` tables, authorization functions, policies, and the private `wwh-media` bucket. It creates display-name profiles for existing authentication users as well as future sign-ups. It does not copy email addresses into the application tables. Rerunning the same script preserves existing content.

Use a dedicated project where practical. The script uses a `wwh_` prefix so its tables can coexist with other applications; it does not modify their tables or policies. The Storage guards only restrict this application's bucket.

## 2. Configure authentication

In **Authentication → URL Configuration**, set the Site URL to:

```text
https://thousands-maker.github.io/wewerehere/
```

Add that same URL to the allowed redirect URLs. Retain the trailing slash. Use the actual deployed URL if you rename the repository or use a custom domain.

Enable the **Email** authentication provider. The app uses email and password registration/sign-in. With email confirmation enabled, a new user must follow the confirmation email before signing in. Configure a production email provider before inviting a wider group; Supabase's default email sender is intended for initial testing and may restrict recipients.

**Google sign-in:** Follow the [Google OAuth setup in the main README](../README.md#continue-with-google), then enable Google in this project's provider settings. Use `https://sxlclstjiyypvfstjwse.supabase.co/auth/v1/callback` as Google's redirect URI; the website address remains Supabase's return URL. Store the Google client secret only in Supabase's provider settings. No additional database migration is required. Normal verified Google/Gmail accounts can sign in without the email/password confirmation-email step; retain confirmation for email/password registrations. New Google profiles use **Traveller** until the user changes their display name in the app.

Official references:

- [Email/password authentication](https://supabase.com/docs/guides/auth/passwords)
- [Redirect URL configuration](https://supabase.com/docs/guides/auth/redirect-urls)
- [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)

## 3. Supply browser-safe configuration

Copy the project URL and **publishable key** from the Supabase Connect dialog or API settings. A legacy `anon` key also works. These values identify the project and are intended for browser applications; privacy is enforced by the authorization policies.

**Never put a database password, `sb_secret_…` key or `service_role` key in the website or public GitHub repository.** Those credentials are not needed by this app.

Reference: [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys).

## 4. Verify real access before sharing

Run [tests/security.sql](../tests/security.sql) in a staging project's SQL Editor after the setup. It creates test-only fixtures in a transaction, checks allow/deny behavior, and rolls everything back. If execution stops on an error, run `ROLLBACK;` before continuing.

Then use two separate browser profiles or phones with separate accounts:

1. Account A creates a trip, uploads a photo, and creates an invitation.
2. Account B cannot see that trip before joining.
3. Account B joins using the invitation, sees the photo, and adds its own post, like and comment.
4. Account B cannot delete A's original or edit A's post.
5. A signs out; opening the app again does not display A's private content.
6. A removes B from the trip; B can no longer load the trip or mint a new download URL. Old invitation links are revoked automatically on removal.
7. Open a third browser while signed out and confirm that no private records or original files are returned.

**Verification status:** The setup has been applied to the configured project. Read-only API checks confirmed that all eight public application tables exist and deny signed-out reads, and that email sign-up is enabled with confirmation required. These checks do not verify the authenticated membership policies. The SQL authorization suite and two-account upload/authentication flow still require execution in your project.

## Data and access contract

| Object | Purpose | Access |
| --- | --- | --- |
| `wwh_profiles` | Display names, without emails | Self and current members of shared trips; edit own name |
| `wwh_trips` | Trip name, description and dates | Trip members; owner edits |
| `wwh_members` | Owner/member membership | Trip members read; checked RPCs write |
| `wwh_media` | Original-file metadata, capture date and location | Members read; uploader edits/deletes |
| `wwh_posts` | Caption or text-only story | Members read; author edits/deletes |
| `wwh_post_media` | Ordered media attachments | Members read; created atomically with a post |
| `wwh_likes` | One like per account per post | Members read; each person controls their own |
| `wwh_comments` | Replies | Members read; author edits/deletes |
| `wwh_private.wwh_invites` | Hashed invitation tokens | Not exposed to the public Data API |
| `wwh-media` bucket | Original photo/video bytes | Members read; uploaders delete their own files |

The identity, trip and storage-path columns cannot be changed through ordinary client updates. Members cannot promote themselves or join by writing directly into the membership table. Only the owner can create/revoke invitations or remove members. Removal keeps existing group history and revokes all outstanding invitation links for that trip.

### RPCs used by the app

| RPC | Parameters | Result |
| --- | --- | --- |
| `wwh_create_trip` | `p_name`, `p_description`, `p_start_date`, `p_end_date` | Trip UUID |
| `wwh_create_invite` | `p_trip_id` | 64-character random invitation token |
| `wwh_join_trip` | `p_token` | Trip UUID; repeated joins are idempotent |
| `wwh_revoke_invites` | `p_trip_id` | Void |
| `wwh_remove_member` | `p_trip_id`, `p_user_id` | Void |
| `wwh_publish_post` | `p_trip_id`, `p_body`, `p_location`, `p_taken_at`, `p_media_ids` | Post UUID |

`wwh_publish_post` creates the post and its attachments in a single transaction. It accepts at most 20 media IDs, all from that trip and uploaded by the current author. A text-only post needs nonblank text. Bulk gallery uploads do not create posts.

### Original files and downloads

Object names follow `tripId/userId/randomUUID.extension`. Upload the original first, then insert its `wwh_media` metadata. Remove the uploaded object if the metadata insert fails. Use unique file paths with `upsert: false`; originals cannot be overwritten.

The bucket allows JPEG, PNG, WebP, GIF, AVIF, HEIC/HEIF, MP4, QuickTime, WebM and M4V, with a maximum of 50 MiB per file. Browser preview support varies, particularly for HEIC/HEIF and video codecs; retaining the original does not guarantee that every browser can display it. SVG and HTML uploads are not allowed.

Files use short-lived signed URLs. A signed URL is a temporary bearer link: anyone who receives it may use it until it expires. Removing a member prevents new authorized requests, but cannot retract downloaded copies or instantly invalidate every already-issued URL. Use a short URL expiry and mint a fresh URL for downloads.

The SQL policies have been designed from [Supabase RLS guidance](https://supabase.com/docs/guides/database/postgres/row-level-security), [Storage access-control guidance](https://supabase.com/docs/guides/storage/security/access-control), and [PostgreSQL policy rules](https://www.postgresql.org/docs/current/sql-createpolicy.html).
