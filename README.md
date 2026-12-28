# PlanRise

Turns a floor plan image into a 3D home you can walk through. No paid services and no packages to install. It runs with either Python or Node.

## Video capture and reconstruction

Sign in and choose **Scan a home in 360°**, or drop a video onto the usual upload area. Uploading MP4, MOV or WebM begins local analysis and opens an editable result with 2D Floor plan, 3D View and Walkthrough buttons. A stitched 2:1 equirectangular clip is recognized by aspect ratio. Ordinary phone footage is examined for recurring views consistent with complete clockwise turns. The video format can be overridden under Capture / retake. Codec support depends on the browser.

For a reliable result capture each room separately. Stand near the centre, use a rear 1× camera, face a flat wall and hold the same camera height. Turn slowly at level, 40° up and 40° down, with a short pause to change tilt. Finish with straight up and straight down views. Record overlapping angles, not fast motion. Use manual capture if the turn detector cannot align the footage. In unaligned footage the sample frames do not prove a direction, and the editor starts with a clearly labelled default-size draft until measurements are supplied.

The room width and depth are estimated from the four downward floor edges with an assumed camera height of 1.45 m. Refine camera height and vertical field of view, adjust the floor edge guides, and verify real measurements. The program projects the rectified wall views and proposes likely large rectangular openings. Confirm or correct them, especially where furniture or shadows hide a wall. Estimates are unsuitable for construction without independent measurement. Each room is rectangular; capture irregular rooms as sections linked by an open passage. Add new rooms and floors in the review, set connection wall and offset, and use the studio editor for stairs.

**Architect assistant:** enter a prompt such as “Living room 5 x 4 m, ceiling 2.7 m, add a window on the front wall, add a door on the back wall towards the left, use oak flooring”. Built-in commands work offline. If a Gemini key is configured, text requests the local parser cannot handle can be passed to the existing authenticated AI service. The optional Review photos with AI button sends four labelled stills to that service when the administrator has enabled AI image review. The AI suggests room type, finishes and openings. The app validates the changes and does not accept inferred absolute dimensions from AI. The studio Assistant also supports furniture and room edits after opening the draft. Select Refine scan to return to the captured draft in the same tab. Photos and video remain in browser memory; the saved project contains derived geometry and summary metadata only.

For regression tests run `npm test`. The generated walk starts inside the recorded room. If 3D hardware acceleration is unavailable, the 2D draft remains accessible. This workflow is guided visual reconstruction, with approximate geometry and standard 3D assets; it is not a photorealistic scan or an automatic reconstruction of rooms unseen in arbitrary video.

## Run it

With Python 3.9 or newer, one script starts everything and opens the browser:

```
py run.py
```

If port 5173 is busy it uses the next free one. Add `--port 8000` to choose a port, or `--no-browser`. On Mac or Linux use `python3 run.py`.

Or with Node 20 or newer: `npm start`, then open http://localhost:5173.

## Sign in

The first start opens a page where you create the administrator account. That page only opens from the link printed in the window where the app was started; everyone else sees sign in and sign up. Or set `ADMIN_EMAIL` in `.env`: whoever signs up with that address, and types in the emailed code, becomes the administrator.

The administrator opens **Manage users** from the round button at the top right to create users, reset passwords and disable accounts. A new user gets a temporary password, shown once, and chooses their own at the first sign-in. A sign-in lasts 12 hours, or until the app is restarted.

## The landing page

After signing in, a landing page says what the app does, which plans work and which do not, and how AI helps. In its center you **upload a floor plan** or **create a home** by describing it. With a Gemini key this uses AI; without one, simple descriptions such as "3 bedrooms, two floors, with parking" are understood on this device. You can also continue your last home, try a sample, draw from scratch or open a saved project.

The studio with the 2D plan, 3D view and walkthrough opens next. The logo at the top left goes back to the landing page.

If a picture holds several floor plans, a large window shows them side by side. Scroll or use the plus and minus buttons to zoom, drag to move, and click them from the ground floor up.

## Sign-up by email

**Create an account** on the sign-in page lets anyone make a member account. They enter an email address and a password, get a 6-digit code by email, and the account is made only when that code is typed in. A code works for 10 minutes and 5 tries. New accounts appear in **Manage users**, where an administrator can disable them.

The codes need a mail account to send from. A free Brevo account sends 300 emails a day, and also works on Render's free plan:

1. In Brevo, add your address under **Settings > Senders, Domains, IPs > Senders** and verify it.
2. Make a key under **Settings > SMTP & API > API Keys & MCP**.
3. Put both in `.env` as `BREVO_EMAIL` and `BREVO_API_KEY`, and try it: `py run.py --test-email you@example.com`

Or use Gmail directly, where the host allows mail ports:

1. Turn on 2-Step Verification for that Google account.
2. Open https://myaccount.google.com/apppasswords, make an app password named PlanRise, and copy the 16 letters.
3. Put these lines in `.env` and start the app again:

```
MAIL_USER=your.address@gmail.com
MAIL_PASSWORD=the 16 letters
```

The start message then says "Sign-up emails are on". Until then the page tells visitors that sign-up is not ready. To close sign-up, empty `BREVO_API_KEY` or `MAIL_PASSWORD`. `MAIL_HOST`, `MAIL_PORT` and `MAIL_FROM` are for other mail services. At most 60 codes are sent per hour.

## Accounts file

Accounts are kept in `data/users.json`, with passwords stored only as salted scrypt hashes. Keep that folder private and backed up; it is left out of Git. Set `DATA_DIR` to keep it somewhere else. If the only administrator forgets their password, stop the app, delete `data/users.json` and start again: every account has to be created anew.

Tests: `npm test` and `py -m unittest discover test`.

## Warnings after an upload

After an upload, a message in the 3D view says what needs your eye: doubled walls, stairs that lead nowhere, floors in the wrong order, missing doors, or a picture that is too small to read. **Check in 2D** opens the floor in question. **Home** at the top goes back to the start page at any time; your work is saved.

## The AI helper (optional)

The app works without AI. With a free Google Gemini key it can also fill in what it missed and understand freely written requests.

1. Create a key at https://aistudio.google.com/apikey without turning billing on.
2. Copy `.env.example` to `.env` and paste the key after `GEMINI_API_KEY=`. Never put the key in any other file.
3. Start the app again.

**Score.** Every plan gets a score with a list of what is missing: 85% or more is green, 50% or more is yellow, less is red. The score measures how complete the plan is. It cannot know whether a wall stands exactly where the picture shows it, so still compare the two.

**Automatic fixing.** A yellow or red plan is sent to Gemini with its picture and that list. The app checks each suggested change against its own rules, refuses those that do not fit, and drops all of them if the score would fall. Changes are outlined in the plan, with **Keep** and **Undo all**.

**Order of work.** The AI looks at every uploaded plan, walls first, then stairs, then doors and names. It gets the drawing and a picture of what was found, with the stairs numbered in climbing order. Every change is checked before it is used: stairs that already lead to the next floor are not turned around, and what the AI finds unclear is shown as a warning.

**Memory.** When someone moves or adds furniture on top of a drawn symbol, or keeps an AI fix, a small picture of that symbol is remembered with its meaning. The same symbol is then recognised in later plans, also turned, even without AI, and is sent to Gemini as an example. Gemini itself is not trained. The memory is in `data/memory.json` and is shared by all users.

**Assistant.** Ask for changes ("make the kitchen bigger", "add a bathroom beside bedroom 2") or a new home ("create a 3-bedroom house, 30 x 40 feet, two floors, with parking"). Every answer lists its changes and can be undone. Without a key, or when the free limit is reached, simple requests like these still work.

**Privacy.** Google may use free-tier content to improve its products. Turn off the AI box in the Import window for a confidential plan. An administrator can stop all pictures from being sent, stop learning, and view or delete what was remembered, under **AI and memory** in the account menu.

**Limits.** Each visitor address may make 20 readings, 30 fixes and 60 chat requests an hour; behind a hosting proxy all visitors may share one address. Google's own free limit also applies.

## Fix a plan

Click a door, window or wall to select it. Drag it to move it (doors and windows can go onto another wall), drag the round handles to resize it, or use **Remove**. The **Remove** tool in the toolbar removes whatever you click. Undo reverses any step.

Everything else works the same way: rooms, stairs, outside steps, gardens and furniture can all be clicked and changed.

**Rooms and objects lists.** The side panel lists every room and every object of the floor. Click one and it is marked on the plan, in 3D, or on the small map while walking.

**Objects.** In 2D and in 3D, click an object to change it to another one, resize, colour, turn, copy or remove it. Once it is selected, drag it to move it. **Add an object** places new ones in either view. In 3D, click a wall's top to select the wall. Delete removes the selected item.

**Stairs.** Stairs can be straight, L-shaped or U-shaped, and all flights change together: shape, number of steps, width, turn, flip, and which end they start from. The steps you enter are kept, but never fewer than the height of the floor needs (22 cm a step at most).

- **Garden and outdoors** adds a lawn, patio, deck, driveway, path or pool, with a fence or bushes, and places trees and benches.
- **Stairs and steps** adds stairs to the next floor, or steps outside a door. Drag from the bottom to the top.
- **Split room** parts one open space into two rooms without a wall, so each has its own name and floor.
- **Open to below** is a room type for the part of an upper floor that looks down on the room beneath.
- **Furniture** adds a piece. Pieces can be moved, turned, resized and removed.
- **Materials** sets the floor and wall colour for the whole home or for one room. Click a room in 2D or 3D, then choose.

The free Gemini models are sometimes too busy to answer. The app then asks two other free models, waits 90 seconds at most, and says plainly if none of them could help. The settings are in `.env.example`.

## Cost estimate

**Estimate the cost** multiplies the built area of every floor, walls included, by a rate you enter. Balconies and porches can count for less. The starting rate is only an example. The calculation runs on your device and costs nothing.

## Several floors

In the walkthrough, click the stairs or press **Go upstairs** to change floors.

Press **+** beside the plan to add a floor: from its own picture, from a part of the current picture, as a copy of the outside walls, or drawn from scratch. When one picture holds several floor plans, the app finds them and shows them. Click them in order: the first click is the ground floor, the second the first floor. Click a plan again to clear it.

Floors are lined up by their stairs and outside walls. If one is off, use **Line up** and drag. Walking and the guided walkthrough go up the stairs when the upper floor has free space where the stairs arrive. A simple roof can be switched on under Display.

## Walk inside

Click the floor to walk there, use the buttons on the screen, or W A S D and the arrow keys. The small map shows where you are; click a room on it to go there.

## Saving

The open project is saved in this browser on this device, separately for each user, and opens again next time. The one before it can be brought back from the Import window. It is not encrypted, so on a shared computer other people using the same browser profile could get at it. Use **Export** for a project file to keep or to move to another device.

## Put it online

- **With sign-in:** run `server.js` on a Node host, or `run.py` on a Python host with `HOST=0.0.0.0`. Use HTTPS, and give it a disk that keeps files between restarts, with `DATA_DIR` pointing there. Otherwise the accounts are lost each time the host restarts. Read the setup code in the host's log. Set `GEMINI_API_KEY` there if you want AI reading.
- **On Render's free plan:** its disk is wiped whenever the app sleeps or restarts, and it blocks mail ports. Use a web service with build command `npm install`, start command `node server.js`, and these environment variables:

  | Name | Value |
  |---|---|
  | `ADMIN_EMAIL` | the address that becomes administrator |
  | `GOOGLE_SCRIPT_URL` | the web address of `google-script.gs`, see below |
  | `GEMINI_API_KEY` | optional, for AI |

  People sign in again after the app has slept. An account made in the moment an update is going live can be lost. Only `server.js` keeps accounts online.

  **The Google script** sends the codes from your Gmail (100 a day) and keeps the accounts. At https://script.google.com make a new project, paste in `google-script.gs`, run `test` once and allow it, then choose Deploy > New deployment > Web app, execute as Me, access for Anyone. Its address ends in `/exec` and works like a password, so never share it. What the AI learned is not kept this way. Instead of the script, `BREVO_EMAIL` with `BREVO_API_KEY` can send the codes, and `UPSTASH_REDIS_REST_URL` with `UPSTASH_REDIS_REST_TOKEN` can keep everything.
- **Without sign-in:** the `public` folder also works on any free static host. Anyone with the link can then use the app, and there is no AI reading.

## What it can and cannot read

The app shows this guide under "Which plans work?" (text in `public/js/guide.js`), and gives each plan a score after reading it.

- Best: clear, straight-on plans with solid dark walls. One picture may hold several floors.
- Needs fixing by hand: thin glass walls, sheets with borders (use Crop).
- Classic white-on-blue blueprints are read too.
- Will not read: faint lines, freehand drawings, plans turned 5 degrees or more.
- Not supported: long diagonal walls and curved walls found automatically (diagonal ones can be drawn), PDF files.
- Rooms with no printed name are named by a guess from size, doors and windows. Check them in the Rooms list.
- Walls drawn as two thin lines are read as one wall. Short walls at an angle are read where they hold a door.
- Straight and U-shaped stairs are built in 3D. When only one floor shows the whole staircase, the floor below gets it from there. Curved stairs are not read; add straight ones instead.
- The real size is worked out when the printed measurements agree with each other. Otherwise sizes are estimates until a real measurement is entered. This is a visual aid, not a construction drawing.

## Files

- `public/js/detect.js` finds walls in the image; `text.js` reads the printed names and sizes; `model.js` holds the plan, rooms and scale
- `public/js/closeoff.js` parts rooms from balconies and parking where the plan draws no line; `cost.js` estimates the cost
- `public/js/sheets.js` finds several plans in one picture; `building.js` stacks floors, lines them up and works out where people can walk; `store.js` saves and checks projects
- `public/js/stairs.js` places, turns and reshapes whole stairs
- `public/js/editor.js` is the 2D editor; `furnish.js` places furniture
- `public/js/landing.js` is the landing page; `pickfloors.js` is the window for choosing floors
- `public/js/app.js` runs the studio; `account.js` and `login.js` handle accounts
- `public/js/scene.js` and `furniture3d.js` build the 3D view, tour and exports
- `public/js/score.js` scores a plan; `agent.js` makes and checks changes; `assist.js` talks to the AI; `home.js` lays out new homes and reads simple requests; `symbols.js` compares drawn symbols
- `run.py` (Python) and `server.js` (Node) do the same job: serve the app and call Gemini
- `accounts.js` and `accounts.py` hold the sign-in and sign-up rules for each, and share one file format; `mail.js` sends the codes for `server.js`; `cloud.js` keeps the data in an online store for hosts without a lasting disk
- `memory.js` and `memory.py` keep what was learned and the AI switches
- `ai-request.json` holds the AI prompts both of them use
- `public/vendor` is three.js 0.188 (MIT licence)
- `public/vendor/ocr` is the text reader: Tesseract.js 7 and its engine (Apache 2.0 licence) with English data. It adds about 15 MB, and each visitor downloads only the parts needed, the first time a plan is read

### Reliable video processing (Node hosting)
When `ffmpeg` and `ffprobe` are installed, signed-in users can choose **Process video on server** after selecting a room clip. The server decodes fixed timestamps, detects three guided turns, and returns distinct review stills; the same editor generates the 2D plan, 3D model and walkthrough. For privacy this is an explicit upload choice; **Analyze on this device** remains available. The server accepts MP4, MOV and WebM (up to 64 MiB, 3 minutes and 4K per room), streams uploads to a private temporary directory, processes one request at a time, removes uploaded video and derived files after the request, and never sends the original footage to Gemini. Images from the scan are sent to Gemini only if the user requests AI photo review and admin settings allow it. Measurements and directions remain estimates; full frame coverage does not guarantee accurate geometry.
Render's native runtime provides FFmpeg; other Node hosts should install FFmpeg and FFprobe (or configure `FFMPEG_PATH`/`FFPROBE_PATH`). The Python host uses on-device processing. To verify a live deployment, set `PLANRISE_SMOKE=1` before deploying; the server logs a decoder capability check and tests a synthetic image with the configured Gemini key. Disable it after verification to avoid repeated AI calls on restarts.
