package main

import (
	"log"
	"math"
	"sync/atomic"
	"time"

	"github.com/hajimehoshi/ebiten/v2"
	"github.com/hajimehoshi/ebiten/v2/inpututil"

	"senje/game"
)

const bootMin = 1.15 // seconds the start-up screen stays up at minimum

type app struct {
	g   *game.Game
	img *ebiten.Image
	sfx *Sfx

	boot    *game.Boot
	loading bool
	bootT   float32
	disp    float32
	prog    atomic.Uint32
	ready   chan *game.Game

	frameMS float64
	adaptT  float64
}

func bootStage(p float32) string {
	switch {
	case p < 0.12:
		return "STARTING THE RENDERER"
	case p < 0.55:
		return "SHAPING 9 KM OF TERRAIN"
	case p < 0.74:
		return "PLANTING THE FOREST"
	case p < 0.92:
		return "RAISING THE RIDGE"
	}
	return "READY"
}

func (a *app) Update() error {
	const dt = 1.0 / 60.0
	if a.loading {
		a.bootT += dt
		a.boot.Update(dt)
		select {
		case g := <-a.ready:
			a.g = g
		default:
		}
		if a.g != nil && float64(a.bootT) >= bootMin {
			a.g.Fade = 1
			a.sfx = NewSfx()
			a.loading = false
		}
		return nil
	}

	mx, my := ebiten.CursorPosition()
	_, wy := ebiten.Wheel()
	in := game.Input{
		Left:  ebiten.IsKeyPressed(ebiten.KeyA) || ebiten.IsKeyPressed(ebiten.KeyArrowLeft),
		Right: ebiten.IsKeyPressed(ebiten.KeyD) || ebiten.IsKeyPressed(ebiten.KeyArrowRight),
		Up:    ebiten.IsKeyPressed(ebiten.KeyW) || ebiten.IsKeyPressed(ebiten.KeyArrowUp),
		Down:  ebiten.IsKeyPressed(ebiten.KeyS) || ebiten.IsKeyPressed(ebiten.KeyArrowDown),
		Grab: ebiten.IsKeyPressed(ebiten.KeyShiftLeft) || ebiten.IsKeyPressed(ebiten.KeyShiftRight) ||
			ebiten.IsKeyPressed(ebiten.KeyZ) || ebiten.IsMouseButtonPressed(ebiten.MouseButtonLeft),
		Jump: ebiten.IsKeyPressed(ebiten.KeySpace) || ebiten.IsMouseButtonPressed(ebiten.MouseButtonRight),

		MouseX:     float32(mx),
		MouseY:     float32(my),
		MouseDown:  ebiten.IsMouseButtonPressed(ebiten.MouseButtonLeft),
		MouseClick: inpututil.IsMouseButtonJustPressed(ebiten.MouseButtonLeft),
		RightDown:  ebiten.IsMouseButtonPressed(ebiten.MouseButtonRight),
		RightClick: inpututil.IsMouseButtonJustPressed(ebiten.MouseButtonRight),
		Wheel:      float32(wy),

		MenuUp:    inpututil.IsKeyJustPressed(ebiten.KeyW) || inpututil.IsKeyJustPressed(ebiten.KeyArrowUp),
		MenuDown:  inpututil.IsKeyJustPressed(ebiten.KeyS) || inpututil.IsKeyJustPressed(ebiten.KeyArrowDown),
		MenuLeft:  inpututil.IsKeyJustPressed(ebiten.KeyA) || inpututil.IsKeyJustPressed(ebiten.KeyArrowLeft),
		MenuRight: inpututil.IsKeyJustPressed(ebiten.KeyD) || inpututil.IsKeyJustPressed(ebiten.KeyArrowRight),
	}
	if inpututil.IsKeyJustPressed(ebiten.KeyEnter) || inpututil.IsKeyJustPressed(ebiten.KeyKPEnter) {
		in.Start = true
		in.Confirm = true
	}
	if inpututil.IsKeyJustPressed(ebiten.KeyEscape) {
		in.Pause = true
		in.Back = true
	}
	if inpututil.IsKeyJustPressed(ebiten.KeyR) {
		in.Restart = true
	}
	if inpututil.IsKeyJustPressed(ebiten.KeyF) {
		a.g.Save.Settings.Fullscreen = !a.g.Save.Settings.Fullscreen
		a.g.Persist()
	}
	a.g.Update(in, dt)
	if fs := a.g.Save.Settings.Fullscreen; fs != ebiten.IsFullscreen() {
		ebiten.SetFullscreen(fs)
	}
	if inpututil.IsKeyJustPressed(ebiten.KeyQ) && (a.g.State == game.StatePause || a.g.State == game.StateTitle) {
		a.g.Quit = true
	}
	if a.g.Quit {
		return ebiten.Termination
	}
	if a.sfx != nil {
		a.sfx.Update(a.g)
	}
	return nil
}

func (a *app) Draw(screen *ebiten.Image) {
	if a.loading {
		real := math.Float32frombits(a.prog.Load())
		// the bar follows real work but never completes before the screen has
		// been up long enough to read
		cap := a.bootT / bootMin
		if cap > 1 {
			cap = 1
		}
		target := real
		if target > cap {
			target = cap
		}
		a.disp += (target - a.disp) * 0.14
		a.boot.Paint(a.disp, bootStage(real))
		a.img.WritePixels(a.boot.Pix)
		present(screen, a.img)
		return
	}

	t0 := time.Now()
	a.g.Draw()
	a.img.WritePixels(a.g.Pix)
	present(screen, a.img)
	a.trackFrame(time.Since(t0))
}

// present puts the 1280x720 frame on the window. The window can be dragged to
// any size, so the image is filtered linearly when it is scaled: nearest
// upscaling is what made a maximised window look pixelated.
func present(screen, img *ebiten.Image) {
	op := &ebiten.DrawImageOptions{}
	op.Filter = ebiten.FilterLinear
	screen.DrawImage(img, op)
}

// trackFrame keeps the frame budget honest: if the machine cannot hold the
// chosen render scale, step it down once and say so.
func (a *app) trackFrame(d time.Duration) {
	ms := float64(d.Microseconds()) / 1000
	if a.frameMS == 0 {
		a.frameMS = ms
	} else {
		a.frameMS = a.frameMS*0.92 + ms*0.08
	}
	a.adaptT += 1.0 / 60.0
	if a.adaptT < 4 {
		return
	}
	a.adaptT = 0
	lvl := a.g.Save.Settings.Render
	if a.frameMS > 24 && lvl < game.Render640 {
		a.g.Save.Settings.Render = lvl + 1
		a.g.SetResolution(lvl + 1)
		a.g.Persist()
		a.g.Notice("RENDER SCALE LOWERED TO HOLD THE FRAME RATE")
		a.frameMS = 0
	}
}

func (a *app) Layout(outsideWidth, outsideHeight int) (int, int) {
	return game.UIW, game.UIH
}

func main() {
	a := &app{
		img:     ebiten.NewImage(game.UIW, game.UIH),
		boot:    game.NewBoot(),
		loading: true,
		ready:   make(chan *game.Game, 1),
	}
	go func() {
		g := game.NewGameProgress(4242, func(f float32) {
			a.prog.Store(math.Float32bits(f))
		})
		a.prog.Store(math.Float32bits(1))
		a.ready <- g
	}()

	ebiten.SetWindowTitle("SENJE — Alpine Freeride")
	ebiten.SetWindowSize(game.UIW, game.UIH)
	ebiten.SetWindowResizingMode(ebiten.WindowResizingModeEnabled)
	ebiten.SetTPS(60)
	if err := ebiten.RunGame(a); err != nil && err != ebiten.Termination {
		log.Fatal(err)
	}
}
