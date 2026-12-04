# SENJE Freestyle (3D)

A rebuild of the ski game in WebGL (Three.js): physically based snow, sky and
lighting, a jointed rider with inverse kinematics, a ragdoll on crashes, and
freestyle physics for carving, spins, flips, grabs, presses and rails. High
and Ultra quality add ambient occlusion (GTAO) for contact shading.

## Freeride

There is no clock and no finish line. Drop in, ride the park however you like,
and at the bottom you take the lift straight back to the top: the screen fades,
your combo is banked and the next run starts with your score still building.
The medals are score goals for the whole session, and your best session score
is saved per course. From the pause menu you can go back to the top at any
time, see a session summary (and keep riding from it), or start a new session.

## Snow

- **Real corduroy.** Groomer ridges near the camera are rendered with a
  parallax-occlusion march, so they have depth: the grooves hide behind the
  ridges as the view drops and the ridges cast their own shadows into the
  grooves in low sun. Further out they fade to a filtered normal so they
  never shimmer. Low quality keeps the flat version.
- **Tracks pressed into the snow.** Skis leave a groove with a flat, glazed
  floor and a low berm on each side, lit as real relief and laid on the snow
  under each edge, so they follow the slope. Hardpack takes a shallow print,
  powder a deep trench, a hockey stop a wide scrape, and a crash leaves the
  trench where your body slid. Earlier skiers' tracks already curve down the
  piste and the powder at the sides.
- **Surface variety.** Scraped icy patches are greyer and glossier, with
  fewer glints and smoother relief; glints sit on the ridge crests and go
  out in the shadowed grooves.
- **Snow effects.** Spray and powder clouds from turns, lumps of packed snow
  that tumble and settle after hockey stops, hard landings and crashes,
  snow kicked off the lip at takeoff, a ring of powder on landing, ice chips
  on rails, gusts lifting loose snow off the surface, and the rider's breath.

## Light and landscape

- **Shadows across the whole course.** The sun's sharp shadow map follows the
  rider. Beyond it, the shadows of every tree, rock and park feature are baked
  once per course into a large shadow map seen from the sun and filtered
  softly, so the forest throws long shadows across the snow as far as you can
  see (medium and up).
- **Atmosphere.** Height fog thickens in the valley below you and thins
  toward the peaks, glows warm toward the sun, and turns the far ranges blue.
  Tone mapping is Khronos PBR Neutral, which keeps snow white instead of
  shifting it toward yellow.
- **Mountains.** Steep faces are bare, layered rock with snow caught on
  broken ledges and streaked down the gullies; the rock detail is
  procedural, so it holds up at any distance.
- **Spruce forest.** Every tree is built from a dark core and whorls of
  branch cards textured with procedurally drawn fronds (shoots and thousands
  of needles), with snow settled on the needles, crossing sprays for depth
  and curtains of hanging branchlets under the lower boughs. Light glows
  through the needles against the sun. The foliage texture has hand-built
  mipmaps that keep its coverage, so trees never thin out with distance.
  Three levels of detail: full trees around the camera, lighter ones along
  the nearby run and the lightest for the far forest.
- **Camera.** Speed blur streams outward from where you are heading once you
  are going fast; a touch of lens fringing toward the corners, bloom, grain
  and vignette.
- **Speed.** As you pick up speed the chase camera drops lower and tucks in
  closer while the lens widens (up to about 78 degrees), it trails a little
  when you accelerate, chatters with the snow under the skis at high speed,
  banks into turns, and streaks of blown snow crystals rush past the lens.
  Turning off motion blur (reduced motion) also turns off the streaks.

## Rider animation

The pose is procedural and reacts to what you do: a crouch while charging the
pop, with the upper body wound against a pre-wound spin; an explosive pop
with the arms swinging up; shoulders leading the spin in the air; the head
tucking in flips, then spotting the landing as the arms reach forward;
legs that soak up the landing on a spring and bounce back; arms windmilling
after a sketchy landing; a fist pump after a clean, big trick; pole plants on
turn transitions; grabs that tweak harder the longer you hold them; and
nose and tail presses that pivot the skis on their tips or tails.

On top of the animation the upper body is physical: the chest, neck, head,
shoulders, elbows and hands each hang off their animated pose on a damped
spring and are thrown by sudden accelerations, so a landing snaps the head
and shoulders down, a pop or a rail slam jolts the arms, and a sketchy
landing throws the whole upper body around before the rider recovers.
Steady loads such as a long carve are filtered out, and grabs hold the
hands where they are.

## Crashes

Wipeouts are a full ragdoll: the body has real weight distribution (a heavy
trunk, light hands, heavy boots), knees that only bend one way, a spine that
folds forward more easily than back, and muscle tone that relaxes over the
first second, so the rider tumbles like a body rather than a rope. The snow
has sliding friction and a little bounce, a hard slam throws a bigger cloud,
and the body collides with rails, boxes, tubes, logs, tree trunks and rocks.
Riding into the side of a rail or a log below its top is a slam: the shins
stop at the bar and the rest of the body pitches over it. Skis release and
tumble on their own; a snowboard stays strapped on. The camera closes in on
the wipeout and the speedometer follows the sliding body.

## Park and rider detail

- **Carved features.** Park kickers, tables, landings and rail ramps are cut
  as solid snow blocks, not smoothed bumps in the terrain. Decks keep groomer
  corduroy; the side walls have their own shovel-cut snow material (drag
  lines, scoops, grain) mapped along the wall, so they never smear. The edges
  are crisp with a slight bevel, and the physics height field uses the same
  square profile. Backcountry pillows and cliffs stay natural and rounded.
- **Rider.** A skinned figure with 13 bones driven by the IK skeleton, built
  from whatever you pick in the Locker. Under the goggles is a sculpted human
  head: a real face with nose, nostrils, lips, chin, cheekbones and brow, a
  neck with a throat and cupped ears, and skin with subsurface sheen, fine
  pores and a cold flush on the nose and cheeks, in seven skin tones. The
  helmet, beanie and goggles are sized to that head. The default kit is a
  navy sweatshirt: a relaxed hip-length hoodie in brushed fleece with a
  ribbed waistband, square dropped shoulders, slim sleeves ending in ribbed
  cuffs, a crew neckline at the base of the neck where the hood's doubled
  edge crosses over at the front, the hood itself lying flat on the upper
  back with its centre seam, a kangaroo pocket, drawcords from metal eyelets
  and an embroidered flame tag; black balloon pants that gather into ribbed
  ankle cuffs with piping, a matte skate lid, goggles (a moulded frame with a
  nose cutout, a toric mirrored lens with a thin-film sheen, face foam,
  hinged outriggers and a printed strap), yellow leather work mitts with knit
  cuffs and cream skis drawn with navy ink line art. Other cuts: a shell, a
  pullover anorak (half zip, kangaroo pocket) or a quilted puffer; pants in
  regular, baggy or super-baggy fits that break over the boots in deep
  stacks; hood up (draped from the crown to the collar) or down; a vented
  helmet or a ribbed beanie; gloves instead
  of mitts; an optional park pack.
- **Cloth.** Each fabric has its own weave in the lighting: brushed cotton
  fleece with a soft nap that catches light at grazing angles, nylon
  ripstop on the pants and shells, quilted baffles on the puffer and pebbled
  grain on the leather mitts. Wrinkles follow the joints: bending a knee
  bunches the back of the leg, bending an elbow folds the crook of the
  sleeve, and crouching folds the front of the thighs and rolls the jacket
  over the belly. Folds sit in their own shadow, and loose cloth swings on a
  spring when you land, pop or change direction.
- **Wind.** The pants and jacket react to the airflow from the rider's
  speed: the leeward side billows and the fabric ripples faster as you go
  quicker, in the air and on the snow.

## Skis or snowboard

Settings > Rider (or the Locker) switches between skis and a snowboard. The
board carves a tighter radius, the rider stands sideways in a regular or
goofy stance with soft boots in duck-angled bindings, spins are named
frontside, backside or cab, and the grab set changes to board grabs (Indy,
Melon, Method, Stalefish, Crail and more). Ski poles can be turned off.

## Locker

Press E on the course select (Y on a controller) to open the Locker: gear,
stance and poles; seven preset looks (Ink, the default, plus Ember, Glacier,
Woods, Mono, Grape Soda and Hi-Vis); skin tone, and an open face or a neck
gaiter pulled up to the goggles; jacket cut (shell, anorak, puffer or
sweatshirt), main and trim colours and hood; pants fit (regular, baggy, super
baggy or balloon) and colour; skate lid, helmet or beanie, colour and goggle
lens (chrome included); leather mitts or gloves and their colour; backpack;
and the ski or board graphic (ink line art or stripe) and its colour. The
rider rebuilds live while the camera circles them, and Shuffle look rolls a
random kit. Saves from earlier versions start on the new Ink look once.

## Tricks

- **Combo grabs.** Hold two grab buttons together for six more grabs per
  discipline (Octograb, Blunt, Seatbelt, Nose, Lui Kang and Critical on skis;
  Stalefish, Roast Beef, Crail, Seatbelt, Japan and Mute on a board). Hold
  any grab past 0.7 s to tweak it.
- **Butters.** Hold a press and steer to spin on the snow around the pressed
  end. Keep the press until it comes round to a half turn or the edge
  catches. Pop out of a butter and the rotation carries into the air.
- **Ollies and nollies.** Pop out of a tail or nose press for a higher pop.
- **Rail presses and pretzels.** Hold a press on a rail or box for nose and
  tail presses; spin off the opposite way to the spin on for a pretzel.

## Play

**Desktop (Windows):** the game is a standalone desktop app. Unzip
`SENJE-Freestyle-win32-x64.zip` and run `SENJE Freestyle.exe`. It runs
entirely from that folder: it carries its own rendering engine, needs no
browser and no internet connection, and blocks all network access. It starts
fullscreen; F11 or Alt+Enter switches to a window. Quit from the title screen
or the pause menu. Saves and settings are kept between sessions.

**Browser:** `dist/index.html` is the same game as a single file and also
runs straight from disk in Chrome, Edge or Firefox.

## Courses

Every course is a terrain park rated like a trail sign, shown in the course
select, on the loading screen and on a board at the drop-in. Each one has its
own line: no two use the same sequence, and the features change size, shape
and type down the run so there is always something new ahead.

| Rating | Course | Line | Medals (bronze / silver / gold) |
| --- | --- | --- | --- |
| Green circle | Sunrise Park | Butter mounds, wide boxes, tubes and small kickers | 20k / 50k / 95k |
| Blue square | Jib Garden | Under the lights: rails, tubes, ledges, up-boxes, a spine and a step-up | 20k / 50k / 90k |
| Blue square | Summit Terraces | Terraces cut into the glacier: every tier has a small, medium and big line | 30k / 75k / 140k |
| Black diamond | Glacier Slopestyle | Contest line: rail garden, gap jump, step-down, spine, a tier and a big table | 30k / 70k / 130k |
| Black diamond | Pro Line | Handrails, a step-up, a gap, kinked rails and big tables to a step-down finish | 30k / 75k / 140k |
| Double black | Pillow Basin | Off the map: pillow stacks, cliff bands, wind lips and fallen logs | 20k / 50k / 95k |
| Double black | Big Air | Steep in-run, a gap, a step-down, an XL spine and two mega kickers | 30k / 70k / 130k |

Jib features: round rails, flat and kinked boxes, up-boxes, down-flat-downs,
fat culvert tubes, concrete ledges with steel coping and fallen logs. Big
jumps on the contest courses are lined with blue safety netting; the start
area has the rating board, a warming hut and a giant (unbranded) inflatable.

## Sky and weather

Settings, Sky and weather:

- **Sky.** Course default, Dawn, Crisp morning, Bluebird, Afternoon, Golden
  hour, Sunset, Overcast or Night session. Clouds are a real cloud deck
  drawn over the scattering sky: billowing, self-shadowed, with warm tops,
  blue-grey bellies and a silver lining against the sun. Night brings stars,
  the moon and floodlight towers down both sides of the run that light the
  snow, features and trees.
- **Weather.** Course default, Clear, Light snow or Heavy snow. Snow thickens
  the cloud and the haze and dims the sun.

The game never lowers your graphics settings on its own: the quality you pick
is the quality you get.

The course select shows a map of every feature, the course length, vertical
drop and counts, your best session score and the medal targets. Browsing is
instant; the mountain rebuilds in the background, and pressing Drop In while
it builds starts riding as soon as it is ready. While riding the HUD shows
the run number, your progress toward the next medal, and a bar that marks
every jump and rail ahead.

## Controls

| Action | Keyboard | Gamepad |
| --- | --- | --- |
| Steer / spin | A / D | Left stick |
| Flip (back / front) | S / W in the air | Left stick up / down |
| Tuck / brake | W / S on the snow | Left stick |
| Pop (hold, release to jump) | Space | A (Cross on PlayStation) |
| Grabs | J or Shift, K, L, I, U | X, Y, B, LB/LT, RB/RT |
| Combo grabs | Two grab keys together | Two grab buttons together |
| Tail press / nose press (snow or rail) | Hold L / hold I | Hold B / hold LB |
| Butter | Press + A / D | Press + left stick |
| Look around | | Right stick |
| Change camera | C | Right stick click (R3) |
| Pause | Esc or P | Start / Menu |
| Back to the top | R | Back / View |
| Fullscreen | F | |
| Course select: browse / ride | Up, Down / Enter | D-pad or stick / A |
| Course select: settings / controls / locker | Esc / R / E | Start / Back / Y |

### Touch (phones and tablets)

The game plays in landscape; held upright it asks to be turned sideways.

| Action | Touch |
| --- | --- |
| Steer, spin, tuck, brake, flip | Floating stick: put your left thumb down anywhere on the left half |
| Pop (hold, release to jump) | Pop, the orange button bottom right |
| Grabs | The five buttons round Pop, each named for its grab |
| Combo grabs | Two neighbouring grab buttons together (roll your thumb) |
| Tail press / nose press | Hold the third / fourth grab button on the snow or a rail |
| Back to the top, camera, pause | The three round buttons at the top |
| Menus | Tap |
| Full screen | Full screen, on the course select |

The on-screen controls appear only while riding. Big hits buzz the phone
where the browser supports vibration. Phones and tablets start on the Medium
graphics preset the first time; Settings can change it.

Xbox, PlayStation and Switch Pro controllers are supported. On-screen prompts
switch to the controller's own button labels as soon as you use it, and it
rumbles on pops, landings, rail grinds and crashes (Settings > Controller rumble).

Land with your skis pointing along your direction of travel (forward or
switch) and your body upright. Chain tricks within 1.7 s to build a combo; a
held press keeps the combo alive, so you can link a landing into a press and
pop out of it into the next feature.

## Build

```
npm install
npm run build   # writes dist/index.html
npm test        # headless physics checks: every jump, every rail, full runs
```

Desktop app (see `../desktop`):

```
cd ../desktop
npm install
npm start          # run the desktop app from source
npm run dist:win   # release/SENJE Freestyle-win32-x64/ and its zip
npm run dist:linux # the same for Linux
```

The Windows build sets the exe icon and version info with go-winres when it
is installed (`go install github.com/tc-hib/go-winres@latest`), so it can be
built from Linux without Wine.

### Browser version

`dist/index.html` is the whole game in one file. It runs from disk with a
double-click, or from any static web host; there is nothing else to upload.
The repository includes a GitHub Pages workflow
(`.github/workflows/pages.yml`) that tests, builds and publishes it on every
push to `main` that touches `web/`. Turn it on once under Settings > Pages >
Build and deployment > Source: GitHub Actions, and the game is served at
`https://<owner>.github.io/<repository>/`. It can also be run by hand from the
Actions tab.

The original Go version in the repository root is unchanged.
