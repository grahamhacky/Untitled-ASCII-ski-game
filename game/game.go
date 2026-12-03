package game

import (
	"fmt"
	"math"
	"runtime"
)

const (
	StateTitle = iota
	StateRide
	StatePause
	StateFinish
	StateOptions
	StateControls
)

type Input struct {
	Left, Right, Up, Down bool
	Grab, Jump            bool
	Start, Pause          bool
	Restart               bool

	// front-end edges: Confirm/Back fire once per press, Menu* are the
	// just-pressed navigation directions
	Confirm, Back                         bool
	MenuUp, MenuDown, MenuLeft, MenuRight bool

	// pointer, in UI coordinates. Click is a fresh press this frame, Wheel is
	// the accumulated notch delta.
	MouseX, MouseY        float32
	MouseDown, MouseClick bool
	RightDown, RightClick bool
	Wheel                 float32
}

type Msg struct {
	Title string
	Sub   string
	Pts   float64
	T     float32
}

type Run struct {
	Score     float64
	Distance  float32
	TopSpeed  float32
	Tricks    int
	Crashes   int
	BestAir   float32
	Time      float32
	GrabTime  float32
	Rails     int
	RailTime  float32
	Splits    []float32
	RefSplits []float32
}

type Skier struct {
	Pos, Vel V3
	Heading  float32
	Air      bool
	AirT     float32
	Air01    float32
	Spin     float32
	Flip     float32
	SpinRate float32
	FlipRate float32
	Crouch   float32
	GrabHold float32
	Lean     float32
	Steer    float32
	Tuck     float32
	JumpCD   float32
	CrashT   float32
	Tumble   float32
	CrashVel V3
	Skid     float32
	Stuck    float32
	Edge     float32 // ski edge angle in radians, signed by turn direction
	Grip     float32 // 1 = edge holds, 0 = ski is washing out
	Bank     float32 // lean angle from the carve, radians
	Susp     float32 // knee compression after an impact, 0..1
	LeanV    float32 // spring velocity of the body lean
	SteerV   float32 // spring velocity of the turn animation

	// rail grind state: Rail is an index into World.Rails, -1 when riding
	Rail      int
	RailT     float32 // 0..1 position along the bar
	RailTime  float32
	RailSpeed float32
}

type Game struct {
	W   *World
	Sk  Skier
	Cam Camera
	R   *Raster
	Scn *Frame
	UI  *Frame
	Pix []byte

	State int
	T     float32

	Run     Run
	Chain   float32
	Best    float64
	CrashBy [5]int

	Save       SaveData
	Menu       Menu
	PanelBack  int
	SplitT     []float32
	SplitMsg   string
	SplitMsgT  float32
	NewRecord  bool
	Fade       float32
	Flash      float32
	Toast      string
	ToastT     float32
	Quit       bool
	prevCrashT float32

	Msg     Msg
	Banner  string
	BannerT float32

	CamPos  V3
	CamLook V3
	Shake   float32
	Orbit   float32
	ZoneIdx int

	Parts  []Particle
	Spray  float32
	Spark  float32
	Trail  []TrailPt
	TrailT float32
	SafeP  V3
	SafeT  float32

	Tree    *Soup
	TreeLod *Soup
	Rock    *Soup
	Flag    *Soup
	Arch    *Soup
	SkMdl   *Soup
	Mount   *Soup
	RailMdl []*Soup

	// where the front-end menu rows were last painted, for pointer hit tests
	menuSet               bool
	menuX, menuY, menuGap float32
	menuValX              float32

	F12, F14, F18, F26, F44, F72 *Font
	Seed                         int64

	th     []float32
	vig    []float32
	sunLUT []float32
	skyX   []float32
	vnb    []tvert
	NoHUD  bool

	sg  shadowGrid
	bl  []uint32
	bl2 []uint32
	blW int
}

func NewGame(seed int64) *Game { return NewGameProgress(seed, nil) }

// NewGameProgress builds the world, reporting a 0..1 progress value so the
// start-up screen can show the real amount of work still to do.
func NewGameProgress(seed int64, report func(float32)) *Game {
	note := func(f float32) {
		if report != nil {
			report(f)
		}
	}
	note(0.04)
	g := &Game{
		W:       NewWorld(seed),
		R:       NewRaster(),
		Scn:     NewFrame(InternalW, InternalH),
		UI:      NewFrame(UIW, UIH),
		Pix:     make([]byte, UIW*UIH*4),
		Tree:    buildTree(),
		TreeLod: buildTreeLod(),
		Rock:    buildRock(),
		Flag:    buildFlag(),
		Arch:    buildArch(),
		SkMdl:   &Soup{},
		Seed:    seed,
		F12:     NewFont(12),
		F14:     NewFont(14),
		F18:     NewFont(18),
		F26:     NewFont(26),
		F44:     NewFont(44),
		F72:     NewFont(72),
		Chain:   1,
	}
	note(0.55)
	g.Mount = buildMountains(seed)
	note(0.74)
	g.RailMdl = make([]*Soup, len(g.W.Rails))
	for i := range g.W.Rails {
		g.RailMdl[i] = buildRailSoup(g.W, &g.W.Rails[i])
	}
	// precomputed sun glow so drawing costs a table lookup, not an exp per pixel
	sz := 2*sunRadius + 1
	g.sunLUT = make([]float32, sz*sz)
	for y := -sunRadius; y <= sunRadius; y++ {
		for x := -sunRadius; x <= sunRadius; x++ {
			d2 := float32(x*x + y*y)
			d := float32(math.Sqrt(float64(d2)))
			// three lobes: the disc, the tight aureole and the wide forward
			// scatter that thin high air throws around a low sun
			v := float32(math.Exp(float64(-d2/(2*20*20))))*0.30 +
				float32(math.Exp(float64(-d2/(2*46*46))))*0.12 +
				float32(math.Exp(float64(-d2/(2*96*96))))*0.05
			if d2 < 58 {
				v += 0.95 * (1 - d2/58)
			}
			// window to exactly zero at the table edge so the box never shows
			v *= 1 - smoothstep(d/float32(sunRadius))
			g.sunLUT[(y+sunRadius)*sz+(x+sunRadius)] = v
		}
	}
	note(0.90)
	g.skyX = make([]float32, InternalW)
	g.Save = loadSave()
	if g.Save.Settings.Render < 0 {
		// a machine with real cores can afford a supersampled frame; a small
		// one starts at native and the frame-time guard steps it down anyway
		g.Save.Settings.Render = Render1280
		if runtime.NumCPU() >= 8 {
			g.Save.Settings.Render = Render1600
		}
	}
	g.Best = g.Save.Best
	g.SetResolution(g.Save.Settings.Render)
	g.resetRun()
	g.State = StateTitle
	g.buildTitleMenu()
	g.CamPos = V(24, 14, 10)
	g.CamLook = V(60, 0, 0)
	g.snapCamera()
	note(1)
	return g
}

func (g *Game) resetRun() {
	g.Sk = Skier{
		Pos:     V(40, 0, 0),
		Vel:     V(0, 0, 0),
		Heading: 0,
		Rail:    -1,
	}
	g.Sk.Pos.Y = g.W.H(g.Sk.Pos.X, g.Sk.Pos.Z) + 0.05
	n := g.W.Normal(g.Sk.Pos.X, g.Sk.Pos.Z)
	v := V(6, 0, 0)
	g.Sk.Vel = v.Sub(n.Mul(v.Dot(n)))
	g.Run = Run{}
	g.Chain = 1
	g.SafeP = g.Sk.Pos
	g.SafeT = 0
	g.Msg = Msg{}
	g.Banner = ""
	g.BannerT = 0
	g.ZoneIdx = 0
	g.Parts = g.Parts[:0]
	g.Trail = g.Trail[:0]
	g.TrailT = 0
	g.Orbit = 0
	g.SplitT = g.SplitT[:0]
	g.SplitMsg = ""
	g.SplitMsgT = 0
	g.NewRecord = false
	g.snapCamera()
}

// ---------------------------------------------------------------- front end

func (g *Game) buildTitleMenu() {
	g.Menu.Sel = 0
	g.Menu.Set([]MenuItem{
		{Label: "START RUN", Hint: "Drop into the line from the summit gate.",
			Act: func() { g.startRun() }},
		{Label: "OPTIONS", Hint: "Sound, snow detail and the window mode.",
			Act: func() { g.enterOptions(StateTitle) }},
		{Label: "CONTROLS", Hint: "Every key the rider uses.",
			Act: func() { g.State = StateControls; g.buildBackMenu(StateTitle) }},
		{Label: "QUIT", Hint: "Close the game.",
			Act: func() { g.Quit = true }},
	})
}

func (g *Game) buildPauseMenu() {
	g.Menu.Sel = 0
	g.Menu.Set([]MenuItem{
		{Label: "RESUME", Act: func() { g.State = StateRide }},
		{Label: "RESTART RUN", Act: func() { g.startRun() }},
		{Label: "OPTIONS", Act: func() { g.enterOptions(StatePause) }},
		{Label: "QUIT TO TITLE", Act: func() { g.enterTitle() }},
		{Label: "QUIT GAME", Act: func() { g.Quit = true }},
	})
}

func (g *Game) buildFinishMenu() {
	g.Menu.Sel = 0
	g.Menu.Set([]MenuItem{
		{Label: "RIDE AGAIN", Act: func() { g.startRun() }},
		{Label: "TITLE SCREEN", Act: func() { g.enterTitle() }},
	})
}

func (g *Game) buildBackMenu(back int) {
	g.PanelBack = back
	g.Menu.Sel = 0
	g.Menu.Set([]MenuItem{{Label: "BACK", Act: func() { g.closePanel() }}})
}

func (g *Game) buildOptionsMenu() {
	g.Menu.Sel = 0
	g.Menu.Set([]MenuItem{
		{Label: "SOUND", Hint: "Master volume for wind, carve and impacts.",
			Value: func() string { return fmt.Sprintf("%d%%", int(g.Save.Settings.Sound*100+0.5)) },
			Adj: func(d int) {
				g.Save.Settings.Sound = clamp(g.Save.Settings.Sound+float32(d)*0.1, 0, 1)
				g.persist()
			}},
		{Label: "SNOW DETAIL", Hint: "Wind texture on the near snow. Lower it if the frame rate dips.",
			Value: func() string {
				switch g.Save.Settings.Detail {
				case DetailLow:
					return "LOW"
				case DetailHigh:
					return "HIGH"
				}
				return "NORMAL"
			},
			Adj: func(d int) {
				g.Save.Settings.Detail = (g.Save.Settings.Detail + d + 3) % 3
				g.R.Detail = detailDist(g.Save.Settings.Detail)
				g.persist()
			}},
		{Label: "RESOLUTION", Hint: "SS renders above 1280 and resolves down: cleaner edges, more cost.",
			Value: func() string { return resLabel(g.Save.Settings.Render) },
			Adj: func(d int) {
				g.Save.Settings.Render = (g.Save.Settings.Render + d + 5) % 5
				g.SetResolution(g.Save.Settings.Render)
				g.persist()
			}},
		{Label: "FULLSCREEN", Hint: "F toggles this at any time.",
			Value: func() string {
				if g.Save.Settings.Fullscreen {
					return "ON"
				}
				return "OFF"
			},
			Adj: func(d int) { g.Save.Settings.Fullscreen = !g.Save.Settings.Fullscreen; g.persist() }},
		{Label: "RESET RECORDS", Hint: "Clears the best score, best time and reference splits.",
			Act: func() {
				g.Save.Best, g.Save.BestTime, g.Save.BestSplits, g.Save.Runs = 0, 0, nil, 0
				g.Best = 0
				g.persist()
			}},
		{Label: "BACK", Act: func() { g.closePanel() }},
	})
}

// sceneSize maps the render-scale setting to a framebuffer size.
func sceneSize(level int) (int, int) {
	switch level {
	case Render1920:
		return 1920, 1080
	case Render1600:
		return 1600, 900
	case Render960:
		return 960, 540
	case Render640:
		return 640, 360
	}
	return UIW, UIH
}

// resLabel is the option row text for a render scale.
func resLabel(level int) string {
	switch level {
	case Render1920:
		return "1920 x 1080  SS"
	case Render1600:
		return "1600 x 900  SS"
	case Render960:
		return "960 x 540"
	case Render640:
		return "640 x 360"
	}
	return "1280 x 720"
}

// SetResolution rebuilds the scene buffers at the chosen render scale.
func (g *Game) SetResolution(level int) {
	g.blW = 0
	w, h := sceneSize(level)
	if g.Scn != nil && g.Scn.W == w && g.Scn.H == h {
		g.R.Detail = g.grainDist()
		return
	}
	g.Scn = NewFrame(w, h)
	g.skyX = make([]float32, w)
	g.vig = nil
	g.R.Detail = g.grainDist()
}

// grainDist is how far the per-pixel snow detail survives. A denser framebuffer
// puts more pixels on the same patch of snow, so the radius shrinks with it.
func (g *Game) grainDist() float32 {
	// the radius shrinks with a denser framebuffer so the texture lands on
	// roughly the same number of pixels, and it is generous enough that the
	// broad surface pattern carries into the middle distance
	return detailDist(g.Save.Settings.Detail) * 2.2 * 640 / float32(g.Scn.W)
}

// Notice flashes a one-line message at the top of the screen.
func (g *Game) Notice(s string) {
	g.Toast = s
	g.ToastT = 3.2
}

// Persist writes the profile out; main uses it after a settings hotkey.
func (g *Game) Persist() { g.persist() }

func (g *Game) enterTitle() {
	g.State = StateTitle
	g.resetRun()
	g.buildTitleMenu()
	g.Fade = 0.8
}

func (g *Game) enterPause() {
	g.State = StatePause
	g.buildPauseMenu()
}

func (g *Game) enterOptions(back int) {
	g.PanelBack = back
	g.State = StateOptions
	g.buildOptionsMenu()
}

func (g *Game) closePanel() {
	g.State = g.PanelBack
	switch g.State {
	case StatePause:
		g.buildPauseMenu()
	case StateTitle:
		g.buildTitleMenu()
	}
}

func (g *Game) startRun() {
	g.resetRun()
	g.State = StateRide
	g.Fade = 1
	g.Banner = g.W.Zones[0].Name
	g.BannerT = 2.6
	g.buildPauseMenu()
}

func (g *Game) recordSplit(zi int) {
	g.SplitT = append(g.SplitT, g.Run.Time)
	g.SplitMsg = ""
	if zi < len(g.Save.BestSplits) {
		g.SplitMsg = fmtDelta(g.Run.Time - g.Save.BestSplits[zi])
		g.SplitMsgT = 2.6
	}
}

func (g *Game) finishRun() {
	g.State = StateFinish
	g.Msg = Msg{}
	g.Save.Runs++
	g.Run.RefSplits = append([]float32(nil), g.Save.BestSplits...)
	g.NewRecord = g.Run.Score > g.Save.Best
	if g.NewRecord {
		g.Save.Best = g.Run.Score
		g.Best = g.Save.Best
	}
	if g.Save.BestTime == 0 || g.Run.Time < g.Save.BestTime {
		g.Save.BestTime = g.Run.Time
		g.Save.BestSplits = append([]float32(nil), g.SplitT...)
	}
	g.Run.Splits = append([]float32(nil), g.SplitT...)
	g.persist()
	g.buildFinishMenu()
	g.Fade = 0.6
}

// Update advances the game by a fixed step.
func (g *Game) Update(in Input, dt float32) {
	g.T += dt
	g.Menu.T += dt
	if g.Msg.T > 0 {
		g.Msg.T -= dt
	}
	if g.BannerT > 0 {
		g.BannerT -= dt
	}
	if g.SplitMsgT > 0 {
		g.SplitMsgT -= dt
	}
	if g.Shake > 0 {
		g.Shake = maxf(0, g.Shake-dt*2.4)
	}
	if g.Flash > 0 {
		g.Flash = maxf(0, g.Flash-dt*2.2)
	}
	if g.Fade > 0 {
		g.Fade = maxf(0, g.Fade-dt*2.8)
	}
	if g.ToastT > 0 {
		g.ToastT -= dt
	}

	switch g.State {
	case StateTitle:
		g.Orbit += dt * 0.16
		g.idlePose(dt)
		g.orbitCamera(dt)
		g.Menu.Update(g, in)
		return
	case StateOptions, StateControls:
		if in.Back || in.Pause {
			g.closePanel()
			return
		}
		g.Menu.Update(g, in)
		return
	case StatePause:
		if in.Pause {
			g.State = StateRide
			return
		}
		g.Menu.Update(g, in)
		return
	case StateFinish:
		g.idlePose(dt)
		g.orbitCamera(dt)
		if in.Back || in.Pause {
			g.enterTitle()
			return
		}
		g.Menu.Update(g, in)
		return
	}

	if in.Pause || in.Back {
		g.enterPause()
		return
	}
	if in.Restart {
		g.startRun()
		return
	}

	g.stepSkier(in, dt)
	g.updateParticles(dt)
	g.updateTrail(dt)
	g.updateCamera(dt)

	if g.Sk.CrashT > 0 && g.prevCrashT <= 0 {
		g.Flash = 1
		g.Shake = maxf(g.Shake, 0.75)
	}
	g.prevCrashT = g.Sk.CrashT

	// zone banner / checkpoints
	zi := int(clamp(g.Sk.Pos.X, 0, WorldLen-1) / 750)
	if zi != g.ZoneIdx {
		g.ZoneIdx = zi
		g.Banner = g.W.Zones[zi].Name
		g.BannerT = 2.8
		g.Run.Score += 250
		g.recordSplit(zi)
	}

	g.Run.Time += dt
	if g.Sk.Pos.X > g.Run.Distance {
		g.Run.Distance = g.Sk.Pos.X
	}
	if sp := g.Sk.Vel.Len() * 3.6; sp > g.Run.TopSpeed {
		g.Run.TopSpeed = sp
	}

	if g.Sk.Pos.X >= g.W.FinishX() {
		g.finishRun()
	}
}

func (g *Game) idlePose(dt float32) {
	g.Sk.Crouch = lerpf(g.Sk.Crouch, 0.22, 1-float32(math.Exp(float64(-6*dt))))
	g.Sk.Air = false
	g.Sk.GrabHold = 0
	g.Sk.Vel = V(0, 0, 0)
	g.Sk.Pos.Y = g.W.H(g.Sk.Pos.X, g.Sk.Pos.Z)
}

func (g *Game) orbitCamera(dt float32) {
	radius := float32(8.2)
	ang := g.Orbit
	sk := g.Sk.Pos
	want := V(sk.X+radius*float32(math.Cos(float64(ang)))*0.85, sk.Y+4.4, sk.Z+radius*float32(math.Sin(float64(ang))))
	gh := g.W.H(want.X, want.Z) + 2.2
	if want.Y < gh {
		want.Y = gh
	}
	k := 1 - float32(math.Exp(float64(-4*dt)))
	g.CamPos = g.CamPos.Lerp(want, k)
	g.CamLook = g.CamLook.Lerp(V(sk.X+3, sk.Y+1.2, sk.Z), k)
}

func (g *Game) snapCamera() {
	sk := g.Sk
	g.CamPos = sk.Pos.Add(V(-8.8, 4.2, 0))
	g.CamLook = sk.Pos.Add(V(9, 1.4, 0))
}

func (g *Game) updateCamera(dt float32) {
	sk := &g.Sk
	fwd := V(float32(math.Cos(float64(sk.Heading))), 0, float32(math.Sin(float64(sk.Heading))))
	if fwd.Len() < 0.1 {
		fwd = V(1, 0, 0)
	}
	dist := 6.1 + 1.8*sk.Air01
	hgt := 3.0 + 1.1*sk.Air01 - 0.34*sk.Susp
	want := sk.Pos.Sub(fwd.Mul(dist)).Add(V(0, hgt, 0))
	gh := g.W.H(want.X, want.Z) + 2.0
	if want.Y < gh {
		want.Y = gh
	}
	k := 1 - float32(math.Exp(float64(-8.5*dt)))
	g.CamPos = g.CamPos.Lerp(want, k)

	look := sk.Pos.Add(fwd.Mul(13)).Add(V(0, 0.7, 0))
	g.CamLook = g.CamLook.Lerp(look, 1-float32(math.Exp(float64(-11*dt))))

	if g.Shake > 0 {
		s := g.Shake * g.Shake * 0.9
		g.CamPos = g.CamPos.Add(V(sinf(g.T*71)*s, sinf(g.T*57+1)*s*0.7, sinf(g.T*63+2)*s))
	}
}

// pos of the camera, pulled back a touch on the finish line
func (g *Game) camera() Camera {
	pos := g.CamPos
	look := g.CamLook
	if g.State == StateFinish {
		// face the rider from in front of the gate so the banner never crosses the panel
		pos = g.Sk.Pos.Add(V(13, 3.4, 8))
		look = g.Sk.Pos.Add(V(0, 1.25, 0))
	}
	fov := 65 + clamp(g.Sk.Vel.Len()*0.22, 0, 7)
	return NewCamera(pos, look, fov, float32(g.Scn.W), float32(g.Scn.H))
}
