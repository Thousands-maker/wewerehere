# WeWereHere

A private social space for shared travel memories. A mobile-first web app with a shared photo repository and a separate social feed.

## Current status

The first version is live at **[thousands-maker.github.io/wewerehere](https://thousands-maker.github.io/wewerehere/)**. GitHub Pages completed deployment successfully, the hosted application files match the source, and the live Supabase sign-in screen loads. The dashboard redirect settings have been saved; the email confirmation return still needs testing with a real account.

**The app is configured with the supplied Supabase project URL and publishable key.** The database setup has been applied. Read-only checks confirmed that all eight public application tables exist and deny signed-out reads. Email sign-up is enabled with email confirmation required. Account sign-in, membership authorization and storage flows still need verification with separate accounts. With both configuration values present the website opens the sign-in screen. Use the “Explore a sample trip” button for a separate browser-local preview. Preview changes are saved only on that device and never become shared group content automatically.

The source bundle contains the website, Supabase database and access policies, a private media bucket configuration, and a verification script. The browser preview has been checked for posting, likes, comments, gallery filtering, gallery-only uploads, original downloads and a narrow phone layout. Live sign-in, invitations, cloud storage and authorization still need testing against your project.

## Features in this version

- Separate **Upload photos** and **New post** flows: bulk gallery uploads do not fill the feed.
- Photo/video posts and text-only stories; likes and comments.
- Gallery search, contributor filtering, media filtering and original-file downloads.
- A chronological diary based on the date selected by the contributor.
- Multiple trips, private invite links, trip membership and organiser controls.
- Email/password accounts and Google sign-in when their Supabase providers are configured.
- Private storage with trip-member access policies and short-lived signed previews.
- Draft captions and selected files saved in IndexedDB on the current device.
- Home Screen manifest and offline application shell.

## Colour palette

The interface draws on [Pantone's Aqua Splash product applications](https://www.pantone.com/articles/color-of-the-year/pantone-color-of-the-year-2027-aqua-splash-product-applications), particularly its aqua, crisp white and sea-blue pairing. The app uses `#85CED1` as a screen approximation of Aqua Splash, with deep sea `#173F46`, pale aqua `#F2F8F8` and white surfaces. Supporting interface tones are design adaptations, not an official Pantone palette. Primary aqua buttons use dark text; links and small active controls use darker teal for readable contrast.

## Setup

### 1. Create the Supabase project

Create a project named `wewerehere` in [Supabase Dashboard](https://supabase.com/dashboard). Choose a suitable region, such as Singapore for a Singapore-based group. Keep the database password private; the website does not use it.

### 2. Run the database setup

Open **SQL Editor → New query**, copy all of [supabase/setup.sql](supabase/setup.sql), and run it. The migration creates the `wwh_*` tables, membership and invitation functions, row-level security policies, and the private `wwh-media` storage bucket. There is no need to create those individually.

The script is transactional and can be rerun without intentionally deleting content. It is intended for a new project; inspect any existing project configuration before adding it. If the editor reports an error, preserve the error text and resolve it before proceeding.

### 3. Configure the website

Copy the project's **Project URL** and **publishable key** from its Connect dialog or API settings. Edit `config.js`:

```js
export const SUPABASE_URL = 'https://your-project-ref.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_your_key';
```

A legacy `anon` public key also works. The publishable key is intended for browser use; the RLS policies enforce access. Never add a database password, `sb_secret_…` key, or `service_role` key to this public repository.

### 4. Enable GitHub Pages

In this repository, open **Settings → Pages**. Under Build and deployment select:

- Source: **Deploy from a branch**
- Branch: **main**
- Folder: **/(root)**

Save. After GitHub reports a successful deployment, the expected URL is:

```text
https://thousands-maker.github.io/wewerehere/
```

The `.nojekyll` file lets GitHub serve the static files directly. There is no build or package installation required for the hosted app. This repository being public makes the application source public; original trip files must remain in the private Supabase bucket.

### 5. Configure sign-in

In Supabase **Authentication → URL Configuration**, set **Site URL** and an allowed redirect URL to the deployed website address, including the trailing slash:

```text
https://thousands-maker.github.io/wewerehere/
```

Enable the Email provider. The app uses email/password registration and sign-in. When confirmation is enabled, users must confirm their email before signing in.

**Email delivery:** Supabase's default SMTP sender is for testing and restricts recipients to project-team addresses. Configure a custom SMTP provider before inviting ordinary travellers to register. Do not assume that a successful project setup means confirmation emails can reach every group member. For a closed initial test, a project administrator can prepare test accounts in the dashboard, using passwords that are not committed or shared in source code.

#### Continue with Google

The website includes a Google sign-in button. Enable the Google provider after creating a web OAuth client; no additional SQL is needed. Until enabled, the button explains that Google sign-in is unavailable and leaves the email form usable.

1. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview), select or create a project, and complete **Get started**. Name the app **WeWereHere**, supply a support/contact email and choose **External** so friends can use their own accounts.
2. In **Data Access**, use only `openid`, `https://www.googleapis.com/auth/userinfo.email`, and `https://www.googleapis.com/auth/userinfo.profile`.
3. Open [Clients → Create client](https://console.cloud.google.com/auth/clients/create), choose **Web application**, and enter:

| Google setting | Value |
| --- | --- |
| Name | `WeWereHere Web` |
| Authorized JavaScript origins | `https://thousands-maker.github.io` |
| Authorized redirect URIs | `https://sxlclstjiyypvfstjwse.supabase.co/auth/v1/callback` |

4. Copy the resulting **Client ID** and **Client Secret** directly into [Supabase's Google provider settings](https://supabase.com/dashboard/project/sxlclstjiyypvfstjwse/auth/providers?provider=Google). Enable Google and save. The secret stays in Supabase; it is not website configuration.
5. Keep the Supabase Site URL and allowed redirect URL set to `https://thousands-maker.github.io/wewerehere/`, then open the website in Safari/Chrome and choose **Continue with Google**.

The app requests only basic sign-in identity. Normal verified Google/Gmail sign-in does not require a separate Supabase confirmation email. Email/password accounts retain their existing confirmation settings. A first Google account initially uses the profile name **Traveller**; it can be changed in **Account & settings**. Pending trip invitations remain available after returning from Google in the same browser.

Google's current testing rules exempt sign-in-only requests for these basic scopes from the test-user list and seven-day authorization limit. The **External** audience can be published through **Audience** when ready; this is separate from optional branding verification. See [Supabase's Google guide](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) and [Google's audience guidance](https://support.google.com/cloud/answer/15549945).

**Verification:** The disabled-provider path, callback error handling and redirect parameters are tested. A real Google login remains unverified until the OAuth client is configured in the project.

### 6. Verify and invite

Run the rollback-only [authorization test](tests/security.sql) in a staging project's SQL Editor after the setup. Then test the real app using two accounts:

1. Create a trip with account A and upload a photo.
2. Verify account B cannot see it before joining.
3. Create an invitation, join with account B, and view the same original.
4. Add posts, likes and comments from both accounts.
5. Verify B cannot delete A's post or original.
6. Remove B; verify new requests lose access and the old invitation no longer works.
7. Sign out and verify private content is not shown.

The test script and detailed backend contract are documented in [supabase/README.md](supabase/README.md). They were prepared and statically reviewed; they have not yet been executed against a live Supabase project.

## Using it on your phone

Open the published site in Safari on iPhone, choose **Share → Add to Home Screen**, enable **Open as Web App** if shown, and add it. Android browsers offer an Install/Add to Home Screen option. This is an installable website, not an App Store release.

Open it once while online to cache the application shell. Drafts stay in the current browser's storage and are separate for each account and trip. Reopening a cloud trip while offline cannot reload its metadata; reconnect to resume a saved draft. Do not treat local draft storage as a backup: clearing browser data can remove it.

## Practical limits

- Uploads run while the app is open. There is no promised iOS background upload, automatic camera-roll backup or automatic offline upload queue.
- Each original is limited to **50 MiB**. Large video resumable uploading is not implemented.
- Originals are stored exactly as supplied by the browser. An iPhone photo picker may supply a converted file; this app does not guarantee preservation of the Photos library's original asset or Live Photo pair.
- HEIC/HEIF files can be retained and downloaded, but this version shows a download placeholder rather than converting them to browser previews. Video playback depends on device codec support.
- Capture date and location are entered by the contributor; EXIF extraction, map views and automatic trip recaps are not implemented.
- Cloud data refreshes when requested and periodically while visible; this is not a realtime subscription.
- Signed preview URLs expire after five minutes. Removing a member prevents fresh authorized access, but does not erase downloaded copies or immediately invalidate links already issued.
- Loading a trip currently fetches its records and signs media URLs for the whole trip. Very large archives need paginated screens, thumbnails and storage/egress planning before expansion.
- Account recovery, account deletion, user reporting/blocking, push notifications, bulk archive export and App Store distribution are not implemented in this initial version.

## Development

The app uses plain HTML, CSS and ES modules. Supabase's JavaScript SDK is loaded only in connected mode from a pinned CDN version. Sample images are fetched from Unsplash and clearly marked as preview content; no traveller photos are stored in the repository.

The Google button uses Google's [official brand icon](https://developers.google.com/static/identity/images/g-logo.png) and a locally served Google Sans Medium Latin font from Google Fonts. Its [SIL Open Font License](assets/google-sans-LICENSE.txt) is included. The Google button follows its own standard colours within the app's Aqua Splash theme.

```sh
npm run check
npm test
```

Serve this folder over HTTP for development; opening `index.html` through `file://` will not support its module and service-worker flows correctly. All asset paths are relative so GitHub project-site hosting under `/wewerehere/` works.

## Official references

- [Supabase browser/API keys](https://supabase.com/docs/guides/getting-started/api-keys)
- [Supabase row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control)
- [Supabase authentication email delivery](https://supabase.com/docs/guides/auth/auth-smtp)
- [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
- [GitHub Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
- [Apple: add a website to the iPhone Home Screen](https://support.apple.com/guide/iphone/iphea86e5236/ios)
