# SpaceWalk

Turns a floor plan image into a 3D home you can walk through. No paid services and no packages to install. It runs with either Python or Node.

## Build from video

Choose **Build from video**, or drop a video onto the upload area (MP4, MOV or WebM, up to 10 minutes). Walk through the whole home and say each room and its size: “On the left is the kitchen, 10 by 12 feet.” Say left, right or straight right after you walk into a room, as you see it then.

1. The app writes down what was said and takes about one picture a second. The sound and small pictures go to Gemini (tasks `listen` and `look` in `ai-request.json`); the video itself stays in the browser.
2. At the same time `public/js/turning.js` measures on the device, without AI, how far the camera turned: it follows small details from picture to picture (`turnreader.js` reads the video in several parts, `turnworker.js` runs beside the screen). It finds the width of the lens in the video itself, sees when the person walks through a door, forwards or backwards, and takes out measuring errors when the same view comes back later (`loops.js`). `walk.js` follows the walk from room to room and turns a spoken “left” into the direction on the plan (front door at the bottom).
3. `public/js/complete.js` and `decide.js` finish the plan without any question. For every side that the words do not prove, all layouts are weighed: the turns between two doors, what the AI saw, and how well the rooms fit together. What was said stays as it is. “10 by 16” does not say which way the 16 runs, so the long side is chosen by the fit. A size that nobody gave gets a usual size and is marked.
4. The whole plan is shown at once. The rooms with the weakest evidence are named, and every side, size and long side (**Turn**) can be changed. **Make the 2D plan** opens it in the studio with 3D, walkthrough and typed corrections.

The same video gives the same plan. The finished rooms, with your changes, are kept in the browser for the last 12 videos (`remember.js`), so the same file opens again in seconds without the AI; **Read it again** starts from the beginning. A new reading always sends the same `seed`, so the same model gives the same answer. If only the smallest models are free that day, the pictures are read three times and the plan on which the answers agree most is used (`bestplan.js`). When the way of reading gets better, raise `VERSION` in `remember.js`.

The directions are measured, not known: bathrooms and rooms behind blank white walls can end up on the wrong side. Walk slowly, avoid fast swings, and say the size of each room.

Without AI, or when it is busy, the rooms can be added by hand; no room is made up. The code: `public/js/survey.js` (the room list), `public/js/surveyplan.js` (the drawing), `public/js/filmpanel.js` (the screen). Tests: `test/survey.test.js`, `test/decide.test.js`.

## Earlier room scans

Projects that were made with the earlier room scan still open in its editor. New videos use the steps above.

Sign in and choose **Build from video** (Start with video), or drop a video onto the usual upload area. Uploading MP4, MOV or WebM begins local analysis and opens an editable result with 2D Floor plan, 3D View and Walkthrough buttons. A stitched 2:1 equirectangular clip is recognized by aspect ratio. Ordinary phone footage is examined for recurring views consistent with complete clockwise turns. The video format can be overridden under Capture / retake. Codec support depends on the browser.

For a reliable result capture each room separately. Stand near the centre, use a rear 1× camera, face a flat wall and hold the same camera height. Turn slowly at level, 40° up and 40° down, with a short pause to change tilt. Finish with straight up and straight down views. Record overlapping angles, not fast motion. Use manual capture if the turn detector cannot align the footage. In unaligned footage the sample frames do not prove a direction, and the editor starts with a clearly labelled default-size draft until measurements are supplied.

The room width and depth are estimated from the four downward floor edges with an assumed camera height of 1.45 m. Refine camera height and vertical field of view, adjust the floor edge guides, and verify real measurements. The program projects the rectified wall views and proposes likely large rectangular openings. Confirm or correct them, especially where furniture or shadows hide a wall. Estimates are unsuitable for construction without independent measurement. Each room is rectangular; capture irregular rooms as sections linked by an open passage. Add new rooms and floors in the review, set connection wall and offset, and use the studio editor for stairs.

**Architect assistant:** enter a prompt such as “Living room 5 x 4 m, ceiling 2.7 m, add a window on the front wall, add a door on the back wall towards the left, use oak flooring”. Built-in commands work offline. If a Gemini key is configured, text requests the local parser cannot handle can be passed to the existing authenticated AI service. The optional Review photos with AI button sends four labelled stills to that service when the administrator has enabled AI image review. The AI suggests room type, finishes and openings. The app validates the changes and does not accept inferred absolute dimensions from AI. The studio Assistant also supports furniture and room edits after opening the draft. Select Refine scan to return to the captured draft in the same tab. Photos and video remain in browser memory; the saved project contains derived geometry and summary metadata only.

For regression tests run `npm test`. The generated walk starts inside the recorded room. If 3D hardware acceleration is unavailable, the 2D draft remains accessible. This workflow is guided visual reconstruction, with approximate geometry and standard 3D assets; it is not a photorealistic scan or an automatic reconstruction of rooms unseen in arbitrary video.

### Video engine (optional)

Add `VIDEO_ENGINE=on` to `.env` and restart the app. It is off by default, and nothing changes while it is off. Then:

- The clip is read faster and the sharpest frame is chosen for each direction. Floor and ceiling lines together give the size, and doors and windows are checked a second time. All of this happens on the device.
- Each draft gets a score. Below `VIDEO_CONFIDENCE_THRESHOLD` (0.80) one small picture of the walls goes to Gemini, if there is a key, the administrator allows AI, and the box “Let AI find the rooms” is ticked. The answer is a suggestion with Apply and Dismiss. It can never change the size of a room that you measured or said.
- **The whole home in one video:** walk through every room, 3 minutes at most, and say each room and its size (“Master bedroom, 10 by 16 feet, on the left of the living room”). One sheet of 20 or 30 small pictures and the sound go to Gemini in two questions: which rooms there are, and how they are connected. The video itself is never sent. A size that was said is used exactly, first number left to right on the plan. You enter from the bottom of the plan, so “left” is left. Several floors get a staircase between them. If the AI is busy, the device splits the video into rooms itself and the page offers **Retry AI layout**.
- Answers are remembered in `data/`, and there are limits per minute and per day (see `.env.example`). Without a key, or when a limit is reached, the draft of the device is used.
- When filming in the app, "voice cues" can be switched on. The browser may send the sound to its own speech service. Of an uploaded clip only the sound goes to Gemini, and only with the box “Let AI find the rooms” ticked.

How to film: one room per clip, up to 3 minutes. Stand near the centre, hold the phone at chest height, and turn a full circle clockwise three times: level, tilted up, tilted down. Finish straight up and straight down. Sizes are estimates, so measure one wall.

The code is in `public/js/video-engine/` (browser), `video-engine/` (Node) and `video_engine.py` (Python). Both servers read the questions from `video-engine/request.json` and `video-engine/layout-request.json`, and `test/bank/video-layout.json` checks that they give the same home for the same answer. `test/roomfilm.js` draws made-up rooms to compare the results with the truth.

## Run it

With Python 3.9 or newer, one script starts everything and opens the browser:

```
py run.py
```

If port 5173 is busy it uses the next free one. Add `--port 8000` to choose a port, or `--no-browser`. On Mac or Linux use `python3 run.py`.

Or with Node 20 or newer: `npm start`, then open http://localhost:5173.

## Light and dark theme

The switch with the sun and the moon is on the start page, the studio and the administrator pages. The sign-in page has no switch; it follows the last choice. The choice is kept in the browser; a new visitor starts with dark. Colours have names: `public/spacewalk-ui.css` gives each name its light and dark value, and `style.css` and `capture.css` only use the names. What is drawn by script (the 2D plan, the 3D background, the small map) takes its colours from `public/js/tone.js` and `editor.js`. An uploaded plan is shown inverted in the 2D view when the theme is dark; the windows that ask about a picture show it as it is.

## Sign in

The first start opens a page where you create the administrator account. That page only opens from the link printed in the window where the app was started; everyone else sees sign in and sign up. Or set `ADMIN_EMAIL` in `.env`: whoever signs up with that address, and types in the emailed code, becomes the administrator.

The administrator opens **Manage users** from the round button at the top right to create users, reset passwords and disable accounts. A new user gets a temporary password, shown once, and chooses their own at the first sign-in. A sign-in lasts 12 hours, or until the app is restarted.

## The landing page

After signing in, a landing page says what the app does, which plans work and which do not, and how AI helps. In its center you **upload a floor plan** or **create a home** by describing it. With a Gemini key this uses AI; without one, simple descriptions such as "3 bedrooms, two floors, with parking" are understood on this device. You can also continue your last home, try a sample, draw from scratch or open a saved project.

The studio with the 2D plan, 3D view and walkthrough opens next. The logo at the top left goes back to the landing page.

If a picture holds several floor plans, a large window shows them side by side. Scroll or use the plus and minus buttons to zoom, drag to move, and click them from the ground floor up.

## Plan check

Between reading a picture and building the home, the app checks what it read against the picture itself:

- **Green** is sure. **Blue** was repaired because the picture proves it, such as a faded piece of wall or a break too narrow for a door. Each repair has an Undo button.
- **Orange** is a question: a pale piece of wall, an empty break in the outside wall, a drawn line that may be a wall, or a picture that looks squashed. Nothing is changed until you answer. **Not sure** leaves it as drawn and keeps a warning.
- If no size can be read from the picture, it asks for one real measurement, the whole width or depth.

When everything is clear, the window does not open. The AI may not add a wall where nothing is drawn, or remove one that is drawn. A squashed picture is only noticed when at least three printed room sizes can be read. The code is in `check.js` (rules), `proof.js` (what the picture shows) and `plancheck.js` (the window).

## Build from photos

The third way to begin on the landing page, for homes without a plan. The blueprint is on the left, the photos and a conversation on the right.

1. The home is built one room at a time, starting at the front door. Add the photo of the room, or the photos of all rooms at once. With AI on, Google Gemini looks at them and finds the size, the windows, the doors and which room lies behind a doorway. The app says what it understood and draws the room.
   It asks only what the photo does not show, such as on which side a room lies if no doorway to it can be seen, with the photo beside the question. Best are photos taken from the door of a room, and photos where you can see through a doorway into the next room.
2. Correct what is different, or describe a room without a photo: say what the room is, where you enter it, its size and its windows, in one sentence or one by one: “kitchen on the left of the living room, 12 x 10 feet, one window ahead”. The app asks only for what is missing. If several positions are possible, it shows small pictures to choose from. Every answer is drawn at once.
3. **Finish the ground floor** is always there. The app then asks about empty places, reads the rooms back and asks whether it can finalize the floor. After that the next floor starts where the stairs arrive, with the floor below as an outline.

- If two rooms are on the same side of a room, the app asks how you walk into the second one: by its own door, through a small hallway, or from the other room. The rooms on that side are kept in one straight block.
- The microphone beside the text box writes what you say (Chrome, Edge and Safari). The browser sends the speech to its own speech service. Check the text, then press Send.
- The button at the top makes the chat large, with bigger photos and the live plan small beside it. The same button or Esc makes it small again.
- Several rooms in one message are fine: the app notes them and goes through them one after the other.
- To take a room away, click it and choose **Remove** (2D and 3D). If other rooms lie behind it, the app asks first.
- Type corrections at any time: “no, the bedroom is on the left”, “kitchen is 10 x 12 feet”, “remove the store room”, “add a balcony on the right of the living room”. The arrow at the top takes back the last answer.
- Sizes nobody gave are marked “guess”. A room that has no space is never squeezed in: the app says how much is free and asks what to do.
- **Start with photos** first shows the rules: how to take the photos, their order and how to name the files. They can be switched off there and opened again with **How to take and name the photos**. The text is in `public/js/photorules.js`.
- Name a file `Number Floor Room name Width x length ft`, such as `2 Master bedroom 10x16 ft.jpg` or `5 First floor - Bedroom 3 10x12 ft.jpg`. The app takes the room, the floor and the real size from it. A description of the whole home in your own words helps too: it tells the AI which rooms, small halls and attached bathrooms to look for. If your words and a photo disagree about a side, the app asks which is right.
- Sizes from photos are estimates; type the real ones. A size is always read and shown the way it lies on the plan: left to right, then top to bottom. `10 x 16` stays `10 x 16`, whatever wall the room is on. “Turn the bedroom round” swaps it. What you say always counts more than a photo; if both disagree, the app tells you. Photos are sent only if the box above the conversation is ticked. If the AI cannot look (limit used up, no connection), the app says so, offers to try again, and goes on with your words.
- The free AI limit is about 20 requests a day for each model. Looking at all photos of a home is one request, so add them together.
- The photos and the conversation are saved in this browser, not in exported project files.
- A balcony is open to the sky and gets a railing where it meets open air. Uploaded plans keep the walls they were drawn with.
- Rooms start as rectangles, on one floor. Make an L-shaped room afterwards with the wall tools.

## Sign-up by email

**Create an account** on the sign-in page lets anyone make a member account. They enter an email address and a password, get a 6-digit code by email, and the account is made only when that code is typed in. A code works for 10 minutes and 5 tries. New accounts appear in **Manage users**, where an administrator can disable them.

The codes need a mail account to send from. A free Brevo account sends 300 emails a day, and also works on Render's free plan:

1. In Brevo, add your address under **Settings > Senders, Domains, IPs > Senders** and verify it.
2. Make a key under **Settings > SMTP & API > API Keys & MCP**.
3. Put both in `.env` as `BREVO_EMAIL` and `BREVO_API_KEY`, and try it: `py run.py --test-email you@example.com`

Or use Gmail directly, where the host allows mail ports:

1. Turn on 2-Step Verification for that Google account.
2. Open https://myaccount.google.com/apppasswords, make an app password named SpaceWalk, and copy the 16 letters.
3. Put these lines in `.env` and start the app again:

```
MAIL_USER=your.address@gmail.com
MAIL_PASSWORD=the 16 letters
```

The start message then says "Sign-up emails are on". Until then the page tells visitors that sign-up is not ready. To close sign-up, empty `BREVO_API_KEY` or `MAIL_PASSWORD`. `MAIL_HOST`, `MAIL_PORT` and `MAIL_FROM` are for other mail services. At most 60 codes are sent per hour.

## One account on every device (Supabase)

With a free Supabase project, accounts, sign-ins, learned symbols and homes are kept online. Someone who signs up once can sign in on any device, and their newest home opens there.

1. In Supabase, open **SQL Editor**, paste in the whole of `supabase/setup.sql` and press Run.
2. Copy the **Project URL** (button **Connect**) and the **secret key** (**Settings > API Keys**, it starts with `sb_secret_`).
3. Put them in `.env` as `SUPABASE_URL` and `SUPABASE_SECRET_KEY`. On Render, add the same two under **Environment**.
4. Start the app again. It says "Accounts are kept in Supabase". If something is not right, it says what to do and does not start.

- Accounts and symbols this server had before are moved in at the first start; `data/users.json` is then called `users-moved.json`. Accounts already in Supabase are never changed.
- The secret key opens everything. Only the server uses it (`database.js`, `database.py`); it never goes to the browser.
- Homes are first saved in the browser, then in the account (`public/js/homesync.js`). The ten newest of each user are kept. Photos and the photo conversation stay on the device. If two devices change the same home, both versions are kept.
- Without the two settings everything stays on this computer, as described next.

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

Click a door, window or wall to select it. Drag it to move it (doors and windows can go onto another wall), drag the round handles to resize it, or use **Remove**. When a wall is moved, the walls that touch it stretch along, so the rooms stay closed. A long wall is chosen in pieces, one for each room beside it, so removing or moving a wall changes only that room (and the neighbour it is shared with). Where a wall was removed, a dashed line shows where the room ends. The **Remove** tool in the toolbar removes whatever you click. Undo reverses any step.

Everything else works the same way: rooms, stairs, outside steps, gardens and furniture can all be clicked and changed.

**Sizes.** Every room shows its inside width and depth in feet and inches, for example `12 x 13 ft` or `12'6" x 13'` (left to right, then top to bottom on the plan). The sizes change while you move a wall. `~` or "guess" marks a size that nobody gave yet. A home that you describe in metres is shown in metres.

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

The open project is saved in this browser on this device (and in the account with Supabase), separately for each user, and opens again next time. The one before it can be brought back from the Import window. It is not encrypted, so on a shared computer other people using the same browser profile could get at it. Use **Export** for a project file to keep or to move to another device.

## Put it online

- **With sign-in:** run `server.js` on a Node host, or `run.py` on a Python host with `HOST=0.0.0.0`. Use HTTPS, and give it a disk that keeps files between restarts, with `DATA_DIR` pointing there. Otherwise the accounts are lost each time the host restarts. Read the setup code in the host's log. Set `GEMINI_API_KEY` there if you want AI reading.
- **On Render's free plan:** its disk is wiped whenever the app sleeps or restarts, and it blocks mail ports. Use a web service with build command `npm install`, start command `node server.js`, and these environment variables:

  | Name | Value |
  |---|---|
  | `ADMIN_EMAIL` | the address that becomes administrator |
  | `GOOGLE_SCRIPT_URL` | the web address of `google-script.gs`, see below |
  | `GEMINI_API_KEY` | optional, for AI |
  | `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | keep everything online, instead of the script or Upstash |

  People sign in again after the app has slept. An account made in the moment an update is going live can be lost. Only `server.js` keeps accounts with the script or Upstash; Supabase also works with `run.py`.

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
- `public/js/roomplan.js` places rooms and draws the blueprint; `roomtalk.js` asks the questions and `roomwords.js` reads the answers; `describe.js` reads a description of a whole home; `photopanel.js` shows them beside the blueprint
- `public/js/app.js` runs the studio; `account.js` and `login.js` handle accounts
- `public/js/scene.js` and `furniture3d.js` build the 3D view, tour and exports
- `public/js/score.js` scores a plan; `agent.js` makes and checks changes; `assist.js` talks to the AI; `home.js` lays out new homes and reads simple requests; `symbols.js` compares drawn symbols
- `run.py` (Python) and `server.js` (Node) do the same job: serve the app and call Gemini
- `accounts.js` and `accounts.py` hold the sign-in and sign-up rules for each, and share one file format; `mail.js` sends the codes for `server.js`; `cloud.js` keeps the data in an online store for hosts without a lasting disk
- `memory.js` and `memory.py` keep what was learned and the AI switches
- `ai-request.json` holds the AI prompts both of them use
- `public/vendor` is three.js 0.188 (MIT licence)
- `public/vendor/ocr` is the text reader: Tesseract.js 7 and its engine (Apache 2.0 licence) with English data. It adds about 15 MB, and each visitor downloads only the parts needed, the first time a plan is read

## Step by step, and one rectangle

**Build from photos** is decided in `roomsteps.js` (questions, answers, facts from the AI task `step`) and `photoplan.js` (what the AI task `layout` saw in the photos, worked out into rooms, doors and sides), which puts every room at its exact place with `roomplace.js`. `voice.js` is the microphone, `pieces.js` divides walls by room, `slide.js` moves them and `measure.js` writes sizes. `test/steps.test.js` lets simulated owners describe random homes (`test/bank/owner.js`) and compares the result with the truth. Homes that were started before this conversation came keep the older one in `roomtalk.js`.

A floor with stairs, a floor on top of another one and a home with a said size are drawn as one rectangle (`boxplan.js`). The rectangle is divided by walls from side to side, and many divisions are tried until doors, sides and sizes fit the words best. An upper floor gets exactly the outline of the floor below, with the stairs in the same place. Sizes give way first and are then named in the answer; a room nobody gave a wall goes where there is space. The division is kept in `draft.cut`, so that a correction changes little. A home on one floor whose words do not fit into a rectangle keeps the outline that the words give.

## Homes with several floors

One message may describe several floors ("When I go upstairs…", "First floor: …"). `floorwords.js` divides the text by floor; "first floor" means the ground floor or the one above it, depending on the rest of the text. Each floor has a draft of its own, and the conversation is about one floor at a time: choosing a floor on the plan moves it there. The staircase is a narrow room on the lower floor (`stairway.js`), and the room above it lies in the same place on the upper floor (`storeys.js`). An upper floor without a named hall starts at a landing. If the place of the stairs is not said, the app chooses one and says so. Steps that would be too steep get a longer staircase. "Add a floor above" adds a floor with a landing. Up to four floors; a basement is not drawn. The order is: read the text floor by floor (looking down the stairs or "above the kitchen" moves nobody to another floor), draw the ground floor with the stairs first, choose the ground floor on which the next floor fits best, and then build the upper floor around the stairs and inside the outline below. `test/bank/match.js` measures how close the first drawing is to a real plan; `test/twofloors.test.js` keeps it at 80 or more for homes told in many ways.

## Test bank

`node test/bank/run.js` scores the app on known homes, from 0 to 100: the plan it draws first, and the plan after the owner taps the right picture. Add `all` to list the made-up homes too. To add a real home, copy an entry in `test/bank/homes.json`: `text` is the owner's description, and `truth` is the real plan (each room as type, x, y, width, depth in feet, with the front door in the bottom wall; then the connected rooms and the walls with windows). The tests fail if the score drops.

### Reliable video processing (Node hosting)
When `ffmpeg` and `ffprobe` are installed, signed-in users can choose **Process video on server** after selecting a room clip. The server decodes fixed timestamps, detects three guided turns, and returns distinct review stills; the same editor generates the 2D plan, 3D model and walkthrough. For privacy this is an explicit upload choice; **Analyze on this device** remains available. The server accepts MP4, MOV and WebM (up to 64 MiB, 3 minutes and 4K per room), streams uploads to a private temporary directory, processes one request at a time, removes uploaded video and derived files after the request, and never sends the original footage to Gemini. Images from the scan are sent to Gemini only if the user requests AI photo review and admin settings allow it. Measurements and directions remain estimates; full frame coverage does not guarantee accurate geometry.
Render's native runtime provides FFmpeg; other Node hosts should install FFmpeg and FFprobe (or configure `FFMPEG_PATH`/`FFPROBE_PATH`). The Python host uses on-device processing. To verify a live deployment, set `PLANRISE_SMOKE=1` before deploying; the server logs a decoder capability check and tests a synthetic image with the configured Gemini key. Disable it after verification to avoid repeated AI calls on restarts.
