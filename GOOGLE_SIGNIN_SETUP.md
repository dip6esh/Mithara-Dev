# Sign in with Google — setup & test checklist

Customers and the dashboard login now have a **Continue with Google** button. The code is ready; it
starts working once Google and Supabase are connected (about 15 minutes, once). No database change is needed.

## Part 1 — Google Cloud Console

1. Open https://console.cloud.google.com and sign in with the Google account that should own this
   (use a business account, not a personal one you may lose).
2. Top bar → project picker → **New project** → name it `Mithara` → **Create**, then make sure it is selected.
3. Menu (☰) → **Google Auth Platform** (older name: *APIs & Services → OAuth consent screen*) → **Get started**.
   - **App name:** `Mithara` · **User support email:** your email → Next
   - **Audience:** **External** → Next
   - **Contact email:** your email → Next → tick the agreement → **Create**
4. **Branding** (left menu) — fill in all of these, then **Save**:
   - **App name:** `Mithara` · **User support email** and **Developer contact:** your email
   - **Application home page:** `https://www.mithara.in`
   - **Application privacy policy link:** `https://www.mithara.in/privacy`
   - **Application terms of service link:** `https://www.mithara.in/terms`
   - **Authorized domains** → Add domain: `mithara.in` (Google may ask you to verify the domain in
     Google Search Console — use the link it shows on that page).
   The site has its own Privacy and Terms pages (`/privacy`, `/terms`); they must be live on the
   real domain before you enter these links. Google keeps **Publish app** greyed out until the
   Branding page is complete this way. Use real pages, not placeholders.
5. **Data Access** (left menu): the basic permissions are enough. Make sure these three are listed
   (add them if not): `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`. Save.
6. **Audience** (left menu) → **Publish app** → Confirm.
   Without this step only the "test users" you list can sign in. These basic permissions need no
   Google review, so publishing is instant.
7. **Clients** (left menu) → **Create client**:
   - **Application type:** Web application · **Name:** `Mithara web`
   - **Authorized JavaScript origins** → Add URI: your live site, e.g. `https://mitharadev.vercel.app`
     (add `http://localhost:5173` too if you test on your computer)
   - **Authorized redirect URIs** → Add URI: `https://<your-project-ref>.supabase.co/auth/v1/callback`
     (Supabase shows this exact address for you in Part 2, step 2 — copy it from there to be safe)
   - **Create** → copy the **Client ID** and **Client secret** (keep the secret private).

## Part 2 — Supabase

1. Supabase → your project → **Authentication** → **Sign In / Providers** → **Google**.
2. Switch it **on**, paste the **Client ID** and **Client secret** from Google, **Save**.
   (The *Callback URL* shown here is the one to use in Google, Part 1 step 7.)
3. **Authentication** → **URL Configuration**:
   - **Site URL:** your live site, e.g. `https://mitharadev.vercel.app`
   - **Redirect URLs** → add `https://mitharadev.vercel.app/**` (and `http://localhost:5173/**` for testing,
     plus your own domain later if you add one).
   → **Save**.

Deploy this update to Vercel as usual. The desktop app needs no rebuild.

## Who can use it

- **Customers:** anyone with a Google account. First time only, they are asked for their WhatsApp number
  (Google does not share it, and the shop needs it for orders). If they already have an account with the
  same email, Google signs them into that same account, with their addresses and orders.
- **Dashboard:** anyone can *try*, but only the **Owner** and **active staff** get in. Everyone else
  is signed out with "does not have access". The database enforces this too.
  - Owner: works if the Owner login's email is the same as the Google account's email.
  - Staff: works if the staff member was added on **Admin → Staff** with their real email address.
    Staff who sign in with a short username (e.g. `ravi`) keep using their password.
- **Desktop app:** the Google button is hidden there (Google does not allow sign-in inside it). Staff
  use their username and password in the desktop app as before.

## Test it (5 minutes)

1. Storefront → **Sign in** → **Continue with Google** → pick an account → you are asked for your WhatsApp
   number → you land on your profile (or back at your cart if you came from checkout).
2. Sign out, sign in with Google again → goes straight in, no questions.
3. `/admin/login` → **Continue with Google** with the Owner's Google account → straight to the dashboard.
4. `/admin/login` → Google with an account that is **not** staff → you see "does not have access".
5. Open the desktop app → the Google button is not there.

## If something goes wrong

- **"redirect_uri_mismatch" from Google:** the redirect URI in Google (Part 1, step 7) differs from the
  Callback URL shown in Supabase. Copy it exactly.
- **"Access blocked / app not verified" or only some people can sign in:** the app is still in *Testing*.
  Do Part 1, step 6.
- **"provider is not enabled" on a Supabase page:** Part 2, step 2 is not saved yet.
- **Lands on the sign-in page and nothing happens:** the site address is missing from Supabase *Redirect URLs*
  (Part 2, step 3).
- To switch Google off later, turn the provider off in Supabase; the button then simply fails to sign in. To remove
  the button itself, delete the `GoogleSignInButton` lines on the two login pages.
