package game

import "fmt"

// Boot is the start-up screen. It paints a branded splash while the world is
// being built in the background, then hands over to the game.
type Boot struct {
	UI  *Frame
	Pix []byte
	bg  []uint32

	F12, F14, F18, F96 *Font
	T                  float32
}

func NewBoot() *Boot {
	b := &Boot{
		UI:  NewFrame(UIW, UIH),
		Pix: make([]byte, UIW*UIH*4),
		F12: NewFont(12),
		F14: NewFont(14),
		F18: NewFont(18),
		F96: NewFont(96),
	}
	b.bg = make([]uint32, UIW*UIH)
	f := b.UI
	// deep ink gradient with a soft glow behind the wordmark
	cx, cy := float32(UIW)*0.5, float32(UIH)*0.44
	for y := 0; y < f.H; y++ {
		for x := 0; x < f.W; x++ {
			t := float32(y) / float32(f.H)
			c := mixCol(0x05080b, 0x0e1a22, t*t)
			dx := (float32(x) - cx) / cx
			dy := (float32(y) - cy) / cy
			d := float32(sqrtf(dx*dx*0.55 + dy*dy))
			if d < 1.6 {
				g := (1 - d/1.6)
				c = mixCol(c, 0x1d2f3c, g*g*0.55)
			}
			b.bg[y*f.W+x] = c
		}
	}
	return b
}

func (b *Boot) Update(dt float32) { b.T += dt }

// Paint renders the screen at the given progress (0..1) and stage label.
func (b *Boot) Paint(progress float32, stage string) {
	f := b.UI
	copy(f.Pix, b.bg)

	// the wordmark rises and fades in over the first third of a second
	ta := clamp(b.T/0.34, 0, 1)
	rise := (1 - ta) * 10
	alpha := uint8(255 * ta)

	b.F12.DrawTracked(f, "ALPINE FREERIDE", 640-b.F12.Width("ALPINE FREERIDE")/2, 300+rise, 0x7f929e, uint8(220*ta), 8)
	b.F96.DrawTracked(f, "SENJE", 640-b.F96.Width("SENJE")*0.5-13*2, 400+rise, 0xf2f6f8, alpha, 26)
	f.HLine(420, 424, 440, 0xffffff, uint8(26*ta))

	// progress rail
	x0, x1 := 440, 840
	y := 470
	f.HLine(x0, y, x1-x0, 0xffffff, 34)
	fill := int(float32(x1-x0) * clamp(progress, 0, 1))
	if fill > 0 {
		f.HLine(x0, y, fill, uiAccent, 245)
		f.Rect(x0+fill-3, y-3, 7, 7, uiAccent, 255)
	}
	b.F12.DrawTracked(f, stage, float32(x0), float32(y+30), 0x8fa3ae, uint8(235*ta), 2.2)
	b.F12.DrawRight(f, fmtPct(progress), float32(x1), float32(y+30), 0xc9d6de, uint8(235*ta))

	b.F12.DrawTracked(f, "9 000 METRES   /   12 ZONES   /   ONE LINE", 640-b.F12.Width("9 000 METRES   /   12 ZONES   /   ONE LINE")/2, 528, 0x62737e, 210, 1.6)

	f.HLine(60, 660, UIW-120, 0xffffff, 18)
	b.F12.DrawTracked(f, "SENJE", 60, 690, 0x62737e, 200, 3)
	b.F12.DrawRight(f, "ALPINE FREERIDE", UIW-60, 690, 0x62737e, 200)

	b.blit()
}

func fmtPct(p float32) string {
	return fmt.Sprintf("%03d%%", int(clamp(p, 0, 1)*100+0.5))
}

func (b *Boot) blit() {
	pix := b.UI.Pix
	out := b.Pix
	for i, c := range pix {
		o := i * 4
		out[o] = byte(c >> 16)
		out[o+1] = byte(c >> 8)
		out[o+2] = byte(c)
		out[o+3] = 255
	}
}
