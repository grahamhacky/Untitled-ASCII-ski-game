# SENJE Freestyle (3D)

A rebuild of the ski game in WebGL (Three.js): physically based snow, sky and
lighting, a jointed rider with inverse kinematics, a ragdoll on crashes, and
freestyle physics for carving, spins, flips, grabs and rails. High and Ultra
quality add ambient occlusion (GTAO) for contact shading.

## Play

Open `dist/index.html` in a recent desktop browser (Chrome, Edge or Firefox).
It is a single self-contained file and runs straight from disk.

## Courses

| Course | Style | Medals (bronze / silver / gold) |
| --- | --- | --- |
| Sunrise Park | Boxes, rails and medium kickers | 25k / 60k / 110k |
| Pro Line | Bigger jump line and harder rails | 30k / 75k / 140k |
| Pillow Basin | Backcountry: pillows, cliffs and trees | 20k / 50k / 95k |
| Jib Garden | Four lanes of rails, tubes, handrails, kinks and spines at dusk | 20k / 50k / 90k |
| Glacier Slopestyle | Contest line: rail section, gap jumps, step-down, spine, big table | 30k / 70k / 130k |
| Big Air | Steep in-run, XL kickers and two mega kickers | 30k / 70k / 130k |

The course select shows a map of every feature, the course length, vertical
drop and counts, your best score and the medal targets. Browsing is instant;
the mountain rebuilds in the background, and pressing Drop In while it builds
starts the run as soon as it is ready. During a run the HUD tracks your next
medal, and a progress bar marks every jump and rail ahead.

## Controls

| Action | Keyboard | Gamepad |
| --- | --- | --- |
| Steer / spin | A / D | Left stick |
| Flip (back / front) | S / W in the air | Left stick up / down |
| Tuck / brake | W / S on the snow | Left stick |
| Pop (hold, release to jump) | Space | A (Cross on PlayStation) |
| Grabs | J or Shift, K, L, I, U | X, Y, B, LB/LT, RB/RT |
| Look around | | Right stick |
| Change camera | C | Right stick click (R3) |
| Pause | Esc or P | Start / Menu |
| Restart run | R | Back / View |
| Fullscreen | F | |
| Course select: browse / ride | Up, Down / Enter | D-pad or stick / A |
| Course select: settings / controls | Esc / R | Start / Back |

Xbox, PlayStation and Switch Pro controllers are supported. On-screen prompts
switch to the controller's own button labels as soon as you use it, and it
rumbles on pops, landings, rail grinds and crashes (Settings > Controller rumble).

Land with your skis pointing along your direction of travel (forward or
switch) and your body upright. Chain tricks within 1.7 s to build a combo.

## Build

```
npm install
npm run build   # writes dist/index.html
npm test        # headless physics checks: every jump, every rail, full runs
```

The original Go version in the repository root is unchanged.
