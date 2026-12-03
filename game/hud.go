package game

import "fmt"

const (
	uiInk    = 0x0a1116
	uiMuted  = 0x3f525d
	uiAccent = 0xe0562c
	uiPaper  = 0xf7fafc
	uiGood   = 0x2f7d4f
	uiBad    = 0xcf4a2e
	uiGhost  = 0x8fa3ae
)

func fmtDist(m float32) string {
	v := int(m)
	return fmt.Sprintf("%d %03d", v/1000, v%1000)
}

func fmtTime(sec float32) string {
	s := int(sec)
	return fmt.Sprintf("%d:%02d", s/60, s%60)
}

func fmtDelta(d float32) string {
	if d >= 0 {
		return fmt.Sprintf("+%.2f", d)
	}
	return fmt.Sprintf("-%.2f", -d)
}

func (g *Game) drawHUD() {
	switch g.State {
	case StateTitle:
		g.hudTitle()
	case StateOptions:
		g.hudOptions()
	case StateControls:
		g.hudControls()
	case StateFinish:
		g.hudFinish()
	default:
		g.hudRide()
		if g.State == StatePause {
			g.hudPause()
		}
	}
	if g.ToastT > 0 && g.Toast != "" {
		a := clamp(minf(g.ToastT*1.6, (3.2-g.ToastT)*5), 0, 1)
		w := g.F12.Width(g.Toast) + 44
		g.UI.Rect(int(640-w/2), 132, int(w), 30, 0x0b141b, uint8(200*a))
		g.UI.Rect(int(640-w/2), 132, 3, 30, uiAccent, uint8(255*a))
		g.F12.DrawCenter(g.UI, g.Toast, 649, 152, uiPaper, uint8(240*a))
	}
	if g.Flash > 0 {
		g.UI.Rect(0, 0, g.UI.W, g.UI.H, uiBad, uint8(46*g.Flash))
	}
	if g.Fade > 0 {
		g.UI.Rect(0, 0, g.UI.W, g.UI.H, 0x05090c, uint8(255*g.Fade))
	}
}

// ---------------------------------------------------------------- widgets

// drawMenu paints the menu rows with a selection bar and an optional value
// column. valX of zero means the rows have no values.
func (g *Game) drawMenu(f *Frame, x, y, gap float32, font *Font, tracking float32, cOn, cOff uint32, valX float32) {
	// remember the geometry so the pointer can hit-test the same rows
	g.menuSet, g.menuX, g.menuY, g.menuGap, g.menuValX = true, x, y, gap, valX
	bar := float32(14)
	if font.size >= 17 {
		bar = 16
	}
	for i, it := range g.Menu.Items {
		yy := y + float32(i)*gap
		sel := i == g.Menu.Sel
		col, a := cOff, uint8(190)
		if sel {
			col, a = cOn, uint8(255)
			f.Rect(int(x)-20, int(yy)-int(bar)-3, 3, int(bar)+6, uiAccent, 255)
		}
		font.DrawTracked(f, it.Label, x, yy, col, a, tracking)
		if it.Value != nil && valX > 0 {
			v := it.Value()
			vx := valX
			if font.size >= 17 {
				font.DrawRight(f, v, vx, yy, col, a)
			} else {
				g.F18.DrawRight(f, v, vx, yy, col, a)
			}
		}
	}
}

// vGrad paints a vertical gradient band of one-pixel rows.
func vGrad(f *Frame, y0, y1 int, c uint32, a0, a1 uint8) {
	if y1 <= y0 {
		return
	}
	for y := y0; y < y1; y++ {
		t := float32(y-y0) / float32(y1-y0)
		a := uint8(float32(a0) + (float32(a1)-float32(a0))*t)
		f.Rect(0, y, f.W, 1, c, a)
	}
}

// hGrad paints a left-to-right gradient band in fixed strips.
func hGrad(f *Frame, x0, x1 int, c uint32, a0, a1 uint8) {
	const step = 2
	for x := x0; x < x1; x += step {
		t := float32(x-x0) / float32(x1-x0)
		a := uint8(float32(a0) + (float32(a1)-float32(a0))*t)
		w := step
		if x+step > x1 {
			w = x1 - x
		}
		f.Rect(x, 0, w, f.H, c, a)
	}
}

func (g *Game) recordsLine() string {
	bt := "--"
	if g.Save.BestTime > 0 {
		bt = fmtTime(g.Save.BestTime)
	}
	return fmt.Sprintf("BEST %d   /   BEST TIME %s   /   RUNS %d", int(g.Save.Best), bt, g.Save.Runs)
}

// ---------------------------------------------------------------- title

func (g *Game) hudTitle() {
	f := g.UI
	hGrad(f, 0, 720, 0x080f14, 218, 0)
	g.F12.DrawTracked(f, "ALPINE FREERIDE", 103, 210, uiGhost, 240, 7)
	g.F72.DrawTracked(f, "SENJE", 100, 302, uiPaper, 255, 15)
	f.HLine(102, 322, 380, 0xffffff, 44)
	f.Rect(102, 321, 92, 2, uiAccent, 255)
	g.F12.DrawTracked(f, "9 000 METRES   /   12 ZONES   /   ONE LINE", 103, 344, uiPaper, 190, 1.6)

	g.drawMenu(f, 104, 400, 40, g.F18, 3.2, uiPaper, 0xafc2cc, 0)

	g.F12.DrawTracked(f, g.recordsLine(), 104, 584, uiGhost, 215, 1.3)

	vGrad(f, 648, f.H, 0x08131a, 0, 168)
	g.F12.DrawTracked(f, "W S  SELECT      ENTER  CONFIRM      A D  CHANGE      ESC  BACK      MOUSE  POINT / CLICK", 104, 700, uiPaper, 225, 1.5)
	g.F12.DrawRight(f, fmt.Sprintf("SEED %d", g.Seed), 1176, 700, uiGhost, 190)
}

// ---------------------------------------------------------------- options

func (g *Game) hudOptions() {
	f := g.UI
	f.Rect(0, 0, f.W, f.H, 0x08121a, 146)
	px, py, pw, ph := float32(316), float32(142), float32(648), float32(448)
	f.Rect(int(px), int(py), int(pw), int(ph), 0x0b141b, 236)
	f.Rect(int(px), int(py), int(pw), 3, uiAccent, 255)

	g.F12.DrawTracked(f, "SETTINGS", px+44, py+50, uiGhost, 255, 4)
	g.F26.DrawTracked(f, "OPTIONS", px+42, py+92, uiPaper, 255, 2)
	f.HLine(int(px+44), int(py+112), int(pw-88), 0xffffff, 30)

	g.drawMenu(f, px+48, py+150, 44, g.F14, 2, uiPaper, uiGhost, px+pw-46)

	if it := g.Menu.Cur(); it != nil && it.Hint != "" {
		g.F12.DrawTracked(f, it.Hint, px+44, py+ph-38, uiGhost, 210, 1.1)
	}
	g.F12.DrawRight(f, "ESC  BACK", px+pw-46, py+ph-38, uiAccent, 235)
}

func (g *Game) hudControls() {
	f := g.UI
	f.Rect(0, 0, f.W, f.H, 0x08121a, 146)
	px, py, pw, ph := float32(300), float32(112), float32(680), float32(496)
	f.Rect(int(px), int(py), int(pw), int(ph), 0x0b141b, 236)
	f.Rect(int(px), int(py), int(pw), 3, uiAccent, 255)

	g.F12.DrawTracked(f, "KEYBOARD", px+44, py+50, uiGhost, 255, 4)
	g.F26.DrawTracked(f, "CONTROLS", px+42, py+92, uiPaper, 255, 2)
	f.HLine(int(px+44), int(py+112), int(pw-88), 0xffffff, 30)

	rows := [][3]string{
		{"A / D   or   LEFT / RIGHT", "carve, spin on take-off"},
		{"W / S", "flip (tuck and brake on snow)"},
		{"SHIFT   or   Z", "grab"},
		{"SPACE", "ollie, pop off a rail"},
		{"MOUSE LEFT", "grab"},
		{"MOUSE RIGHT", "ollie"},
		{"MOUSE CLICK / WHEEL", "choose menu rows, step settings"},
		{"R", "restart the run"},
		{"ESC", "pause"},
		{"F", "toggle fullscreen"},
		{"Q", "quit from the pause menu"},
	}
	for i, r := range rows {
		y := py + 150 + float32(i)*28
		g.F12.DrawTracked(f, r[0], px+48, y, uiPaper, 240, 1.4)
		g.F14.Draw(f, r[1], px+336, y, uiGhost, 235)
	}

	g.F12.DrawTracked(f, "LAND CLEANLY TO BUILD THE CHAIN", px+44, py+ph-44, uiGhost, 200, 1.2)
	g.F12.DrawRight(f, "ESC  BACK", px+pw-46, py+ph-44, uiAccent, 235)
}

// ---------------------------------------------------------------- ride

func (g *Game) hudRide() {
	f := g.UI
	sk := &g.Sk

	// progress rail
	x0, x1 := 56, 1224
	y := 30
	prog := clamp(sk.Pos.X/g.W.FinishX(), 0, 1)
	f.HLine(x0, y, x1-x0, uiInk, 34)
	f.HLine(x0, y, int(float32(x1-x0)*prog), uiAccent, 240)
	for _, z := range g.W.Zones[1:] {
		tx := x0 + int(float32(x1-x0)*clamp(z.Start/g.W.FinishX(), 0, 1))
		f.Rect(tx, y-5, 1, 11, uiInk, 60)
	}
	mx := x0 + int(float32(x1-x0)*prog)
	f.Rect(mx-4, y-4, 9, 9, uiInk, 120)
	f.Rect(mx-2, y-2, 5, 5, uiAccent, 255)

	// identity and zone
	zi := int(clamp(sk.Pos.X, 0, WorldLen-1) / 750)
	zone := g.W.Zones[zi]
	g.F12.DrawTracked(f, "SENJE", 56, 74, uiMuted, 225, 5)
	g.F18.DrawTracked(f, fmt.Sprintf("%02d  %s", zi+1, zone.Name), 56, 104, uiInk, 255, 2.2)
	g.F12.DrawTracked(f, zone.Sub, 56, 122, uiMuted, 230, 1.2)

	// score
	g.F12.DrawTracked(f, "SCORE", 1224-g.F12.Width("SCORE")-6, 64, uiMuted, 240, 1.8)
	g.F26.DrawRight(f, fmt.Sprintf("%d", int(g.Run.Score)), 1224, 96, uiInk, 255)
	g.F12.DrawRight(f, fmt.Sprintf("BEST %d", int(g.Save.Best)), 1224, 116, uiMuted, 220)

	// bottom scrim so the instruments sit on a floor
	vGrad(f, 588, f.H, 0x0a1116, 0, 92)

	// the pause panel owns the lower half; the instruments would collide
	if g.State == StatePause {
		return
	}

	// speed
	spd := sk.Vel.Len() * 3.6
	spdTxt := fmt.Sprintf("%d", int(spd))
	g.F44.Draw(f, spdTxt, 54, 636, uiInk, 255)
	sx := 54 + g.F44.Width(spdTxt) + 12
	g.F14.DrawTracked(f, "KM/H", sx, 634, uiMuted, 255, 1.4)
	bx, bw := float32(56), float32(196)
	f.HLine(int(bx), 652, int(bw), uiInk, 42)
	f.HLine(int(bx), 652, int(bw*clamp(spd/130, 0, 1)), uiAccent, 240)
	for _, tick := range []float32{40, 80, 120} {
		tx := int(bx + bw*tick/130)
		f.Rect(tx, 649, 1, 7, uiInk, 70)
	}
	g.F12.Draw(f, fmt.Sprintf("%s / %s M", fmtDist(g.Run.Distance), fmtDist(g.W.FinishX())), 56, 674, uiInk, 235)
	g.F12.Draw(f, fmt.Sprintf("TOP %d  /  TRICKS %d  /  RAILS %d  /  WIPEOUTS %d  /  %s", int(g.Run.TopSpeed), g.Run.Tricks, g.Run.Rails, g.Run.Crashes, fmtTime(g.Run.Time)), 56, 690, uiMuted, 230)

	// chain
	cx := float32(1224)
	g.F12.DrawTracked(f, "CHAIN", cx-g.F12.Width("CHAIN")-4, 604, uiMuted, 240, 1.8)
	g.F26.DrawRight(f, fmt.Sprintf("x%.1f", g.Chain), cx, 636, uiInk, 255)
	cbw := float32(150)
	f.HLine(int(cx-cbw), 650, int(cbw), uiInk, 42)
	f.HLine(int(cx-cbw), 650, int(cbw*clamp((g.Chain-1)/3, 0, 1)), uiAccent, 240)
	g.F12.DrawRight(f, fmt.Sprintf("BEST AIR %.2f S", g.Run.BestAir), cx, 674, uiMuted, 225)

	// grind readout
	if sk.Rail >= 0 {
		label := fmt.Sprintf("GRIND  %.1f S", sk.RailTime)
		g.F14.DrawTracked(f, label, 640-g.F14.Width(label)/2, 186, uiInk, 255, 1.4)
		g.F12.DrawCenter(f, "SPACE  POP OFF      A D  BALANCE", 640, 206, uiMuted, 235)
	}

	// airborne readout
	if sk.Air && sk.AirT > 0.18 {
		g.F14.DrawTracked(f, fmt.Sprintf("AIR  %.2f", sk.AirT), 640-g.F14.Width("AIR  0.00")/2, 186, uiInk, 255, 1.4)
		label := fmt.Sprintf("%.0f SPIN", absf(sk.Spin))
		if absf(sk.Flip) > 20 {
			label = fmt.Sprintf("%.0f FLIP", absf(sk.Flip))
		}
		g.F12.DrawCenter(f, label, 640, 206, uiMuted, 235)
	}

	// split delta for the zone just crossed
	if g.SplitMsgT > 0 && g.SplitMsg != "" {
		a := clamp(minf(g.SplitMsgT*2.2, (2.6-g.SplitMsgT)*5), 0, 1)
		var col uint32 = uiGood
		if len(g.SplitMsg) > 0 && g.SplitMsg[0] == '+' {
			col = uiBad
		}
		g.F12.DrawCenter(f, "SPLIT", 640, 250, uiMuted, uint8(a*230))
		g.F26.DrawCenter(f, g.SplitMsg, 640, 282, col, uint8(a*255))
	}

	// trick / wipeout popup
	if g.Msg.T > 0 && g.Msg.Title != "" {
		a := clamp(minf(g.Msg.T*3, (2.7-g.Msg.T)*6), 0, 1)
		alpha := uint8(a * 255)
		if alpha > 4 {
			crash := g.Msg.Title == "WIPEOUT"
			fs := g.F44
			top := float32(396)
			bh := 64
			if crash {
				fs = g.F26
				top = 402
				bh = 44
			}
			w := fs.Width(g.Msg.Title)
			bxp := int(640 - w/2 - 24)
			f.Rect(bxp, int(top), int(w)+48, bh, 0x0c1419, uint8(a*74))
			f.Rect(bxp, int(top), 3, bh, uiAccent, alpha)
			fs.DrawCenter(f, g.Msg.Title, 648, top+40, uiPaper, alpha)
			g.F12.DrawCenter(f, g.Msg.Sub, 648, top+float32(bh-9), 0xd7e2e8, uint8(a*215))
		}
	}

	// zone banner
	if g.BannerT > 0 && g.Banner != "" {
		a := clamp(minf(g.BannerT*2, (2.8-g.BannerT)*4), 0, 1)
		alpha := uint8(a * 240)
		g.F12.DrawCenter(f, "NOW ENTERING", 640, 246, uiMuted, alpha)
		g.F26.DrawCenter(f, g.Banner, 640, 278, uiInk, alpha)
		f.Rect(640-26, 290, 52, 2, uiAccent, alpha)
	}

	// first-run hint
	if g.Run.Time < 9 && g.State == StateRide {
		a := clamp((9-g.Run.Time)/1.5, 0, 1)
		g.F12.DrawCenter(f, "A D  CARVE     W S  FLIP     SHIFT  GRAB     SPACE  OLLIE     ESC  PAUSE", 640, 712, uiPaper, uint8(a*190))
	}
}

func (g *Game) hudPause() {
	f := g.UI
	f.Rect(0, 0, f.W, f.H, 0x08121a, 158)
	g.F12.DrawTracked(f, "RUN SUSPENDED", 104, 244, uiGhost, 235, 6)
	g.F44.DrawTracked(f, "PAUSED", 102, 306, uiPaper, 255, 2)
	f.HLine(104, 326, 300, 0xffffff, 34)
	f.Rect(102, 325, 74, 2, uiAccent, 255)
	g.drawMenu(f, 104, 386, 40, g.F18, 3, uiPaper, uiGhost, 0)
	g.F12.DrawTracked(f, fmt.Sprintf("%s  /  %s M  /  SCORE %d", fmtTime(g.Run.Time), fmtDist(g.Run.Distance), int(g.Run.Score)), 104, 596, uiGhost, 210, 1.3)
	g.F12.DrawTracked(f, "ENTER  CONFIRM      ESC  RESUME", 104, 700, uiGhost, 190, 1.4)
}

// ---------------------------------------------------------------- results

func (g *Game) hudFinish() {
	f := g.UI
	f.Rect(0, 0, f.W, f.H, 0x08121a, 128)
	px, py, pw, ph := float32(168), float32(86), float32(944), float32(548)
	f.Rect(int(px), int(py), int(pw), int(ph), 0x08121a, 226)
	f.Rect(int(px), int(py), int(pw), 3, uiAccent, 255)

	g.F12.DrawTracked(f, "RUN COMPLETE", px+44, py+48, uiGhost, 255, 3.2)
	g.F44.DrawTracked(f, "SUMMIT GATE", px+42, py+100, uiPaper, 255, 1.5)
	g.F12.Draw(f, fmt.Sprintf("SEED %d      %s      %s M", g.Seed, fmtTime(g.Run.Time), fmtDist(g.Run.Distance)), px+44, py+124, 0x93a6b2, 230)

	g.F12.DrawTracked(f, "SCORE", px+44, py+186, 0x93a6b2, 240, 2)
	g.F72.Draw(f, fmt.Sprintf("%d", int(g.Run.Score)), px+42, py+262, uiPaper, 255)
	if g.NewRecord {
		g.F12.DrawTracked(f, "NEW PERSONAL BEST", px+46, py+292, uiAccent, 255, 2)
	} else {
		g.F12.Draw(f, fmt.Sprintf("BEST %d", int(g.Save.Best)), px+46, py+292, 0x93a6b2, 225)
	}

	rows := [][2]string{
		{"TOP SPEED", fmt.Sprintf("%d KM/H", int(g.Run.TopSpeed))},
		{"TRICKS LANDED", fmt.Sprintf("%d", g.Run.Tricks)},
		{"BEST AIR", fmt.Sprintf("%.2f S", g.Run.BestAir)},
		{"WIPEOUTS", fmt.Sprintf("%d", g.Run.Crashes)},
	}
	rx := px + 500
	for i, r := range rows {
		y := py + 190 + float32(i)*46
		g.F12.DrawTracked(f, r[0], rx, y, 0x93a6b2, 235, 1.8)
		g.F18.DrawRight(f, r[1], px+pw-46, y+2, uiPaper, 255)
		f.HLine(int(rx), int(y+16), int(pw-546), 0xffffff, 24)
	}

	// time with its delta against the record run
	y := py + 190 + float32(len(rows))*46
	g.F12.DrawTracked(f, "TIME", rx, y, 0x93a6b2, 235, 1.8)
	tv := fmtTime(g.Run.Time)
	if g.Save.BestTime > 0 && !g.NewRecord && g.Run.Time > g.Save.BestTime {
		tv = fmt.Sprintf("%s  %s", tv, fmtDelta(g.Run.Time-g.Save.BestTime))
	}
	g.F18.DrawRight(f, tv, px+pw-46, y+2, uiPaper, 255)
	f.HLine(int(rx), int(y+16), int(pw-546), 0xffffff, 24)

	// zone splits against the reference run
	label := "ZONE SPLITS  /  VS BEST"
	if len(g.Run.RefSplits) == 0 {
		label = "ZONE SPLITS  /  REFERENCE SET"
	}
	g.F12.DrawTracked(f, label, px+44, py+318, 0x93a6b2, 240, 1.8)
	base := py + 404
	f.HLine(int(px+44), int(base), 456, 0xffffff, 30)
	ticks := len(g.Run.Splits)
	if ticks > 12 {
		ticks = 12
	}
	for i := 0; i < ticks; i++ {
		bx := px + 44 + float32(i)*38
		var d float32
		have := i < len(g.Run.RefSplits)
		if have {
			d = g.Run.Splits[i] - g.Run.RefSplits[i]
		}
		hgt := float32(6)
		col := uint32(0x6f8592)
		if have {
			hgt = clamp(absf(d)*4.5, 4, 64)
			switch {
			case d < -0.05:
				col = uiGood
			case d > 0.05:
				col = uiBad
			}
		}
		f.Rect(int(bx), int(base-hgt), 26, int(hgt), col, 235)
		if i%3 == 0 {
			g.F12.Draw(f, fmt.Sprintf("%02d", i+1), bx, py+422, 0x6f8592, 210)
		}
	}

	g.drawMenu(f, px+46, py+ph-84, 34, g.F18, 3, uiPaper, uiGhost, 0)
	g.F12.DrawRight(f, "ESC  TITLE SCREEN", px+pw-46, py+ph-84, 0x93a6b2, 220)
}
