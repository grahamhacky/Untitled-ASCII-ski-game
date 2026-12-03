package main

import (
	"flag"
	"fmt"
	"image"
	"image/png"
	"math"
	"math/rand"
	"os"
	"path/filepath"
	"time"

	"senje/game"
)

const dt = 1.0 / 60.0

type bot struct {
	rng     *rand.Rand
	jumpCd  float32
	brakeCd float32
	spinDir float32
	tricks  bool
	wasAir  bool
	jumped  bool
}

func newBot(seed int64, tricks bool) *bot {
	return &bot{rng: rand.New(rand.NewSource(seed + 7)), spinDir: 1, jumpCd: 5, tricks: tricks}
}

func (b *bot) input(g *game.Game) game.Input {
	in := game.Input{}
	sk := &g.Sk
	// steer back toward the fall line, avoiding the nearest tree on the line
	target := clampf(-sk.Pos.Z*0.030, -0.6, 0.6)
	h := sk.Heading
	if h < target-0.03 {
		in.Right = true
	} else if h > target+0.03 {
		in.Left = true
	}
	if h > 0.9 {
		in.Left = true
		in.Right = false
	} else if h < -0.9 {
		in.Right = true
		in.Left = false
	}
	if !sk.Air {
		if b.avoidTree(g) {
			if sk.Pos.Z > 0 {
				in.Left = true
				in.Right = false
			} else {
				in.Right = true
				in.Left = false
			}
		}
	}
	b.jumpCd -= dt
	b.brakeCd -= dt
	if sk.Vel.Len() > 39 && b.brakeCd < -5 {
		in.Down = true
		b.brakeCd = 1.2
	}
	if !sk.Air && b.tricks {
		if b.jumpCd < 0 {
			for _, jx := range []float32{188, 508, 1138, 3090, 6780} {
				if sk.Pos.X > jx && sk.Pos.X < jx+14 {
					in.Jump = true
					b.jumped = true
					b.jumpCd = 6
				}
			}
		}
	}
	if sk.Air {
		if !b.wasAir {
			b.spinDir = 1
			if b.rng.Float64() < 0.5 {
				b.spinDir = -1
			}
		}
		// steer the rotation to a clean 360: momentum carries, so the bot has
		// to counter-rotate to stop it, exactly like the player
		if b.tricks && b.jumped {
			want := clampf((b.spinDir*360-sk.Spin)*3.5, -420, 420)
			switch {
			case want > 70:
				in.Right = true
				in.Left = false
			case want < -70:
				in.Left = true
				in.Right = false
			default:
				in.Left = false
				in.Right = false
			}
		} else {
			in.Left = false
			in.Right = false
		}
		if b.tricks && math.Abs(float64(sk.Spin)) > 120 && sk.AirT > 0.25 && sk.AirT < 0.6 {
			in.Grab = true
		}
	}
	if b.wasAir && !sk.Air {
		b.jumped = false
	}
	b.wasAir = sk.Air
	return in
}

func (b *bot) avoidTree(g *game.Game) bool {
	sk := &g.Sk
	fwdX := float32(math.Cos(float64(sk.Heading)))
	fwdZ := float32(math.Sin(float64(sk.Heading)))
	for _, packed := range g.W.PropsBucket(sk.Pos.X) {
		if packed>>24 != 0 {
			continue
		}
		p := g.W.TreeAt(packed & 0xffffff)
		dx := p.X - sk.Pos.X
		dz := p.Z - sk.Pos.Z
		along := dx*fwdX + dz*fwdZ
		if along < 2 || along > 22 {
			continue
		}
		lateral := dz*fwdX - dx*fwdZ
		if lateral > -2.2 && lateral < 2.2 {
			return true
		}
	}
	return false
}

func clampf(v, lo, hi float32) float32 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func savePNG(g *game.Game, dir, name string) {
	img := image.NewRGBA(image.Rect(0, 0, game.UIW, game.UIH))
	copy(img.Pix, g.Pix)
	p := filepath.Join(dir, name+".png")
	f, err := os.Create(p)
	if err != nil {
		fmt.Println("png:", err)
		return
	}
	defer f.Close()
	if err := png.Encode(f, img); err != nil {
		fmt.Println("png:", err)
	}
}

func main() {
	out := flag.String("out", "shots3d", "output directory")
	seed := flag.Int64("seed", 4242, "world seed")
	soak := flag.Bool("soak", false, "run a full descent and print telemetry")
	model := flag.Bool("model", false, "render close-up skier model shots")
	trace := flag.Bool("trace", false, "print per-second physics telemetry")
	railMode := flag.Bool("rail", false, "render a rail grind")
	scene := flag.Int("scene", 2, "render scale: 0 1920ss, 1 1600ss, 2 1280, 3 960, 4 640")
	bench := flag.Int("bench", 0, "draw N frames and report the average cost")
	flag.Parse()

	game.SetCrashDebug(*trace)
	g := game.NewGame(*seed)
	g.SetResolution(*scene)
	b := newBot(*seed, true)

	if *railMode {
		runRail(g, *out)
		return
	}
	if *model {
		runModel(g, *out)
		return
	}
	if *soak {
		runSoak(g, newBot(*seed, false))
		return
	}
	if *trace {
		runTrace(g, b)
		return
	}
	if *bench > 0 {
		g.Update(game.Input{Start: true}, dt)
		for i := 0; i < 240; i++ {
			g.Update(b.input(g), dt)
		}
		t0 := time.Now()
		for i := 0; i < *bench; i++ {
			g.Draw()
		}
		ms := float64(time.Since(t0).Microseconds()) / 1000 / float64(*bench)
		fmt.Printf("bench %dx%d: %.2f ms/frame (%d draws)\n", g.Scn.W, g.Scn.H, ms, *bench)
		return
	}
	if err := os.MkdirAll(*out, 0o755); err != nil {
		panic(err)
	}

	bs := game.NewBoot()
	bs.Update(0.45)
	bs.Paint(0.58, "SHAPING 9 KM OF TERRAIN")
	copy(g.Pix, bs.Pix)
	savePNG(g, *out, "000-boot")

	g.Update(game.Input{}, dt)
	g.Draw()
	savePNG(g, *out, "010-title")

	// pointer walkthrough: hover the options row, click it, wheel the sound row
	g.Update(game.Input{MouseX: 220, MouseY: 442}, dt)
	hover := g.Menu.Sel
	g.Update(game.Input{MouseX: 220, MouseY: 442, MouseClick: true}, dt)
	fmt.Printf("mouse: hover row=%d click state=%d\n", hover, g.State)
	g.Draw()
	before := g.Save.Settings.Sound
	g.Update(game.Input{MouseX: 700, MouseY: 285, Wheel: 1}, dt)
	fmt.Printf("mouse: wheel sound %.2f -> %.2f\n", before, g.Save.Settings.Sound)
	g.Draw()
	savePNG(g, *out, "016-options-mouse")
	g.Update(game.Input{Back: true}, dt)

	// front-end walkthrough
	g.Update(game.Input{MenuDown: true}, dt)
	g.Draw()
	savePNG(g, *out, "011-title-options")
	g.Update(game.Input{Confirm: true}, dt)
	for i := 0; i < 20; i++ {
		g.Update(game.Input{}, dt)
	}
	g.Draw()
	savePNG(g, *out, "012-options")
	g.Update(game.Input{MenuDown: true}, dt)
	g.Update(game.Input{MenuRight: true}, dt)
	g.Update(game.Input{MenuRight: true}, dt)
	g.Draw()
	savePNG(g, *out, "013-options-detail")
	g.Update(game.Input{Back: true}, dt)
	g.Update(game.Input{MenuDown: true}, dt)
	g.Update(game.Input{MenuDown: true}, dt)
	g.Update(game.Input{Confirm: true}, dt)
	g.Draw()
	savePNG(g, *out, "014-controls")
	g.Update(game.Input{Back: true}, dt)
	fmt.Printf("ui states: state=%d menu=%d\n", g.State, g.Menu.Sel)

	milestones := []struct {
		dist float32
		name string
	}{
		{90, "020-drop"}, {600, "030-first-track"}, {1500, "040-pines"},
		{2650, "050-spine"}, {3500, "060-airport"}, {4400, "070-whiteout"},
		{5300, "080-glades"}, {6500, "090-avalanche"}, {7400, "100-hot-lips"},
		{8600, "110-summit"},
	}
	mi := 0
	trickShots := 0
	lastTrick := float32(-99)
	g.Update(game.Input{Start: true}, dt)
	steps := 0
	for steps < 60*60*10 {
		in := b.input(g)
		g.Update(in, dt)
		steps++
		if g.State == game.StateFinish {
			break
		}
		if steps == 900 {
			g.Update(game.Input{Pause: true}, dt)
			for i := 0; i < 12; i++ {
				g.Update(game.Input{}, dt)
			}
			g.Draw()
			savePNG(g, *out, "015-pause")
			g.Update(game.Input{Pause: true}, dt)
		}
		if steps%600 == 0 {
			n := g.W.Normal(g.Sk.Pos.X, g.Sk.Pos.Z)
			fmt.Printf("  t=%5.1f x=%6.0f z=%6.1f y=%8.2f gh=%8.2f spd=%5.1f v=%6.2f,%6.2f,%6.2f n=%5.2f,%5.2f,%5.2f cr=%d\n",
				g.Run.Time, g.Sk.Pos.X, g.Sk.Pos.Z, g.Sk.Pos.Y, g.W.H(g.Sk.Pos.X, g.Sk.Pos.Z),
				g.Sk.Vel.Len(), g.Sk.Vel.X, g.Sk.Vel.Y, g.Sk.Vel.Z, n.X, n.Y, n.Z, g.Run.Crashes)
		}
		if mi < len(milestones) && g.Sk.Pos.X >= milestones[mi].dist-40 {
			g.Draw()
			savePNG(g, *out, milestones[mi].name)
			d := g.Sk.Pos.Sub(g.CamPos).Len()
			fmt.Printf("%s x=%.0f score=%.0f speed=%.0f air=%.2f camd=%.1f camY=%.1f skY=%.1f gh=%.1f air01=%.2f state=%d\n",
				milestones[mi].name, g.Sk.Pos.X, g.Run.Score, g.Sk.Vel.Len()*3.6, g.Sk.AirT,
				d, g.CamPos.Y, g.Sk.Pos.Y, g.W.H(g.Sk.Pos.X, g.Sk.Pos.Z), g.Sk.Air01, g.State)
			mi++
		}
		if trickShots < 4 && g.Sk.Air && g.Sk.AirT > 0.35 && g.Sk.AirT < 0.62 &&
			math.Abs(float64(g.Sk.Spin)) > 200 && g.T-lastTrick > 9 {
			g.Draw()
			name := fmt.Sprintf("15%d-air-trick", trickShots)
			savePNG(g, *out, name)
			fmt.Printf("%s spin=%.0f flip=%.0f x=%.0f\n", name, g.Sk.Spin, g.Sk.Flip, g.Sk.Pos.X)
			trickShots++
			lastTrick = g.T
		}
	}
	if g.State == game.StateFinish {
		for i := 0; i < 40; i++ {
			g.Update(game.Input{}, dt)
		}
		g.Draw()
		savePNG(g, *out, "900-finish")
		fmt.Printf("finish x=%.0f score=%.0f tricks=%d crashes=%d time=%.1fs crashby=%v\n",
			g.Sk.Pos.X, g.Run.Score, g.Run.Tricks, g.Run.Crashes, g.Run.Time, g.CrashBy)
	}
	fmt.Printf("shot run: steps=%d state=%d x=%.0f score=%.0f\n", steps, g.State, g.Sk.Pos.X, g.Run.Score)
}

var lastTrick float32

func runModel(g *game.Game, out string) {
	_ = os.MkdirAll(out, 0o755)
	g.Update(game.Input{Start: true}, dt)
	for i := 0; i < 40; i++ {
		g.Update(game.Input{}, dt)
	}
	g.NoHUD = true
	sk := &g.Sk
	sk.Lean = 0.75
	sk.Crouch = 0.5
	sk.Steer = 0.6
	sk.Heading = 0.55
	g.CamPos = sk.Pos.Add(game.V3{X: 2.0, Y: 1.55, Z: 2.9})
	g.CamLook = sk.Pos.Add(game.V3{X: 0, Y: 1.05, Z: 0})
	g.Draw()
	savePNG(g, out, "800-model-carve")

	sk.Air = true
	sk.Air01 = 1
	sk.AirT = 0.7
	sk.Spin = 110
	sk.GrabHold = 0.45
	sk.Crouch = 0.3
	g.CamPos = sk.Pos.Add(game.V3{X: 1.2, Y: 2.4, Z: 3.0})
	g.CamLook = sk.Pos.Add(game.V3{X: 0, Y: 1.25, Z: 0})
	g.Draw()
	savePNG(g, out, "801-model-air")
	fmt.Println("model shots written")
}

// runRail rides onto the first long pipe and shows the grind from behind and
// from the side.
func runRail(g *game.Game, out string) {
	_ = os.MkdirAll(out, 0o755)
	g.Update(game.Input{Start: true}, dt)
	for i := 0; i < 20; i++ {
		g.Update(game.Input{}, dt)
	}
	if len(g.W.Rails) < 3 {
		fmt.Println("no rails in this world")
		return
	}
	r := &g.W.Rails[2]
	dx := float32(math.Cos(float64(r.Yaw)))
	dz := float32(math.Sin(float64(r.Yaw)))

	// static look at the bar
	cx := r.X + dx*r.Len*0.5
	cz := r.Z + dz*r.Len*0.5
	cy := (r.Y + r.YEnd) * 0.5
	g.NoHUD = true
	g.CamPos = game.V(cx-3, cy+2.6, cz+8.0)
	g.CamLook = game.V(cx+4, cy-0.1, cz)
	g.Draw()
	savePNG(g, out, "840-rail")
	g.NoHUD = false

	// drop onto the bar at a third of its length and ride it
	t := float32(0.3)
	px := r.X + dx*r.Len*t
	pz := r.Z + dz*r.Len*t
	py := r.Y + (r.YEnd-r.Y)*t
	g.Sk.Pos = game.V(px, py+0.02, pz)
	g.Sk.Heading = r.Yaw
	g.Sk.Vel = game.V(dx*15, 0, dz*15)
	g.Sk.Air = true
	g.Sk.AirT = 0.2
	g.Sk.Rail = -1
	g.CamPos = game.V(px-dx*7, py+3.4, pz-dz*7)
	g.CamLook = game.V(px+dx*10, py+0.9, pz+dz*10)
	for i := 0; i < 40; i++ {
		g.Update(game.Input{}, dt)
	}
	fmt.Printf("rail grind: on=%d t=%.2f grind=%.2fs speed=%.1f rails=%d score=%.0f\n",
		g.Sk.Rail, g.Sk.RailT, g.Sk.RailTime, g.Sk.RailSpeed, g.Run.Rails, g.Run.Score)
	g.Draw()
	savePNG(g, out, "850-grind")

	// ride it off the end: the pop should score and hand the rider back to gravity
	for i := 0; i < 200 && g.Sk.Rail >= 0; i++ {
		g.Update(game.Input{}, dt)
	}
	fmt.Printf("rail exit: on=%d air=%v score=%.0f tricks=%d crashes=%d x=%.0f\n",
		g.Sk.Rail, g.Sk.Air, g.Run.Score, g.Run.Tricks, g.Run.Crashes, g.Sk.Pos.X)

	// an ollie off the bar
	r = &g.W.Rails[3]
	dx = float32(math.Cos(float64(r.Yaw)))
	dz = float32(math.Sin(float64(r.Yaw)))
	t = 0.25
	g.Sk.Pos = game.V(r.X+dx*r.Len*t, r.Y+(r.YEnd-r.Y)*t+0.02, r.Z+dz*r.Len*t)
	g.Sk.Heading = r.Yaw
	g.Sk.Vel = game.V(dx*15, 0, dz*15)
	g.Sk.Air = true
	g.Sk.Rail = -1
	g.Sk.CrashT = 0
	for i := 0; i < 6; i++ {
		g.Update(game.Input{}, dt)
	}
	on := g.Sk.Rail
	g.Update(game.Input{Jump: true}, dt)
	fmt.Printf("rail ollie: attached=%d after jump on=%d air=%v tricks=%d\n",
		on, g.Sk.Rail, g.Sk.Air, g.Run.Tricks)
	g.Draw()
	savePNG(g, out, "851-grind-ollie")
}

func runTrace(g *game.Game, b *bot) {
	g.Update(game.Input{Start: true}, dt)
	for i := 0; i < 60*40; i++ {
		in := b.input(g)
		g.Update(in, dt)
		if i%30 == 0 {
			n := g.W.Normal(g.Sk.Pos.X, g.Sk.Pos.Z)
			fmt.Printf("t=%5.2f x=%6.1f y=%7.2f z=%6.2f spd=%5.2f vy=%6.2f air=%v airT=%.2f crash=%.2f n=(%.2f,%.2f) in=%v%v%v%v%v%v\n",
				g.Run.Time, g.Sk.Pos.X, g.Sk.Pos.Y, g.Sk.Pos.Z, g.Sk.Vel.Len(), g.Sk.Vel.Y,
				g.Sk.Air, g.Sk.AirT, g.Sk.CrashT, n.X, n.Y,
				in.Left, in.Right, in.Up, in.Down, in.Jump, in.Grab)
		}
	}
}

func runSoak(g *game.Game, b *bot) {
	g.Update(game.Input{Start: true}, dt)
	steps := 0
	start := time.Now()
	lastPrint := 0
	var drawTotal time.Duration
	drawN := 0
	for steps < 60*60*12 {
		in := b.input(g)
		g.Update(in, dt)
		steps++
		if steps%600 == 0 {
			lastPrint++
			fmt.Printf("t=%5.1fs x=%6.0f dist=%5.0f score=%8.0f tricks=%3d crashes=%2d maxAir=%4.2fs speed=%5.0f chain=%.1f\n",
				g.Run.Time, g.Sk.Pos.X, g.Run.Distance, g.Run.Score, g.Run.Tricks,
				g.Run.Crashes, g.Sk.AirT, g.Sk.Vel.Len()*3.6, g.Chain)
		}
		if steps%900 == 0 {
			t0 := time.Now()
			g.Draw()
			drawTotal += time.Since(t0)
			drawN++
		}
		if g.State == game.StateFinish {
			break
		}
	}
	elapsed := time.Since(start)
	if drawN > 0 {
		fmt.Printf("draw avg %.2f ms (%d frames, %dx%d scene)\n",
			float64(drawTotal.Milliseconds())/float64(drawN), drawN, g.Scn.W, g.Scn.H)
	}
	fmt.Printf("soak seed done state=%d x=%.0f score=%.0f tricks=%d crashes=%d rails=%d time=%.1fs wall=%s crashby=%v\n",
		g.State, g.Sk.Pos.X, g.Run.Score, g.Run.Tricks, g.Run.Crashes, g.Run.Rails, g.Run.Time, elapsed.Round(time.Millisecond), g.CrashBy)
}
