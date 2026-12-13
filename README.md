# QTM Detailing

Premium dark marketing site for **QTM Detailing** — automotive detailing in Malta.

## Stack

- Next.js 16 (App Router, Turbopack)
- Tailwind CSS 4
- shadcn/ui
- Motion (scroll animations)
- Supabase (CMS, leads, bookings)

## Getting Started

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment**

   Copy `.env.example` to `.env.local` and add your Supabase credentials:

   ```bash
   cp .env.example .env.local
   ```

3. **Run the dev server**

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

## Pages

| Route      | Description                          |
| ---------- | ------------------------------------ |
| `/`        | Homepage with hero, services, pricing |
| `/services`| Full service catalog and FAQ         |
| `/gallery` | Before/after portfolio with lightbox |
| `/about`   | Story and process                    |
| `/contact` | Contact details and WhatsApp link    |

## Brand Colors

- Purple: `#4a1e71`
- Cyan/Blue: `#027991`
- Dark base: `#07070b`

## Content

Placeholder content lives in `src/content/`. Edit these files to swap in real services, prices, testimonials, and contact details.

## Build

```bash
npm run build
npm start
```

## Image Editor

Open /admin/image-editor as an admin. Connect Google Drive in Settings. Name a job in the prompt or choose Use a Drive folder, navigate to the job and tap Use this folder. A selected folder takes priority. Describe the shots and tap Create AI post. AI selection samples up to 60 eligible previews from the first 200 media files across the folder and two nested levels. Images must be readable by Sharp and at most 50 MB. For larger jobs choose a narrower folder or pick manually.

Optional clip stills include MP4, MOV and WebM files up to 50 MB. AI ranks their Drive thumbnails alongside photos. Preview extracts a representative JPEG from the first 12 frames, which can differ from the thumbnail. Check the final image before posting.

AI actions send small Drive previews, filenames, subfolder names, prompts and job notes to OpenAI using OPENAI_API_KEY and the existing OPENAI_VIDEO_MODEL. Prompt-based folder lookup also sends folder paths and modified dates under the configured media root. Only use approved customer material. These requests incur usage separately from video cost tracking. Check the cover, after labels, claims, plates and faces before publishing. The optional edits are modest tonal adjustments chosen by vision analysis. Drive originals are never overwritten. Preview downloads and device sharing work without Meta credentials.

### Direct publishing

Configure either destination in server environment variables and restart the app. Keep tokens out of client code and rotate them before expiry. All admins can publish to the configured accounts.

- For a [Facebook Page](https://developers.facebook.com/docs/graph-api/reference/page/photos/), set META_PAGE_ID and META_PAGE_ACCESS_TOKEN with Page publishing access (pages_manage_posts and pages_read_engagement).
- For a linked [Instagram professional account](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/content-publishing/), use Facebook Login. Set META_INSTAGRAM_ID to the numeric Instagram account ID and META_INSTAGRAM_ACCESS_TOKEN to a Facebook user access token with instagram_basic, instagram_content_publish and pages_read_engagement for the linked Page.
- Apply the existing video_editor_storage migration. A confirmed publish stages preview JPEGs in the private video-editor bucket under the admin's social/ prefix. Meta fetches them through 15-minute signed links. The browser requests cleanup after posting. Interrupted sessions may leave private copies, so periodically remove stale social/ files. Check the destination before retrying an interrupted post.
